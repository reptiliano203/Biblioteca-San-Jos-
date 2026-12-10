import React, { useEffect, useState } from 'react';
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
} from 'lucide-react';
import { PDFDocument } from 'pdf-lib';
import type { CatalogItem } from '../types';
import { formatBytes, normalizeText, triggerBytesDownload, triggerTextDownload } from '../utils/citationUtils';
import {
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

  const activeSourceList = pickerSource === 'drive' ? choirItems : catalogItems;
  const pdfCatalogItems = activeSourceList.filter((i) => i.extension.toLowerCase() === 'pdf');
  const filteredMegaPdfs = megaSearch.trim()
    ? pdfCatalogItems
        .filter((i) => {
          const q = normalizeText(megaSearch);
          return (
            normalizeText(i.cleanTitle).includes(q) ||
            normalizeText(i.name).includes(q) ||
            normalizeText(i.topic).includes(q)
          );
        })
        .slice(0, 30)
    : pdfCatalogItems.slice(0, 30);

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
    setActivePdf(loaded);
    setError('');
    setStatusMessage('');
    setExtractedText('');
    setSelectedPages(new Set([1]));
    setRangeInput(loaded.pageCount >= 3 ? '1-3' : `1-${loaded.pageCount}`);
    setExportPngPage(1);

    // Inspect metadata via pdf-lib
    try {
      const doc = await PDFDocument.load(loaded.bytes, { ignoreEncryption: true });
      setPdfMeta({
        title: doc.getTitle() || '',
        author: doc.getAuthor() || '',
        creator: doc.getCreator() || '',
      });
    } catch {
      setPdfMeta({ title: '', author: '', creator: '' });
    }

    // Render thumbnails (up to first 36 pages to keep UI snappy)
    setLoadingThumbs(true);
    setThumbs([]);
    try {
      const copy = new Uint8Array(loaded.bytes.byteLength);
      copy.set(loaded.bytes);
      const pdf = await pdfjsLib.getDocument({ data: copy }).promise;
      const limit = Math.min(pdf.numPages, 36);
      const list: PageThumb[] = [];
      for (let p = 1; p <= limit; p++) {
        const thumbUrl = await renderPdfPageToDataUrl(pdf, p, 0.3);
        list.push({
          originalIndex: p - 1,
          pageNumber: p,
          rotationDelta: 0,
          thumbUrl,
        });
      }
      setThumbs(list);
    } catch (err: any) {
      setError(err?.message || 'No se pudieron generar las miniaturas de las páginas.');
    } finally {
      setLoadingThumbs(false);
    }
  };

  useEffect(() => {
    if (!incomingItem) return;
    let cancelled = false;
    (async () => {
      setLoadingMegaId(incomingItem.id);
      setError('');
      try {
        const bytes =
          incomingBytes || (await fetchCatalogItemPdfBytes(incomingItem));
        if (cancelled) return;
        const loaded = await loadPdfObject(
          incomingItem.name,
          bytes,
          incomingItem.source === 'drive' ? 'Coro (Google Drive)' : 'Biblioteca Mega.nz'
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
        if (!cancelled) setLoadingMegaId('');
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
      setError(err?.message || 'No se pudo descargar el PDF de Mega.nz.');
    } finally {
      setLoadingMegaId('');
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
      // Include remaining pages beyond thumbnail limit if PDF had > 36 pages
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
    try {
      const copy = new Uint8Array(activePdf.bytes.byteLength);
      copy.set(activePdf.bytes);
      const doc = await pdfjsLib.getDocument({ data: copy }).promise;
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
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-stone-200 pb-5">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-stone-900">
            Herramientas PDF
          </h1>
          <p className="mt-1 text-sm text-stone-600">
            Procesamiento local directo en tu navegador sobre archivos de Mega.nz o documentos propios: unir, dividir, rotar, numerar y extraer texto.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowMegaPicker(true)}
            className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded-md border border-stone-300 bg-white px-3.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
          >
            <Search className="h-3.5 w-3.5" />
            Elegir PDF del archivo
          </button>
          <label className="inline-flex cursor-pointer items-center gap-2 whitespace-nowrap shrink-0 rounded-md bg-[#1E3A8A] px-4 py-2 text-xs font-medium text-white hover:bg-[#172D6B]">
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
      <div className="mb-6 flex flex-wrap items-center gap-1 rounded-md bg-stone-100 p-1">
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
              className={`inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded px-3.5 py-2 text-xs font-medium transition-colors ${
                activeTool === t.id
                  ? 'bg-white text-[#1E3A8A] shadow-xs'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {loadingMegaId && (
        <div className="mb-4 flex items-center gap-2 rounded-md border border-[#1E3A8A]/20 bg-[#1E3A8A]/5 px-4 py-3 text-xs text-[#1E3A8A]">
          <Loader2 className="h-4 w-4 animate-spin" />
          Descargando y preparando el documento PDF desde Mega.nz...
        </div>
      )}

      {error && (
        <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          {error}
        </div>
      )}

      {statusMessage && (
        <div className="mb-4 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800">
          {statusMessage}
        </div>
      )}

      {/* MERGE WORKSPACE */}
      {activeTool === 'merge' ? (
        <div className="rounded-lg border border-stone-200 bg-white p-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-stone-100 pb-4">
            <div>
              <h2 className="text-lg font-semibold text-stone-900">
                Cola de unión ({mergeQueue.length} archivos)
              </h2>
              <p className="text-xs text-stone-500">
                Ordena los documentos y pulsa «Unir y descargar PDF».
              </p>
            </div>
            <button
              type="button"
              disabled={busy || mergeQueue.length < 2}
              onClick={handleMergeDownload}
              className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded-md bg-[#1E3A8A] px-4 py-2 text-xs font-medium text-white hover:bg-[#172D6B] disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              Unir y descargar PDF
            </button>
          </div>

          {mergeQueue.length === 0 ? (
            <div className="py-12 text-center text-sm text-stone-500">
              Añade al menos dos archivos PDF desde tu equipo o desde el catálogo de Mega.nz.
            </div>
          ) : (
            <ul className="mt-4 divide-y divide-stone-100">
              {mergeQueue.map((item, idx) => (
                <li key={item.id} className="flex items-center justify-between gap-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-stone-900">
                      <span className="mr-2 font-mono text-xs tabular-nums text-stone-400">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      {item.name}
                    </p>
                    <p className="mt-0.5 font-mono text-xs tabular-nums text-stone-500">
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
                      className="rounded p-1.5 text-stone-500 hover:bg-stone-100 disabled:opacity-30"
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
                      className="rounded p-1.5 text-stone-500 hover:bg-stone-100 disabled:opacity-30"
                      aria-label="Bajar"
                    >
                      <ArrowDown className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setMergeQueue((prev) => prev.filter((_, i) => i !== idx))}
                      className="rounded p-1.5 text-stone-400 hover:bg-stone-100 hover:text-red-600"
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
        <div className="flex min-h-[360px] flex-col items-center justify-center rounded-lg border border-dashed border-stone-300 bg-white/70 p-10 text-center">
          <FileText className="h-9 w-9 text-stone-400" />
          <h2 className="mt-4 text-xl font-semibold text-stone-900">
            Carga un PDF para empezar
          </h2>
          <p className="mt-2 max-w-md text-sm text-stone-600">
            Selecciona cualquier libro PDF desde el catálogo de Mega.nz o sube un archivo PDF desde tu ordenador.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => setShowMegaPicker(true)}
              className="rounded-md border border-stone-300 bg-white px-4 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
            >
              Buscar PDF en Mega.nz
            </button>
            <label className="cursor-pointer rounded-md bg-[#1E3A8A] px-4 py-2 text-xs font-medium text-white hover:bg-[#172D6B]">
              Seleccionar archivo local
              <input type="file" accept="application/pdf" onChange={handleLocalFiles} className="hidden" />
            </label>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Active PDF Summary Strip */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-stone-200 bg-white px-5 py-3.5">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-stone-900">{activePdf.name}</p>
              <p className="font-mono text-xs tabular-nums text-stone-500">
                {activePdf.pageCount} páginas · {formatBytes(activePdf.bytes.byteLength)} · {activePdf.sourceLabel}
              </p>
            </div>
            {activePdf.pageCount > 36 && (
              <p className="text-xs text-stone-500">
                Se muestran miniaturas de las primeras 36 páginas para mantener la fluidez.
              </p>
            )}
          </div>

          {/* SPLIT / EXTRACT */}
          {activeTool === 'split' && (
            <div className="rounded-lg border border-stone-200 bg-white p-6">
              <div className="flex flex-wrap items-end justify-between gap-4 border-b border-stone-100 pb-5">
                <div className="max-w-md flex-1">
                  <label className="block text-xs font-medium text-stone-700">
                    Páginas o rangos a extraer (ej. 1-5, 8, 12-15)
                  </label>
                  <input
                    type="text"
                    value={rangeInput}
                    onChange={(e) => {
                      setRangeInput(e.target.value);
                      setSelectedPages(new Set(parsePageRange(e.target.value, activePdf.pageCount)));
                    }}
                    className="mt-1.5 w-full rounded-md border border-stone-300 px-3 py-2 font-mono text-sm tabular-nums focus:border-[#1E3A8A] focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSplitDownload}
                  className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded-md bg-[#1E3A8A] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#172D6B] disabled:opacity-50"
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Scissors className="h-4 w-4" />}
                  Extraer y descargar PDF
                </button>
              </div>

              {loadingThumbs ? (
                <div className="flex items-center justify-center py-12 text-xs text-stone-500">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#1E3A8A]" />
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
                            ? 'border-[#1E3A8A] bg-[#1E3A8A]/5'
                            : 'border-stone-200 bg-stone-50/50 hover:border-stone-300'
                        }`}
                      >
                        <img
                          src={t.thumbUrl}
                          alt={`Página ${t.pageNumber}`}
                          className="h-36 w-full rounded border border-stone-200 bg-white object-contain"
                        />
                        <span
                          className={`mt-2 font-mono text-xs tabular-nums ${
                            selected ? 'font-semibold text-[#1E3A8A]' : 'text-stone-600'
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
            <div className="rounded-lg border border-stone-200 bg-white p-6">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-stone-100 pb-4">
                <p className="text-xs text-stone-600">
                  Rota páginas 90°, reordénalas o elimina hojas antes de guardar el nuevo PDF.
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSaveOrganized}
                  className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded-md bg-[#1E3A8A] px-4 py-2 text-xs font-medium text-white hover:bg-[#172D6B] disabled:opacity-50"
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                  Guardar PDF organizado
                </button>
              </div>

              {loadingThumbs ? (
                <div className="flex items-center justify-center py-12 text-xs text-stone-500">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#1E3A8A]" />
                  Renderizando miniaturas...
                </div>
              ) : (
                <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-5">
                  {thumbs.map((t, idx) => (
                    <div
                      key={`${t.originalIndex}-${idx}`}
                      className="flex flex-col rounded-md border border-stone-200 bg-stone-50/40 p-2.5"
                    >
                      <div className="flex h-40 items-center justify-center overflow-hidden rounded border border-stone-200 bg-white">
                        <img
                          src={t.thumbUrl}
                          alt={`Página ${t.pageNumber}`}
                          style={{ transform: `rotate(${t.rotationDelta}deg)` }}
                          className="max-h-36 object-contain transition-transform"
                        />
                      </div>
                      <div className="mt-2 flex items-center justify-between">
                        <span className="font-mono text-xs tabular-nums text-stone-600">
                          #{t.pageNumber}
                        </span>
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveThumb(idx, -1)}
                            className="rounded p-1 text-stone-500 hover:bg-stone-200 disabled:opacity-30"
                            aria-label="Mover a la izquierda"
                          >
                            <ArrowLeft className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => rotateThumb(idx)}
                            className="rounded p-1 text-stone-600 hover:bg-stone-200"
                            aria-label="Rotar 90 grados"
                          >
                            <RotateCw className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === thumbs.length - 1}
                            onClick={() => moveThumb(idx, 1)}
                            className="rounded p-1 text-stone-500 hover:bg-stone-200 disabled:opacity-30"
                            aria-label="Mover a la derecha"
                          >
                            <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={thumbs.length <= 1}
                            onClick={() => removeThumb(idx)}
                            className="rounded p-1 text-stone-400 hover:bg-stone-200 hover:text-red-600 disabled:opacity-30"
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

          {/* STAMP: PAGE NUMBERS & WATERMARK */}
          {activeTool === 'stamp' && (
            <div className="rounded-lg border border-stone-200 bg-white p-6">
              <div className="max-w-lg space-y-5">
                <label className="flex items-center gap-2.5 text-sm font-medium text-stone-800">
                  <input
                    type="checkbox"
                    checked={addPageNumbers}
                    onChange={(e) => setAddPageNumbers(e.target.checked)}
                    className="h-4 w-4 accent-[#1E3A8A]"
                  />
                  Añadir numeración académica al pie («Página X de Y»)
                </label>

                <div>
                  <label className="block text-xs font-medium text-stone-700">
                    Texto de marca de agua diagonal (opcional)
                  </label>
                  <input
                    type="text"
                    value={watermarkText}
                    onChange={(e) => setWatermarkText(e.target.value)}
                    placeholder="Ej. Material de estudio — Seminario"
                    className="mt-1.5 w-full rounded-md border border-stone-300 px-3 py-2 text-sm focus:border-[#1E3A8A] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-stone-700">
                    Opacidad de la marca de agua: {Math.round(watermarkOpacity * 100)}%
                  </label>
                  <input
                    type="range"
                    min={0.05}
                    max={0.4}
                    step={0.05}
                    value={watermarkOpacity}
                    onChange={(e) => setWatermarkOpacity(parseFloat(e.target.value))}
                    className="mt-2 w-full accent-[#1E3A8A]"
                  />
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={handleStampDownload}
                  className="inline-flex items-center gap-2 rounded-md bg-[#1E3A8A] px-5 py-2.5 text-xs font-medium text-white hover:bg-[#172D6B] disabled:opacity-50"
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Stamp className="h-4 w-4" />}
                  Aplicar y descargar PDF
                </button>
              </div>
            </div>
          )}

          {/* EXTRACT TEXT, METADATA & PNG */}
          {activeTool === 'extract' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="lg:col-span-4 space-y-5">
                <div className="rounded-lg border border-stone-200 bg-white p-5">
                  <h3 className="text-sm font-semibold text-stone-900">Metadatos internos</h3>
                  <dl className="mt-3 divide-y divide-stone-100 text-xs">
                    <div className="flex justify-between gap-2 py-2">
                      <dt className="text-stone-500">Título PDF</dt>
                      <dd className="text-right text-stone-800">{pdfMeta.title || '—'}</dd>
                    </div>
                    <div className="flex justify-between gap-2 py-2">
                      <dt className="text-stone-500">Autor PDF</dt>
                      <dd className="text-right text-stone-800">{pdfMeta.author || '—'}</dd>
                    </div>
                    <div className="flex justify-between gap-2 py-2">
                      <dt className="text-stone-500">Creador</dt>
                      <dd className="text-right text-stone-800">{pdfMeta.creator || '—'}</dd>
                    </div>
                  </dl>
                </div>

                <div className="rounded-lg border border-stone-200 bg-white p-5 space-y-3">
                  <h3 className="text-sm font-semibold text-stone-900">Exportar página a imagen PNG</h3>
                  <div className="flex items-center gap-2">
                    <label className="text-xs text-stone-600">Página:</label>
                    <input
                      type="number"
                      min={1}
                      max={activePdf.pageCount}
                      value={exportPngPage}
                      onChange={(e) => setExportPngPage(parseInt(e.target.value, 10) || 1)}
                      className="w-20 rounded border border-stone-300 px-2.5 py-1.5 font-mono text-xs tabular-nums"
                    />
                    <span className="font-mono text-xs text-stone-500">de {activePdf.pageCount}</span>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleDownloadPagePng}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-stone-300 bg-white px-4 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
                  >
                    <ImageIcon className="h-4 w-4" />
                    Descargar página como PNG
                  </button>
                </div>
              </div>

              <div className="lg:col-span-8 rounded-lg border border-stone-200 bg-white p-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-100 pb-4">
                  <h3 className="text-sm font-semibold text-stone-900">
                    Extracción de texto (primeras 30 páginas)
                  </h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleExtractText}
                      className="inline-flex items-center gap-1.5 rounded-md bg-[#1E3A8A] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#172D6B]"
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
                        className="inline-flex items-center gap-1.5 rounded-md border border-stone-200 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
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
                  className="mt-4 w-full rounded-md border border-stone-200 bg-stone-50/50 p-3.5 text-xs leading-relaxed text-stone-800 focus:border-[#1E3A8A] focus:outline-none"
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Mega PDF Picker Modal */}
      {showMegaPicker && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-2xl rounded-lg border border-stone-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-stone-200 px-5 py-4">
              <h3 className="text-base font-semibold text-stone-900">
                Seleccionar PDF del repositorio
              </h3>
              <button
                type="button"
                onClick={() => setShowMegaPicker(false)}
                className="text-xs font-medium text-stone-500 hover:text-stone-900"
              >
                Cerrar
              </button>
            </div>
            <div className="p-5">
              {choirItems.length > 0 && (
                <div className="mb-3 flex items-center gap-1 rounded-md bg-stone-100 p-1">
                  <button
                    type="button"
                    onClick={() => setPickerSource('mega')}
                    className={`flex-1 rounded py-1.5 text-xs font-medium transition-colors ${
                      pickerSource === 'mega' ? 'bg-white text-[#1E3A8A] shadow-xs' : 'text-stone-600'
                    }`}
                  >
                    Libros (Mega)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPickerSource('drive')}
                    className={`flex-1 rounded py-1.5 text-xs font-medium transition-colors ${
                      pickerSource === 'drive' ? 'bg-white text-[#1E3A8A] shadow-xs' : 'text-stone-600'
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
                    : 'Buscar libro PDF por título o tema...'
                }
                className="w-full rounded-md border border-stone-300 px-3.5 py-2 text-sm focus:border-[#1E3A8A] focus:outline-none"
                autoFocus
              />
              <ul className="mt-4 max-h-80 divide-y divide-stone-100 overflow-y-auto">
                {filteredMegaPdfs.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-stone-900">{item.cleanTitle}</p>
                      <p className="truncate text-xs text-stone-500">
                        {item.topic} · {formatBytes(item.size)}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={loadingMegaId === item.id}
                      onClick={() => handlePickMegaPdf(item)}
                      className="whitespace-nowrap shrink-0 rounded-md bg-[#1E3A8A] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#172D6B] disabled:opacity-50"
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
