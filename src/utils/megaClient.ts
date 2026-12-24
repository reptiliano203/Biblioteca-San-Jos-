import { File as MegaFile } from 'megajs';
import type { CatalogItem, CatalogResponse } from '../types';
import {
  buildFacets,
  buildSearchIndex,
  extractAuthor,
  extractPublisher,
  extractYear,
  inferGenre,
  inferTopic,
  isSafeMegaUrl,
  splitCamelCaseAndClean,
} from '../../lib/catalogClassifier';

export const DEFAULT_MEGA_URL = 'https://mega.nz/folder/dMoARKSI#m-9nknJmsMT-pHoVjzmrSw';
const CACHE_TTL_MS = 1000 * 60 * 30;
const DOWNLOAD_TIMEOUT_MS = 35000;

export interface DownloadProgress {
  loaded: number;
  total: number;
  percent: number;
}

export interface MegaFetchOptions {
  megaKey?: string;
  size?: number;
  signal?: AbortSignal;
  onProgress?: (progress: DownloadProgress) => void;
}

interface CachedClientFolder {
  payload: CatalogResponse;
  nodesById: Map<string, any>;
}

const clientFolderCache = new Map<string, CachedClientFolder>();
const clientInFlight = new Map<string, Promise<CachedClientFolder>>();
const warmedStreamNodes = new Set<string>();

function uint8ToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function extractMegaFolderHandle(url: string): string {
  const match = url.match(/\/folder\/([a-zA-Z0-9_-]+)/);
  return match ? match[1] : '';
}

export function buildMegaStreamUrl(item: Pick<CatalogItem, 'id' | 'megaUrl'>, asDownload = false): string {
  const params = new URLSearchParams({
    url: item.megaUrl || DEFAULT_MEGA_URL,
    ...(asDownload ? { download: '1' } : {}),
  });
  return `/api/mega/stream/${encodeURIComponent(item.id)}?${params.toString()}`;
}

// Lightweight background pre-warm of Mega CDN link on hover (saves ~400ms on click)
export function warmMegaStreamNode(item: Pick<CatalogItem, 'id' | 'megaUrl' | 'source'>): void {
  if (item.source === 'drive') return;
  const key = `${item.megaUrl}::${item.id}`;
  if (warmedStreamNodes.has(key)) return;
  warmedStreamNodes.add(key);
  if (warmedStreamNodes.size > 80) {
    const first = warmedStreamNodes.values().next().value;
    if (first) warmedStreamNodes.delete(first);
  }
  void fetch(buildMegaStreamUrl(item), { method: 'HEAD' }).catch(() => {
    warmedStreamNodes.delete(key);
  });
}

async function ensureFolderLoaded(url: string, forceRefresh = false): Promise<CachedClientFolder> {
  const normalizedUrl = url.trim() || DEFAULT_MEGA_URL;
  if (!isSafeMegaUrl(normalizedUrl)) {
    throw new Error('La URL proporcionada no corresponde a una carpeta válida de Mega.nz.');
  }

  const existing = clientFolderCache.get(normalizedUrl);
  if (!forceRefresh && existing && Date.now() - existing.payload.fetchedAt < CACHE_TTL_MS) {
    return existing;
  }

  if (!forceRefresh && clientInFlight.has(normalizedUrl)) {
    return clientInFlight.get(normalizedUrl)!;
  }

  const promise = (async () => {
    const rootFolder = MegaFile.fromURL(normalizedUrl);
    await rootFolder.loadAttributes();

    const items: CatalogItem[] = [];
    const nodesById = new Map<string, any>();
    let totalFolders = 0;

    function walk(node: any, pathSegments: string[]) {
      if (node.directory) {
        totalFolders++;
        const nextPath = node === rootFolder ? [] : [...pathSegments, node.name || 'Carpeta'];
        for (const child of node.children || []) {
          walk(child, nextPath);
        }
        return;
      }

      const rawName: string = node.name || 'Archivo sin nombre';
      if (/^(desktop\.ini|\.ds_store|thumbs\.db)$/i.test(rawName)) {
        return;
      }

      const handleId = Array.isArray(node.downloadId)
        ? node.downloadId[1]
        : typeof node.nodeId === 'string'
          ? node.nodeId
          : `${items.length}-${rawName}`;
      const id = String(handleId);
      nodesById.set(id, node);

      const dotIdx = rawName.lastIndexOf('.');
      const extCandidate = dotIdx > 0 ? rawName.slice(dotIdx + 1).toLowerCase() : '';
      const validExt = /^[a-z0-9]{1,8}$/.test(extCandidate) ? extCandidate : 'archivo';

      const cleanTitle = splitCamelCaseAndClean(rawName);
      const faculty = pathSegments[0] || rootFolder.name || 'Archivo General';
      const combinedForMeta = `${cleanTitle} ${pathSegments.join(' ')}`;

      let megaKey: string | undefined;
      if (node.key && node.key.length === 32) {
        try {
          megaKey = uint8ToBase64Url(node.key);
        } catch {
          megaKey = undefined;
        }
      }

      const item: CatalogItem = {
        id,
        name: rawName,
        cleanTitle,
        author: extractAuthor(cleanTitle, pathSegments),
        year: extractYear(combinedForMeta),
        publisher: extractPublisher(combinedForMeta),
        faculty,
        topic: inferTopic(cleanTitle, pathSegments, faculty),
        genre: inferGenre(cleanTitle, pathSegments, validExt),
        extension: validExt,
        size: Number(node.size || 0),
        timestamp: Number(node.timestamp || 0),
        folderPath: pathSegments,
        megaUrl: normalizedUrl,
        source: 'mega',
        ...(megaKey ? { megaKey } : {}),
      };
      item.searchIndex = buildSearchIndex(item);
      items.push(item);
    }

    walk(rootFolder, []);

    const payload: CatalogResponse = {
      rootName: rootFolder.name || 'Biblioteca Digital',
      url: normalizedUrl,
      totalFiles: items.length,
      totalFolders,
      fetchedAt: Date.now(),
      facets: buildFacets(items),
      items,
    };

    const cached: CachedClientFolder = { payload, nodesById };
    clientFolderCache.set(normalizedUrl, cached);
    return cached;
  })();

  clientInFlight.set(normalizedUrl, promise);
  try {
    return await promise;
  } finally {
    clientInFlight.delete(normalizedUrl);
  }
}

