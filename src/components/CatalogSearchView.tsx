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
  Loader2,
  AlertCircle,
} from 'lucide-react';
import type { CatalogItem, CatalogResponse } from '../types';
import { formatBytes, normalizeText } from '../utils/citationUtils';

const PAGE_SIZE = 36;

type SortKey = 'relevance' | 'title_asc' | 'year_desc' | 'size_desc';

interface CatalogSearchViewProps {
  title: string;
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

export const CatalogSearchView: React.FC<CatalogSearchViewProps> = ({
  title,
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
  const [selectedFaculty, setSelectedFaculty] = useState('');
  const [selectedTopic, setSelectedTopic] = useState('');
  const [selectedGenre, setSelectedGenre] = useState('');
  const [selectedExt, setSelectedExt] = useState('');
  const [selectedPublisher, setSelectedPublisher] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('relevance');
  const [page, setPage] = useState(1);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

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
            className="w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
          >
            Limpiar todos los filtros
          </button>
        )}

        {/* Colección / Carpeta */}
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-500">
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

        {/* Editoriales / Autores */}
        {catalog.facets.publishers.length > 0 && (
          <div className="border-t border-stone-200 pt-5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-500">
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
    <main className="mx-auto max-w-[1400px] px-4 py-8 sm:px-6">
      {/* Search & Header Hero Strip */}
      <section className="border-b border-stone-200 pb-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs text-stone-500">
              {catalog
                ? `${catalog.rootName} · ${catalog.totalFiles.toLocaleString('es-ES')} documentos en ${catalog.totalFolders} carpetas`
                : subtitleLoading}
            </p>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight text-stone-900 sm:text-4xl">
              {title}
            </h1>
          </div>

          {catalog && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-stone-200 bg-white px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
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
              placeholder={searchPlaceholder}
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
      {loading && !catalog ? (
        <div className="flex min-h-[400px] flex-col items-center justify-center gap-3 text-stone-600">
          <Loader2 className="h-7 w-7 animate-spin text-[#1E3A8A]" />
          <p className="text-sm font-medium">{loadingTitle}</p>
          <p className="text-xs text-stone-500">{loadingSubtitle}</p>
        </div>
      ) : error ? (
        <div className="mx-auto mt-10 max-w-lg rounded-lg border border-red-200 bg-white p-6 text-center">
          <AlertCircle className="mx-auto h-7 w-7 text-red-600" />
          <h2 className="mt-3 text-lg font-semibold text-stone-900">{errorTitle}</h2>
          <p className="mt-1 text-sm text-stone-600">{error}</p>
          <button
            type="button"
            onClick={onRefresh}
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
                            {item.extension.toUpperCase()}
                            {item.size > 0 ? ` · ${formatBytes(item.size)}` : item.lastModified ? ` · ${item.lastModified}` : ''}
                          </span>
                        </div>

                        {/* Title */}
                        <h2 className="mt-1 text-base font-semibold leading-snug text-stone-900">
                          <button
                            type="button"
                            onClick={() => onPreview(item)}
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
                          onClick={() => onPreview(item)}
                          className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Previsualizar
                        </button>
                        <button
                          type="button"
                          onClick={() => onCite(item)}
                          className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
                        >
                          <Quote className="h-3.5 w-3.5" />
                          Citar
                        </button>
                        {isPdf && (
                          <button
                            type="button"
                            onClick={() => onOpenPdfTools(item)}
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
                          onClick={() => onDownload(item)}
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
    </main>
  );
};
