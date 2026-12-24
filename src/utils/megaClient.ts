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

interface CachedClientFolder {
  payload: CatalogResponse;
  nodesById: Map<string, any>;
}

const clientFolderCache = new Map<string, CachedClientFolder>();
const clientInFlight = new Map<string, Promise<CachedClientFolder>>();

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

export async function fetchMegaFileBytesClient(
  nodeId: string,
  megaUrl: string
): Promise<Uint8Array> {
  const cached = await ensureFolderLoaded(megaUrl, false);
  const node = cached.nodesById.get(nodeId);
  if (!node) {
    throw new Error('Archivo no encontrado en la carpeta de Mega.nz.');
  }

  const buffer = await node.downloadBuffer({ forceHttps: true });
  return new Uint8Array(buffer);
}

const MIME_BY_EXT: Record<string, string> = {
  pdf: 'application/pdf',
  epub: 'application/epub+zip',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  txt: 'text/plain;charset=utf-8',
};

export async function downloadMegaFileToDisk(item: CatalogItem): Promise<void> {
  const bytes = await fetchMegaFileBytesClient(item.id, item.megaUrl);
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
