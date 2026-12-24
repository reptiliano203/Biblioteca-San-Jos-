import crypto from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { File as MegaFile } from 'megajs';
import {
  buildFacets,
  extractAuthor,
  extractPublisher,
  extractYear,
  inferGenre,
  inferTopic,
  isSafeMegaUrl,
  splitCamelCaseAndClean,
  type SharedCatalogFacets,
  type SharedCatalogItem,
} from './catalogClassifier.ts';

export const DEFAULT_MEGA_URL = 'https://mega.nz/folder/dMoARKSI#m-9nknJmsMT-pHoVjzmrSw';
const FOLDER_CACHE_TTL_MS = 1000 * 60 * 30; // 30 minutes
const CDN_URL_CACHE_TTL_MS = 1000 * 60 * 8; // 8 minutes (Mega temporary g URLs stay warm)
const REQUEST_TIMEOUT_MS = 20000;
const MAX_SMALL_FILE_BYTES = 6 * 1024 * 1024; // Cache PDFs <= 6 MB in RAM
const MAX_LRU_BYTES = 24 * 1024 * 1024; // 24 MB total RAM cache for hot files
const IS_VERCEL = process.env.VERCEL === '1';
const MAX_VERCEL_RANGE_BYTES = 2 * 1024 * 1024; // Stay safely under Vercel's 4.5 MB response cap
const MAX_VERCEL_FULL_BYTES = 3.8 * 1024 * 1024;

export const MIME_MAP: Record<string, string> = {
  pdf: 'application/pdf',
  epub: 'application/epub+zip',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  mp4: 'video/mp4',
  webm: 'video/webm',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  txt: 'text/plain; charset=utf-8',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  rar: 'application/vnd.rar',
  zip: 'application/zip',
};

export interface MegaCatalogPayload {
  rootName: string;
  url: string;
  totalFiles: number;
  totalFolders: number;
  fetchedAt: number;
  facets: SharedCatalogFacets;
  items: SharedCatalogItem[];
}

export interface MegaCachedFolder {
  payload: MegaCatalogPayload;
  nodesById: Map<string, any>;
}

interface CachedCdnLink {
  g: string;
  size: number;
  fetchedAt: number;
}

const folderCache = new Map<string, MegaCachedFolder>();
const inFlightFolderLoads = new Map<string, Promise<MegaCachedFolder>>();

const cdnLinkCache = new Map<string, CachedCdnLink>();
const inFlightCdnLinks = new Map<string, Promise<CachedCdnLink>>();

const hotFileCache = new Map<string, Buffer>();
let hotFileBytes = 0;

export function isValidMegaNodeId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{4,48}$/.test(id);
}

export function getMegaCacheStats() {
  let totalIndexedFiles = 0;
  for (const c of folderCache.values()) {
    totalIndexedFiles += c.payload.totalFiles;
  }
  return {
    cachedFolders: folderCache.size,
    inFlightFolders: inFlightFolderLoads.size,
    totalIndexedFiles,
    cachedCdnLinks: cdnLinkCache.size,
    hotFilesCount: hotFileCache.size,
    hotFilesMB: Number((hotFileBytes / (1024 * 1024)).toFixed(2)),
  };
}

function getHotFile(cacheKey: string): Buffer | null {
  const buf = hotFileCache.get(cacheKey);
  if (!buf) return null;
  hotFileCache.delete(cacheKey);
  hotFileCache.set(cacheKey, buf);
  return buf;
}

function setHotFile(cacheKey: string, buf: Buffer): void {
  if (buf.byteLength === 0 || buf.byteLength > MAX_SMALL_FILE_BYTES) return;
  if (hotFileCache.has(cacheKey)) {
    const old = hotFileCache.get(cacheKey)!;
    hotFileBytes -= old.byteLength;
    hotFileCache.delete(cacheKey);
  }
  while (hotFileBytes + buf.byteLength > MAX_LRU_BYTES && hotFileCache.size > 0) {
    const oldestKey = hotFileCache.keys().next().value;
    if (!oldestKey) break;
    const oldBuf = hotFileCache.get(oldestKey)!;
    hotFileBytes -= oldBuf.byteLength;
    hotFileCache.delete(oldestKey);
  }
  hotFileCache.set(cacheKey, buf);
  hotFileBytes += buf.byteLength;
}

export function getMimeTypeForFile(fileName: string): string {
  const dotIdx = fileName.lastIndexOf('.');
  const ext = dotIdx > 0 ? fileName.slice(dotIdx + 1).toLowerCase() : '';
  return MIME_MAP[ext] || 'application/octet-stream';
}

