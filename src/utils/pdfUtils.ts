import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDFDocument, StandardFonts, rgb, degrees } from 'pdf-lib';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

import type { CatalogItem } from '../types';
import {
  fetchMegaFileBytesClient,
  type DownloadProgress,
  type MegaFetchOptions,
} from './megaClient';

export { pdfjsLib };
export type { DownloadProgress };

export const PDFJS_BASE_OPTIONS = {
  standardFontDataUrl: '/pdfjs/standard_fonts/',
  useSystemFonts: false,
  isEvalSupported: false,
  verbosity: pdfjsLib.VerbosityLevel.ERRORS,
};

// In-memory LRU cache to share downloaded PDF bytes across Preview, Citations, and PDF Tools
const MAX_CACHED_BYTES = 48 * 1024 * 1024; // 48 MB budget
const pdfBytesCache = new Map<string, Uint8Array>();
const inFlightPdfDownloads = new Map<string, Promise<Uint8Array>>();
let cachedTotalBytes = 0;

function getCacheKey(item: Pick<CatalogItem, 'id' | 'source' | 'megaUrl'>): string {
  return `${item.source || 'mega'}:${item.id}`;
}

function storePdfBytesInMemory(key: string, bytes: Uint8Array) {
  if (bytes.byteLength > 24 * 1024 * 1024) return; // Skip oversized files
  if (pdfBytesCache.has(key)) {
    const old = pdfBytesCache.get(key)!;
    cachedTotalBytes -= old.byteLength;
    pdfBytesCache.delete(key);
  }
  while (cachedTotalBytes + bytes.byteLength > MAX_CACHED_BYTES && pdfBytesCache.size > 0) {
    const oldestKey = pdfBytesCache.keys().next().value;
    if (!oldestKey) break;
    const oldBytes = pdfBytesCache.get(oldestKey)!;
    cachedTotalBytes -= oldBytes.byteLength;
    pdfBytesCache.delete(oldestKey);
  }
  pdfBytesCache.set(key, bytes);
  cachedTotalBytes += bytes.byteLength;
}

export function getCachedPdfBytesForItem(
  item: Pick<CatalogItem, 'id' | 'source' | 'megaUrl'>
): Uint8Array | null {
  const key = getCacheKey(item);
  const hit = pdfBytesCache.get(key);
  if (!hit) return null;
  pdfBytesCache.delete(key);
  pdfBytesCache.set(key, hit);
  return hit;
}

export function cachePdfBytesForItem(item: CatalogItem, bytes: Uint8Array) {
  storePdfBytesInMemory(getCacheKey(item), bytes);
}

export async function fetchMegaPdfBytes(
  nodeId: string,
  megaUrl: string,
  options: MegaFetchOptions = {}
): Promise<Uint8Array> {
  const key = `mega:${nodeId}`;
  const hit = pdfBytesCache.get(key);
  if (hit) {
    pdfBytesCache.delete(key);
    pdfBytesCache.set(key, hit);
    options.onProgress?.({ loaded: hit.byteLength, total: hit.byteLength, percent: 100 });
    return hit;
  }

  // Deduplicate simultaneous downloads only when caller isn't providing a cancel signal
  if (!options.signal && inFlightPdfDownloads.has(key)) {
    return inFlightPdfDownloads.get(key)!;
  }

  const promise = fetchMegaFileBytesClient(nodeId, megaUrl, options).then((bytes) => {
    storePdfBytesInMemory(key, bytes);
    return bytes;
  });

  if (!options.signal) {
    inFlightPdfDownloads.set(key, promise);
    promise.finally(() => inFlightPdfDownloads.delete(key)).catch(() => {});
  }

  return promise;
}

export async function fetchCatalogItemPdfBytes(
  item: CatalogItem,
  options: { signal?: AbortSignal; onProgress?: (progress: DownloadProgress) => void } = {}
): Promise<Uint8Array> {
  const key = getCacheKey(item);
  const hit = pdfBytesCache.get(key);
  if (hit) {
    pdfBytesCache.delete(key);
    pdfBytesCache.set(key, hit);
    options.onProgress?.({ loaded: hit.byteLength, total: hit.byteLength, percent: 100 });
    return hit;
  }

  if (!options.signal && inFlightPdfDownloads.has(key)) {
    return inFlightPdfDownloads.get(key)!;
  }

  const promise = (async () => {
    let bytes: Uint8Array;
    if (item.source === 'drive') {
      const params = new URLSearchParams({
        id: item.id,
        name: item.name,
      });
      const res = await fetch(`/api/drive/file?${params.toString()}`, {
        signal: options.signal,
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(
          errData?.error || 'No se pudo descargar el PDF desde Google Drive (puede exceder el límite de transferencia).'
        );
      }
      const buf = await res.arrayBuffer();
      bytes = new Uint8Array(buf);
      options.onProgress?.({ loaded: bytes.byteLength, total: bytes.byteLength, percent: 100 });
    } else {
      bytes = await fetchMegaFileBytesClient(item.id, item.megaUrl, {
        megaKey: item.megaKey,
        size: item.size,
        signal: options.signal,
        onProgress: options.onProgress,
      });
    }

    storePdfBytesInMemory(key, bytes);
    return bytes;
  })();

  if (!options.signal) {
    inFlightPdfDownloads.set(key, promise);
    promise.finally(() => inFlightPdfDownloads.delete(key)).catch(() => {});
  }

  return promise;
}

export async function destroyPdfProxy(
  doc: pdfjsLib.PDFDocumentProxy | null | undefined,
  loadingTask?: pdfjsLib.PDFDocumentLoadingTask | null
): Promise<void> {
  try {
    if (loadingTask) {
      await loadingTask.destroy();
    } else if (doc && typeof (doc as any).destroy === 'function') {
      await (doc as any).destroy();
    } else if (doc && typeof doc.cleanup === 'function') {
      await doc.cleanup();
    }
  } catch {
    // ignore cleanup errors on already-disposed documents
  }
}

export async function extractPdfTextFromBytes(
  bytes: Uint8Array,
  maxPages = 12
): Promise<{ text: string; numPages: number; pagesExtracted: number }> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const loadingTask = pdfjsLib.getDocument({ ...PDFJS_BASE_OPTIONS, data: copy });
  const pdf = await loadingTask.promise;
  try {
    const numPages = pdf.numPages;
    const limit = Math.min(numPages, maxPages);
    const chunks: string[] = [];

    for (let p = 1; p <= limit; p++) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      const strings = content.items
        .map((item: any) => ('str' in item ? item.str : ''))
        .filter(Boolean);
      const pageText = strings.join(' ').replace(/\s+/g, ' ').trim();
      if (pageText) {
        chunks.push(`--- Página ${p} ---\n${pageText}`);
      }
    }

    return {
      text: chunks.join('\n\n'),
      numPages,
      pagesExtracted: limit,
    };
  } finally {
    await destroyPdfProxy(pdf, loadingTask);
  }
}

