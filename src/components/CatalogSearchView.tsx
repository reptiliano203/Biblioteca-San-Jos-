import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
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
} from 'lucide-react';
import type { CatalogItem, CatalogResponse } from '../types';
import { formatBytes, normalizeText } from '../utils/citationUtils';
import { warmMegaStreamNode } from '../utils/megaClient';

const PAGE_SIZE = 48;
const VIEW_MODE_KEY = 'bsj_catalog_view_mode_v1';

type SortKey = 'relevance' | 'title_asc' | 'year_desc' | 'size_desc';
type ViewMode = 'grid' | 'list';

interface CatalogSearchViewProps {
  title: string;
  heroImageSrc: string;
  heroImageAlt: string;
  searchPlaceholder: string;
  loadingTitle: string;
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
  '#6B2D24',
  '#23354A',
  '#2D4432',
  '#5A3D28',
  '#4A3348',
  '#3A3D42',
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
  heroImageSrc,
  heroImageAlt,
  searchPlaceholder,
  loadingTitle,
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
  const hoverWarmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scheduleWarm = (item: CatalogItem) => {
    if (hoverWarmTimerRef.current) clearTimeout(hoverWarmTimerRef.current);
    hoverWarmTimerRef.current = setTimeout(() => {
      warmMegaStreamNode(item);
    }, 120);
  };

  const cancelWarm = () => {
    if (hoverWarmTimerRef.current) {
      clearTimeout(hoverWarmTimerRef.current);
      hoverWarmTimerRef.current = null;
    }
  };

  useEffect(() => cancelWarm, []);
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
      <div className="space-y-5">
        {hasActiveFilters && (
          <button
            type="button"
            onClick={clearFilters}
            className="w-full rounded-md border border-[#D8CBB4] bg-[#FAF5EA] px-3 py-1.5 text-xs font-medium text-[#5C3F0E] hover:bg-[#EFE4CC]"
          >
            Limpiar filtros
          </button>
        )}

