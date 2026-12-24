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
  Maximize2,
  RotateCcw,
} from 'lucide-react';
import type { CatalogItem } from '../types';
import { formatBytes } from '../utils/citationUtils';
import {
  buildMegaStreamUrl,
  downloadMegaFileToDisk,
  fetchMegaFileBytesClient,
  type DownloadProgress,
} from '../utils/megaClient';
import {
  destroyPdfProxy,
  fetchMegaPdfBytes,
  getCachedPdfBytesForItem,
  pdfjsLib,
} from '../utils/pdfUtils';

interface PreviewDrawerProps {
  item: CatalogItem | null;
  onClose: () => void;
  onOpenCite: (item: CatalogItem) => void;
  onSendToPdfTools: (item: CatalogItem, bytes?: Uint8Array) => void;
}

type PdfViewMode = 'native' | 'canvas' | 'text';

const PDF_MODE_KEY = 'bsj_pdf_view_mode_v1';

export const PreviewDrawer: React.FC<PreviewDrawerProps> = ({
  item,
  onClose,
  onOpenCite,
  onSendToPdfTools,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [pdfBlobUrl, setPdfBlobUrl] = useState('');
  const [streamPdfUrl, setStreamPdfUrl] = useState('');
  const [iframeReady, setIframeReady] = useState(false);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [scale, setScale] = useState(1.2);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<DownloadProgress | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [mediaObjectUrl, setMediaObjectUrl] = useState('');
  const [error, setError] = useState('');
  const [retryToken, setRetryToken] = useState(0);
  const [viewMode, setViewMode] = useState<PdfViewMode>(() => {
    try {
      const saved = localStorage.getItem(PDF_MODE_KEY);
      if (saved === 'canvas' || saved === 'native' || saved === 'text') return saved;
    } catch {
      // ignore storage errors
    }
    return 'native';
  });
  const [pageText, setPageText] = useState('');
  const [copiedText, setCopiedText] = useState(false);

  const ext = item?.extension.toLowerCase() || '';
  const isDrive = item?.source === 'drive';
  const isPdf = ext === 'pdf';
  const isAudio = ['mp3', 'wav', 'ogg', 'm4a'].includes(ext);
  const isImage = ['jpg', 'jpeg', 'png', 'webp'].includes(ext);

  useEffect(() => {
    try {
      localStorage.setItem(PDF_MODE_KEY, viewMode);
    } catch {
      // ignore
    }
  }, [viewMode]);

  useEffect(() => {
    if (!item) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      if (!isDrive && isPdf && viewMode !== 'native' && numPages > 0) {
        const target = e.target as HTMLElement | null;
        if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
        if (e.key === 'ArrowLeft') setCurrentPage((p) => Math.max(1, p - 1));
        if (e.key === 'ArrowRight') setCurrentPage((p) => Math.min(numPages, p + 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [item, onClose, isDrive, isPdf, viewMode, numPages]);

  // Reset per item
  useEffect(() => {
    setPdfBytes(null);
    setPdfBlobUrl('');
    setStreamPdfUrl('');
    setIframeReady(false);
    setPdfDoc(null);
    setNumPages(0);
    setCurrentPage(1);
    setPageText('');
    setError('');
    setProgress(null);
    setMediaObjectUrl('');
  }, [item, retryToken]);

  // Fast Progressive Streaming for Mega PDFs in 'native' mode (opens Page 1 via HTTP 206 without downloading full book!)
  useEffect(() => {
    if (!item || isDrive) return;
    if (!isPdf && !isAudio && !isImage) return;

    const abortController = new AbortController();
    let cancelled = false;
    let createdBlobUrl = '';

    (async () => {
      // Instant RAM cache hit for PDFs
      if (isPdf) {
        const cached = getCachedPdfBytesForItem(item);
        if (cached) {
          setPdfBytes(cached);
          const blob = new Blob([cached.slice()], { type: 'application/pdf' });
          createdBlobUrl = URL.createObjectURL(blob);
          setPdfBlobUrl(createdBlobUrl);
          setLoading(false);
          return;
        }
      }

      // When user wants native PDF view (or audio/image), prefer instant HTTP 206 Range streaming!
      if ((isPdf && viewMode === 'native') || isAudio || isImage) {
        setLoading(true);
        setError('');
        const streamUrl = buildMegaStreamUrl(item);

        try {
          const headRes = await fetch(streamUrl, {
            method: 'HEAD',
            signal: abortController.signal,
          });
          if (cancelled) return;

          const ct = (headRes.headers.get('content-type') || '').toLowerCase();
          if (headRes.ok && !ct.includes('text/html')) {
            if (isPdf) {
              setStreamPdfUrl(`${streamUrl}#view=FitH&toolbar=1`);
              setIframeReady(false);
            } else {
              setMediaObjectUrl(streamUrl);
            }
            setLoading(false);
            return;
          }
          if (headRes.status === 429) {
            throw new Error(
              'Mega alcanzó temporalmente el límite de transferencia. Intenta en unos minutos.'
            );
          }
        } catch (err: any) {
          if (cancelled || err?.name === 'AbortError') return;
          if (String(err?.message || '').includes('límite de transferencia')) {
            setError(err.message);
            setLoading(false);
            return;
          }
          // Fall through to direct client megajs download
        }
      }

      // Fallback (e.g. static hosting without /api/mega/stream) or canvas/text mode needing full PDF bytes
      if (isPdf && (pdfBytes || streamPdfUrl) && viewMode === 'native') {
        return;
      }

      setLoading(true);
      setError('');
      setProgress({ loaded: 0, total: item.size || 0, percent: 0 });
      try {
        if (isPdf) {
          const bytes = await fetchMegaPdfBytes(item.id, item.megaUrl, {
            megaKey: item.megaKey,
            size: item.size,
            signal: abortController.signal,
            onProgress: (p) => {
              if (!cancelled) setProgress(p);
            },
          });
          if (cancelled) return;
          setPdfBytes(bytes);

          const blob = new Blob([bytes.slice()], { type: 'application/pdf' });
          createdBlobUrl = URL.createObjectURL(blob);
          setPdfBlobUrl(createdBlobUrl);
        } else if (isAudio || isImage) {
          const bytes = await fetchMegaFileBytesClient(item.id, item.megaUrl, {
            megaKey: item.megaKey,
            size: item.size,
            signal: abortController.signal,
            onProgress: (p) => {
              if (!cancelled) setProgress(p);
            },
          });
          if (cancelled) return;
          const mime = isAudio
            ? ext === 'wav'
              ? 'audio/wav'
              : ext === 'ogg'
                ? 'audio/ogg'
                : ext === 'm4a'
                  ? 'audio/mp4'
                  : 'audio/mpeg'
            : ext === 'png'
              ? 'image/png'
              : ext === 'webp'
                ? 'image/webp'
                : 'image/jpeg';
          createdBlobUrl = URL.createObjectURL(new Blob([bytes.slice()], { type: mime }));
          setMediaObjectUrl(createdBlobUrl);
        }
      } catch (err: any) {
        if (!cancelled && err?.name !== 'AbortError') {
          setError(err?.message || 'No se pudo cargar la vista previa.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      abortController.abort();
      if (createdBlobUrl) {
        URL.revokeObjectURL(createdBlobUrl);
      }
    };
  }, [item, isDrive, isPdf, isAudio, isImage, ext, retryToken]);

  // Lazily fetch PDF bytes if user switches from streaming native mode to 'canvas' or 'text'
  useEffect(() => {
    if (!item || isDrive || !isPdf || viewMode === 'native' || pdfBytes) return;
    const abortController = new AbortController();
    let cancelled = false;

    (async () => {
      const cached = getCachedPdfBytesForItem(item);
      if (cached) {
        setPdfBytes(cached);
        return;
      }
      setLoading(true);
      setError('');
      setProgress({ loaded: 0, total: item.size || 0, percent: 0 });
      try {
        const bytes = await fetchMegaPdfBytes(item.id, item.megaUrl, {
          megaKey: item.megaKey,
          size: item.size,
          signal: abortController.signal,
          onProgress: (p) => {
            if (!cancelled) setProgress(p);
          },
        });
        if (!cancelled) setPdfBytes(bytes);
      } catch (err: any) {
        if (!cancelled && err?.name !== 'AbortError') {
          setError(err?.message || 'No se pudo cargar el contenido del PDF.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      abortController.abort();
    };
  }, [item, isDrive, isPdf, viewMode, pdfBytes]);

  // Lazily parse PDF with pdf.js only when user enters canvas or text mode
  useEffect(() => {
    if (!pdfBytes || isDrive || !isPdf || viewMode === 'native') return;
    let cancelled = false;
    let loadedDoc: pdfjsLib.PDFDocumentProxy | null = null;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;

    (async () => {
      try {
        loadingTask = pdfjsLib.getDocument({ data: pdfBytes.slice() });
        const doc = await loadingTask.promise;
        if (cancelled) {
          await destroyPdfProxy(doc, loadingTask);
          return;
        }
        loadedDoc = doc;
        setPdfDoc(doc);
        setNumPages(doc.numPages);
      } catch (err: any) {
        if (!cancelled) {
          setError(err?.message || 'Error al procesar páginas del PDF.');
        }
      }
    })();

    return () => {
      cancelled = true;
      setPdfDoc(null);
      if (loadedDoc || loadingTask) {
        void destroyPdfProxy(loadedDoc, loadingTask);
      }
    };
  }, [pdfBytes, isDrive, isPdf, viewMode]);

  // Render active page cleanly on canvas + extract text only when needed
  useEffect(() => {
    if (!pdfDoc || !isPdf || viewMode === 'native') return;
    let cancelled = false;
    let renderTask: any = null;

    (async () => {
      try {
        const page = await pdfDoc.getPage(currentPage);
        if (cancelled) return;

        if (viewMode === 'text') {
          const content = await page.getTextContent();
          if (!cancelled) {
            const textStr = content.items
              .map((it: any) => ('str' in it ? it.str : ''))
              .filter(Boolean)
              .join(' ')
              .replace(/\s+/g, ' ')
              .trim();
            setPageText(textStr || '(Sin texto seleccionable en esta página.)');
          }
          return;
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

          if (!cancelled && currentPage < pdfDoc.numPages) {
            void pdfDoc.getPage(currentPage + 1).catch(() => {});
          }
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

  const activeNativeSrc = pdfBlobUrl
    ? `${pdfBlobUrl}#view=FitH&toolbar=1`
    : streamPdfUrl;

  const handleFitWidth = async () => {
    if (!pdfDoc || !containerRef.current) return;
    const page = await pdfDoc.getPage(currentPage);
    const baseViewport = page.getViewport({ scale: 1 });
    const available = Math.max(320, containerRef.current.clientWidth - 48);
    const nextScale = Math.max(0.6, Math.min(2.2, Number((available / baseViewport.width).toFixed(2))));
    setScale(nextScale);
  };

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
    if (pdfBlobUrl && isPdf) {
      const a = document.createElement('a');
      a.href = pdfBlobUrl;
      a.download = item.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }
    setDownloading(true);
    try {
      await downloadMegaFileToDisk(item);
    } catch (err: any) {
      setError(err?.message || 'No se pudo descargar el archivo.');
    } finally {
      setDownloading(false);
    }
  };

  const renderProgressBlock = (label: string) => (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-[#4A3D32]">
      <Loader2 className="h-7 w-7 animate-spin text-[#7C2D12]" />
      <p className="text-sm font-medium">{label}</p>
      {progress && progress.total > 0 && progress.loaded > 0 ? (
        <div className="w-60 space-y-1.5">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#DFD3BF]">
            <div
              className="h-full rounded-full bg-[#7C2D12] transition-all duration-150"
              style={{ width: `${Math.max(4, progress.percent)}%` }}
            />
          </div>
          <p className="text-center font-mono text-[11px] tabular-nums text-[#6B5D50]">
            {formatBytes(progress.loaded)} / {formatBytes(progress.total)} ({progress.percent}%)
          </p>
        </div>
      ) : (
        item.size > 0 && (
          <p className="font-mono text-xs tabular-nums text-[#6B5D50]">
            {formatBytes(item.size)}
          </p>
        )
      )}
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#1C120B]/55 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Previsualización"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-full w-full max-w-6xl flex-col border-l border-[#D8CBB4] bg-[#F6F1E7] shadow-2xl">
        {/* Compact Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4DAC8] bg-[#FFFDF8] px-5 py-3">
          <div className="min-w-0 flex-1">
            <h2 className="truncate font-serif text-lg font-semibold text-[#1C1612]">
              {item.cleanTitle}
            </h2>
            <p className="truncate text-[11px] text-[#6B5D50]">
              {item.topic}
              {' · '}
              <span className="font-mono tabular-nums">
                {item.extension.toUpperCase()}
                {item.size > 0
                  ? ` · ${formatBytes(item.size)}`
                  : item.lastModified
                    ? ` · ${item.lastModified}`
                    : ''}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => onOpenCite(item)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#D8CBB4] bg-[#FFFDF8] px-2.5 py-1.5 text-xs font-medium text-[#3D3127] hover:bg-[#F3EBDC]"
            >
              <Quote className="h-3.5 w-3.5" />
              Citar
            </button>
            {isPdf && (
              <button
                type="button"
                onClick={() => onSendToPdfTools(item, pdfBytes || undefined)}
                className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#D8CBB4] bg-[#FFFDF8] px-2.5 py-1.5 text-xs font-medium text-[#3D3127] hover:bg-[#F3EBDC]"
              >
                <Wrench className="h-3.5 w-3.5" />
                PDF
              </button>
            )}
            <button
              type="button"
              disabled={downloading}
              onClick={handleDirectDownload}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-[#7C2D12] px-3 py-1.5 text-xs font-medium text-[#FFFDF8] hover:bg-[#5F210C] disabled:opacity-60"
            >
              {downloading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              Descargar
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-md text-[#6B5D50] hover:bg-[#EFE7D7] hover:text-[#1C1612]"
              aria-label="Cerrar"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Fast PDF Mode Toolbar (Mega PDFs) */}
        {!isDrive && isPdf && !error && (activeNativeSrc || pdfBytes) && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4DAC8] bg-[#EFE7D7]/80 px-5 py-2">
            <div className="flex items-center gap-0.5 rounded-md bg-[#E4DAC8] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('native')}
                className={`whitespace-nowrap shrink-0 rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  viewMode === 'native' ? 'bg-[#FFFDF8] text-[#7C2D12] shadow-xs' : 'text-[#5A4C40] hover:text-[#1C1612]'
                }`}
              >
                Rápido
              </button>
              <button
                type="button"
                onClick={() => setViewMode('canvas')}
                className={`whitespace-nowrap shrink-0 rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  viewMode === 'canvas' ? 'bg-[#FFFDF8] text-[#7C2D12] shadow-xs' : 'text-[#5A4C40] hover:text-[#1C1612]'
                }`}
              >
                Páginas
              </button>
              <button
                type="button"
                onClick={() => setViewMode('text')}
                className={`whitespace-nowrap shrink-0 rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  viewMode === 'text' ? 'bg-[#FFFDF8] text-[#7C2D12] shadow-xs' : 'text-[#5A4C40] hover:text-[#1C1612]'
                }`}
              >
                Texto
              </button>
            </div>

            {viewMode !== 'native' && pdfDoc && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="flex h-7 w-7 items-center justify-center rounded border border-[#D8CBB4] bg-[#FFFDF8] text-[#3D3127] hover:bg-[#F3EBDC] disabled:opacity-40"
                  aria-label="Página anterior"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <input
                  type="number"
                  min={1}
                  max={numPages}
                  value={currentPage}
                  onChange={(e) => {
                    const val = parseInt(e.target.value, 10);
                    if (val >= 1 && val <= numPages) setCurrentPage(val);
                  }}
                  className="w-12 rounded border border-[#D8CBB4] bg-[#FFFDF8] px-1.5 py-0.5 text-center font-mono text-xs tabular-nums"
                />
                <span className="font-mono text-xs tabular-nums text-[#6B5D50]">/ {numPages}</span>
                <button
                  type="button"
                  disabled={currentPage >= numPages}
                  onClick={() => setCurrentPage((p) => Math.min(numPages, p + 1))}
                  className="flex h-7 w-7 items-center justify-center rounded border border-[#D8CBB4] bg-[#FFFDF8] text-[#3D3127] hover:bg-[#F3EBDC] disabled:opacity-40"
                  aria-label="Página siguiente"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {viewMode === 'canvas' && pdfDoc && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setScale((s) => Math.max(0.6, Number((s - 0.15).toFixed(2))))}
                  className="flex h-7 w-7 items-center justify-center rounded border border-[#D8CBB4] bg-[#FFFDF8] text-[#3D3127] hover:bg-[#F3EBDC]"
                  aria-label="Reducir zoom"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span className="w-11 text-center font-mono text-[11px] tabular-nums text-[#5A4C40]">
                  {Math.round(scale * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setScale((s) => Math.min(2.4, Number((s + 0.15).toFixed(2))))}
                  className="flex h-7 w-7 items-center justify-center rounded border border-[#D8CBB4] bg-[#FFFDF8] text-[#3D3127] hover:bg-[#F3EBDC]"
                  aria-label="Aumentar zoom"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleFitWidth}
                  className="flex h-7 w-7 items-center justify-center rounded border border-[#D8CBB4] bg-[#FFFDF8] text-[#3D3127] hover:bg-[#F3EBDC]"
                  title="Ajustar al ancho"
                  aria-label="Ajustar al ancho"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Main Viewport */}
        <div ref={containerRef} className={`flex-1 overflow-auto bg-[#EBE2D2] ${isDrive || (isPdf && viewMode === 'native') ? 'p-2 sm:p-3' : 'p-4 sm:p-6'}`}>
          {isDrive ? (
            <div className="h-full min-h-[520px] w-full overflow-hidden rounded-md border border-[#D8CBB4] bg-white shadow-xs">
              <iframe
                title={`Vista previa de ${item.cleanTitle}`}
                src={`https://drive.google.com/file/d/${encodeURIComponent(item.id)}/preview`}
                className="h-full w-full border-0"
                allow="autoplay"
              />
            </div>
          ) : isPdf ? (
            loading ? (
              renderProgressBlock('Abriendo PDF...')
            ) : error ? (
              <div className="mx-auto mt-10 max-w-md rounded-lg border border-red-200 bg-[#FFFDF8] p-5 text-center">
                <p className="text-sm font-medium text-red-700">{error}</p>
                <div className="mt-3 flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => setRetryToken((t) => t + 1)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#D8CBB4] bg-[#FAF5EA] px-3.5 py-2 text-xs font-medium text-[#3D3127] hover:bg-[#EFE7D7]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reintentar
                  </button>
                  <button
                    type="button"
                    disabled={downloading}
                    onClick={handleDirectDownload}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#7C2D12] px-4 py-2 text-xs font-medium text-[#FFFDF8] disabled:opacity-60"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Descargar
                  </button>
                </div>
              </div>
            ) : viewMode === 'native' && activeNativeSrc ? (
              <div className="relative h-full min-h-[520px] w-full overflow-hidden rounded-md border border-[#D8CBB4] bg-white shadow-xs">
                {streamPdfUrl && !pdfBlobUrl && !iframeReady && (
                  <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-[#FFFDF8]/90 text-[#4A3D32]">
                    <Loader2 className="h-6 w-6 animate-spin text-[#7C2D12]" />
                    <p className="text-xs font-medium">Cargando primeras páginas...</p>
                  </div>
                )}
                <iframe
                  title={item.cleanTitle}
                  src={activeNativeSrc}
                  onLoad={() => setIframeReady(true)}
                  className="h-full w-full border-0"
                />
              </div>
            ) : viewMode === 'canvas' ? (
              <div className="flex justify-center">
                {!pdfDoc ? (
                  <div className="flex items-center gap-2 py-12 text-xs text-[#6B5D50]">
                    <Loader2 className="h-4 w-4 animate-spin text-[#7C2D12]" />
                    Preparando páginas...
                  </div>
                ) : (
                  <canvas
                    ref={canvasRef}
                    className="rounded border border-[#CFC0A5] bg-white shadow-md"
                  />
                )}
              </div>
            ) : (
              <div className="mx-auto max-w-3xl rounded-lg border border-[#E4DAC8] bg-[#FFFDF8] p-5 shadow-xs">
                <div className="flex items-center justify-between border-b border-[#EFE7D7] pb-2.5">
                  <span className="font-mono text-xs tabular-nums text-[#6B5D50]">
                    Página {currentPage} / {numPages || '—'}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyText}
                    className="inline-flex items-center gap-1.5 rounded border border-[#D8CBB4] bg-[#FFFDF8] px-2.5 py-1 text-xs font-medium text-[#3D3127] hover:bg-[#F3EBDC]"
                  >
                    {copiedText ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedText ? 'Copiado' : 'Copiar'}
                  </button>
                </div>
                <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-[#1C1612]">
                  {pageText || 'Cargando texto...'}
                </p>
              </div>
            )
          ) : isAudio ? (
            <div className="mx-auto mt-10 max-w-xl rounded-lg border border-[#E4DAC8] bg-[#FFFDF8] p-6 shadow-xs">
              <h3 className="font-serif text-lg font-semibold text-[#1C1612]">{item.cleanTitle}</h3>
              {loading ? (
                <div className="mt-4">{renderProgressBlock('Cargando audio...')}</div>
              ) : error ? (
                <p className="mt-3 text-xs text-red-600">{error}</p>
              ) : (
                <audio controls className="mt-4 w-full" src={mediaObjectUrl} />
              )}
            </div>
          ) : isImage ? (
            <div className="flex justify-center">
              {loading ? (
                renderProgressBlock('Cargando imagen...')
              ) : error ? (
                <p className="text-xs text-red-600">{error}</p>
              ) : (
                <img
                  src={mediaObjectUrl}
                  alt={item.cleanTitle}
                  referrerPolicy="no-referrer"
                  className="max-h-[78vh] rounded border border-[#D8CBB4] bg-white object-contain shadow-md"
                />
              )}
            </div>
          ) : (
            <div className="mx-auto mt-8 max-w-lg rounded-lg border border-[#E4DAC8] bg-[#FFFDF8] p-6 shadow-xs">
              <div className="flex items-center gap-3 text-[#3D3127]">
                <FileText className="h-5 w-5 text-[#7C2D12]" />
                <h3 className="font-serif text-base font-semibold text-[#1C1612]">
                  {item.extension.toUpperCase()} · {formatBytes(item.size)}
                </h3>
              </div>
              <dl className="mt-4 divide-y divide-[#EFE7D7] border-t border-[#EFE7D7] text-xs">
                <div className="flex justify-between gap-4 py-2.5">
                  <dt className="text-[#6B5D50]">Archivo</dt>
                  <dd className="text-right font-mono text-[#1C1612]">{item.name}</dd>
                </div>
                <div className="flex justify-between gap-4 py-2.5">
                  <dt className="text-[#6B5D50]">Ruta</dt>
                  <dd className="text-right text-[#1C1612]">{item.folderPath.join(' / ') || item.faculty}</dd>
                </div>
              </dl>
              <div className="mt-4 flex items-center gap-2">
                <button
                  type="button"
                  disabled={downloading}
                  onClick={handleDirectDownload}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#7C2D12] px-3.5 py-2 text-xs font-medium text-[#FFFDF8] hover:bg-[#5F210C] disabled:opacity-60"
                >
                  {downloading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                  Descargar
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Minimal Footer */}
        <div className="flex items-center justify-between gap-4 border-t border-[#E4DAC8] bg-[#FFFDF8] px-5 py-2 text-[11px] text-[#6B5D50]">
          <div className="flex min-w-0 items-center gap-1.5">
            <FolderOpen className="h-3 w-3 shrink-0" />
            <span className="truncate">{item.folderPath.join(' / ') || item.faculty}</span>
          </div>
          <a
            href={item.driveUrl || item.megaUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 font-medium text-[#7C2D12] hover:underline"
          >
            {isDrive ? 'Drive' : 'Mega'}
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>
    </div>
  );
};
