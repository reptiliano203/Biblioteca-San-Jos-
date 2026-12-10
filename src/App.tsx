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
import { CitationModal } from './components/CitationModal';
import { PreviewDrawer } from './components/PreviewDrawer';
import { PdfToolsStudio } from './components/PdfToolsStudio';
import { CatalogSearchView } from './components/CatalogSearchView';

const DEFAULT_DRIVE_URL =
  'https://drive.google.com/drive/folders/1UOebmXCpCdayOq8pn8jT4vn16F7RZmX1';
const CITATIONS_STORAGE_KEY = 'bsj_saved_citations_v1';

type AppSection = 'catalog' | 'coro' | 'pdf' | 'citations';

export default function App() {
  const [section, setSection] = useState<AppSection>('catalog');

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

  const [downloadingId, setDownloadingId] = useState('');

  const fetchCatalog = async (targetUrl: string, refresh = false) => {
    setLoadingCatalog(true);
    setCatalogError('');
    try {
      const data = await loadMegaCatalogClient(targetUrl, refresh);
      setCatalog(data);
      setMegaUrl(targetUrl);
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
        const data = await res.json();
        if (!res.ok) {
          throw new Error(
            data.error || clientErr?.message || 'No se pudo leer la carpeta de Mega.nz.'
          );
        }
        setCatalog(data);
        setMegaUrl(targetUrl);
      } catch (err: any) {
        setCatalogError(clientErr?.message || err?.message || 'Error al conectar con Mega.nz.');
      }
    } finally {
      setLoadingCatalog(false);
    }
  };

  const fetchDriveCatalog = async (targetUrl: string, refresh = false) => {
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
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'No se pudo leer la carpeta de Google Drive.');
      }
      setDriveCatalog(data);
      setDriveUrl(targetUrl);
    } catch (err: any) {
      setDriveError(err?.message || 'Error al conectar con Google Drive.');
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
    setPreviewItem(null);
    setPdfPrefillItem(item);
    setPdfPrefillBytes(bytes || null);
    setSection('pdf');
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
              Librería
            </button>
            <button
              type="button"
              onClick={() => setSection('coro')}
              className={`whitespace-nowrap shrink-0 border-b-2 py-1 transition-colors ${
                section === 'coro'
                  ? 'border-[#1E3A8A] text-[#1E3A8A]'
                  : 'border-transparent text-stone-600 hover:text-stone-900'
              }`}
            >
              Coro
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
            {section === 'coro' ? (
              <button
                type="button"
                onClick={() => {
                  setDriveUrlInput(driveUrl);
                  setShowDriveModal(true);
                }}
                className="rounded-md bg-[#1E3A8A] px-4 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#172D6B]"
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
                className="rounded-md bg-[#1E3A8A] px-4 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#172D6B]"
              >
                Carpeta Mega
              </button>
            )}
          </div>
        </div>

        {/* Mobile navigation row */}
        <div className="flex items-center justify-around border-t border-stone-100 px-2 py-1.5 md:hidden">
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
        <CatalogSearchView
          title="Buscador"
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
                Pulsa «Citar» en cualquier documento de la librería o del coro para añadirlo a tu bibliografía.
              </p>
              <button
                type="button"
                onClick={() => setSection('catalog')}
                className="mt-4 rounded-md bg-[#1E3A8A] px-4 py-2 text-xs font-medium text-white"
              >
                Ir a la librería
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

      {/* Google Drive Source Modal */}
      {showDriveModal && (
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
                  Origen de carpeta Google Drive (Coro)
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowDriveModal(false)}
                className="rounded p-1 text-stone-500 hover:bg-stone-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-stone-600">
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
                className="w-full rounded-md border border-stone-300 px-3 py-2 font-mono text-xs text-stone-800 focus:border-[#1E3A8A] focus:outline-none"
              />
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setDriveUrlInput(DEFAULT_DRIVE_URL)}
                  className="text-xs font-medium text-stone-600 hover:text-stone-900 hover:underline"
                >
                  Restaurar cantos litúrgicos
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