export async function renderPdfPageToDataUrl(
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  scale = 0.45
): Promise<string> {
  const page = await pdfDoc.getPage(pageNumber);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No se pudo inicializar el lienzo 2D.');
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  await page.render({ canvasContext: ctx, viewport, canvas }).promise;
  return canvas.toDataURL('image/png');
}

export async function mergePdfBuffers(buffers: Uint8Array[]): Promise<Uint8Array> {
  const merged = await PDFDocument.create();
  for (const buf of buffers) {
    const doc = await PDFDocument.load(buf, { ignoreEncryption: true });
    const indices = doc.getPageIndices();
    const copied = await merged.copyPages(doc, indices);
    for (const page of copied) {
      merged.addPage(page);
    }
  }
  return merged.save();
}

export function parsePageRange(rangeInput: string, maxPages: number): number[] {
  const result: number[] = [];
  const seen = new Set<number>();
  const parts = rangeInput
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  for (const part of parts) {
    if (part.includes('-')) {
      const [aRaw, bRaw] = part.split('-').map((n) => parseInt(n.trim(), 10));
      if (!Number.isFinite(aRaw) || !Number.isFinite(bRaw)) continue;
      const start = Math.max(1, Math.min(aRaw, bRaw));
      const end = Math.min(maxPages, Math.max(aRaw, bRaw));
      for (let p = start; p <= end; p++) {
        if (!seen.has(p)) {
          seen.add(p);
          result.push(p);
        }
      }
    } else {
      const p = parseInt(part, 10);
      if (Number.isFinite(p) && p >= 1 && p <= maxPages && !seen.has(p)) {
        seen.add(p);
        result.push(p);
      }
    }
  }
  return result;
}

export async function extractPagesFromPdf(
  sourceBytes: Uint8Array,
  oneBasedPages: number[]
): Promise<Uint8Array> {
  const src = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
  const out = await PDFDocument.create();
  const zeroBased = oneBasedPages
    .map((p) => p - 1)
    .filter((i) => i >= 0 && i < src.getPageCount());
  const copied = await out.copyPages(src, zeroBased);
  for (const page of copied) {
    out.addPage(page);
  }
  return out.save();
}

export interface PageEditSpec {
  originalIndex: number; // 0-based
  rotationDelta: number; // 0, 90, 180, 270
}

export async function rebuildPdfWithEdits(
  sourceBytes: Uint8Array,
  specs: PageEditSpec[]
): Promise<Uint8Array> {
  const src = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
  const out = await PDFDocument.create();
  const indices = specs.map((s) => s.originalIndex);
  const copied = await out.copyPages(src, indices);
  copied.forEach((page, i) => {
    const delta = specs[i]?.rotationDelta || 0;
    if (delta !== 0) {
      const current = page.getRotation().angle;
      page.setRotation(degrees((current + delta) % 360));
    }
    out.addPage(page);
  });
  return out.save();
}

export async function stampPdfWithNumbersAndWatermark(
  sourceBytes: Uint8Array,
  options: {
    addPageNumbers: boolean;
    watermarkText: string;
    watermarkOpacity: number;
  }
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const pages = doc.getPages();
  const total = pages.length;

  pages.forEach((page, idx) => {
    const { width, height } = page.getSize();

    if (options.watermarkText.trim()) {
      const txt = options.watermarkText.trim();
      const fontSize = Math.max(22, Math.min(48, width / 14));
      page.drawText(txt, {
        x: width * 0.16,
        y: height * 0.45,
        size: fontSize,
        font: fontBold,
        color: rgb(0.32, 0.16, 0.08),
        opacity: Math.max(0.05, Math.min(0.45, options.watermarkOpacity)),
        rotate: degrees(32),
      });
    }

    if (options.addPageNumbers) {
      const label = `Página ${idx + 1} de ${total}`;
      const labelWidth = font.widthOfTextAtSize(label, 9);
      page.drawText(label, {
        x: (width - labelWidth) / 2,
        y: 22,
        size: 9,
        font,
        color: rgb(0.35, 0.3, 0.25),
      });
    }
  });

  return doc.save();
}
