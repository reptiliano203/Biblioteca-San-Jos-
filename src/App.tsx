import React, { useEffect, useMemo, useState } from 'react';
import {
  Quote,
  Download,
  X,
  Copy,
  Check,
  Trash2,
  FolderTree,
} from 'lucide-react';
import type {
  CatalogItem,
  CatalogResponse,
  CitationFormat,
  CitationMetadata,
} from './types';
import {
  formatCitation,
  triggerTextDownload,
} from './utils/citationUtils';
import {
  DEFAULT_MEGA_URL,
  downloadMegaFileToDisk,
  loadMegaCatalogClient,
} from './utils/megaClient';
import {
  hydrateCatalogSearchIndex,
  readCatalogCache,
  writeCatalogCache,
} from './utils/catalogCache';
import { cachePdfBytesForItem } from './utils/pdfUtils';
import { CitationModal } from './components/CitationModal';
import { PreviewDrawer } from './components/PreviewDrawer';
import { PdfToolsStudio } from './components/PdfToolsStudio';
import { CatalogSearchView } from './components/CatalogSearchView';

const DEFAULT_DRIVE_URL =
  'https://drive.google.com/drive/folders/1UOebmXCpCdayOq8pn8jT4vn16F7RZmX1';
const CITATIONS_STORAGE_KEY = 'bsj_saved_citations_v1';

const BACKDROP_IMG = '/src/assets/images/library_backdrop_warm_1798144221540.jpg';
const LIBRARY_HERO_IMG = '/src/assets/images/library_hero_desk_1798144221955.jpg';
const CHOIR_HERO_IMG = '/src/assets/images/choir_hero_scores_1798144222889.jpg';

type AppSection = 'catalog' | 'coro' | 'pdf' | 'citations';