export async function loadMegaCatalogClient(
  url: string,
  forceRefresh = false
): Promise<CatalogResponse> {
  const cached = await ensureFolderLoaded(url, forceRefresh);
  return cached.payload;
}

// Fast stream fetch via backend proxy (/api/mega/stream/:nodeId) with real progress & AbortController
async function fetchViaBackendStream(
  nodeId: string,
  megaUrl: string,
  options: MegaFetchOptions
): Promise<Uint8Array | null> {
  const streamUrl = buildMegaStreamUrl({ id: nodeId, megaUrl });
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  options.signal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, DOWNLOAD_TIMEOUT_MS);

  try {
    const res = await fetch(streamUrl, { signal: controller.signal });
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    // Ignore HTML SPA fallback or Vercel partial/413 responses when full file bytes are required
    if (res.status === 413 || res.status === 206 || !res.ok || ct.includes('text/html')) {
      if (res.status === 429) {
        const errData = await res.json().catch(() => null);
        throw new Error(
          errData?.error || 'Límite temporal de transferencia de Mega alcanzado.'
        );
      }
      return null;
    }

    const headerTotal = Number(res.headers.get('content-length') || options.size || 0);
    if (!res.body) {
      const buf = new Uint8Array(await res.arrayBuffer());
      options.onProgress?.({ loaded: buf.byteLength, total: buf.byteLength, percent: 100 });
      return buf;
    }

    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let loaded = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        loaded += value.byteLength;
        const total = headerTotal || loaded;
        options.onProgress?.({
          loaded,
          total,
          percent: total > 0 ? Math.min(99, Math.round((loaded / total) * 100)) : 0,
        });
      }
    }

    const merged = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    options.onProgress?.({ loaded, total: loaded, percent: 100 });
    return merged;
  } catch (err: any) {
    if (options.signal?.aborted) throw err;
    if (timedOut) return null;
    if (err?.message?.includes('Límite temporal') || err?.message?.includes('Límite de transferencia')) {
      throw err;
    }
    return null;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onExternalAbort);
  }
}

