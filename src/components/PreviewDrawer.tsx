import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Download,
  Quote,
  Wrench,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  FileText,
  Loader2,
  FolderOpen,
  ExternalLink,
  Copy,
  Check,
} from 'lucide-react';
import type { CatalogItem } from '../types';
import { formatBytes } from '../utils/citationUtils';
import { downloadMegaFileToDisk, fetchMegaFileBytesClient } from '../utils/megaClient';
import {
  fetchMegaPdfBytes,
  pdfjsLib,
} from '../utils/pdfUtils';

interface PreviewDrawerProps {
  item: CatalogItem | null;
  onClose: () => void;
  onOpenCite: (item: CatalogItem) => void;
  onSendToPdfTools: (item: CatalogItem, bytes?: Uint8Array) => void;
}

export const PreviewDrawer: React.FC<PreviewDrawerProps> = ({
  item,
  onClose,
  onOpenCite,
  onSendToPdfTools,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [scale, setScale] = useState(1.15);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [mediaObjectUrl, setMediaObjectUrl] = useState('');
  const [error, setError] = useState('');
  const [viewMode, setViewMode] = useState<'canvas' | 'text'>('canvas');
  const [pageText, setPageText] = useState('');
  const [copiedText, setCopiedText] = useState(false);

  const ext = item?.extension.toLowerCase() || '';
  const isDrive = item?.source === 'drive';
  const isPdf = ext === 'pdf';
  const isAudio = ['mp3', 'wav', 'ogg'].includes(ext);
  const isImage = ['jpg', 'jpeg', 'png', 'webp'].includes(ext);

  useEffect(() => {
    if (!item) return;
    setPdfBytes(null);
    setPdfDoc(null);
    setNumPages(0);
    setCurrentPage(1);
    setPageText('');
    setError('');
    setViewMode('canvas');
    setMediaObjectUrl('');

    if (item.source === 'drive') return;
    if (!isPdf && !isAudio && !isImage) return;

    let cancelled = false;
    let createdBlobUrl = '';

    (async () => {
      setLoading(true);
      try {
        if (isPdf) {
          const bytes = await fetchMegaPdfBytes(item.id, item.megaUrl);
          if (cancelled) return;
          setPdfBytes(bytes);

          const copy = new Uint8Array(bytes.byteLength);
          copy.set(bytes);
          const doc = await pdfjsLib.getDocument({ data: copy }).promise;
          if (cancelled) return;
          setPdfDoc(doc);
          setNumPages(doc.numPages);
        } else if (isAudio || isImage) {
          const bytes = await fetchMegaFileBytesClient(item.id, item.megaUrl);
          if (cancelled) return;
          const copy = new Uint8Array(bytes.byteLength);
          copy.set(bytes);
          const mime = isAudio ? 'audio/mpeg' : ext === 'png' ? 'image/png' : 'image/jpeg';
          createdBlobUrl = URL.createObjectURL(new Blob([copy.buffer], { type: mime }));
          setMediaObjectUrl(createdBlobUrl);
        }
      } catch (err: any) {
        if (!cancelled) {
          setError(err?.message || 'No se pudo cargar la previsualización del archivo.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      if (createdBlobUrl) {
        URL.revokeObjectURL(createdBlobUrl);
      }
    };
  }, [item, isPdf, isAudio, isImage, ext]);

  useEffect(() => {
    if (!pdfDoc || !isPdf) return;
    let cancelled = false;
    let renderTask: any = null;

    (async () => {
      try {
        const page = await pdfDoc.getPage(currentPage);
        if (cancelled) return;

        // Extract text for current page
        const content = await page.getTextContent();
        if (!cancelled) {
          const textStr = content.items
            .map((it: any) => ('str' in it ? it.str : ''))
            .filter(Boolean)
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
          setPageText(textStr || '(Esta página no contiene capa de texto seleccionable; puede ser un escaneo de imagen.)');
        }

        if (viewMode === 'canvas' && canvasRef.current) {
          const viewport = page.getViewport({ scale });
          const canvas = canvasRef.current;
          const ctx = canvas.getContext('2d');
          if (!ctx) return;

          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          canvas.width = Math.floor(viewport.width * dpr);
          canvas.height = Math.floor(viewport.height * dpr);
          canvas.style.width = `${Math.floor(viewport.width)}px`;
          canvas.style.height = `${Math.floor(viewport.height)}px`;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

          renderTask = page.render({ canvasContext: ctx, viewport, canvas });
          await renderTask.promise;
        }
      } catch (err: any) {
        if (!cancelled && err?.name !== 'RenderingCancelledException') {
          console.error('Render page error:', err);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (renderTask && typeof renderTask.cancel === 'function') {
        renderTask.cancel();
      }
    };
  }, [pdfDoc, currentPage, scale, viewMode, isPdf]);

  if (!item) return null;

  const handleCopyText = async () => {
    await navigator.clipboard.writeText(pageText);
    setCopiedText(true);
    setTimeout(() => setCopiedText(false), 1600);
  };

  const handleDirectDownload = async () => {
    if (isDrive) {
      const dlUrl = `https://drive.google.com/uc?export=download&id=${encodeURIComponent(item.id)}`;
      const a = document.createElement('a');
      a.href = dlUrl;
      a.target = '_blank';
      a.rel = 'noreferrer';
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }
    setDownloading(true);
    try {
      await downloadMegaFileToDisk(item);
    } catch (err: any) {
      setError(err?.message || 'No se pudo descargar el archivo desde Mega.nz.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Previsualización de documento"
    >
      <div className="flex h-full w-full max-w-5xl flex-col border-l border-stone-200 bg-[#FCFCFB] shadow-2xl">
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-stone-200 bg-white px-6 py-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-xs text-stone-500">
              <span>{item.topic}</span>
              <span aria-hidden="true">·</span>
              <span>{item.genre}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {item.extension.toUpperCase()} · {formatBytes(item.size)}
              </span>
            </div>
            <h2 className="mt-1 truncate text-xl font-semibold text-stone-900">
              {item.cleanTitle}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenCite(item)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-stone-200 bg-white px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
            >
              <Quote className="h-3.5 w-3.5" />
              Citar
            </button>
            {isPdf && (
              <button
                type="button"
                onClick={() => onSendToPdfTools(item, pdfBytes || undefined)}
                className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-stone-200 bg-white px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
              >
                <Wrench className="h-3.5 w-3.5" />
                Herramientas PDF
              </button>
            )}
            <button
              type="button"
              disabled={downloading}
              onClick={handleDirectDownload}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-[#1E3A8A] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#172D6B] disabled:opacity-60"
            >
              {downloading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              {downloading ? 'Descargando...' : 'Descargar'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex h-9 w-9 items-center justify-center rounded-md text-stone-500 hover:bg-stone-100 hover:text-stone-900"
              aria-label="Cerrar previsualización"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Sub-toolbar for PDF controls (Mega local canvas) */}
        {!isDrive && isPdf && !loading && !error && pdfDoc && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 bg-stone-50 px-6 py-2.5">
            <div className="flex items-center gap-1 rounded-md bg-stone-200/70 p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('canvas')}
                className={`whitespace-nowrap shrink-0 rounded px-3 py-1 text-xs font-medium transition-colors ${
                  viewMode === 'canvas' ? 'bg-white text-stone-900 shadow-xs' : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                Vista de página
              </button>
              <button
                type="button"
                onClick={() => setViewMode('text')}
                className={`whitespace-nowrap shrink-0 rounded px-3 py-1 text-xs font-medium transition-colors ${
                  viewMode === 'text' ? 'bg-white text-stone-900 shadow-xs' : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                Texto de la página
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="flex h-8 w-8 items-center justify-center rounded border border-stone-200 bg-white text-stone-700 hover:bg-stone-100 disabled:opacity-40"
                aria-label="Página anterior"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <div className="flex items-center gap-1.5 text-xs text-stone-700">
                <span>Pág.</span>
                <input
                  type="number"
                  min={1}
                  max={numPages}
                  value={currentPage}
                  onChange={(e) => {
                    const val = parseInt(e.target.value, 10);
                    if (val >= 1 && val <= numPages) setCurrentPage(val);
                  }}
                  className="w-14 rounded border border-stone-300 bg-white px-2 py-1 text-center font-mono text-xs tabular-nums"
                />
                <span className="font-mono tabular-nums text-stone-500">/ {numPages}</span>
              </div>
              <button
                type="button"
                disabled={currentPage >= numPages}
                onClick={() => setCurrentPage((p) => Math.min(numPages, p + 1))}
                className="flex h-8 w-8 items-center justify-center rounded border border-stone-200 bg-white text-stone-700 hover:bg-stone-100 disabled:opacity-40"
                aria-label="Página siguiente"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setScale((s) => Math.max(0.6, Number((s - 0.15).toFixed(2))))}
                className="flex h-8 w-8 items-center justify-center rounded border border-stone-200 bg-white text-stone-700 hover:bg-stone-100"
                aria-label="Reducir zoom"
              >
                <ZoomOut className="h-4 w-4" />
              </button>
              <span className="w-12 text-center font-mono text-xs tabular-nums text-stone-600">
                {Math.round(scale * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setScale((s) => Math.min(2.4, Number((s + 0.15).toFixed(2))))}
                className="flex h-8 w-8 items-center justify-center rounded border border-stone-200 bg-white text-stone-700 hover:bg-stone-100"
                aria-label="Aumentar zoom"
              >
                <ZoomIn className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {/* Main Viewport */}
        <div className="flex-1 overflow-auto bg-[#F3F2EE] p-6">
          {isDrive ? (
            <div className="h-full min-h-[520px] w-full overflow-hidden rounded-lg border border-stone-300 bg-white shadow-xs">
              <iframe
                title={`Previsualización de ${item.cleanTitle}`}
                src={`https://drive.google.com/file/d/${encodeURIComponent(item.id)}/preview`}
                className="h-full w-full border-0"
                allow="autoplay"
              />
            </div>
          ) : isPdf ? (
            loading ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 text-stone-600">
                <Loader2 className="h-7 w-7 animate-spin text-[#1E3A8A]" />
                <p className="text-sm font-medium">Descifrando y cargando documento desde Mega.nz...</p>
                <p className="font-mono text-xs tabular-nums text-stone-500">{formatBytes(item.size)}</p>
              </div>
            ) : error ? (
              <div className="mx-auto max-w-lg rounded-lg border border-red-200 bg-white p-6 text-center">
                <p className="text-sm font-medium text-red-700">{error}</p>
                <button
                  type="button"
                  disabled={downloading}
                  onClick={handleDirectDownload}
                  className="mt-4 inline-flex items-center gap-2 rounded-md bg-[#1E3A8A] px-4 py-2 text-xs font-medium text-white disabled:opacity-60"
                >
                  <Download className="h-4 w-4" />
                  Intentar descarga directa
                </button>
              </div>
            ) : viewMode === 'canvas' ? (
              <div className="flex justify-center">
                <canvas
                  ref={canvasRef}
                  className="rounded border border-stone-300 bg-white shadow-sm"
                />
              </div>
            ) : (
              <div className="mx-auto max-w-3xl rounded-lg border border-stone-200 bg-white p-6">
                <div className="flex items-center justify-between border-b border-stone-100 pb-3">
                  <span className="font-mono text-xs tabular-nums text-stone-500">
                    Texto extraído · Página {currentPage} de {numPages}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyText}
                    className="inline-flex items-center gap-1.5 rounded border border-stone-200 px-3 py-1 text-xs font-medium text-stone-700 hover:bg-stone-50"
                  >
                    {copiedText ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedText ? 'Copiado' : 'Copiar texto'}
                  </button>
                </div>
                <p className="mt-4 whitespace-pre-wrap text-sm leading-relaxed text-stone-800">
                  {pageText}
                </p>
              </div>
            )
          ) : isAudio ? (
            <div className="mx-auto mt-10 max-w-xl rounded-lg border border-stone-200 bg-white p-8">
              <p className="text-xs font-medium text-stone-500">Reproductor de audio del archivo</p>
              <h3 className="mt-1 text-lg font-semibold text-stone-900">{item.cleanTitle}</h3>
              {loading ? (
                <div className="mt-5 flex items-center gap-2 text-xs text-stone-500">
                  <Loader2 className="h-4 w-4 animate-spin text-[#1E3A8A]" />
                  Descargando audio desde Mega.nz...
                </div>
              ) : error ? (
                <p className="mt-4 text-xs text-red-600">{error}</p>
              ) : (
                <audio controls className="mt-5 w-full" src={mediaObjectUrl} />
              )}
            </div>
          ) : isImage ? (
            <div className="flex justify-center">
              {loading ? (
                <div className="flex items-center gap-2 py-12 text-xs text-stone-500">
                  <Loader2 className="h-4 w-4 animate-spin text-[#1E3A8A]" />
                  Cargando imagen desde Mega.nz...
                </div>
              ) : error ? (
                <p className="text-xs text-red-600">{error}</p>
              ) : (
                <img
                  src={mediaObjectUrl}
                  alt={item.cleanTitle}
                  referrerPolicy="no-referrer"
                  className="max-h-[75vh] rounded border border-stone-200 bg-white object-contain shadow-sm"
                />
              )}
            </div>
          ) : (
            <div className="mx-auto mt-8 max-w-xl rounded-lg border border-stone-200 bg-white p-8">
              <div className="flex items-center gap-3 text-stone-700">
                <FileText className="h-6 w-6 text-[#1E3A8A]" />
                <div>
                  <h3 className="text-base font-semibold text-stone-900">
                    Ficha del archivo ({item.extension.toUpperCase()})
                  </h3>
                  <p className="text-xs text-stone-500">
                    La vista de páginas interactiva está optimizada para PDF, audio e imágenes.
                  </p>
                </div>
              </div>

              <dl className="mt-6 divide-y divide-stone-100 border-t border-stone-100 text-sm">
                <div className="flex justify-between gap-4 py-3">
                  <dt className="text-stone-500">Nombre original</dt>
                  <dd className="text-right font-mono text-xs text-stone-800">{item.name}</dd>
                </div>
                <div className="flex justify-between gap-4 py-3">
                  <dt className="text-stone-500">Ubicación</dt>
                  <dd className="text-right text-stone-800">{item.folderPath.join(' / ') || item.faculty}</dd>
                </div>
                <div className="flex justify-between gap-4 py-3">
                  <dt className="text-stone-500">Tamaño</dt>
                  <dd className="font-mono tabular-nums text-stone-800">{formatBytes(item.size)}</dd>
                </div>
                {item.publisher && (
                  <div className="flex justify-between gap-4 py-3">
                    <dt className="text-stone-500">Editorial</dt>
                    <dd className="text-stone-800">{item.publisher}</dd>
                  </div>
                )}
              </dl>

              <div className="mt-6 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={downloading}
                  onClick={handleDirectDownload}
                  className="inline-flex items-center gap-2 rounded-md bg-[#1E3A8A] px-4 py-2 text-xs font-medium text-white hover:bg-[#172D6B] disabled:opacity-60"
                >
                  {downloading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                  {downloading ? 'Descargando...' : `Descargar ${item.extension.toUpperCase()}`}
                </button>
                <button
                  type="button"
                  onClick={() => onOpenCite(item)}
                  className="inline-flex items-center gap-2 rounded-md border border-stone-200 px-4 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
                >
                  <Quote className="h-4 w-4 text-[#1E3A8A]" />
                  Citar documento
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer path bar */}
        <div className="flex items-center justify-between gap-4 border-t border-stone-200 bg-white px-6 py-2.5 text-xs text-stone-500">
          <div className="flex min-w-0 items-center gap-2">
            <FolderOpen className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{item.folderPath.join(' / ') || item.faculty}</span>
          </div>
          <a
            href={item.driveUrl || item.megaUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 text-[#1E3A8A] hover:underline"
          >
            {isDrive ? 'Abrir en Drive' : 'Carpeta Mega'}
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>
    </div>
  );
};
