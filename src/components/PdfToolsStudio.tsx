import React, { useEffect, useRef, useState } from 'react';
import {
  Combine,
  Scissors,
  RotateCw,
  Stamp,
  FileText,
  Upload,
  Download,
  Trash2,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  Loader2,
  Image as ImageIcon,
  Search,
  X,
} from 'lucide-react';
import { PDFDocument } from 'pdf-lib';
import type { CatalogItem } from '../types';
import { formatBytes, normalizeText, triggerBytesDownload, triggerTextDownload } from '../utils/citationUtils';
import {
  destroyPdfProxy,
  extractPagesFromPdf,
  extractPdfTextFromBytes,
  fetchCatalogItemPdfBytes,
  mergePdfBuffers,
  parsePageRange,
  pdfjsLib,
  rebuildPdfWithEdits,
  renderPdfPageToDataUrl,
  stampPdfWithNumbersAndWatermark,
} from '../utils/pdfUtils';

type ToolTab = 'merge' | 'split' | 'organize' | 'stamp' | 'extract';

interface LoadedPdf {
  id: string;
  name: string;
  bytes: Uint8Array;
  pageCount: number;
  sourceLabel: string;
}

interface PageThumb {
  originalIndex: number; // 0-based
  pageNumber: number; // 1-based
  rotationDelta: number;
  thumbUrl: string;
}

interface PdfToolsStudioProps {
  catalogItems: CatalogItem[];
  choirItems?: CatalogItem[];
  incomingItem: CatalogItem | null;
  incomingBytes: Uint8Array | null;
}