export default function App() {
  const [section, setSection] = useState<AppSection>('catalog');
  const [backdropFailed, setBackdropFailed] = useState(false);

  // Mega.nz Books Catalog state
  const [megaUrl, setMegaUrl] = useState(DEFAULT_MEGA_URL);
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [catalogError, setCatalogError] = useState('');

  // Google Drive Coro Catalog state
  const [driveUrl, setDriveUrl] = useState(DEFAULT_DRIVE_URL);
  const [driveCatalog, setDriveCatalog] = useState<CatalogResponse | null>(null);
  const [loadingDrive, setLoadingDrive] = useState(true);
  const [driveError, setDriveError] = useState('');

  // Source Modals
  const [showSourceModal, setShowSourceModal] = useState(false);
  const [urlInput, setUrlInput] = useState(DEFAULT_MEGA_URL);
  const [showDriveModal, setShowDriveModal] = useState(false);
  const [driveUrlInput, setDriveUrlInput] = useState(DEFAULT_DRIVE_URL);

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

  useEffect(() => {
    if (!showSourceModal && !showDriveModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowSourceModal(false);
        setShowDriveModal(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showSourceModal, showDriveModal]);

  const [downloadingId, setDownloadingId] = useState('');

  const fetchCatalog = async (targetUrl: string, refresh = false) => {
    const cacheKey = `mega:${targetUrl}`;
    let servedFromCache = false;

    if (!refresh) {
      const cached = await readCatalogCache(cacheKey);
      if (cached) {
        setCatalog(cached.payload);
        setMegaUrl(targetUrl);
        servedFromCache = true;
        if (cached.isFresh) {
          setLoadingCatalog(false);
          setCatalogError('');
          return;
        }
      }
    }

    setLoadingCatalog(true);
    setCatalogError('');
    try {
      const rawData = await loadMegaCatalogClient(targetUrl, refresh);
      const data = hydrateCatalogSearchIndex(rawData);
      setCatalog(data);
      setMegaUrl(targetUrl);
      void writeCatalogCache(cacheKey, data);
    } catch (clientErr: any) {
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
        const rawData = await res.json();
        if (!res.ok) {
          throw new Error(
            rawData.error || clientErr?.message || 'No se pudo leer la carpeta de Mega.nz.'
          );
        }
        const data = hydrateCatalogSearchIndex(rawData);
        setCatalog(data);
        setMegaUrl(targetUrl);
        void writeCatalogCache(cacheKey, data);
      } catch (err: any) {
        if (!servedFromCache) {
          setCatalogError(clientErr?.message || err?.message || 'Error al conectar con Mega.nz.');
        } else {
          setCatalogError(clientErr?.message || err?.message || 'No se pudo actualizar.');
        }
      }
    } finally {
      setLoadingCatalog(false);
    }
  };

  const fetchDriveCatalog = async (targetUrl: string, refresh = false) => {
    const cacheKey = `drive:${targetUrl}`;
    let servedFromCache = false;

    if (!refresh) {
      const cached = await readCatalogCache(cacheKey);
      if (cached) {
        setDriveCatalog(cached.payload);
        setDriveUrl(targetUrl);
        servedFromCache = true;
        if (cached.isFresh) {
          setLoadingDrive(false);
          setDriveError('');
          return;
        }
      }
    }

    setLoadingDrive(true);
    setDriveError('');
    try {
      const params = new URLSearchParams({
        url: targetUrl,
        ...(refresh ? { refresh: '1' } : {}),
      });
      const res = await fetch(`/api/drive/catalog?${params.toString()}`);
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error('No se recibió una respuesta válida del servidor para Google Drive.');
      }
      const rawData = await res.json();
      if (!res.ok) {
        throw new Error(rawData.error || 'No se pudo leer la carpeta de Google Drive.');
      }
      const data = hydrateCatalogSearchIndex(rawData);
      setDriveCatalog(data);
      setDriveUrl(targetUrl);
      void writeCatalogCache(cacheKey, data);
    } catch (err: any) {
      if (!servedFromCache) {
        setDriveError(err?.message || 'Error al conectar con Google Drive.');
      } else {
        setDriveError(err?.message || 'No se pudo actualizar.');
      }
    } finally {
      setLoadingDrive(false);
    }
  };

  const handleDownloadItem = async (item: CatalogItem) => {
    if (item.source === 'drive') {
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
    fetchDriveCatalog(DEFAULT_DRIVE_URL, false);
  }, []);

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
    if (bytes) {
      cachePdfBytesForItem(item, bytes);
    }
    setPreviewItem(null);
    setPdfPrefillItem(item);
    setPdfPrefillBytes(bytes || null);
    setSection('pdf');
  };

  return (
    <div className="relative flex min-h-screen flex-col text-[#1C1612]">
      {/* Fixed atmospheric background of classic bookshelves */}
      <div aria-hidden="true" className="library-backdrop-layer pointer-events-none fixed inset-0 -z-10 overflow-hidden">
        {!backdropFailed && (
          <img
            src={BACKDROP_IMG}
            alt=""
            referrerPolicy="no-referrer"
            onError={() => setBackdropFailed(true)}
            className="h-full w-full scale-105 object-cover object-center blur-[2px]"
          />
        )}
        <div className="absolute inset-0 bg-[#F6F1E7]/[0.86]" />
        <div className="absolute inset-0 bg-gradient-to-b from-[#231710]/20 via-transparent to-[#231710]/25" />
      </div>

      {/* Strict 3-Zone Top Bar Contract in Warm Walnut Wood */}
      <header className="sticky top-0 z-30 border-b border-[#B48A3E]/35 bg-[#231710]/96 text-[#FAF6EE] shadow-md backdrop-blur-xs">
        <div className="mx-auto flex max-w-[1400px] items-center justify-between gap-8 px-4 py-3.5 sm:px-6">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => setSection('catalog')}
            className="font-serif text-lg font-semibold tracking-tight text-[#FAF6EE] whitespace-nowrap shrink-0 transition-colors hover:text-[#E6C98B]"
          >
            Biblioteca San José
          </button>

          {/* Zone 2: 4 single-line text nav links */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium">
            {[
              { id: 'catalog', label: 'Librería' },
              { id: 'coro', label: 'Coro' },
              { id: 'pdf', label: 'Herramientas PDF' },
              { id: 'citations', label: `Mis Citas (${savedCitations.length})` },
            ].map((nav) => (
              <button
                key={nav.id}
                type="button"
                onClick={() => setSection(nav.id as AppSection)}
                className={`whitespace-nowrap shrink-0 border-b-2 py-1 transition-colors ${
                  section === nav.id
                    ? 'border-[#D4AF6A] text-[#F5E4C3]'
                    : 'border-transparent text-[#D8CBB9] hover:text-[#FAF6EE]'
                }`}
              >
                {nav.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <div className="flex items-center shrink-0">
            {section === 'coro' ? (
              <button
                type="button"
                onClick={() => {
                  setDriveUrlInput(driveUrl);
                  setShowDriveModal(true);
                }}
                className="rounded-md bg-[#B48A3E] px-4 py-2 text-xs font-semibold text-[#1C120B] whitespace-nowrap shrink-0 transition-colors hover:bg-[#CCA252]"
              >
                Carpeta Drive
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setUrlInput(megaUrl);
                  setShowSourceModal(true);
                }}
                className="rounded-md bg-[#B48A3E] px-4 py-2 text-xs font-semibold text-[#1C120B] whitespace-nowrap shrink-0 transition-colors hover:bg-[#CCA252]"
              >
                Carpeta Mega
              </button>
            )}
          </div>
        </div>

        {/* Mobile navigation row */}
        <div className="flex items-center justify-around border-t border-[#FAF6EE]/10 px-2 py-1.5 md:hidden">
          {[
            { id: 'catalog', label: 'Librería' },
            { id: 'coro', label: 'Coro' },
            { id: 'pdf', label: 'PDF' },
            { id: 'citations', label: `Citas (${savedCitations.length})` },
          ].map((nav) => (
            <button
              key={nav.id}
              type="button"
              onClick={() => setSection(nav.id as AppSection)}
              className={`whitespace-nowrap shrink-0 rounded px-2.5 py-1.5 text-xs font-medium ${
                section === nav.id ? 'bg-[#B48A3E]/25 text-[#F5E4C3]' : 'text-[#D8CBB9]'
              }`}
            >
              {nav.label}
            </button>
          ))}
        </div>
      </header>

      {/* MAIN CONTENT */}
      <div className="flex-1">
        {section === 'catalog' && (
          <CatalogSearchView
            title="Buscador"
            eyebrow="Fondo Académico"
            heroImageSrc={LIBRARY_HERO_IMG}
            heroImageAlt="Mesa de lectura en madera de nogal con libros académicos abiertos y lámpara de latón"
            heroDescription="Explora tratados de teología, filosofía, Sagrada Escritura y fuentes clásicas con previsualización inmediata, citas y herramientas PDF."
            modeIcon="book"
            subtitleLoading="Conectando con el repositorio digital de Mega.nz"
            searchPlaceholder="Buscar por título, autor, tema, género, editorial (Herder, Gredos, BAC, Schmaus, Trinidad)..."
            loadingTitle="Descifrando catálogo completo desde Mega.nz..."
            loadingSubtitle="Indexando carpetas, temas, géneros y colecciones editoriales."
            errorTitle="No se pudo cargar la carpeta de Mega"
            facultyLabel="Colección / Facultad"
            topicLabel="Temas"
            genreLabel="Géneros"
            publisherLabel="Editorial / Colección"
            catalog={catalog}
            loading={loadingCatalog}
            error={catalogError}
            downloadingId={downloadingId}
            onRefresh={() => fetchCatalog(megaUrl, true)}
            onPreview={(item) => setPreviewItem(item)}
            onCite={(item) => setCiteItem(item)}
            onOpenPdfTools={(item) => handleSendToPdfTools(item)}
            onDownload={handleDownloadItem}
          />
        )}

        {section === 'coro' && (
          <CatalogSearchView
            title="Buscador"
            eyebrow="Archivo Musical y Litúrgico"
            heroImageSrc={CHOIR_HERO_IMG}
            heroImageAlt="Partituras corales y litúrgicas abiertas sobre un facistol de madera en un coro histórico"
            heroDescription="Consulta partituras, salmos responsoriales, esquemas por tiempo litúrgico y cantos polifónicos listos para ensayar, citar o imprimir."
            modeIcon="music"
            subtitleLoading="Conectando con el archivo musical en Google Drive"
            searchPlaceholder="Buscar cantos, partituras, salmos, tiempos litúrgicos (Adviento, Cuaresma, Pascua, Taizé, Gabaráin)..."
            loadingTitle="Indexando repertorio del Coro desde Google Drive..."
            loadingSubtitle="Recorriendo carpetas de tiempos litúrgicos, salmos, graduales y partituras."
            errorTitle="No se pudo cargar la carpeta de Google Drive"
            facultyLabel="Carpeta / Sección"
            topicLabel="Tiempo / Tema litúrgico"
            genreLabel="Género / Recurso"
            publisherLabel="Autor / Colección"
            catalog={driveCatalog}
            loading={loadingDrive}
            error={driveError}
            downloadingId={downloadingId}
            onRefresh={() => fetchDriveCatalog(driveUrl, true)}
            onPreview={(item) => setPreviewItem(item)}
            onCite={(item) => setCiteItem(item)}
            onOpenPdfTools={(item) => handleSendToPdfTools(item)}
            onDownload={handleDownloadItem}
          />
        )}

        {section === 'pdf' && (
          <PdfToolsStudio
            catalogItems={catalog?.items || []}
            choirItems={driveCatalog?.items || []}
            incomingItem={pdfPrefillItem}
            incomingBytes={pdfPrefillBytes}
          />
        )}

        {section === 'citations' && (
          <main className="mx-auto max-w-[1100px] px-4 py-8 sm:px-6">
            <div className="mb-6 flex flex-wrap items-end justify-between gap-4 rounded-xl border border-[#D8CBB4] bg-[#FFFDF8]/95 px-6 py-5 shadow-xs">
              <div>
                <p className="text-xs font-medium text-[#7C2D12]">Referencias guardadas</p>
                <h1 className="mt-1 text-3xl font-semibold tracking-tight text-[#1C1612]">
                  Bibliografía y citas
                </h1>
                <p className="mt-1 text-sm text-[#6B5D50]">
                  Reúne todas tus referencias académicas en formato APA, MLA, Chicago, ISO 690 o BibTeX para copiarlas o exportarlas.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 rounded-md bg-[#EFE7D7] p-1">
                  {(['APA', 'MLA', 'Chicago', 'ISO690', 'BibTeX'] as CitationFormat[]).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => setCitationListFormat(fmt)}
                      className={`whitespace-nowrap shrink-0 rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                        citationListFormat === fmt
                          ? 'bg-[#FFFDF8] text-[#7C2D12] shadow-xs'
                          : 'text-[#5A4C40] hover:text-[#1C1612]'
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
                      className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#D8CBB4] bg-[#FAF5EA] px-3 py-2 text-xs font-medium text-[#3D3127] hover:bg-[#EFE7D7]"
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
                      className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-[#7C2D12] px-3.5 py-2 text-xs font-medium text-[#FFFDF8] hover:bg-[#5F210C]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Exportar .{citationListFormat === 'BibTeX' ? 'bib' : 'txt'}
                    </button>
                  </>
                )}
              </div>
            </div>

            {savedCitations.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#CBB99B] bg-[#FFFDF8]/95 p-12 text-center shadow-xs">
                <Quote className="mx-auto h-8 w-8 text-[#8C7B6B]" />
                <h2 className="mt-3 text-lg font-semibold text-[#1C1612]">
                  Aún no has guardado citas
                </h2>
                <p className="mt-1 text-sm text-[#6B5D50]">
                  Pulsa «Citar» en cualquier documento de la librería o del coro para añadirlo a tu bibliografía.
                </p>
                <button
                  type="button"
                  onClick={() => setSection('catalog')}
                  className="mt-4 rounded-md bg-[#7C2D12] px-4 py-2 text-xs font-medium text-[#FFFDF8] hover:bg-[#5F210C]"
                >
                  Ir a la librería
                </button>
              </div>
            ) : (
              <ul className="divide-y divide-[#E4DAC8] overflow-hidden rounded-xl border border-[#D8CBB4] bg-[#FFFDF8] shadow-xs">
                {savedCitations.map((c) => {
                  const formatted = formatCitation(c, citationListFormat);
                  return (
                    <li key={c.id} className="flex items-start justify-between gap-4 px-5 py-4">
                      <div className="min-w-0 flex-1">
                        <p className="text-xs text-[#6B5D50]">
                          <span className="font-medium text-[#7C2D12]">{c.topic || 'Biblioteca'}</span>
                          {' · '}
                          <span className="font-mono">{c.format}</span>
                        </p>
                        <pre
                          className={`mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-[#1C1612] ${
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
                        className="rounded p-2 text-[#8C7B6B] hover:bg-[#EFE7D7] hover:text-red-700"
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
      </div>

      {/* Quiet institutional footer */}
      <footer className="mt-10 border-t border-[#D8CBB4]/80 bg-[#231710]/92 text-[#D8CBB9]">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-3 px-4 py-4 text-xs sm:px-6">
          <span className="font-serif text-sm text-[#FAF6EE]">Biblioteca San José</span>
          <span>Archivo académico y repertorio coral litúrgico</span>
        </div>
      </footer>

      {/* Mega Source Modal */}
      {showSourceModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1C120B]/55 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowSourceModal(false);
          }}
        >
          <div className="w-full max-w-lg rounded-xl border border-[#D8CBB4] bg-[#FFFDF8] p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <FolderTree className="h-5 w-5 text-[#7C2D12]" />
                <h2 className="font-serif text-lg font-semibold text-[#1C1612]">
                  Origen de carpeta Mega.nz
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowSourceModal(false)}
                className="rounded p-1 text-[#6B5D50] hover:bg-[#EFE7D7]"
                aria-label="Cerrar ventana"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[#6B5D50]">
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
                className="w-full rounded-md border border-[#D8CBB4] bg-[#FAF5EA]/50 px-3 py-2 font-mono text-xs text-[#1C1612] focus:border-[#7C2D12] focus:outline-none"
              />
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setUrlInput(DEFAULT_MEGA_URL)}
                  className="text-xs font-medium text-[#6B5D50] hover:text-[#1C1612] hover:underline"
                >
                  Restaurar biblioteca San José
                </button>
                <button
                  type="submit"
                  className="rounded-md bg-[#7C2D12] px-4 py-2 text-xs font-medium text-[#FFFDF8] hover:bg-[#5F210C]"
                >
                  Indexar carpeta
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Google Drive Source Modal */}
      {showDriveModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1C120B]/55 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowDriveModal(false);
          }}
        >
          <div className="w-full max-w-lg rounded-xl border border-[#D8CBB4] bg-[#FFFDF8] p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <FolderTree className="h-5 w-5 text-[#7C2D12]" />
                <h2 className="font-serif text-lg font-semibold text-[#1C1612]">
                  Origen de carpeta Google Drive (Coro)
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowDriveModal(false)}
                className="rounded p-1 text-[#6B5D50] hover:bg-[#EFE7D7]"
                aria-label="Cerrar ventana"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[#6B5D50]">
              Carpeta pública de Google Drive actualmente indexada para el repertorio del Coro. Puedes refrescarla o pegar otro enlace público de carpeta de Google Drive.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setShowDriveModal(false);
                fetchDriveCatalog(driveUrlInput.trim() || DEFAULT_DRIVE_URL, true);
                setSection('coro');
              }}
              className="mt-4 space-y-4"
            >
              <input
                type="url"
                required
                value={driveUrlInput}
                onChange={(e) => setDriveUrlInput(e.target.value)}
                className="w-full rounded-md border border-[#D8CBB4] bg-[#FAF5EA]/50 px-3 py-2 font-mono text-xs text-[#1C1612] focus:border-[#7C2D12] focus:outline-none"
              />
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setDriveUrlInput(DEFAULT_DRIVE_URL)}
                  className="text-xs font-medium text-[#6B5D50] hover:text-[#1C1612] hover:underline"
                >
                  Restaurar cantos litúrgicos
                </button>
                <button
                  type="submit"
                  className="rounded-md bg-[#7C2D12] px-4 py-2 text-xs font-medium text-[#FFFDF8] hover:bg-[#5F210C]"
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