function downloadMegaNodeWithProgress(
  node: any,
  expectedSize: number,
  options: MegaFetchOptions
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let stream: any = null;
    const chunks: Uint8Array[] = [];
    let loaded = 0;

    const cleanup = () => {
      clearTimeout(stallTimer);
      options.signal?.removeEventListener('abort', onAbort);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        stream?.destroy?.();
      } catch {
        // ignore
      }
      reject(err);
    };

    let stallTimer = setTimeout(() => {
      fail(new Error('Tiempo de espera agotado al descargar desde Mega.nz.'));
    }, DOWNLOAD_TIMEOUT_MS);

    const resetStallTimer = () => {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        fail(new Error('La descarga desde Mega.nz se detuvo. Intenta de nuevo.'));
      }, DOWNLOAD_TIMEOUT_MS);
    };

    const onAbort = () => {
      fail(new DOMException('Descarga cancelada', 'AbortError'));
    };

    if (options.signal?.aborted) {
      onAbort();
      return;
    }
    options.signal?.addEventListener('abort', onAbort, { once: true });

    try {
      // maxConnections: 1 enables real AbortController cancellation inside megajs & avoids stalled parallel chunks
      stream = node.download({ forceHttps: true, maxConnections: 1 });
    } catch (err: any) {
      fail(err instanceof Error ? err : new Error('No se pudo iniciar la descarga de Mega.'));
      return;
    }

    stream.on('data', (chunk: Uint8Array) => {
      if (settled) return;
      resetStallTimer();
      const copy = new Uint8Array(chunk.byteLength);
      copy.set(chunk);
      chunks.push(copy);
      loaded += copy.byteLength;
      const total = expectedSize || loaded;
      options.onProgress?.({
        loaded,
        total,
        percent: total > 0 ? Math.min(99, Math.round((loaded / total) * 100)) : 0,
      });
    });

    stream.on('error', (err: any) => {
      const raw = String(err?.message || err);
      if (raw.toLowerCase().includes('bandwidth') || raw.includes('509')) {
        fail(
          new Error(
            'Mega alcanzó temporalmente el límite de transferencia. Intenta en unos minutos.'
          )
        );
        return;
      }
      fail(err instanceof Error ? err : new Error('Error al descargar desde Mega.nz.'));
    });

    stream.on('end', () => {
      if (settled) return;
      settled = true;
      cleanup();
      const merged = new Uint8Array(loaded);
      let offset = 0;
      for (const c of chunks) {
        merged.set(c, offset);
        offset += c.byteLength;
      }
      options.onProgress?.({ loaded, total: loaded, percent: 100 });
      resolve(merged);
    });
  });
}

export async function fetchMegaFileBytesClient(
  nodeId: string,
  megaUrl: string,
  options: MegaFetchOptions = {}
): Promise<Uint8Array> {
  // 1. Try fast backend streaming proxy first (warm RAM cache + server CDN cache + avoids browser CORS stalls)
  const viaProxy = await fetchViaBackendStream(nodeId, megaUrl, options);
  if (viaProxy) {
    return viaProxy;
  }

  if (options.signal?.aborted) {
    throw new DOMException('Descarga cancelada', 'AbortError');
  }

  // 2. Direct browser fallback via megajs — skip re-loading 4,646-file folder whenever megaKey is known!
  let node: any = null;
  const cachedFolder = clientFolderCache.get(megaUrl.trim() || DEFAULT_MEGA_URL);
  if (cachedFolder?.nodesById.has(nodeId)) {
    node = cachedFolder.nodesById.get(nodeId);
  } else if (options.megaKey) {
    const folderHandle = extractMegaFolderHandle(megaUrl);
    if (folderHandle) {
      node = new MegaFile({
        downloadId: [folderHandle, nodeId] as any,
        key: options.megaKey,
      });
    }
  }

  if (!node) {
    const loaded = await ensureFolderLoaded(megaUrl, false);
    node = loaded.nodesById.get(nodeId);
  }

  if (!node) {
    throw new Error('Archivo no encontrado en la carpeta de Mega.nz.');
  }

  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await downloadMegaNodeWithProgress(node, options.size || Number(node.size || 0), options);
    } catch (err: any) {
      if (options.signal?.aborted || err?.name === 'AbortError') throw err;
      if (String(err?.message || '').includes('límite de transferencia')) throw err;
      lastErr = err;
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('No se pudo abrir el archivo desde Mega.nz.');
}

const MIME_BY_EXT: Record<string, string> = {
  pdf: 'application/pdf',
  epub: 'application/epub+zip',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  txt: 'text/plain;charset=utf-8',
};

export async function downloadMegaFileToDisk(item: CatalogItem): Promise<void> {
  // Fast native browser download through backend stream when available
  const streamUrl = buildMegaStreamUrl(item, true);
  try {
    const head = await fetch(streamUrl, { method: 'HEAD' });
    const ct = (head.headers.get('content-type') || '').toLowerCase();
    const isChunked = head.headers.get('x-bsj-chunked') === '1';
    if (head.ok && !ct.includes('text/html') && !isChunked) {
      const a = document.createElement('a');
      a.href = streamUrl;
      a.download = item.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }
  } catch {
    // fallback to client bytes
  }

  const bytes = await fetchMegaFileBytesClient(item.id, item.megaUrl, {
    megaKey: item.megaKey,
    size: item.size,
  });
  const mime = MIME_BY_EXT[item.extension.toLowerCase()] || 'application/octet-stream';
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: mime });
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = item.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 4000);
}
