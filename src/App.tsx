import React, { useEffect, useMemo, useState } from 'react';
import {
  Search,
  Eye,
  Quote,
  Wrench,
  Download,
  SlidersHorizontal,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  X,
  Copy,
  Check,
  Trash2,
  FolderTree,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import type {
  CatalogItem,
  CatalogResponse,
  CitationFormat,
  CitationMetadata,
} from './types';
import {
  formatBytes,
  formatCitation,
  normalizeText,
  triggerTextDownload,
} from './utils/citationUtils';
import {
  DEFAULT_MEGA_URL,
  downloadMegaFileToDisk,
  loadMegaCatalogClient,
} from './utils/megaClient';
import { CitationModal } from './components/CitationModal';
import { PreviewDrawer } from './components/PreviewDrawer';
import { PdfToolsStudio } from './components/PdfToolsStudio';

const CITATIONS_STORAGE_KEY = 'bsj_saved_citations_v1';
const PAGE_SIZE = 36;

type AppSection = 'catalog' | 'pdf' | 'citations';
type SortKey = 'relevance' | 'title_asc' | 'year_desc' | 'size_desc';

export default function App() {
  const [section, setSection] = useState<AppSection>('catalog');
  const [megaUrl, setMegaUrl] = useState(DEFAULT_MEGA_URL);
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [catalogError, setCatalogError] = useState('');

  // Search & Facets
  const [query, setQuery] = useState('');
  const [selectedFaculty, setSelectedFaculty] = useState('');
  const [selectedTopic, setSelectedTopic] = useState('');
  const [selectedGenre, setSelectedGenre] = useState('');
  const [selectedExt, setSelectedExt] = useState('');
  const [selectedPublisher, setSelectedPublisher] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('relevance');
  const [page, setPage] = useState(1);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  // Mega Source Modal
  const [showSourceModal, setShowSourceModal] = useState(false);
  const [urlInput, setUrlInput] = useState(DEFAULT_MEGA_URL);

  // Active item overlays / cross-tool handoffs
  const [citeItem, setCiteItem] = useState<CatalogItem | null>(null);
  const [previewItem, setPreviewItem] = useState<CatalogItem | null>(null);
  const [pdfPrefillItem, setPdfPrefillItem] = useState<CatalogItem | null>(null);
  const [pdfPrefillBytes, setPdfPrefillBytes] = useState<Uint8Array | null>(null);

  // Saved Citations in localStorage
  const [savedCitations, setSavedCitations] = useState<CitationMetadata[]>(() => {
    try {
      const raw = localStorage.getItem(CITATIONS_STORAGE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [citationListFormat, setCitationListFormat] = useState<CitationFormat>('APA');
  const [copiedAllCitations, setCopiedAllCitations] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(CITATIONS_STORAGE_KEY, JSON.stringify(savedCitations));
    } catch {
      // ignore storage quota errors
    }
  }, [savedCitations]);

  const [downloadingId, setDownloadingId] = useState('');

  const fetchCatalog = async (targetUrl: string, refresh = false) => {
    setLoadingCatalog(true);
    setCatalogError('');
    try {
      const data = await loadMegaCatalogClient(targetUrl, refresh);
      setCatalog(data);
      setMegaUrl(targetUrl);
      setPage(1);
    } catch (clientErr: any) {
      // Optional server fallback when running with Express backend
      try {
        const params = new URLSearchParams({
          url: targetUrl,
          ...(refresh ? { refresh: '1' } : {}),
        });
        const res = await fetch(`/api/mega/catalog?${params.toString()}`);
        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) {
          throw clientErr;
        }
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || clientErr?.message || 'No se pudo leer la carpeta de Mega.nz.');
        }
        setCatalog(data);
        setMegaUrl(targetUrl);
        setPage(1);
      } catch (err: any) {
        setCatalogError(clientErr?.message || err?.message || 'Error al conectar con Mega.nz.');
      }
    } finally {
      setLoadingCatalog(false);
    }
  };

  const handleDownloadItem = async (item: CatalogItem) => {
    setDownloadingId(item.id);
    try {
      await downloadMegaFileToDisk(item);
    } catch (err: any) {
      setCatalogError(err?.message || 'No se pudo descargar el archivo desde Mega.nz.');
    } finally {
      setDownloadingId('');
    }
  };

  useEffect(() => {
    fetchCatalog(DEFAULT_MEGA_URL, false);
  }, []);

  const filteredItems = useMemo(() => {
    if (!catalog) return [];
    const tokens = normalizeText(query)
      .split(/\s+/)
      .filter(Boolean);

    const list = catalog.items.filter((item) => {
      if (selectedFaculty && item.faculty !== selectedFaculty) return false;
      if (selectedTopic && item.topic !== selectedTopic) return false;
      if (selectedGenre && item.genre !== selectedGenre) return false;
      if (selectedExt && item.extension.toUpperCase() !== selectedExt) return false;
      if (selectedPublisher && item.publisher !== selectedPublisher) return false;

      if (tokens.length > 0) {
        const haystack = normalizeText(
          `${item.cleanTitle} ${item.name} ${item.author} ${item.topic} ${item.genre} ${item.publisher} ${item.year} ${item.folderPath.join(' ')}`
        );
        for (const t of tokens) {
          if (!haystack.includes(t)) return false;
        }
      }
      return true;
    });

    if (sortBy === 'title_asc') {
      list.sort((a, b) => a.cleanTitle.localeCompare(b.cleanTitle, 'es'));
    } else if (sortBy === 'year_desc') {
      list.sort((a, b) => (parseInt(b.year || '0', 10) || 0) - (parseInt(a.year || '0', 10) || 0));
    } else if (sortBy === 'size_desc') {
      list.sort((a, b) => b.size - a.size);
    } else if (tokens.length > 0) {
      // Score exact title matches higher on relevance
      list.sort((a, b) => {
        const aTitle = normalizeText(a.cleanTitle);
        const bTitle = normalizeText(b.cleanTitle);
        const aHits = tokens.filter((t) => aTitle.includes(t)).length;
        const bHits = tokens.filter((t) => bTitle.includes(t)).length;
        return bHits - aHits;
      });
    }

    return list;
  }, [
    catalog,
    query,
    selectedFaculty,
    selectedTopic,
    selectedGenre,
    selectedExt,
    selectedPublisher,
    sortBy,
  ]);

  useEffect(() => {
    setPage(1);
  }, [query, selectedFaculty, selectedTopic, selectedGenre, selectedExt, selectedPublisher, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / PAGE_SIZE));
  const pagedItems = filteredItems.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const hasActiveFilters = Boolean(
    query || selectedFaculty || selectedTopic || selectedGenre || selectedExt || selectedPublisher
  );

  const clearFilters = () => {
    setQuery('');
    setSelectedFaculty('');
    setSelectedTopic('');
    setSelectedGenre('');
    setSelectedExt('');
    setSelectedPublisher('');
  };

  const savedCitationIds = useMemo(
    () => new Set(savedCitations.map((c) => c.id)),
    [savedCitations]
  );

  const handleSaveCitation = (meta: CitationMetadata) => {
    setSavedCitations((prev) => {
      const exists = prev.some((c) => c.id === meta.id);
      if (exists) {
        return prev.map((c) => (c.id === meta.id ? meta : c));
      }
      return [meta, ...prev];
    });
  };

  const handleSendToPdfTools = (item: CatalogItem, bytes?: Uint8Array) => {
    setPreviewItem(null);
    setPdfPrefillItem(item);
    setPdfPrefillBytes(bytes || null);
    setSection('pdf');
  };

  const renderFilterSidebar = () => {
    if (!catalog) return null;
    return (
      <div className="space-y-6">
        {hasActiveFilters && (
          <button
            type="button"
            onClick={clearFilters}
            className="w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
          >
            Limpiar todos los filtros
          </button>
        )}

        {/* Facultad */}
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-500">
            Colección / Facultad
          </h3>
          <div className="mt-2 space-y-0.5">
            {catalog.facets.faculties.map((f) => {
              const active = selectedFaculty === f.name;
              return (
                <button
                  key={f.name}
                  type="button"
                  onClick={() => setSelectedFaculty(active ? '' : f.name)}
                  className={`flex w-full items-center justify-between gap-2 rounded px-2.5 py-1.5 text-left text-xs transition-colors ${
                    active
                      ? 'bg-[#1E3A8A] font-medium text-white'
                      : 'text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  <span className="truncate">{f.name}</span>
                  <span className={`font-mono tabular-nums ${active ? 'text-blue-100' : 'text-stone-400'}`}>
                    {f.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Temas */}
        <div className="border-t border-stone-200 pt-5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-500">
            Temas
          </h3>
          <div className="mt-2 max-h-64 space-y-0.5 overflow-y-auto pr-1">
            {catalog.facets.topics.map((t) => {
              const active = selectedTopic === t.name;
              return (
                <button
                  key={t.name}
                  type="button"
                  onClick={() => setSelectedTopic(active ? '' : t.name)}
                  className={`flex w-full items-center justify-between gap-2 rounded px-2.5 py-1.5 text-left text-xs transition-colors ${
                    active
                      ? 'bg-[#1E3A8A] font-medium text-white'
                      : 'text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  <span className="truncate">{t.name}</span>
                  <span className={`font-mono tabular-nums ${active ? 'text-blue-100' : 'text-stone-400'}`}>
                    {t.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Géneros */}
        <div className="border-t border-stone-200 pt-5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-500">
            Géneros
          </h3>
          <div className="mt-2 space-y-0.5">
            {catalog.facets.genres.map((g) => {
              const active = selectedGenre === g.name;
              return (
                <button
                  key={g.name}
                  type="button"
                  onClick={() => setSelectedGenre(active ? '' : g.name)}
                  className={`flex w-full items-center justify-between gap-2 rounded px-2.5 py-1.5 text-left text-xs transition-colors ${
                    active
                      ? 'bg-[#1E3A8A] font-medium text-white'
                      : 'text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  <span className="truncate">{g.name}</span>
                  <span className={`font-mono tabular-nums ${active ? 'text-blue-100' : 'text-stone-400'}`}>
                    {g.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Formatos */}
        <div className="border-t border-stone-200 pt-5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-500">
            Formato de archivo
          </h3>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {catalog.facets.extensions.slice(0, 10).map((ext) => {
              const active = selectedExt === ext.name;
              return (
                <button
                  key={ext.name}
                  type="button"
                  onClick={() => setSelectedExt(active ? '' : ext.name)}
                  className={`whitespace-nowrap shrink-0 rounded border px-2.5 py-1 font-mono text-[11px] tabular-nums transition-colors ${
                    active
                      ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
                      : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-50'
                  }`}
                >
                  {ext.name} ({ext.count})
                </button>
              );
            })}
          </div>
        </div>

        {/* Editoriales */}
        {catalog.facets.publishers.length > 0 && (
          <div className="border-t border-stone-200 pt-5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-500">
              Editorial / Colección
            </h3>
            <div className="mt-2 max-h-52 space-y-0.5 overflow-y-auto pr-1">
              {catalog.facets.publishers.map((p) => {
                const active = selectedPublisher === p.name;
                return (
                  <button
                    key={p.name}
                    type="button"
                    onClick={() => setSelectedPublisher(active ? '' : p.name)}
                    className={`flex w-full items-center justify-between gap-2 rounded px-2.5 py-1.5 text-left text-xs transition-colors ${
                      active
                        ? 'bg-[#1E3A8A] font-medium text-white'
                        : 'text-stone-700 hover:bg-stone-100'
                    }`}
                  >
                    <span className="truncate">{p.name}</span>
                    <span className={`font-mono tabular-nums ${active ? 'text-blue-100' : 'text-stone-400'}`}>
                      {p.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-[#FCFCFB] text-[#111827]">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-stone-200 bg-white/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-[1400px] items-center justify-between gap-8 px-4 py-3.5 sm:px-6">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => setSection('catalog')}
            className="font-serif text-lg font-semibold tracking-tight text-stone-900 whitespace-nowrap shrink-0"
          >
            Biblioteca San José
          </button>

          {/* Zone 2: 4 single-line text nav links */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium">
            <button
              type="button"
              onClick={() => setSection('catalog')}
              className={`whitespace-nowrap shrink-0 border-b-2 py-1 transition-colors ${
                section === 'catalog'
                  ? 'border-[#1E3A8A] text-[#1E3A8A]'
                  : 'border-transparent text-stone-600 hover:text-stone-900'
              }`}
            >
              Catálogo
            </button>
            <button
              type="button"
              onClick={() => setSection('pdf')}
              className={`whitespace-nowrap shrink-0 border-b-2 py-1 transition-colors ${
                section === 'pdf'
                  ? 'border-[#1E3A8A] text-[#1E3A8A]'
                  : 'border-transparent text-stone-600 hover:text-stone-900'
              }`}
            >
              Herramientas PDF
            </button>
            <button
              type="button"
              onClick={() => setSection('citations')}
              className={`whitespace-nowrap shrink-0 border-b-2 py-1 transition-colors ${
                section === 'citations'
                  ? 'border-[#1E3A8A] text-[#1E3A8A]'
                  : 'border-transparent text-stone-600 hover:text-stone-900'
              }`}
            >
              Mis Citas ({savedCitations.length})
            </button>
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => {
                setUrlInput(megaUrl);
                setShowSourceModal(true);
              }}
              className="rounded-md bg-[#1E3A8A] px-4 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#172D6B]"
            >
              Carpeta Mega
            </button>
          </div>
        </div>

        {/* Mobile navigation row */}
        <div className="flex items-center justify-around border-t border-stone-100 px-2 py-1.5 md:hidden">
          {[
            { id: 'catalog', label: 'Catálogo' },
            { id: 'pdf', label: 'PDF' },
            { id: 'citations', label: `Citas (${savedCitations.length})` },
          ].map((nav) => (
            <button
              key={nav.id}
              type="button"
              onClick={() => setSection(nav.id as AppSection)}
              className={`whitespace-nowrap shrink-0 rounded px-2.5 py-1.5 text-xs font-medium ${
                section === nav.id ? 'bg-[#1E3A8A]/10 text-[#1E3A8A]' : 'text-stone-600'
              }`}
            >
              {nav.label}
            </button>
          ))}
        </div>
      </header>

      {/* MAIN CONTENT */}
      {section === 'catalog' && (
        <main className="mx-auto max-w-[1400px] px-4 py-8 sm:px-6">
          {/* Search & Header Hero Strip */}
          <section className="border-b border-stone-200 pb-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-xs text-stone-500">
                  {catalog
                    ? `${catalog.rootName} · ${catalog.totalFiles.toLocaleString('es-ES')} documentos en ${catalog.totalFolders} carpetas`
                    : 'Conectando con el repositorio digital de Mega.nz'}
                </p>
                <h1 className="mt-1 text-3xl font-semibold tracking-tight text-stone-900 sm:text-4xl">
                  Buscador de archivo académico
                </h1>
              </div>

              {catalog && (
                <button
                  type="button"
                  onClick={() => fetchCatalog(megaUrl, true)}
                  disabled={loadingCatalog}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-stone-200 bg-white px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingCatalog ? 'animate-spin' : ''}`} />
                  Actualizar índice
                </button>
              )}
            </div>

            {/* Search Input + Sort Row */}
            <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Buscar por título, autor, tema, género, editorial (Herder, Gredos, BAC, Schmaus, Trinidad)..."
                  className="w-full rounded-md border border-stone-300 bg-white py-2.5 pl-10 pr-4 text-sm text-stone-900 placeholder:text-stone-400 focus:border-[#1E3A8A] focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMobileFiltersOpen(true)}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-stone-300 bg-white px-3.5 py-2.5 text-xs font-medium text-stone-700 lg:hidden"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  Filtros
                </button>

                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortKey)}
                  aria-label="Ordenar resultados"
                  className="rounded-md border border-stone-300 bg-white px-3 py-2.5 text-xs font-medium text-stone-700 focus:border-[#1E3A8A] focus:outline-none"
                >
                  <option value="relevance">Orden: Relevancia</option>
                  <option value="title_asc">Orden: Título A–Z</option>
                  <option value="year_desc">Orden: Año más reciente</option>
                  <option value="size_desc">Orden: Mayor tamaño</option>
                </select>
              </div>
            </div>
          </section>

          {/* Catalog Loading / Error / Results */}
          {loadingCatalog && !catalog ? (
            <div className="flex min-h-[400px] flex-col items-center justify-center gap-3 text-stone-600">
              <Loader2 className="h-7 w-7 animate-spin text-[#1E3A8A]" />
              <p className="text-sm font-medium">
                Descifrando catálogo completo desde Mega.nz...
              </p>
              <p className="text-xs text-stone-500">
                Indexando carpetas, temas, géneros y colecciones editoriales.
              </p>
            </div>
          ) : catalogError ? (
            <div className="mx-auto mt-10 max-w-lg rounded-lg border border-red-200 bg-white p-6 text-center">
              <AlertCircle className="mx-auto h-7 w-7 text-red-600" />
              <h2 className="mt-3 text-lg font-semibold text-stone-900">
                No se pudo cargar la carpeta de Mega
              </h2>
              <p className="mt-1 text-sm text-stone-600">{catalogError}</p>
              <button
                type="button"
                onClick={() => fetchCatalog(megaUrl, true)}
                className="mt-4 rounded-md bg-[#1E3A8A] px-4 py-2 text-xs font-medium text-white"
              >
                Reintentar conexión
              </button>
            </div>
          ) : (
            <div className="mt-6 grid grid-cols-1 gap-8 lg:grid-cols-12">
              {/* Desktop Facet Rail */}
              <aside className="hidden lg:col-span-3 lg:block">
                <div className="sticky top-20 rounded-lg border border-stone-200 bg-white p-5">
                  {renderFilterSidebar()}
                </div>
              </aside>

              {/* Results List */}
              <div className="lg:col-span-9">
                {/* Active summary & pagination header */}
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <p className="font-mono text-xs tabular-nums text-stone-600">
                    {filteredItems.length.toLocaleString('es-ES')} resultados
                    {hasActiveFilters ? ' filtrados' : ' en el archivo'}
                    {' · '}
                    Página {page} de {totalPages}
                  </p>

                  {totalPages > 1 && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={page <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        className="flex h-8 w-8 items-center justify-center rounded border border-stone-200 bg-white text-stone-700 hover:bg-stone-50 disabled:opacity-40"
                        aria-label="Página anterior"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <span className="px-2 font-mono text-xs tabular-nums text-stone-600">
                        {page} / {totalPages}
                      </span>
                      <button
                        type="button"
                        disabled={page >= totalPages}
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        className="flex h-8 w-8 items-center justify-center rounded border border-stone-200 bg-white text-stone-700 hover:bg-stone-50 disabled:opacity-40"
                        aria-label="Página siguiente"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>

                {pagedItems.length === 0 ? (
                  <div className="rounded-lg border border-stone-200 bg-white p-10 text-center">
                    <p className="text-base font-medium text-stone-900">
                      No hay documentos que coincidan con tu búsqueda.
                    </p>
                    <p className="mt-1 text-xs text-stone-500">
                      Prueba a retirar alguno de los filtros de tema o género o usa términos más amplios.
                    </p>
                    <button
                      type="button"
                      onClick={clearFilters}
                      className="mt-4 rounded-md bg-[#1E3A8A] px-4 py-2 text-xs font-medium text-white"
                    >
                      Restablecer filtros
                    </button>
                  </div>
                ) : (
                  <div className="divide-y divide-stone-200 rounded-lg border border-stone-200 bg-white">
                    {pagedItems.map((item) => {
                      const isPdf = item.extension.toLowerCase() === 'pdf';
                      return (
                        <article
                          key={item.id}
                          className="flex flex-col justify-between gap-4 px-5 py-4 transition-colors hover:bg-stone-50/70 sm:flex-row sm:items-center"
                        >
                          <div className="min-w-0 flex-1">
                            {/* Unboxed inline metadata line (Zero-Pill Rule) */}
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-stone-500">
                              <span className="font-medium text-[#1E3A8A]">{item.topic}</span>
                              <span aria-hidden="true">·</span>
                              <span>{item.genre}</span>
                              {item.publisher && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{item.publisher}</span>
                                </>
                              )}
                              {item.year && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums">{item.year}</span>
                                </>
                              )}
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                {item.extension.toUpperCase()} · {formatBytes(item.size)}
                              </span>
                            </div>

                            {/* Title */}
                            <h2 className="mt-1 text-base font-semibold leading-snug text-stone-900">
                              <button
                                type="button"
                                onClick={() => setPreviewItem(item)}
                                className="text-left hover:text-[#1E3A8A] hover:underline"
                              >
                                {item.cleanTitle}
                              </button>
                            </h2>

                            {/* Author + Folder Breadcrumb */}
                            <p className="mt-1 truncate text-xs text-stone-500">
                              {item.author ? `${item.author} · ` : ''}
                              {item.folderPath.join(' / ')}
                            </p>
                          </div>

                          {/* Action Buttons */}
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => setPreviewItem(item)}
                              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              Previsualizar
                            </button>
                            <button
                              type="button"
                              onClick={() => setCiteItem(item)}
                              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
                            >
                              <Quote className="h-3.5 w-3.5" />
                              Citar
                            </button>
                            {isPdf && (
                              <button
                                type="button"
                                onClick={() => handleSendToPdfTools(item)}
                                className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
                                title="Abrir en Herramientas PDF"
                              >
                                <Wrench className="h-3.5 w-3.5" />
                                PDF
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={downloadingId === item.id}
                              onClick={() => handleDownloadItem(item)}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-stone-200 bg-white text-stone-600 hover:bg-stone-100 hover:text-stone-900 disabled:opacity-50"
                              title="Descargar archivo"
                              aria-label="Descargar archivo"
                            >
                              {downloadingId === item.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1E3A8A]" />
                              ) : (
                                <Download className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}

                {/* Bottom pagination */}
                {totalPages > 1 && (
                  <div className="mt-5 flex items-center justify-between border-t border-stone-200 pt-4">
                    <span className="font-mono text-xs tabular-nums text-stone-500">
                      Mostrando {(page - 1) * PAGE_SIZE + 1}–
                      {Math.min(page * PAGE_SIZE, filteredItems.length)} de{' '}
                      {filteredItems.length.toLocaleString('es-ES')}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={page <= 1}
                        onClick={() => {
                          setPage((p) => Math.max(1, p - 1));
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="rounded-md border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-40"
                      >
                        Anterior
                      </button>
                      <button
                        type="button"
                        disabled={page >= totalPages}
                        onClick={() => {
                          setPage((p) => Math.min(totalPages, p + 1));
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="rounded-md border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-40"
                      >
                        Siguiente
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </main>
      )}

      {section === 'pdf' && (
        <PdfToolsStudio
          catalogItems={catalog?.items || []}
          incomingItem={pdfPrefillItem}
          incomingBytes={pdfPrefillBytes}
        />
      )}

      {section === 'citations' && (
        <main className="mx-auto max-w-[1100px] px-4 py-8 sm:px-6">
          <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-stone-200 pb-5">
            <div>
              <h1 className="text-3xl font-semibold tracking-tight text-stone-900">
                Bibliografía y citas guardadas
              </h1>
              <p className="mt-1 text-sm text-stone-600">
                Reúne todas tus referencias académicas en formato APA, MLA, Chicago, ISO 690 o BibTeX para copiarlas o exportarlas.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 rounded-md bg-stone-100 p-1">
                {(['APA', 'MLA', 'Chicago', 'ISO690', 'BibTeX'] as CitationFormat[]).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => setCitationListFormat(fmt)}
                    className={`whitespace-nowrap shrink-0 rounded px-2.5 py-1 text-xs font-medium ${
                      citationListFormat === fmt
                        ? 'bg-white text-[#1E3A8A] shadow-xs'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    {fmt === 'ISO690' ? 'ISO 690' : fmt}
                  </button>
                ))}
              </div>

              {savedCitations.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={async () => {
                      const all = savedCitations
                        .map((c) => formatCitation(c, citationListFormat).replace(/\*/g, ''))
                        .join('\n\n');
                      await navigator.clipboard.writeText(all);
                      setCopiedAllCitations(true);
                      setTimeout(() => setCopiedAllCitations(false), 1800);
                    }}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-stone-300 bg-white px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
                  >
                    {copiedAllCitations ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedAllCitations ? 'Copiado todo' : 'Copiar todo'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const content = savedCitations
                        .map((c) => formatCitation(c, citationListFormat).replace(/\*/g, ''))
                        .join('\n\n');
                      const ext = citationListFormat === 'BibTeX' ? 'bib' : 'txt';
                      triggerTextDownload(`bibliografia.${ext}`, content);
                    }}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-[#1E3A8A] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#172D6B]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Exportar .{citationListFormat === 'BibTeX' ? 'bib' : 'txt'}
                  </button>
                </>
              )}
            </div>
          </div>

          {savedCitations.length === 0 ? (
            <div className="rounded-lg border border-dashed border-stone-300 bg-white/70 p-12 text-center">
              <Quote className="mx-auto h-8 w-8 text-stone-400" />
              <h2 className="mt-3 text-lg font-semibold text-stone-900">
                Aún no has guardado citas
              </h2>
              <p className="mt-1 text-sm text-stone-600">
                Pulsa «Citar» en cualquier documento del catálogo para añadirlo a tu bibliografía.
              </p>
              <button
                type="button"
                onClick={() => setSection('catalog')}
                className="mt-4 rounded-md bg-[#1E3A8A] px-4 py-2 text-xs font-medium text-white"
              >
                Ir al catálogo
              </button>
            </div>
          ) : (
            <ul className="divide-y divide-stone-200 rounded-lg border border-stone-200 bg-white">
              {savedCitations.map((c) => {
                const formatted = formatCitation(c, citationListFormat);
                return (
                  <li key={c.id} className="flex items-start justify-between gap-4 px-5 py-4">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs text-stone-500">
                        {c.topic || 'Biblioteca'} · {c.format}
                      </p>
                      <pre
                        className={`mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-stone-800 ${
                          citationListFormat === 'BibTeX' ? 'font-mono text-xs' : 'font-sans'
                        }`}
                      >
                        {formatted}
                      </pre>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setSavedCitations((prev) => prev.filter((item) => item.id !== c.id))
                      }
                      className="rounded p-2 text-stone-400 hover:bg-stone-100 hover:text-red-600"
                      aria-label="Eliminar cita"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </main>
      )}

      {/* Mobile Filters Drawer */}
      {mobileFiltersOpen && (
        <div className="fixed inset-0 z-50 flex bg-black/40 lg:hidden">
          <div className="h-full w-80 max-w-full overflow-y-auto bg-white p-5 shadow-xl">
            <div className="mb-4 flex items-center justify-between border-b border-stone-200 pb-3">
              <h2 className="text-base font-semibold text-stone-900">Filtros del catálogo</h2>
              <button
                type="button"
                onClick={() => setMobileFiltersOpen(false)}
                className="rounded p-1.5 text-stone-500 hover:bg-stone-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {renderFilterSidebar()}
          </div>
          <div className="flex-1" onClick={() => setMobileFiltersOpen(false)} />
        </div>
      )}

      {/* Mega Source Modal */}
      {showSourceModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-lg border border-stone-200 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <FolderTree className="h-5 w-5 text-[#1E3A8A]" />
                <h2 className="text-lg font-semibold text-stone-900">
                  Origen de carpeta Mega.nz
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowSourceModal(false)}
                className="rounded p-1 text-stone-500 hover:bg-stone-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-stone-600">
              Carpeta actualmente indexada. Puedes mantener la biblioteca predeterminada o pegar otro enlace público de carpeta de Mega.nz.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setShowSourceModal(false);
                fetchCatalog(urlInput.trim() || DEFAULT_MEGA_URL, true);
                setSection('catalog');
              }}
              className="mt-4 space-y-4"
            >
              <input
                type="url"
                required
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                className="w-full rounded-md border border-stone-300 px-3 py-2 font-mono text-xs text-stone-800 focus:border-[#1E3A8A] focus:outline-none"
              />
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setUrlInput(DEFAULT_MEGA_URL)}
                  className="text-xs font-medium text-stone-600 hover:text-stone-900 hover:underline"
                >
                  Restaurar biblioteca San José
                </button>
                <button
                  type="submit"
                  className="rounded-md bg-[#1E3A8A] px-4 py-2 text-xs font-medium text-white hover:bg-[#172D6B]"
                >
                  Indexar carpeta
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Overlays */}
      <CitationModal
        item={citeItem}
        onClose={() => setCiteItem(null)}
        onSaveCitation={handleSaveCitation}
        savedIds={savedCitationIds}
      />

      <PreviewDrawer
        item={previewItem}
        onClose={() => setPreviewItem(null)}
        onOpenCite={(item) => setCiteItem(item)}
        onSendToPdfTools={handleSendToPdfTools}
      />
    </div>
  );
}