        <div>
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#6B5D50]">
            {facultyLabel}
          </h3>
          <div className="mt-1.5 max-h-56 space-y-0.5 overflow-y-auto pr-1">
            {catalog.facets.faculties.map((f) => {
              const active = selectedFaculty === f.name;
              return (
                <button
                  key={f.name}
                  type="button"
                  onClick={() => setSelectedFaculty(active ? '' : f.name)}
                  className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left text-xs transition-colors ${
                    active
                      ? 'bg-[#7C2D12] font-medium text-[#FFFDF8]'
                      : 'text-[#3D3127] hover:bg-[#EFE7D7]'
                  }`}
                >
                  <span className="truncate">{f.name}</span>
                  <span className={`font-mono text-[11px] tabular-nums ${active ? 'text-[#F3DFC1]' : 'text-[#8C7B6B]'}`}>
                    {f.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="border-t border-[#E4DAC8] pt-4">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#6B5D50]">
            {topicLabel}
          </h3>
          <div className="mt-1.5 max-h-60 space-y-0.5 overflow-y-auto pr-1">
            {catalog.facets.topics.map((t) => {
              const active = selectedTopic === t.name;
              return (
                <button
                  key={t.name}
                  type="button"
                  onClick={() => setSelectedTopic(active ? '' : t.name)}
                  className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left text-xs transition-colors ${
                    active
                      ? 'bg-[#7C2D12] font-medium text-[#FFFDF8]'
                      : 'text-[#3D3127] hover:bg-[#EFE7D7]'
                  }`}
                >
                  <span className="truncate">{t.name}</span>
                  <span className={`font-mono text-[11px] tabular-nums ${active ? 'text-[#F3DFC1]' : 'text-[#8C7B6B]'}`}>
                    {t.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="border-t border-[#E4DAC8] pt-4">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#6B5D50]">
            {genreLabel}
          </h3>
          <div className="mt-1.5 space-y-0.5">
            {catalog.facets.genres.map((g) => {
              const active = selectedGenre === g.name;
              return (
                <button
                  key={g.name}
                  type="button"
                  onClick={() => setSelectedGenre(active ? '' : g.name)}
                  className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left text-xs transition-colors ${
                    active
                      ? 'bg-[#7C2D12] font-medium text-[#FFFDF8]'
                      : 'text-[#3D3127] hover:bg-[#EFE7D7]'
                  }`}
                >
                  <span className="truncate">{g.name}</span>
                  <span className={`font-mono text-[11px] tabular-nums ${active ? 'text-[#F3DFC1]' : 'text-[#8C7B6B]'}`}>
                    {g.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="border-t border-[#E4DAC8] pt-4">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#6B5D50]">
            Formato
          </h3>
          <div className="mt-1.5 flex flex-wrap gap-1">
            {catalog.facets.extensions.slice(0, 10).map((ext) => {
              const active = selectedExt === ext.name;
              return (
                <button
                  key={ext.name}
                  type="button"
                  onClick={() => setSelectedExt(active ? '' : ext.name)}
                  className={`whitespace-nowrap shrink-0 rounded border px-2 py-0.5 font-mono text-[11px] tabular-nums transition-colors ${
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

        {catalog.facets.publishers.length > 0 && (
          <div className="border-t border-[#E4DAC8] pt-4">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#6B5D50]">
              {publisherLabel}
            </h3>
            <div className="mt-1.5 max-h-48 space-y-0.5 overflow-y-auto pr-1">
              {catalog.facets.publishers.map((p) => {
                const active = selectedPublisher === p.name;
                return (
                  <button
                    key={p.name}
                    type="button"
                    onClick={() => setSelectedPublisher(active ? '' : p.name)}
                    className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left text-xs transition-colors ${
                      active
                        ? 'bg-[#7C2D12] font-medium text-[#FFFDF8]'
                        : 'text-[#3D3127] hover:bg-[#EFE7D7]'
                    }`}
                  >
                    <span className="truncate">{p.name}</span>
                    <span className={`font-mono text-[11px] tabular-nums ${active ? 'text-[#F3DFC1]' : 'text-[#8C7B6B]'}`}>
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
    <main className="mx-auto max-w-[1400px] px-4 py-5 sm:px-6">
      {/* Compact Library Header & Search Bar */}
      <section className="overflow-hidden rounded-xl border border-[#D8CBB4] bg-[#FFFDF8] shadow-sm">
        <div className="relative flex min-h-[112px] items-end justify-between gap-4 overflow-hidden bg-gradient-to-br from-[#231710] via-[#3A2519] to-[#1A120C] px-5 py-5 sm:px-6">
          {!heroImgFailed && (
            <img
              src={heroImageSrc}
              alt={heroImageAlt}
              decoding="async"
              fetchPriority="high"
              referrerPolicy="no-referrer"
              onError={() => setHeroImgFailed(true)}
              className="pointer-events-none absolute inset-0 h-full w-full object-cover object-center opacity-70"
            />
          )}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#1B120C]/90 via-[#1B120C]/60 to-[#1B120C]/30"
          />

          <div className="relative z-10 flex items-baseline gap-3">
            <h1 className="text-2xl font-semibold tracking-tight text-[#FAF6EE] sm:text-3xl">
              {title}
            </h1>
            {catalog && (
              <span className="font-mono text-xs tabular-nums text-[#E6C98B]">
                {catalog.totalFiles.toLocaleString('es-ES')}
              </span>
            )}
          </div>

          {catalog && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="relative z-10 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#D4AF6A]/45 bg-[#231710]/75 px-3 py-1.5 text-xs font-medium text-[#FAF6EE] backdrop-blur-xs hover:bg-[#312117] disabled:opacity-50"
              title="Actualizar índice"
            >
              <RefreshCw className={`h-3.5 w-3.5 text-[#D4AF6A] ${loading ? 'animate-spin' : ''}`} />
              Actualizar
            </button>
          )}
        </div>

        {/* Search & View Strip */}
        <div className="flex flex-col gap-2.5 border-t border-[#E4DAC8] bg-[#FFFDF8] px-4 py-3 sm:flex-row sm:items-center sm:px-5">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8C7B6B]" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={searchPlaceholder}
              className="w-full rounded-md border border-[#D8CBB4] bg-[#FAF5EA]/60 py-2 pl-9 pr-3 text-sm text-[#1C1612] placeholder:text-[#8C7B6B] focus:border-[#7C2D12] focus:bg-[#FFFDF8] focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setMobileFiltersOpen(true)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#D8CBB4] bg-[#FAF5EA] px-3 py-2 text-xs font-medium text-[#3D3127] lg:hidden"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Filtros
            </button>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              aria-label="Ordenar"
              className="rounded-md border border-[#D8CBB4] bg-[#FAF5EA] px-2.5 py-2 text-xs font-medium text-[#3D3127] focus:border-[#7C2D12] focus:outline-none"
            >
              <option value="relevance">Relevancia</option>
              <option value="title_asc">Título A–Z</option>
              <option value="year_desc">Año</option>
              <option value="size_desc">Tamaño</option>
            </select>

            <div className="flex items-center gap-0.5 rounded-md border border-[#D8CBB4] bg-[#EFE7D7] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                className={`inline-flex items-center justify-center rounded px-2 py-1.5 transition-colors ${
                  viewMode === 'grid'
                    ? 'bg-[#FFFDF8] text-[#7C2D12] shadow-xs'
                    : 'text-[#6B5D50] hover:text-[#1C1612]'
                }`}
                aria-label="Tarjetas"
                title="Tarjetas"
              >
                <LayoutGrid className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`inline-flex items-center justify-center rounded px-2 py-1.5 transition-colors ${
                  viewMode === 'list'
                    ? 'bg-[#FFFDF8] text-[#7C2D12] shadow-xs'
                    : 'text-[#6B5D50] hover:text-[#1C1612]'
                }`}
                aria-label="Lista"
                title="Lista"
              >
                <List className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Content */}
      {loading && !catalog ? (
        <div className="mt-5 flex min-h-[300px] flex-col items-center justify-center gap-2.5 rounded-xl border border-[#D8CBB4] bg-[#FFFDF8]/95 p-8">
          <Loader2 className="h-6 w-6 animate-spin text-[#7C2D12]" />
          <p className="text-sm font-medium text-[#1C1612]">{loadingTitle}</p>
        </div>
      ) : error && !catalog ? (
        <div className="mx-auto mt-8 max-w-md rounded-xl border border-red-200 bg-[#FFFDF8] p-6 text-center shadow-xs">
          <AlertCircle className="mx-auto h-6 w-6 text-red-700" />
          <h2 className="mt-2 text-base font-semibold text-[#1C1612]">{errorTitle}</h2>
          <p className="mt-1 text-xs text-[#6B5D50]">{error}</p>
          <button
            type="button"
            onClick={onRefresh}
            className="mt-4 rounded-md bg-[#7C2D12] px-4 py-2 text-xs font-medium text-[#FFFDF8]"
          >
            Reintentar
          </button>
        </div>
      ) : (
        <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Sidebar */}
          <aside className="hidden lg:col-span-3 lg:block">
            <div className="sticky top-20 rounded-xl border border-[#D8CBB4] bg-[#FFFDF8]/95 p-4 shadow-xs">
              {renderFilterSidebar()}
            </div>
          </aside>

          {/* Results */}
          <div className="lg:col-span-9">
            {error && (
              <div className="mb-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                {error}
              </div>
            )}

            <div className="mb-3 flex items-center justify-between gap-2 rounded-lg border border-[#D8CBB4] bg-[#FFFDF8]/95 px-3.5 py-2">
              <span className="font-mono text-[11px] tabular-nums text-[#5A4C40]">
                {filteredItems.length.toLocaleString('es-ES')} resultados · {page}/{totalPages}
              </span>

              {totalPages > 1 && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="flex h-7 w-7 items-center justify-center rounded border border-[#D8CBB4] bg-[#FAF5EA] text-[#3D3127] hover:bg-[#EFE7D7] disabled:opacity-40"
                    aria-label="Anterior"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="flex h-7 w-7 items-center justify-center rounded border border-[#D8CBB4] bg-[#FAF5EA] text-[#3D3127] hover:bg-[#EFE7D7] disabled:opacity-40"
                    aria-label="Siguiente"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>

            {pagedItems.length === 0 ? (
              <div className="rounded-xl border border-[#D8CBB4] bg-[#FFFDF8] p-8 text-center shadow-xs">
                <p className="text-sm font-medium text-[#1C1612]">Sin resultados.</p>
                <button
                  type="button"
                  onClick={clearFilters}
                  className="mt-3 rounded-md bg-[#7C2D12] px-3.5 py-1.5 text-xs font-medium text-[#FFFDF8]"
                >
                  Restablecer filtros
                </button>
              </div>
            ) : viewMode === 'grid' ? (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {pagedItems.map((item) => {
                  const isPdf = item.extension.toLowerCase() === 'pdf';
                  const coverColor = getBookClothColor(`${item.topic}-${item.faculty}`);
                  return (
                    <article
                      key={item.id}
                      onMouseEnter={() => scheduleWarm(item)}
                      onMouseLeave={cancelWarm}
                      className="flex flex-col overflow-hidden rounded-lg border border-[#D8CBB4] bg-[#FFFDF8] transition-shadow hover:shadow-md"
                    >
                      <div className="h-1.5 w-full" style={{ backgroundColor: coverColor }} />
                      <div className="flex flex-1 flex-col p-3">
                        <p className="truncate text-[10px] font-medium text-[#7C2D12]">
                          {item.topic}
                          <span className="font-mono font-normal text-[#8C7B6B]">
                            {' · '}
                            {item.extension.toUpperCase()}
                            {item.size > 0 ? ` · ${formatBytes(item.size)}` : ''}
                          </span>
                        </p>

                        <h2 className="mt-1 line-clamp-2 font-serif text-[14px] font-semibold leading-snug text-[#1C1612]">
                          <button
                            type="button"
                            onClick={() => onPreview(item)}
                            className="text-left hover:text-[#7C2D12] hover:underline"
                          >
                            {item.cleanTitle}
                          </button>
                        </h2>

                        <p className="mt-0.5 truncate text-[11px] text-[#6B5D50]">
                          {item.author || item.publisher || item.faculty}
                          {item.year ? ` · ${item.year}` : ''}
                        </p>

                        <div className="mt-auto flex items-center gap-1 pt-2.5">
                          <button
                            type="button"
                            onClick={() => onPreview(item)}
                            className="inline-flex flex-1 items-center justify-center gap-1 whitespace-nowrap rounded bg-[#7C2D12] px-2 py-1 text-[11px] font-medium text-[#FFFDF8] hover:bg-[#5F210C]"
                          >
                            <Eye className="h-3 w-3" />
                            Leer
                          </button>
                          <button
                            type="button"
                            onClick={() => onCite(item)}
                            className="inline-flex h-6.5 w-6.5 shrink-0 items-center justify-center rounded border border-[#D8CBB4] bg-[#FAF5EA] text-[#3D3127] hover:bg-[#EFE7D7]"
                            title="Citar"
                            aria-label="Citar"
                          >
                            <Quote className="h-3 w-3" />
                          </button>
                          {isPdf && (
                            <button
                              type="button"
                              onClick={() => onOpenPdfTools(item)}
                              className="inline-flex h-6.5 w-6.5 shrink-0 items-center justify-center rounded border border-[#D8CBB4] bg-[#FAF5EA] text-[#3D3127] hover:bg-[#EFE7D7]"
                              title="Herramientas PDF"
                              aria-label="Herramientas PDF"
                            >
                              <Wrench className="h-3 w-3" />
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={downloadingId === item.id}
                            onClick={() => onDownload(item)}
                            className="inline-flex h-6.5 w-6.5 shrink-0 items-center justify-center rounded border border-[#D8CBB4] bg-[#FAF5EA] text-[#3D3127] hover:bg-[#EFE7D7] disabled:opacity-50"
                            title="Descargar"
                            aria-label="Descargar"
                          >
                            {downloadingId === item.id ? (
                              <Loader2 className="h-3 w-3 animate-spin text-[#7C2D12]" />
                            ) : (
                              <Download className="h-3 w-3" />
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
                      onMouseEnter={() => scheduleWarm(item)}
                      onMouseLeave={cancelWarm}
                      className="flex items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-[#FAF5EA]/80"
                    >
                      <div className="min-w-0 flex-1">
                        <h2 className="truncate font-serif text-sm font-semibold text-[#1C1612]">
                          <button
                            type="button"
                            onClick={() => onPreview(item)}
                            className="text-left hover:text-[#7C2D12] hover:underline"
                          >
                            {item.cleanTitle}
                          </button>
                        </h2>
                        <p className="truncate text-[11px] text-[#6B5D50]">
                          <span className="font-medium text-[#7C2D12]">{item.topic}</span>
                          {item.author ? ` · ${item.author}` : ''}
                          {item.year ? ` · ${item.year}` : ''}
                          <span className="font-mono tabular-nums">
                            {' · '}
                            {item.extension.toUpperCase()}
                            {item.size > 0 ? ` · ${formatBytes(item.size)}` : ''}
                          </span>
                        </p>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => onPreview(item)}
                          className="inline-flex items-center gap-1 whitespace-nowrap rounded bg-[#7C2D12] px-2.5 py-1 text-[11px] font-medium text-[#FFFDF8] hover:bg-[#5F210C]"
                        >
                          <Eye className="h-3 w-3" />
                          Leer
                        </button>
                        <button
                          type="button"
                          onClick={() => onCite(item)}
                          className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#D8CBB4] bg-[#FAF5EA] text-[#3D3127] hover:bg-[#EFE7D7]"
                          title="Citar"
                          aria-label="Citar"
                        >
                          <Quote className="h-3 w-3" />
                        </button>
                        {isPdf && (
                          <button
                            type="button"
                            onClick={() => onOpenPdfTools(item)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#D8CBB4] bg-[#FAF5EA] text-[#3D3127] hover:bg-[#EFE7D7]"
                            title="Herramientas PDF"
                            aria-label="Herramientas PDF"
                          >
                            <Wrench className="h-3 w-3" />
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={downloadingId === item.id}
                          onClick={() => onDownload(item)}
                          className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#D8CBB4] bg-[#FAF5EA] text-[#3D3127] hover:bg-[#EFE7D7] disabled:opacity-50"
                          title="Descargar"
                          aria-label="Descargar"
                        >
                          {downloadingId === item.id ? (
                            <Loader2 className="h-3 w-3 animate-spin text-[#7C2D12]" />
                          ) : (
                            <Download className="h-3 w-3" />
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
              <div className="mt-4 flex items-center justify-between gap-2 rounded-lg border border-[#D8CBB4] bg-[#FFFDF8]/95 px-3.5 py-2">
                <span className="font-mono text-[11px] tabular-nums text-[#5A4C40]">
                  {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, filteredItems.length)} /{' '}
                  {filteredItems.length.toLocaleString('es-ES')}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => {
                      setPage((p) => Math.max(1, p - 1));
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="rounded border border-[#D8CBB4] bg-[#FAF5EA] px-2.5 py-1 text-xs font-medium text-[#3D3127] hover:bg-[#EFE7D7] disabled:opacity-40"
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
                    className="rounded border border-[#D8CBB4] bg-[#FAF5EA] px-2.5 py-1 text-xs font-medium text-[#3D3127] hover:bg-[#EFE7D7] disabled:opacity-40"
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
          <div className="h-full w-80 max-w-full overflow-y-auto border-r border-[#D8CBB4] bg-[#FFFDF8] p-4 shadow-2xl">
            <div className="mb-3 flex items-center justify-between border-b border-[#E4DAC8] pb-2.5">
              <h2 className="font-serif text-base font-semibold text-[#1C1612]">Filtros</h2>
              <button
                type="button"
                onClick={() => setMobileFiltersOpen(false)}
                className="rounded p-1 text-[#6B5D50] hover:bg-[#EFE7D7]"
                aria-label="Cerrar filtros"
              >
                <X className="h-4 w-4" />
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