export async function loadMegaCatalog(
  url: string = DEFAULT_MEGA_URL,
  forceRefresh = false
): Promise<MegaCachedFolder> {
  const normalizedUrl = url.trim() || DEFAULT_MEGA_URL;
  if (!isSafeMegaUrl(normalizedUrl)) {
    throw new Error('La URL proporcionada no corresponde a una carpeta válida de Mega.nz.');
  }

  const existing = folderCache.get(normalizedUrl);
  if (!forceRefresh && existing && Date.now() - existing.payload.fetchedAt < FOLDER_CACHE_TTL_MS) {
    return existing;
  }

  if (!forceRefresh && inFlightFolderLoads.has(normalizedUrl)) {
    return inFlightFolderLoads.get(normalizedUrl)!;
  }

  const promise = (async () => {
    const rootFolder = MegaFile.fromURL(normalizedUrl);
    await rootFolder.loadAttributes();

    const items: SharedCatalogItem[] = [];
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
          megaKey = Buffer.from(node.key).toString('base64url');
        } catch {
          megaKey = undefined;
        }
      }

      items.push({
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
      });
    }

    walk(rootFolder, []);

    const payload: MegaCatalogPayload = {
      rootName: rootFolder.name || 'Biblioteca Digital',
      url: normalizedUrl,
      totalFiles: items.length,
      totalFolders,
      fetchedAt: Date.now(),
      facets: buildFacets(items),
      items,
    };

    const cached: MegaCachedFolder = { payload, nodesById };
    folderCache.set(normalizedUrl, cached);
    return cached;
  })();

  inFlightFolderLoads.set(normalizedUrl, promise);
  try {
    return await promise;
  } finally {
    inFlightFolderLoads.delete(normalizedUrl);
  }
}

export class MegaHttpError extends Error {
  status: number;
  retryAfterSeconds?: number;

  constructor(message: string, status: number, retryAfterSeconds?: number) {
    super(message);
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function isAllowedMegaCdnUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host.endsWith('.mega.co.nz') || host.endsWith('.mega.nz') || host.endsWith('.userstorage.mega.co.nz');
  } catch {
    return false;
  }
}

async function resolveMegaCdnLink(
  cacheKey: string,
  node: any,
  forceRefresh = false
): Promise<CachedCdnLink> {
  const existing = cdnLinkCache.get(cacheKey);
  if (!forceRefresh && existing && Date.now() - existing.fetchedAt < CDN_URL_CACHE_TTL_MS) {
    return existing;
  }

  if (!forceRefresh && inFlightCdnLinks.has(cacheKey)) {
    return inFlightCdnLinks.get(cacheKey)!;
  }

  const promise = (async () => {
    const reqPayload: Record<string, any> = { a: 'g', g: 1, ssl: 2 };
    if (node.nodeId) {
      reqPayload.n = node.nodeId;
    } else if (Array.isArray(node.downloadId)) {
      reqPayload._querystring = { n: node.downloadId[0] };
      reqPayload.n = node.downloadId[1];
    } else {
      reqPayload.p = node.downloadId;
    }

    const resp: any = await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new MegaHttpError('Tiempo de espera agotado al consultar Mega.nz.', 504)),
        REQUEST_TIMEOUT_MS
      );
      node.api.request(reqPayload, (err: any, data: any) => {
        clearTimeout(timer);
        if (err) {
          const msg = String(err?.message || err);
          if (msg.includes('-16') || msg.includes('-17') || msg.toLowerCase().includes('bandwidth')) {
            reject(
              new MegaHttpError(
                'Mega alcanzó temporalmente el límite de transferencia. Intenta de nuevo en unos minutos.',
                429
              )
            );
            return;
          }
          reject(new MegaHttpError(msg || 'Error al obtener enlace de descarga de Mega.', 502));
          return;
        }
        resolve(data);
      });
    });

    if (!resp || typeof resp.g !== 'string' || !isAllowedMegaCdnUrl(resp.g)) {
      throw new MegaHttpError(
        'Mega no devolvió una dirección de descarga válida (posible límite temporal).',
        502
      );
    }

    const link: CachedCdnLink = {
      g: resp.g,
      size: Number(resp.s || node.size || 0),
      fetchedAt: Date.now(),
    };
    cdnLinkCache.set(cacheKey, link);
    return link;
  })();

  inFlightCdnLinks.set(cacheKey, promise);
  try {
    return await promise;
  } finally {
    inFlightCdnLinks.delete(cacheKey);
  }
}

function createMegaAesCtrDecipher(key32: Uint8Array, apiStart: number) {
  const aesKey = Buffer.alloc(16);
  for (let i = 0; i < 16; i++) {
    aesKey[i] = key32[i] ^ key32[i + 16];
  }
  const iv = Buffer.alloc(16);
  iv.set(key32.subarray(16, 24), 0);
  const blockIndex = BigInt(Math.floor(apiStart / 16));
  iv.writeBigUInt64BE(blockIndex, 8);
  return crypto.createDecipheriv('aes-128-ctr', aesKey, iv);
}