export const PdfToolsStudio: React.FC<PdfToolsStudioProps> = ({
  catalogItems,
  choirItems = [],
  incomingItem,
  incomingBytes,
}) => {
  const thumbJobRef = useRef(0);
  const [activeTool, setActiveTool] = useState<ToolTab>('split');
  const [mergeQueue, setMergeQueue] = useState<LoadedPdf[]>([]);
  const [activePdf, setActivePdf] = useState<LoadedPdf | null>(null);
  const [thumbs, setThumbs] = useState<PageThumb[]>([]);
  const [loadingThumbs, setLoadingThumbs] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState('');

  // Split tool state
  const [rangeInput, setRangeInput] = useState('1-3');
  const [selectedPages, setSelectedPages] = useState<Set<number>>(new Set([1]));

  // Stamp tool state
  const [addPageNumbers, setAddPageNumbers] = useState(true);
  const [watermarkText, setWatermarkText] = useState('');
  const [watermarkOpacity, setWatermarkOpacity] = useState(0.15);

  // Extract tool state
  const [extractedText, setExtractedText] = useState('');
  const [pdfMeta, setPdfMeta] = useState<{ title: string; author: string; creator: string }>({
    title: '',
    author: '',
    creator: '',
  });
  const [exportPngPage, setExportPngPage] = useState(1);

  // Catalog picker modal inside PDF tools
  const [showMegaPicker, setShowMegaPicker] = useState(false);
  const [pickerSource, setPickerSource] = useState<'mega' | 'drive'>('mega');
  const [megaSearch, setMegaSearch] = useState('');
  const [loadingMegaId, setLoadingMegaId] = useState('');
  const [loadingSourceLabel, setLoadingSourceLabel] = useState('');

  useEffect(() => {
    if (!showMegaPicker) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowMegaPicker(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showMegaPicker]);

  const activeSourceList = pickerSource === 'drive' ? choirItems : catalogItems;
  const pdfCatalogItems = activeSourceList.filter((i) => i.extension.toLowerCase() === 'pdf');
  const filteredMegaPdfs = megaSearch.trim()
    ? pdfCatalogItems
        .filter((i) => {
          const q = normalizeText(megaSearch);
          const hay =
            i.searchIndex ||
            normalizeText(`${i.cleanTitle} ${i.name} ${i.topic} ${i.author}`);
          return hay.includes(q);
        })
        .slice(0, 36)
    : pdfCatalogItems.slice(0, 36);

  const loadPdfObject = async (name: string, bytes: Uint8Array, sourceLabel: string): Promise<LoadedPdf> => {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const pdfDoc = await PDFDocument.load(copy, { ignoreEncryption: true });
    return {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      bytes,
      pageCount: pdfDoc.getPageCount(),
      sourceLabel,
    };
  };

  const activateSinglePdf = async (loaded: LoadedPdf) => {
    const jobId = ++thumbJobRef.current;
    setActivePdf(loaded);
    setError('');
    setStatusMessage('');
    setExtractedText('');
    setSelectedPages(new Set([1]));
    setRangeInput(loaded.pageCount >= 3 ? '1-3' : `1-${loaded.pageCount}`);
    setExportPngPage(1);

    try {
      const doc = await PDFDocument.load(loaded.bytes, { ignoreEncryption: true });
      if (thumbJobRef.current !== jobId) return;
      setPdfMeta({
        title: doc.getTitle() || '',
        author: doc.getAuthor() || '',
        creator: doc.getCreator() || '',
      });
    } catch {
      if (thumbJobRef.current === jobId) {
        setPdfMeta({ title: '', author: '', creator: '' });
      }
    }

    setLoadingThumbs(true);
    setThumbs([]);
    let pdf: pdfjsLib.PDFDocumentProxy | null = null;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    try {
      const copy = new Uint8Array(loaded.bytes.byteLength);
      copy.set(loaded.bytes);
      loadingTask = pdfjsLib.getDocument({ data: copy });
      pdf = await loadingTask.promise;
      if (thumbJobRef.current !== jobId) {
        await destroyPdfProxy(pdf, loadingTask);
        return;
      }
      const limit = Math.min(pdf.numPages, 36);
      const list: PageThumb[] = [];
      for (let p = 1; p <= limit; p++) {
        if (thumbJobRef.current !== jobId) break;
        const thumbUrl = await renderPdfPageToDataUrl(pdf, p, 0.3);
        list.push({
          originalIndex: p - 1,
          pageNumber: p,
          rotationDelta: 0,
          thumbUrl,
        });
      }
      if (thumbJobRef.current === jobId) {
        setThumbs(list);
      }
    } catch (err: any) {
      if (thumbJobRef.current === jobId) {
        setError(err?.message || 'No se pudieron generar las miniaturas de las páginas.');
      }
    } finally {
      if (pdf || loadingTask) {
        void destroyPdfProxy(pdf, loadingTask);
      }
      if (thumbJobRef.current === jobId) {
        setLoadingThumbs(false);
      }
    }
  };

  useEffect(() => {
    if (!incomingItem) return;
    let cancelled = false;
    (async () => {
      setLoadingMegaId(incomingItem.id);
      setLoadingSourceLabel(incomingItem.source === 'drive' ? 'Google Drive' : 'Mega.nz');
      setError('');
      try {
        const bytes = incomingBytes || (await fetchCatalogItemPdfBytes(incomingItem));
        if (cancelled) return;
        const loaded = await loadPdfObject(
          incomingItem.name,
          bytes,
          incomingItem.source === 'drive' ? 'Coro (Google Drive)' : 'Librería (Mega.nz)'
        );
        if (cancelled) return;
        await activateSinglePdf(loaded);
        setMergeQueue((prev) =>
          prev.some((p) => p.name === loaded.name) ? prev : [...prev, loaded]
        );
      } catch (err: any) {
        if (!cancelled) {
          setError(err?.message || 'No se pudo abrir el PDF en las herramientas.');
        }
      } finally {
        if (!cancelled) {
          setLoadingMegaId('');
          setLoadingSourceLabel('');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [incomingItem, incomingBytes]);

  const handleLocalFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setError('');
    setBusy(true);
    try {
      const loadedList: LoadedPdf[] = [];
      for (const file of files) {
        const buf = new Uint8Array(await file.arrayBuffer());
        loadedList.push(await loadPdfObject(file.name, buf, 'Archivo local'));
      }
      if (activeTool === 'merge') {
        setMergeQueue((prev) => [...prev, ...loadedList]);
      } else {
        await activateSinglePdf(loadedList[0]);
        setMergeQueue((prev) => [...prev, ...loadedList]);
      }
    } catch (err: any) {
      setError(err?.message || 'Error al leer el archivo PDF.');
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  };

  const handlePickMegaPdf = async (item: CatalogItem) => {
    setLoadingMegaId(item.id);
    setLoadingSourceLabel(item.source === 'drive' ? 'Google Drive' : 'Mega.nz');
    setError('');
    try {
      const bytes = await fetchCatalogItemPdfBytes(item);
      const loaded = await loadPdfObject(
        item.name,
        bytes,
        item.source === 'drive' ? 'Coro (Drive)' : 'Mega.nz'
      );
      if (activeTool === 'merge') {
        setMergeQueue((prev) => [...prev, loaded]);
      } else {
        await activateSinglePdf(loaded);
        setMergeQueue((prev) => [...prev, loaded]);
      }
      setShowMegaPicker(false);
    } catch (err: any) {
      setError(err?.message || 'No se pudo descargar el PDF seleccionado.');
    } finally {
      setLoadingMegaId('');
      setLoadingSourceLabel('');
    }
  };

  const handleMergeDownload = async () => {
    if (mergeQueue.length < 2) {
      setError('Agrega al menos 2 documentos PDF para unirlos.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const merged = await mergePdfBuffers(mergeQueue.map((item) => item.bytes));
      triggerBytesDownload('documento_unido.pdf', merged);
      setStatusMessage(`PDF unido correctamente (${mergeQueue.length} archivos).`);
    } catch (err: any) {
      setError(err?.message || 'No se pudieron unir los archivos PDF.');
    } finally {
      setBusy(false);
    }
  };

  const toggleSelectedPage = (pageNum: number) => {
    setSelectedPages((prev) => {
      const next = new Set(prev);
      if (next.has(pageNum)) next.delete(pageNum);
      else next.add(pageNum);
      const sorted = Array.from(next).sort((a, b) => a - b);
      setRangeInput(sorted.join(', '));
      return next;
    });
  };

  const handleSplitDownload = async () => {
    if (!activePdf) return;
    const pages = parsePageRange(rangeInput, activePdf.pageCount);
    if (pages.length === 0) {
      setError('Indica un rango de páginas válido (ejemplo: 1-3, 5).');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const out = await extractPagesFromPdf(activePdf.bytes, pages);
      const base = activePdf.name.replace(/\.pdf$/i, '');
      triggerBytesDownload(`${base}_paginas.pdf`, out);
      setStatusMessage(`Se extrajeron ${pages.length} páginas.`);
    } catch (err: any) {
      setError(err?.message || 'Error al extraer páginas.');
    } finally {
      setBusy(false);
    }
  };

  const rotateThumb = (idx: number) => {
    setThumbs((prev) =>
      prev.map((t, i) =>
        i === idx ? { ...t, rotationDelta: (t.rotationDelta + 90) % 360 } : t
      )
    );
  };

  const moveThumb = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= thumbs.length) return;
    setThumbs((prev) => {
      const copy = [...prev];
      const temp = copy[idx];
      copy[idx] = copy[target];
      copy[target] = temp;
      return copy;
    });
  };

  const removeThumb = (idx: number) => {
    if (thumbs.length <= 1) return;
    setThumbs((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSaveOrganized = async () => {
    if (!activePdf || thumbs.length === 0) return;
    setBusy(true);
    setError('');
    try {
      const specs = thumbs.map((t) => ({
        originalIndex: t.originalIndex,
        rotationDelta: t.rotationDelta,
      }));
      if (activePdf.pageCount > 36) {
        for (let i = 36; i < activePdf.pageCount; i++) {
          specs.push({ originalIndex: i, rotationDelta: 0 });
        }
      }
      const out = await rebuildPdfWithEdits(activePdf.bytes, specs);
      const base = activePdf.name.replace(/\.pdf$/i, '');
      triggerBytesDownload(`${base}_organizado.pdf`, out);
      setStatusMessage('PDF guardado con las rotaciones y el orden actualizado.');
    } catch (err: any) {
      setError(err?.message || 'Error al reconstruir el PDF.');
    } finally {
      setBusy(false);
    }
  };

  const handleStampDownload = async () => {
    if (!activePdf) return;
    setBusy(true);
    setError('');
    try {
      const out = await stampPdfWithNumbersAndWatermark(activePdf.bytes, {
        addPageNumbers,
        watermarkText,
        watermarkOpacity,
      });
      const base = activePdf.name.replace(/\.pdf$/i, '');
      triggerBytesDownload(`${base}_sellado.pdf`, out);
      setStatusMessage('Numeración y marca de agua aplicadas correctamente.');
    } catch (err: any) {
      setError(err?.message || 'Error al aplicar marca de agua o numeración.');
    } finally {
      setBusy(false);
    }
  };

  const handleExtractText = async () => {
    if (!activePdf) return;
    setBusy(true);
    setError('');
    try {
      const res = await extractPdfTextFromBytes(activePdf.bytes, 30);
      setExtractedText(res.text || '(No se detectó texto seleccionable en las primeras páginas.)');
      setStatusMessage(`Texto extraído de ${res.pagesExtracted} páginas.`);
    } catch (err: any) {
      setError(err?.message || 'Error al extraer texto del PDF.');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadPagePng = async () => {
    if (!activePdf) return;
    setBusy(true);
    setError('');
    let doc: pdfjsLib.PDFDocumentProxy | null = null;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    try {
      const copy = new Uint8Array(activePdf.bytes.byteLength);
      copy.set(activePdf.bytes);
      loadingTask = pdfjsLib.getDocument({ data: copy });
      doc = await loadingTask.promise;
      const safePage = Math.max(1, Math.min(doc.numPages, exportPngPage));
      const dataUrl = await renderPdfPageToDataUrl(doc, safePage, 2.0);
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `${activePdf.name.replace(/\.pdf$/i, '')}_pag_${safePage}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setStatusMessage(`Página ${safePage} exportada en PNG de alta resolución.`);
    } catch (err: any) {
      setError(err?.message || 'Error al exportar página como imagen.');
    } finally {
      if (doc || loadingTask) {
        void destroyPdfProxy(doc, loadingTask);
      }
      setBusy(false);
    }
  };

  const tools: { id: ToolTab; label: string; icon: any }[] = [
    { id: 'split', label: 'Extraer y dividir', icon: Scissors },
    { id: 'merge', label: 'Unir PDFs', icon: Combine },
    { id: 'organize', label: 'Rotar y ordenar', icon: RotateCw },
    { id: 'stamp', label: 'Numerar y marca', icon: Stamp },
    { id: 'extract', label: 'Texto y PNG', icon: FileText },
  ];

  return (
    <div className="mx-auto max-w-[1360px] px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4 rounded-xl border border-[#D8CBB4] bg-[#FFFDF8]/95 px-6 py-5 shadow-xs">
        <div>
          <p className="text-xs font-medium text-[#7C2D12]">Taller documental en el navegador</p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight text-[#1C1612]">
            Herramientas PDF
          </h1>
          <p className="mt-1 text-sm text-[#6B5D50]">
            Edita libros de la librería, partituras del coro o documentos propios sin subirlos a terceros.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowMegaPicker(true)}
            className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded-md border border-[#D8CBB4] bg-[#FAF5EA] px-3.5 py-2 text-xs font-medium text-[#3D3127] hover:bg-[#EFE7D7]"
          >
            <Search className="h-3.5 w-3.5" />
            Elegir PDF del archivo
          </button>
          <label className="inline-flex cursor-pointer items-center gap-2 whitespace-nowrap shrink-0 rounded-md bg-[#7C2D12] px-4 py-2 text-xs font-medium text-[#FFFDF8] hover:bg-[#5F210C]">
            <Upload className="h-3.5 w-3.5" />
            Subir PDF local
            <input
              type="file"
              accept="application/pdf"
              multiple={activeTool === 'merge'}
              onChange={handleLocalFiles}
              className="hidden"
            />
          </label>
        </div>
      </div>

      {/* Tool Tabs */}
      <div className="mb-6 flex flex-wrap items-center gap-1 rounded-lg border border-[#D8CBB4] bg-[#EFE7D7]/90 p-1">
        {tools.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setActiveTool(t.id);
                setError('');
                setStatusMessage('');
              }}
              className={`inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded-md px-3.5 py-2 text-xs font-medium transition-colors ${
                activeTool === t.id
                  ? 'bg-[#FFFDF8] text-[#7C2D12] shadow-xs'
                  : 'text-[#5A4C40] hover:text-[#1C1612]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {loadingMegaId && (
        <div className="mb-4 flex items-center gap-2 rounded-md border border-[#B48A3E]/40 bg-[#FBF4E4] px-4 py-3 text-xs text-[#5C3F0E]">
          <Loader2 className="h-4 w-4 animate-spin" />
          Descargando y preparando el documento PDF desde {loadingSourceLabel || 'el archivo'}...
        </div>
      )}

      {error && (
        <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          {error}
        </div>
      )}

      {statusMessage && (
        <div className="mb-4 rounded-md border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
          {statusMessage}
        </div>
      )}

      {/* MERGE WORKSPACE */}
      {activeTool === 'merge' ? (
        <div className="rounded-xl border border-[#D8CBB4] bg-[#FFFDF8] p-6 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#EFE7D7] pb-4">
            <div>
              <h2 className="text-lg font-semibold text-[#1C1612]">
                Cola de unión ({mergeQueue.length} archivos)
              </h2>
              <p className="text-xs text-[#6B5D50]">
                Ordena los documentos y pulsa «Unir y descargar PDF».
              </p>
            </div>
            <button
              type="button"
              disabled={busy || mergeQueue.length < 2}
              onClick={handleMergeDownload}
              className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded-md bg-[#7C2D12] px-4 py-2 text-xs font-medium text-[#FFFDF8] hover:bg-[#5F210C] disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              Unir y descargar PDF
            </button>
          </div>

          {mergeQueue.length === 0 ? (
            <div className="py-12 text-center text-sm text-[#6B5D50]">
              Añade al menos dos archivos PDF desde tu equipo, la librería o el coro.
            </div>
          ) : (
            <ul className="mt-4 divide-y divide-[#EFE7D7]">
              {mergeQueue.map((item, idx) => (
                <li key={item.id} className="flex items-center justify-between gap-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-[#1C1612]">
                      <span className="mr-2 font-mono text-xs tabular-nums text-[#8C7B6B]">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      {item.name}
                    </p>
                    <p className="mt-0.5 font-mono text-xs tabular-nums text-[#6B5D50]">
                      {item.pageCount} páginas · {formatBytes(item.bytes.byteLength)} · {item.sourceLabel}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() =>
                        setMergeQueue((prev) => {
                          const c = [...prev];
                          [c[idx - 1], c[idx]] = [c[idx], c[idx - 1]];
                          return c;
                        })
                      }
                      className="rounded p-1.5 text-[#6B5D50] hover:bg-[#EFE7D7] disabled:opacity-30"
                      aria-label="Subir"
                    >
                      <ArrowUp className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === mergeQueue.length - 1}
                      onClick={() =>
                        setMergeQueue((prev) => {
                          const c = [...prev];
                          [c[idx + 1], c[idx]] = [c[idx], c[idx + 1]];
                          return c;
                        })
                      }
                      className="rounded p-1.5 text-[#6B5D50] hover:bg-[#EFE7D7] disabled:opacity-30"
                      aria-label="Bajar"
                    >
                      <ArrowDown className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setMergeQueue((prev) => prev.filter((_, i) => i !== idx))}
                      className="rounded p-1.5 text-[#8C7B6B] hover:bg-[#EFE7D7] hover:text-red-700"
                      aria-label="Quitar"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : !activePdf ? (
        <div className="flex min-h-[340px] flex-col items-center justify-center rounded-xl border border-dashed border-[#CBB99B] bg-[#FFFDF8]/95 p-10 text-center shadow-xs">
          <FileText className="h-9 w-9 text-[#8C7B6B]" />
          <h2 className="mt-4 text-xl font-semibold text-[#1C1612]">
            Carga un PDF para empezar
          </h2>
          <p className="mt-2 max-w-md text-sm text-[#6B5D50]">
            Selecciona cualquier libro PDF de la librería, una partitura del coro o sube un archivo desde tu equipo.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => setShowMegaPicker(true)}
              className="rounded-md border border-[#D8CBB4] bg-[#FAF5EA] px-4 py-2 text-xs font-medium text-[#3D3127] hover:bg-[#EFE7D7]"
            >
              Buscar en Librería o Coro
            </button>
            <label className="cursor-pointer rounded-md bg-[#7C2D12] px-4 py-2 text-xs font-medium text-[#FFFDF8] hover:bg-[#5F210C]">
              Seleccionar archivo local
              <input type="file" accept="application/pdf" onChange={handleLocalFiles} className="hidden" />
            </label>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Active PDF Summary Strip */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#D8CBB4] bg-[#FFFDF8] px-5 py-3.5 shadow-xs">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-[#1C1612]">{activePdf.name}</p>
              <p className="font-mono text-xs tabular-nums text-[#6B5D50]">
                {activePdf.pageCount} páginas · {formatBytes(activePdf.bytes.byteLength)} · {activePdf.sourceLabel}
              </p>
            </div>
            {activePdf.pageCount > 36 && (
              <p className="text-xs text-[#6B5D50]">
                Se muestran miniaturas de las primeras 36 páginas para mantener la fluidez.
              </p>
            )}
          </div>

          {/* SPLIT / EXTRACT */}
          {activeTool === 'split' && (
            <div className="rounded-xl border border-[#D8CBB4] bg-[#FFFDF8] p-6 shadow-xs">
              <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#EFE7D7] pb-5">
                <div className="max-w-md flex-1">
                  <label className="block text-xs font-medium text-[#4A3D32]">
                    Páginas o rangos a extraer (ej. 1-5, 8, 12-15)
                  </label>
                  <input
                    type="text"
                    value={rangeInput}
                    onChange={(e) => {
                      setRangeInput(e.target.value);
                      setSelectedPages(new Set(parsePageRange(e.target.value, activePdf.pageCount)));
                    }}
                    className="mt-1.5 w-full rounded-md border border-[#D8CBB4] bg-[#FAF5EA]/50 px-3 py-2 font-mono text-sm tabular-nums text-[#1C1612] focus:border-[#7C2D12] focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSplitDownload}
                  className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded-md bg-[#7C2D12] px-4 py-2.5 text-xs font-medium text-[#FFFDF8] hover:bg-[#5F210C] disabled:opacity-50"
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Scissors className="h-4 w-4" />}
                  Extraer y descargar PDF
                </button>
              </div>

              {loadingThumbs ? (
                <div className="flex items-center justify-center py-12 text-xs text-[#6B5D50]">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#7C2D12]" />
                  Renderizando miniaturas...
                </div>
              ) : (
                <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4 md:grid-cols-6">
                  {thumbs.map((t) => {
                    const selected = selectedPages.has(t.pageNumber);
                    return (
                      <button
                        key={t.pageNumber}
                        type="button"
                        onClick={() => toggleSelectedPage(t.pageNumber)}
                        className={`group flex flex-col items-center rounded-md border p-2 transition-colors ${
                          selected
                            ? 'border-[#7C2D12] bg-[#FBF1EA]'
                            : 'border-[#E4DAC8] bg-[#FAF5EA]/60 hover:border-[#CBB99B]'
                        }`}
                      >
                        <img
                          src={t.thumbUrl}
                          alt={`Página ${t.pageNumber}`}
                          className="h-36 w-full rounded border border-[#E4DAC8] bg-white object-contain"
                        />
                        <span
                          className={`mt-2 font-mono text-xs tabular-nums ${
                            selected ? 'font-semibold text-[#7C2D12]' : 'text-[#6B5D50]'
                          }`}
                        >
                          Pág. {t.pageNumber}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ROTATE & ORGANIZE */}
          {activeTool === 'organize' && (
            <div className="rounded-xl border border-[#D8CBB4] bg-[#FFFDF8] p-6 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#EFE7D7] pb-4">
                <p className="text-xs text-[#6B5D50]">
                  Rota páginas 90°, reordénalas o elimina hojas antes de guardar el nuevo PDF.
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSaveOrganized}
                  className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded-md bg-[#7C2D12] px-4 py-2 text-xs font-medium text-[#FFFDF8] hover:bg-[#5F210C] disabled:opacity-50"
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                  Guardar PDF organizado
                </button>
              </div>

              {loadingThumbs ? (
                <div className="flex items-center justify-center py-12 text-xs text-[#6B5D50]">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#7C2D12]" />
                  Renderizando miniaturas...
                </div>
              ) : (
                <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-5">
                  {thumbs.map((t, idx) => (
                    <div
                      key={`${t.originalIndex}-${idx}`}
                      className="flex flex-col rounded-md border border-[#E4DAC8] bg-[#FAF5EA]/60 p-2.5"
                    >
                      <div className="flex h-40 items-center justify-center overflow-hidden rounded border border-[#E4DAC8] bg-white">
                        <img
                          src={t.thumbUrl}
                          alt={`Página ${t.pageNumber}`}
                          style={{ transform: `rotate(${t.rotationDelta}deg)` }}
                          className="max-h-36 object-contain transition-transform"
                        />
                      </div>
                      <div className="mt-2 flex items-center justify-between">
                        <span className="font-mono text-xs tabular-nums text-[#6B5D50]">
                          #{t.pageNumber}
                        </span>
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveThumb(idx, -1)}
                            className="rounded p-1 text-[#6B5D50] hover:bg-[#EFE7D7] disabled:opacity-30"
                            aria-label="Mover a la izquierda"
                          >
                            <ArrowLeft className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => rotateThumb(idx)}
                            className="rounded p-1 text-[#3D3127] hover:bg-[#EFE7D7]"
                            aria-label="Rotar 90 grados"
                          >
                            <RotateCw className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === thumbs.length - 1}
                            onClick={() => moveThumb(idx, 1)}
                            className="rounded p-1 text-[#6B5D50] hover:bg-[#EFE7D7] disabled:opacity-30"
                            aria-label="Mover a la derecha"
                          >
                            <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={thumbs.length <= 1}
                            onClick={() => removeThumb(idx)}
                            className="rounded p-1 text-[#8C7B6B] hover:bg-[#EFE7D7] hover:text-red-700 disabled:opacity-30"
                            aria-label="Eliminar página"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* STAMP */}
          {activeTool === 'stamp' && (
            <div className="rounded-xl border border-[#D8CBB4] bg-[#FFFDF8] p-6 shadow-xs">
              <div className="max-w-lg space-y-5">
                <label className="flex items-center gap-2.5 text-sm font-medium text-[#1C1612]">
                  <input
                    type="checkbox"
                    checked={addPageNumbers}
                    onChange={(e) => setAddPageNumbers(e.target.checked)}
                    className="h-4 w-4 accent-[#7C2D12]"
                  />
                  Añadir numeración académica al pie («Página X de Y»)
                </label>

                <div>
                  <label className="block text-xs font-medium text-[#4A3D32]">
                    Texto de marca de agua diagonal (opcional)
                  </label>
                  <input
                    type="text"
                    value={watermarkText}
                    onChange={(e) => setWatermarkText(e.target.value)}
                    placeholder="Ej. Biblioteca San José — Uso académico"
                    className="mt-1.5 w-full rounded-md border border-[#D8CBB4] bg-[#FAF5EA]/50 px-3 py-2 text-sm text-[#1C1612] focus:border-[#7C2D12] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#4A3D32]">
                    Opacidad de la marca de agua: {Math.round(watermarkOpacity * 100)}%
                  </label>
                  <input
                    type="range"
                    min={0.05}
                    max={0.4}
                    step={0.05}
                    value={watermarkOpacity}
                    onChange={(e) => setWatermarkOpacity(parseFloat(e.target.value))}
                    className="mt-2 w-full accent-[#7C2D12]"
                  />
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={handleStampDownload}
                  className="inline-flex items-center gap-2 rounded-md bg-[#7C2D12] px-5 py-2.5 text-xs font-medium text-[#FFFDF8] hover:bg-[#5F210C] disabled:opacity-50"
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Stamp className="h-4 w-4" />}
                  Aplicar y descargar PDF
                </button>
              </div>
            </div>
          )}

          {/* EXTRACT */}
          {activeTool === 'extract' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="lg:col-span-4 space-y-5">
                <div className="rounded-xl border border-[#D8CBB4] bg-[#FFFDF8] p-5 shadow-xs">
                  <h3 className="text-sm font-semibold text-[#1C1612]">Metadatos internos</h3>
                  <dl className="mt-3 divide-y divide-[#EFE7D7] text-xs">
                    <div className="flex justify-between gap-2 py-2">
                      <dt className="text-[#6B5D50]">Título PDF</dt>
                      <dd className="text-right text-[#1C1612]">{pdfMeta.title || '—'}</dd>
                    </div>
                    <div className="flex justify-between gap-2 py-2">
                      <dt className="text-[#6B5D50]">Autor PDF</dt>
                      <dd className="text-right text-[#1C1612]">{pdfMeta.author || '—'}</dd>
                    </div>
                    <div className="flex justify-between gap-2 py-2">
                      <dt className="text-[#6B5D50]">Creador</dt>
                      <dd className="text-right text-[#1C1612]">{pdfMeta.creator || '—'}</dd>
                    </div>
                  </dl>
                </div>

                <div className="rounded-xl border border-[#D8CBB4] bg-[#FFFDF8] p-5 shadow-xs space-y-3">
                  <h3 className="text-sm font-semibold text-[#1C1612]">Exportar página a imagen PNG</h3>
                  <div className="flex items-center gap-2">
                    <label className="text-xs text-[#6B5D50]">Página:</label>
                    <input
                      type="number"
                      min={1}
                      max={activePdf.pageCount}
                      value={exportPngPage}
                      onChange={(e) => setExportPngPage(parseInt(e.target.value, 10) || 1)}
                      className="w-20 rounded border border-[#D8CBB4] bg-[#FAF5EA]/60 px-2.5 py-1.5 font-mono text-xs tabular-nums"
                    />
                    <span className="font-mono text-xs text-[#6B5D50]">de {activePdf.pageCount}</span>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleDownloadPagePng}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-[#D8CBB4] bg-[#FAF5EA] px-4 py-2 text-xs font-medium text-[#3D3127] hover:bg-[#EFE7D7]"
                  >
                    <ImageIcon className="h-4 w-4" />
                    Descargar página como PNG
                  </button>
                </div>
              </div>

              <div className="lg:col-span-8 rounded-xl border border-[#D8CBB4] bg-[#FFFDF8] p-5 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EFE7D7] pb-4">
                  <h3 className="text-sm font-semibold text-[#1C1612]">
                    Extracción de texto (primeras 30 páginas)
                  </h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleExtractText}
                      className="inline-flex items-center gap-1.5 rounded-md bg-[#7C2D12] px-3.5 py-1.5 text-xs font-medium text-[#FFFDF8] hover:bg-[#5F210C]"
                    >
                      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
                      Extraer texto
                    </button>
                    {extractedText && (
                      <button
                        type="button"
                        onClick={() =>
                          triggerTextDownload(
                            `${activePdf.name.replace(/\.pdf$/i, '')}.txt`,
                            extractedText
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-md border border-[#D8CBB4] bg-[#FAF5EA] px-3 py-1.5 text-xs font-medium text-[#3D3127] hover:bg-[#EFE7D7]"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Descargar .txt
                      </button>
                    )}
                  </div>
                </div>

                <textarea
                  rows={14}
                  value={extractedText}
                  onChange={(e) => setExtractedText(e.target.value)}
                  placeholder="Pulsa «Extraer texto» para leer el contenido del PDF y copiarlo o descargarlo en .txt."
                  className="mt-4 w-full rounded-md border border-[#D8CBB4] bg-[#FAF5EA]/50 p-3.5 text-xs leading-relaxed text-[#1C1612] focus:border-[#7C2D12] focus:outline-none"
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Repository PDF Picker Modal */}
      {showMegaPicker && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1C120B]/55 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowMegaPicker(false);
          }}
        >
          <div className="w-full max-w-2xl rounded-xl border border-[#D8CBB4] bg-[#FFFDF8] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E4DAC8] px-5 py-4">
              <h3 className="font-serif text-lg font-semibold text-[#1C1612]">
                Seleccionar PDF del archivo
              </h3>
              <button
                type="button"
                onClick={() => setShowMegaPicker(false)}
                className="rounded p-1.5 text-[#6B5D50] hover:bg-[#EFE7D7]"
                aria-label="Cerrar selector"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5">
              {choirItems.length > 0 && (
                <div className="mb-3 flex items-center gap-1 rounded-md bg-[#EFE7D7] p-1">
                  <button
                    type="button"
                    onClick={() => setPickerSource('mega')}
                    className={`flex-1 rounded py-1.5 text-xs font-medium transition-colors ${
                      pickerSource === 'mega' ? 'bg-[#FFFDF8] text-[#7C2D12] shadow-xs' : 'text-[#5A4C40]'
                    }`}
                  >
                    Librería (Mega)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPickerSource('drive')}
                    className={`flex-1 rounded py-1.5 text-xs font-medium transition-colors ${
                      pickerSource === 'drive' ? 'bg-[#FFFDF8] text-[#7C2D12] shadow-xs' : 'text-[#5A4C40]'
                    }`}
                  >
                    Coro (Google Drive)
                  </button>
                </div>
              )}
              <input
                type="text"
                value={megaSearch}
                onChange={(e) => setMegaSearch(e.target.value)}
                placeholder={
                  pickerSource === 'drive'
                    ? 'Buscar partitura o canto PDF...'
                    : 'Buscar libro PDF por título, autor o tema...'
                }
                className="w-full rounded-md border border-[#D8CBB4] bg-[#FAF5EA]/50 px-3.5 py-2 text-sm text-[#1C1612] focus:border-[#7C2D12] focus:outline-none"
                autoFocus
              />
              <ul className="mt-4 max-h-80 divide-y divide-[#EFE7D7] overflow-y-auto">
                {filteredMegaPdfs.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[#1C1612]">{item.cleanTitle}</p>
                      <p className="truncate text-xs text-[#6B5D50]">
                        {item.topic} · {formatBytes(item.size)}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={loadingMegaId === item.id}
                      onClick={() => handlePickMegaPdf(item)}
                      className="whitespace-nowrap shrink-0 rounded-md bg-[#7C2D12] px-3 py-1.5 text-xs font-medium text-[#FFFDF8] hover:bg-[#5F210C] disabled:opacity-50"
                    >
                      {loadingMegaId === item.id ? 'Cargando...' : 'Abrir'}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
