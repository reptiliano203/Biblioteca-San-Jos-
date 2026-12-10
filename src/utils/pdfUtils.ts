import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDFDocument, StandardFonts, rgb, degrees } from 'pdf-lib';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

import type { CatalogItem } from '../types';
import { fetchMegaFileBytesClient } from './megaClient';

export { pdfjsLib };

export async function fetchMegaPdfBytes(nodeId: string, megaUrl: string): Promise<Uint8Array> {
  return fetchMegaFileBytesClient(nodeId, megaUrl);
}

export async function fetchCatalogItemPdfBytes(item: CatalogItem): Promise<Uint8Array> {
  if (item.source === 'drive') {
    const params = new URLSearchParams({
      id: item.id,
      name: item.name,
    });
    const res = await fetch(`/api/drive/file?${params.toString()}`);
    if (!res.ok) {
      const errData = await res.json().catch(() => null);
      throw new Error(
        errData?.error || 'No se pudo descargar el PDF desde Google Drive (puede exceder el límite de transferencia).'
      );
    }
    const buf = await res.arrayBuffer();
    return new Uint8Array(buf);
  }
  return fetchMegaFileBytesClient(item.id, item.megaUrl);
}

export async function extractPdfTextFromBytes(
  bytes: Uint8Array,
  maxPages = 12
): Promise<{ text: string; numPages: number; pagesExtracted: number }> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const loadingTask = pdfjsLib.getDocument({ data: copy });
  const pdf = await loadingTask.promise;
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
        color: rgb(0.12, 0.23, 0.54),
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
        color: rgb(0.35, 0.35, 0.35),
      });
    }
  });

  return doc.save();
}