function createSkipTransform(skipBytes: number): Transform {
  let remaining = skipBytes;
  return new Transform({
    transform(chunk, _encoding, callback) {
      if (remaining <= 0) {
        callback(null, chunk);
        return;
      }
      if (chunk.length <= remaining) {
        remaining -= chunk.length;
        callback();
        return;
      }
      const sliced = chunk.subarray(remaining);
      remaining = 0;
      callback(null, sliced);
    },
  });
}

function parseSingleByteRange(
  rangeHeader: string | undefined,
  totalSize: number
): { start: number; end: number; isPartial: boolean } | 'invalid' {
  if (!rangeHeader || !rangeHeader.startsWith('bytes=') || totalSize <= 0) {
    return { start: 0, end: Math.max(0, totalSize - 1), isPartial: false };
  }

  const spec = rangeHeader.slice('bytes='.length).split(',')[0].trim();
  const match = spec.match(/^(\d*)-(\d*)$/);
  if (!match) return 'invalid';

  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return 'invalid';

  let start: number;
  let end: number;

  if (!rawStart) {
    const suffixLen = parseInt(rawEnd, 10);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) return 'invalid';
    start = Math.max(0, totalSize - suffixLen);
    end = totalSize - 1;
  } else {
    start = parseInt(rawStart, 10);
    end = rawEnd ? parseInt(rawEnd, 10) : totalSize - 1;
  }

  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalSize || start > end) {
    return 'invalid';
  }

  end = Math.min(end, totalSize - 1);
  return { start, end, isPartial: true };
}

