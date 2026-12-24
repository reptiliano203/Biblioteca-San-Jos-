import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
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
  Loader2,
  AlertCircle,
  LayoutGrid,
  List,
  BookOpen,
  Music,
} from 'lucide-react';
import type { CatalogItem, CatalogResponse } from '../types';
import { formatBytes, normalizeText } from '../utils/citationUtils';

const PAGE_SIZE = 36;
const VIEW_MODE_KEY = 'bsj_catalog_view_mode_v1';

type SortKey = 'relevance' | 'title_asc' | 'year_desc' | 'size_desc';
type ViewMode = 'grid' | 'list';

interface CatalogSearchViewProps {
  title: string;
  eyebrow: string;
  heroImageSrc: string;
  heroImageAlt: string;
  heroDescription: string;
  modeIcon: 'book' | 'music';
  subtitleLoading: string;
  searchPlaceholder: string;
  loadingTitle: string;
  loadingSubtitle: string;
  errorTitle: string;
  facultyLabel: string;
  topicLabel: string;
  genreLabel: string;
  publisherLabel: string;
  catalog: CatalogResponse | null;
  loading: boolean;
  error: string;
  downloadingId: string;
  onRefresh: () => void;
  onPreview: (item: CatalogItem) => void;
  onCite: (item: CatalogItem) => void;
  onOpenPdfTools: (item: CatalogItem) => void;
  onDownload: (item: CatalogItem) => void;
}

const BOOK_CLOTH_COLORS = [
  '#6B2D24', // Oxblood leather
  '#23354A', // Archival navy cloth
  '#2D4432', // Library forest green
  '#5A3D28', // Aged calfskin brown
  '#4A3348', // Muted plum binding
  '#3A3D42', // Slate buckram
];

function getBookClothColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return BOOK_CLOTH_COLORS[Math.abs(hash) % BOOK_CLOTH_COLORS.length];
}

export const CatalogSearchView: React.FC<CatalogSearchViewProps> = ({
  title,
  eyebrow,
  heroImageSrc,
  heroImageAlt,
  heroDescription,
  modeIcon,
  subtitleLoading,
  searchPlaceholder,
  loadingTitle,
  loadingSubtitle,
  errorTitle,
  facultyLabel,
  topicLabel,
  genreLabel,
  publisherLabel,
  catalog,
  loading,
  error,
  downloadingId,
  onRefresh,
  onPreview,
  onCite,
  onOpenPdfTools,
  onDownload,
}) => {
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [selectedFaculty, setSelectedFaculty] = useState('');
  const [selectedTopic, setSelectedTopic] = useState('');
  const [selectedGenre, setSelectedGenre] = useState('');
  const [selectedExt, setSelectedExt] = useState('');
  const [selectedPublisher, setSelectedPublisher] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('relevance');
  const [page, setPage] = useState(1);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    try {
      const saved = localStorage.getItem(VIEW_MODE_KEY);
      return saved === 'list' ? 'list' : 'grid';
    } catch {
      return 'grid';
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(VIEW_MODE_KEY, viewMode);
    } catch {
      // ignore storage errors
    }
  }, [viewMode]);

  useEffect(() => {
    if (!mobileFiltersOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileFiltersOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileFiltersOpen]);

  const filteredItems = useMemo(() => {
    if (!catalog) return [];
    const tokens = normalizeText(deferredQuery)
      .split(/\s+/)
      .filter(Boolean);

    const list = catalog.items.filter((item) => {
      if (selectedFaculty && item.faculty !== selectedFaculty) return false;
      if (selectedTopic && item.topic !== selectedTopic) return false;
      if (selectedGenre && item.genre !== selectedGenre) return false;
      if (selectedExt && item.extension.toUpperCase() !== selectedExt) return false;
      if (selectedPublisher && item.publisher !== selectedPublisher) return false;

      if (tokens.length > 0) {
        const haystack =
          item.searchIndex ||
          normalizeText(
            `${item.cleanTitle} ${item.name} ${item.author} ${item.topic} ${item.genre} ${item.publisher} ${item.year} ${item.extension} ${item.folderPath.join(' ')}`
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
    deferredQuery,
    selectedFaculty,
    selectedTopic,
    selectedGenre,
    selectedExt,
    selectedPublisher,
    sortBy,
  ]);

  useEffect(() => {
    setPage(1);
  }, [deferredQuery, selectedFaculty, selectedTopic, selectedGenre, selectedExt, selectedPublisher, sortBy]);

  useEffect(() => {
    setPage(1);
  }, [catalog?.url]);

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

  const renderFilterSidebar = () => {
    if (!catalog) return null;
    return (
      <div className="space-y-6">
        {hasActiveFilters && (
          <button
            type="button"
            onClick={clearFilters}
            className="w-full rounded-md border border-[#D8CBB4] bg-[#FAF5EA] px-3 py-2 text-xs font-medium text-[#5C3F0E] transition-colors hover:bg-[#EFE4CC]"
          >
            Limpiar todos los filtros
          </button>
        )}

        {/* Colección / Carpeta */}
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B5D50]">
            {facultyLabel}
          </h3>
          <div className="mt-2 max-h-60 space-y-0.5 overflow-y-auto pr-1">
            {catalog.facets.faculties.map((f) => {
              const active = selectedFaculty === f.name;
              return (
                <button
                  key={f.name}
                  type="button"
                  onClick={() => setSelectedFaculty(active ? '' : f.name)}
                  className={`flex w-full items-center justify-between gap-2 rounded px-2.5 py-1.5 text-left text-xs transition-colors ${
                    active
                      ? 'bg-[#7C2D12] font-medium text-[#FFFDF8]'
                      : 'text-[#3D3127] hover:bg-[#EFE7D7]'
                  }`}
                >
                  <span className="truncate">{f.name}</span>
                  <span className={`font-mono tabular-nums ${active ? 'text-[#F3DFC1]' : 'text-[#8C7B6B]'}`}>
                    {f.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Temas */}
        <div className="border-t border-[#E4DAC8] pt-5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B5D50]">
            {topicLabel}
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
                      ? 'bg-[#7C2D12] font-medium text-[#FFFDF8]'
                      : 'text-[#3D3127] hover:bg-[#EFE7D7]'
                  }`}
                >
                  <span className="truncate">{t.name}</span>
                  <span className={`font-mono tabular-nums ${active ? 'text-[#F3DFC1]' : 'text-[#8C7B6B]'}`}>
                    {t.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Géneros */}
        <div className="border-t border-[#E4DAC8] pt-5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B5D50]">
            {genreLabel}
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
                      ? 'bg-[#7C2D12] font-medium text-[#FFFDF8]'
                      : 'text-[#3D3127] hover:bg-[#EFE7D7]'
                  }`}
                >
                  <span className="truncate">{g.name}</span>
                  <span className={`font-mono tabular-nums ${active ? 'text-[#F3DFC1]' : 'text-[#8C7B6B]'}`}>
                    {g.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Formatos */}
        <div className="border-t border-[#E4DAC8] pt-5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B5D50]">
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
                      ? 'border-[#7C2D12] bg-[#7C2D12] text-[#FFFDF8]'
                      : 'border-[#D8CBB4] bg-[#FAF5EA] text-[#3D3127] hover:bg-[#EFE7D7]'
                  }`}
                >
                  {ext.name} ({ext.count})
                </button>
              );
            })}
          </div>
        </div>

        {/* Editoriales / Autores */}
        {catalog.facets.publishers.length > 0 && (
          <div className="border-t border-[#E4DAC8] pt-5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B5D50]">
              {publisherLabel}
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
                        ? 'bg-[#7C2D12] font-medium text-[#FFFDF8]'
                        : 'text-[#3D3127] hover:bg-[#EFE7D7]'
                    }`}
                  >
                    <span className="truncate">{p.name}</span>
                    <span className={`font-mono tabular-nums ${active ? 'text-[#F3DFC1]' : 'text-[#8C7B6B]'}`}>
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
    <main className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6 sm:py-8">
      {/* Editorial Library Hero Banner */}
      <section className="overflow-hidden rounded-xl border border-[#D8CBB4] bg-[#FFFDF8] shadow-sm">
        <div className="relative flex min-h-[210px] flex-col justify-end overflow-hidden bg-gradient-to-br from-[#231710] via-[#3A2519] to-[#1A120C] px-6 py-7 sm:px-8 sm:py-8">
          {!heroImgFailed && (
            <img
              src={heroImageSrc}
              alt={heroImageAlt}
              referrerPolicy="no-referrer"
              onError={() => setHeroImgFailed(true)}
              className="pointer-events-none absolute inset-0 h-full w-full object-cover object-center opacity-70"
            />
          )}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#1B120C]/92 via-[#1B120C]/65 to-[#1B120C]/35"
          />

          <div className="relative z-10 flex flex-wrap items-end justify-between gap-4">
            <div className="max-w-2xl">
              <p className="text-xs font-medium tracking-wide text-[#E6C98B]">
                {eyebrow}
                {' · '}
                {catalog
                  ? `${catalog.rootName} · ${catalog.totalFiles.toLocaleString('es-ES')} documentos en ${catalog.totalFolders} carpetas`
                  : subtitleLoading}
              </p>
              <h1 className="mt-1.5 text-3xl font-semibold tracking-tight text-[#FAF6EE] sm:text-4xl">
                {title}
              </h1>
              <p className="mt-2 max-w-xl text-sm leading-relaxed text-[#E7DDD0]">
                {heroDescription}
              </p>
            </div>

            {catalog && (
              <button
                type="button"
                onClick={onRefresh}
                disabled={loading}
                className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#D4AF6A]/45 bg-[#231710]/75 px-3.5 py-2 text-xs font-medium text-[#FAF6EE] backdrop-blur-xs transition-colors hover:bg-[#312117] disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 text-[#D4AF6A] ${loading ? 'animate-spin' : ''}`} />
                Actualizar índice
              </button>
            )}
          </div>
        </div>

        {/* Integrated Search & View Control Strip */}
        <div className="flex flex-col gap-3 border-t border-[#E4DAC8] bg-[#FFFDF8] px-4 py-4 sm:flex-row sm:items-center sm:px-6">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8C7B6B]" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={searchPlaceholder}
              className="w-full rounded-md border border-[#D8CBB4] bg-[#FAF5EA]/60 py-2.5 pl-10 pr-4 text-sm text-[#1C1612] placeholder:text-[#8C7B6B] transition-colors focus:border-[#7C2D12] focus:bg-[#FFFDF8] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setMobileFiltersOpen(true)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#D8CBB4] bg-[#FAF5EA] px-3.5 py-2.5 text-xs font-medium text-[#3D3127] lg:hidden"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Filtros
            </button>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              aria-label="Ordenar resultados"
              className="rounded-md border border-[#D8CBB4] bg-[#FAF5EA] px-3 py-2.5 text-xs font-medium text-[#3D3127] focus:border-[#7C2D12] focus:outline-none"
            >
              <option value="relevance">Orden: Relevancia</option>
              <option value="title_asc">Orden: Título A–Z</option>
              <option value="year_desc">Orden: Año más reciente</option>
              <option value="size_desc">Orden: Mayor tamaño</option>
            </select>

            <div className="flex items-center gap-0.5 rounded-md border border-[#D8CBB4] bg-[#EFE7D7] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                className={`inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  viewMode === 'grid'
                    ? 'bg-[#FFFDF8] text-[#7C2D12] shadow-xs'
                    : 'text-[#6B5D50] hover:text-[#1C1612]'
                }`}
                aria-label="Vista de estantería"
                title="Vista de estantería"
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                Estantería
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  viewMode === 'list'
                    ? 'bg-[#FFFDF8] text-[#7C2D12] shadow-xs'
                    : 'text-[#6B5D50] hover:text-[#1C1612]'
                }`}
                aria-label="Vista de lista"
                title="Vista de lista"
              >
                <List className="h-3.5 w-3.5" />
                Lista
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Catalog Loading / Error / Results */}
      {loading && !catalog ? (
        <div className="mt-6 flex min-h-[380px] flex-col items-center justify-center gap-3 rounded-xl border border-[#D8CBB4] bg-[#FFFDF8]/95 p-8 text-[#4A3D32] shadow-xs">
          <Loader2 className="h-7 w-7 animate-spin text-[#7C2D12]" />
          <p className="font-serif text-lg font-medium text-[#1C1612]">{loadingTitle}</p>
          <p className="text-xs text-[#6B5D50]">{loadingSubtitle}</p>
        </div>
      ) : error && !catalog ? (
        <div className="mx-auto mt-10 max-w-lg rounded-xl border border-red-200 bg-[#FFFDF8] p-7 text-center shadow-xs">
          <AlertCircle className="mx-auto h-7 w-7 text-red-700" />
          <h2 className="mt-3 text-lg font-semibold text-[#1C1612]">{errorTitle}</h2>
          <p className="mt-1 text-sm text-[#6B5D50]">{error}</p>
          <button
            type="button"
            onClick={onRefresh}
            className="mt-4 rounded-md bg-[#7C2D12] px-4 py-2 text-xs font-medium text-[#FFFDF8] hover:bg-[#5F210C]"
          >
            Reintentar conexión
          </button>
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Desktop Facet Rail */}
          <aside className="hidden lg:col-span-3 lg:block">
            <div className="sticky top-20 rounded-xl border border-[#D8CBB4] bg-[#FFFDF8]/95 p-5 shadow-xs">
              {renderFilterSidebar()}
            </div>
          </aside>

          {/* Results Area */}
          <div className="lg:col-span-9">
            {error && (
              <div className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
                Mostrando última copia guardada. No se pudo actualizar ahora: {error}
              </div>
            )}

            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#D8CBB4] bg-[#FFFDF8]/95 px-4 py-2.5">
              <p className="font-mono text-xs tabular-nums text-[#5A4C40]">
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
                    className="flex h-8 w-8 items-center justify-center rounded border border-[#D8CBB4] bg-[#FAF5EA] text-[#3D3127] hover:bg-[#EFE7D7] disabled:opacity-40"
                    aria-label="Página anterior"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <span className="px-2 font-mono text-xs tabular-nums text-[#5A4C40]">
                    {page} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="flex h-8 w-8 items-center justify-center rounded border border-[#D8CBB4] bg-[#FAF5EA] text-[#3D3127] hover:bg-[#EFE7D7] disabled:opacity-40"
                    aria-label="Página siguiente"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>

            {pagedItems.length === 0 ? (
              <div className="rounded-xl border border-[#D8CBB4] bg-[#FFFDF8] p-10 text-center shadow-xs">
                <p className="font-serif text-lg font-medium text-[#1C1612]">
                  No hay documentos que coincidan con tu búsqueda.
                </p>
                <p className="mt-1 text-xs text-[#6B5D50]">
                  Prueba a retirar alguno de los filtros de tema o género o usa términos más amplios.
                </p>
                <button
                  type="button"
                  onClick={clearFilters}
                  className="mt-4 rounded-md bg-[#7C2D12] px-4 py-2 text-xs font-medium text-[#FFFDF8] hover:bg-[#5F210C]"
                >
                  Restablecer filtros
                </button>
              </div>
            ) : viewMode === 'grid' ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {pagedItems.map((item) => {
                  const isPdf = item.extension.toLowerCase() === 'pdf';
                  const coverColor = getBookClothColor(`${item.topic}-${item.faculty}`);
                  const Icon = modeIcon === 'music' ? Music : BookOpen;
                  return (
                    <article
                      key={item.id}
                      className="flex flex-col overflow-hidden rounded-lg border border-[#D8CBB4] bg-[#FFFDF8] shadow-xs transition-transform duration-150 hover:-translate-y-0.5 hover:shadow-md"
                    >
                      {/* Subtle cloth-bound book header strip */}
                      <div
                        className="flex items-center justify-between px-4 py-2.5 text-[#FAF6EE]"
                        style={{ backgroundColor: coverColor }}
                      >
                        <span className="inline-flex min-w-0 items-center gap-1.5 truncate text-[11px] font-medium tracking-wide text-[#F3DFC1]">
                          <Icon className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{item.topic}</span>
                        </span>
                        <span className="ml-2 shrink-0 font-mono text-[10px] uppercase tracking-wider text-[#FAF6EE]/85">
                          {item.extension}
                        </span>
                      </div>

                      {/* Book Card Body */}
                      <div className="flex flex-1 flex-col p-4">
                        <p className="truncate text-[11px] text-[#6B5D50]">
                          {item.genre}
                          {item.year ? ` · ${item.year}` : ''}
                          {item.size > 0
                            ? ` · ${formatBytes(item.size)}`
                            : item.lastModified
                              ? ` · ${item.lastModified}`
                              : ''}
                        </p>

                        <h2 className="mt-1.5 line-clamp-2 font-serif text-base font-semibold leading-snug text-[#1C1612]">
                          <button
                            type="button"
                            onClick={() => onPreview(item)}
                            className="text-left hover:text-[#7C2D12] hover:underline"
                          >
                            {item.cleanTitle}
                          </button>
                        </h2>

                        <p className="mt-1.5 line-clamp-1 text-xs text-[#5A4C40]">
                          {item.author || item.publisher || item.faculty}
                        </p>

                        <div className="mt-auto flex flex-wrap items-center gap-1.5 border-t border-[#EFE7D7] pt-3.5">
                          <button
                            type="button"
                            onClick={() => onPreview(item)}
                            className="inline-flex flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-md bg-[#7C2D12] px-2.5 py-1.5 text-xs font-medium text-[#FFFDF8] transition-colors hover:bg-[#5F210C]"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Leer
                          </button>
                          <button
                            type="button"
                            onClick={() => onCite(item)}
                            className="inline-flex items-center justify-center gap-1 whitespace-nowrap shrink-0 rounded-md border border-[#D8CBB4] bg-[#FAF5EA] px-2.5 py-1.5 text-xs font-medium text-[#3D3127] hover:bg-[#EFE7D7]"
                            title="Generar cita"
                          >
                            <Quote className="h-3.5 w-3.5" />
                            Citar
                          </button>
                          {isPdf && (
                            <button
                              type="button"
                              onClick={() => onOpenPdfTools(item)}
                              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[#D8CBB4] bg-[#FAF5EA] text-[#3D3127] hover:bg-[#EFE7D7]"
                              title="Abrir en Herramientas PDF"
                              aria-label="Abrir en Herramientas PDF"
                            >
                              <Wrench className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={downloadingId === item.id}
                            onClick={() => onDownload(item)}
                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[#D8CBB4] bg-[#FAF5EA] text-[#3D3127] hover:bg-[#EFE7D7] disabled:opacity-50"
                            title="Descargar archivo"
                            aria-label="Descargar archivo"
                          >
                            {downloadingId === item.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#7C2D12]" />
                            ) : (
                              <Download className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="divide-y divide-[#E4DAC8] overflow-hidden rounded-xl border border-[#D8CBB4] bg-[#FFFDF8] shadow-xs">
                {pagedItems.map((item) => {
                  const isPdf = item.extension.toLowerCase() === 'pdf';
                  return (
                    <article
                      key={item.id}
                      className="flex flex-col justify-between gap-4 px-5 py-4 transition-colors hover:bg-[#FAF5EA]/80 sm:flex-row sm:items-center"
                    >
                      <div className="min-w-0 flex-1">
                        {/* Unboxed inline metadata line (Zero-Pill Rule) */}
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#6B5D50]">
                          <span className="font-medium text-[#7C2D12]">{item.topic}</span>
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
                            {item.extension.toUpperCase()}
                            {item.size > 0
                              ? ` · ${formatBytes(item.size)}`
                              : item.lastModified
                                ? ` · ${item.lastModified}`
                                : ''}
                          </span>
                        </div>

                        <h2 className="mt-1 font-serif text-base font-semibold leading-snug text-[#1C1612]">
                          <button
                            type="button"
                            onClick={() => onPreview(item)}
                            className="text-left hover:text-[#7C2D12] hover:underline"
                          >
                            {item.cleanTitle}
                          </button>
                        </h2>

                        <p className="mt-1 truncate text-xs text-[#6B5D50]">
                          {item.author ? `${item.author} · ` : ''}
                          {item.folderPath.join(' / ')}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onPreview(item)}
                          className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#D8CBB4] bg-[#FAF5EA] px-3 py-1.5 text-xs font-medium text-[#3D3127] hover:bg-[#EFE7D7]"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Previsualizar
                        </button>
                        <button
                          type="button"
                          onClick={() => onCite(item)}
                          className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#D8CBB4] bg-[#FAF5EA] px-3 py-1.5 text-xs font-medium text-[#3D3127] hover:bg-[#EFE7D7]"
                        >
                          <Quote className="h-3.5 w-3.5" />
                          Citar
                        </button>
                        {isPdf && (
                          <button
                            type="button"
                            onClick={() => onOpenPdfTools(item)}
                            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#D8CBB4] bg-[#FAF5EA] px-2.5 py-1.5 text-xs font-medium text-[#3D3127] hover:bg-[#EFE7D7]"
                            title="Abrir en Herramientas PDF"
                          >
                            <Wrench className="h-3.5 w-3.5" />
                            PDF
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={downloadingId === item.id}
                          onClick={() => onDownload(item)}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#D8CBB4] bg-[#FAF5EA] text-[#5A4C40] hover:bg-[#EFE7D7] hover:text-[#1C1612] disabled:opacity-50"
                          title="Descargar archivo"
                          aria-label="Descargar archivo"
                        >
                          {downloadingId === item.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#7C2D12]" />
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
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#D8CBB4] bg-[#FFFDF8]/95 px-4 py-3">
                <span className="font-mono text-xs tabular-nums text-[#5A4C40]">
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
                    className="rounded-md border border-[#D8CBB4] bg-[#FAF5EA] px-3 py-1.5 text-xs font-medium text-[#3D3127] hover:bg-[#EFE7D7] disabled:opacity-40"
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
                    className="rounded-md border border-[#D8CBB4] bg-[#FAF5EA] px-3 py-1.5 text-xs font-medium text-[#3D3127] hover:bg-[#EFE7D7] disabled:opacity-40"
                  >
                    Siguiente
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Mobile Filters Drawer */}
      {mobileFiltersOpen && (
        <div
          className="fixed inset-0 z-50 flex bg-[#1C120B]/55 lg:hidden"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileFiltersOpen(false);
          }}
        >
          <div className="h-full w-80 max-w-full overflow-y-auto border-r border-[#D8CBB4] bg-[#FFFDF8] p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between border-b border-[#E4DAC8] pb-3">
              <h2 className="font-serif text-lg font-semibold text-[#1C1612]">Filtros del archivo</h2>
              <button
                type="button"
                onClick={() => setMobileFiltersOpen(false)}
                className="rounded p-1.5 text-[#6B5D50] hover:bg-[#EFE7D7]"
                aria-label="Cerrar filtros"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {renderFilterSidebar()}
          </div>
          <div className="flex-1" onClick={() => setMobileFiltersOpen(false)} />
        </div>
      )}
    </main>
  );
};