export async function streamMegaFile(req: any, res: any, nodeId: string, targetUrl: string, asDownload: boolean) {
  if (!isSafeMegaUrl(targetUrl)) {
    res.status(400).json({ error: 'URL de Mega.nz inválida.' });
    return;
  }
  if (!isValidMegaNodeId(nodeId)) {
    res.status(400).json({ error: 'Identificador de archivo inválido.' });
    return;
  }

  const cached = await loadMegaCatalog(targetUrl, false);
  const node = cached.nodesById.get(nodeId);
  if (!node) {
    res.status(404).json({ error: 'Archivo no encontrado en el índice actual.' });
    return;
  }

  const fileName: string = node.name || 'documento.pdf';
  const contentType = getMimeTypeForFile(fileName);
  const cacheKey = `${targetUrl}::${nodeId}`;
  const isPdf = contentType === 'application/pdf';

  // Common safe headers
  res.setHeader('Content-Type', contentType);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader(
    'Content-Disposition',
    `${asDownload ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(fileName)}`
  );
  res.setHeader('Cache-Control', 'public, max-age=1800');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  // Serve warm RAM buffer instantly for repeat hits (0 ms!)
  const warmBuffer = getHotFile(cacheKey);
  if (warmBuffer) {
    const totalSize = warmBuffer.byteLength;
    const range = parseSingleByteRange(req.headers?.range, totalSize);
    if (range === 'invalid') {
      res.setHeader('Content-Range', `bytes */${totalSize}`);
      res.status(416).end();
      return;
    }
    if (req.method === 'HEAD') {
      res.setHeader('Content-Length', String(totalSize));
      res.status(200).end();
      return;
    }
    const slice = range.isPartial ? warmBuffer.subarray(range.start, range.end + 1) : warmBuffer;
    if (range.isPartial) {
      res.status(206);
      res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${totalSize}`);
    } else {
      res.status(200);
    }
    res.setHeader('Content-Length', String(slice.byteLength));
    res.end(slice);
    return;
  }

  // HEAD request warms the Mega CDN link immediately for instant next GET
  if (req.method === 'HEAD') {
    const link = await resolveMegaCdnLink(cacheKey, node, false);
    const total = link.size || Number(node.size || 0);
    res.setHeader('Content-Length', String(total));
    if (IS_VERCEL && total > MAX_VERCEL_FULL_BYTES) {
      res.setHeader('X-BSJ-Chunked', '1');
    }
    res.status(200).end();
    return;
  }

  if (!node.key || node.key.length !== 32) {
    throw new MegaHttpError('No se encontró la clave de descifrado para este archivo.', 500);
  }

  let link = await resolveMegaCdnLink(cacheKey, node, false);
  const totalSize = link.size || Number(node.size || 0);
  if (totalSize <= 0) {
    res.setHeader('Content-Length', '0');
    res.status(200).end();
    return;
  }

  const parsedRange = parseSingleByteRange(req.headers?.range, totalSize);
  if (parsedRange === 'invalid') {
    res.setHeader('Content-Range', `bytes */${totalSize}`);
    res.status(416).end();
    return;
  }

  // On Vercel serverless, cap Range responses to 2 MB (browsers seamlessly stream subsequent ranges)
  // and signal full oversized downloads to use direct client megajs instead of hitting 4.5 MB limit.
  let range = parsedRange;
  if (IS_VERCEL) {
    if (asDownload && totalSize > MAX_VERCEL_FULL_BYTES) {
      res.setHeader('X-BSJ-Chunked', '1');
      res.status(413).json({
        error: 'Archivo grande: usa descarga directa del navegador.',
        fallbackToClient: true,
      });
      return;
    }
    if (!range.isPartial && totalSize > MAX_VERCEL_FULL_BYTES) {
      // Return first 2 MB as valid 206 so PDF viewers seamlessly keep streaming via Range
      range = {
        start: 0,
        end: Math.min(totalSize - 1, MAX_VERCEL_RANGE_BYTES - 1),
        isPartial: true,
      };
      res.setHeader('X-BSJ-Chunked', '1');
    } else if (range.isPartial && range.end - range.start + 1 > MAX_VERCEL_RANGE_BYTES) {
      range = {
        start: range.start,
        end: Math.min(totalSize - 1, range.start + MAX_VERCEL_RANGE_BYTES - 1),
        isPartial: true,
      };
      res.setHeader('X-BSJ-Chunked', '1');
    }
  }

  const apiStart = range.start - (range.start % 16);
  const skipBytes = range.start - apiStart;
  const expectedLength = range.end - range.start + 1;

  const controller = new AbortController();
  const abortTimer = setTimeout(() => controller.abort(), 120000);
  const onClientClose = () => {
    clearTimeout(abortTimer);
    controller.abort();
  };
  req.on('close', onClientClose);

  const fetchEncryptedRange = async (cdnUrl: string) =>
    fetch(`${cdnUrl}/${apiStart}-${range.end}`, {
      signal: controller.signal,
    });

  let upstream = await fetchEncryptedRange(link.g);

  // If cached CDN URL expired (403/404/410), refresh once automatically
  if (upstream.status === 403 || upstream.status === 404 || upstream.status === 410) {
    link = await resolveMegaCdnLink(cacheKey, node, true);
    upstream = await fetchEncryptedRange(link.g);
  }

  if (upstream.status === 509) {
    const timeLeft = Number(upstream.headers.get('x-mega-time-left') || 0);
    clearTimeout(abortTimer);
    req.off('close', onClientClose);
    throw new MegaHttpError(
      timeLeft > 0
        ? `Límite de transferencia de Mega alcanzado. Intenta de nuevo en ${Math.ceil(timeLeft / 60)} min.`
        : 'Límite temporal de transferencia de Mega alcanzado.',
      429,
      timeLeft || undefined
    );
  }

  if (!upstream.ok || !upstream.body) {
    clearTimeout(abortTimer);
    req.off('close', onClientClose);
    throw new MegaHttpError(`Mega devolvió estado ${upstream.status}.`, 502);
  }

  if (range.isPartial) {
    res.status(206);
    res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${totalSize}`);
  } else {
    res.status(200);
  }
  res.setHeader('Content-Length', String(expectedLength));

  const decipher = createMegaAesCtrDecipher(node.key, apiStart);
  const sourceStream = Readable.fromWeb(upstream.body as any);
  const shouldCacheFull = isPdf && !range.isPartial && totalSize <= MAX_SMALL_FILE_BYTES;
  const collectedChunks: Buffer[] = [];
  let collectedBytes = 0;

  let outStream: NodeJS.ReadableStream = sourceStream.pipe(decipher);
  if (skipBytes > 0) {
    outStream = outStream.pipe(createSkipTransform(skipBytes));
  }

  if (shouldCacheFull) {
    outStream.on('data', (chunk: Buffer) => {
      collectedBytes += chunk.length;
      if (collectedBytes <= MAX_SMALL_FILE_BYTES) {
        collectedChunks.push(chunk);
      }
    });
    outStream.on('end', () => {
      if (collectedBytes === totalSize) {
        setHotFile(cacheKey, Buffer.concat(collectedChunks, collectedBytes));
      }
    });
  }

  const cleanup = () => {
    clearTimeout(abortTimer);
    req.off('close', onClientClose);
  };

  sourceStream.on('error', (err) => {
    cleanup();
    if (!controller.signal.aborted) {
      console.error('Mega CDN stream error:', err);
    }
    if (!res.writableEnded) res.end();
  });

  decipher.on('error', (err: any) => {
    cleanup();
    console.error('Mega decrypt stream error:', err);
    if (!res.writableEnded) res.end();
  });

  outStream.on('end', cleanup);
  outStream.on('close', cleanup);
  outStream.pipe(res);
}
