import React, { useState, useEffect } from 'react';
import { X, Copy, Check, BookmarkPlus, Sparkles, Loader2, Download } from 'lucide-react';
import type { CatalogItem, CitationFormat, CitationMetadata } from '../types';
import { formatCitation, itemToCitationMetadata, triggerTextDownload } from '../utils/citationUtils';
import { extractPdfTextFromBytes, fetchCatalogItemPdfBytes } from '../utils/pdfUtils';

interface CitationModalProps {
  item: CatalogItem | null;
  onClose: () => void;
  onSaveCitation: (meta: CitationMetadata) => void;
  savedIds: Set<string>;
}

const FORMATS: { id: CitationFormat; label: string }[] = [
  { id: 'APA', label: 'APA 7ª ed.' },
  { id: 'MLA', label: 'MLA 9ª ed.' },
  { id: 'Chicago', label: 'Chicago' },
  { id: 'ISO690', label: 'ISO 690' },
  { id: 'BibTeX', label: 'BibTeX' },
];

export const CitationModal: React.FC<CitationModalProps> = ({
  item,
  onClose,
  onSaveCitation,
  savedIds,
}) => {
  const [meta, setMeta] = useState<CitationMetadata | null>(null);
  const [activeFormat, setActiveFormat] = useState<CitationFormat>('APA');
  const [copied, setCopied] = useState(false);
  const [enriching, setEnriching] = useState(false);
  const [enrichError, setEnrichError] = useState('');
  const [enrichNotice, setEnrichNotice] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    if (item) {
      setMeta(itemToCitationMetadata(item));
      setCopied(false);
      setEnrichError('');
      setEnrichNotice('');
      setSavedNotice(false);
    }
  }, [item]);

  useEffect(() => {
    if (!item) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [item, onClose]);

  if (!item || !meta) return null;

  const citationText = formatCitation(meta, activeFormat);
  const isAlreadySaved = savedIds.has(meta.id);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(citationText.replace(/\*/g, ''));
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleEnrichWithAI = async () => {
    setEnriching(true);
    setEnrichError('');
    setEnrichNotice('');
    try {
      let extractedText = '';
      const isSmallEnough = item.size === 0 || item.size < 35 * 1024 * 1024;
      if (item.extension.toLowerCase() === 'pdf' && isSmallEnough) {
        try {
          const bytes = await fetchCatalogItemPdfBytes(item);
          const parsed = await extractPdfTextFromBytes(bytes, 3);
          extractedText = parsed.text;
        } catch {
          // Proceed with filename & folder metadata if PDF download is slow or restricted
        }
      }

      const res = await fetch('/api/ai/enrich-citation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: item.name,
          cleanTitle: item.cleanTitle,
          folderPath: item.folderPath,
          extractedText,
          source: item.source || 'mega',
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Error al consultar la catalogación con IA.');
      }

      setMeta((prev) =>
        prev
          ? {
              ...prev,
              title: data.title || prev.title,
              author: data.author || prev.author,
              year: data.year || prev.year,
              publisher: data.publisher || prev.publisher,
              city: data.city || prev.city,
              edition: data.edition || prev.edition,
            }
          : prev
      );
      setEnrichNotice('Metadatos actualizados a partir del documento y la referencia.');
    } catch (err: any) {
      setEnrichError(err?.message || 'No se pudieron completar los metadatos.');
    } finally {
      setEnriching(false);
    }
  };

  const handleSave = () => {
    onSaveCitation(meta);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1C120B]/55 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="citation-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl rounded-lg border border-[#D8CBB4] bg-[#FFFDF8] shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-[#E4DAC8] px-6 py-4">
          <div className="min-w-0">
            <p className="text-xs font-medium text-[#6B5D50]">
              Generador de citas bibliográficas · {item.source === 'drive' ? 'Coro' : 'Librería'}
            </p>
            <h2 id="citation-modal-title" className="mt-0.5 truncate text-xl font-semibold text-[#1C1612]">
              {meta.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-[#6B5D50] transition-colors hover:bg-[#EFE7D7] hover:text-[#1C1612]"
            aria-label="Cerrar ventana de cita"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="max-h-[78vh] overflow-y-auto px-6 py-5">
          {/* Format selector tabs */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 rounded-md bg-[#EFE7D7] p-1">
              {FORMATS.map((fmt) => (
                <button
                  key={fmt.id}
                  type="button"
                  onClick={() => setActiveFormat(fmt.id)}
                  className={`whitespace-nowrap shrink-0 rounded px-3 py-1.5 text-xs font-medium transition-colors ${
                    activeFormat === fmt.id
                      ? 'bg-[#FFFDF8] text-[#7C2D12] shadow-xs'
                      : 'text-[#6B5D50] hover:text-[#1C1612]'
                  }`}
                >
                  {fmt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleEnrichWithAI}
              disabled={enriching}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#B48A3E]/45 bg-[#FBF4E4] px-3 py-2 text-xs font-medium text-[#6B4A14] transition-colors hover:bg-[#F4E6C5] disabled:opacity-60"
            >
              {enriching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              {enriching ? 'Catalogando...' : 'Completar datos con IA'}
            </button>
          </div>

          {enrichError && (
            <p className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {enrichError}
            </p>
          )}
          {enrichNotice && !enrichError && (
            <p className="mt-3 rounded-md border border-[#B48A3E]/35 bg-[#FBF4E4] px-3 py-2 text-xs text-[#5C3F0E]">
              {enrichNotice}
            </p>
          )}

          {/* Formatted preview box */}
          <div className="mt-4 rounded-md border border-[#E4DAC8] bg-[#FAF5EA] p-4">
            <pre
              className={`whitespace-pre-wrap break-words text-sm leading-relaxed text-[#1C1612] ${
                activeFormat === 'BibTeX' ? 'font-mono text-xs' : 'font-sans'
              }`}
            >
              {citationText}
            </pre>
            <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-[#E4DAC8] pt-3">
              {activeFormat === 'BibTeX' && (
                <button
                  type="button"
                  onClick={() => triggerTextDownload(`${meta.id}.bib`, citationText)}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#D8CBB4] bg-[#FFFDF8] px-3 py-1.5 text-xs font-medium text-[#3D3127] hover:bg-[#F3EBDC]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Descargar .bib
                </button>
              )}
              <button
                type="button"
                onClick={handleSave}
                className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#D8CBB4] bg-[#FFFDF8] px-3 py-1.5 text-xs font-medium text-[#3D3127] hover:bg-[#F3EBDC]"
              >
                <BookmarkPlus className="h-3.5 w-3.5" />
                {savedNotice ? 'Guardada' : isAlreadySaved ? 'Actualizar en Mis Citas' : 'Guardar en Mis Citas'}
              </button>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-[#7C2D12] px-4 py-1.5 text-xs font-medium text-[#FFFDF8] transition-colors hover:bg-[#5F210C]"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Cita copiada' : 'Copiar cita'}
              </button>
            </div>
          </div>

          {/* Editable bibliographic fields */}
          <div className="mt-5 border-t border-[#E4DAC8] pt-4">
            <p className="text-xs font-medium text-[#6B5D50]">
              Ajustar campos bibliográficos manualmente
            </p>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[#4A3D32]">Título de la obra</label>
                <input
                  type="text"
                  value={meta.title}
                  onChange={(e) => setMeta({ ...meta, title: e.target.value })}
                  className="mt-1 w-full rounded-md border border-[#D8CBB4] bg-[#FFFDF8] px-3 py-2 text-sm text-[#1C1612] focus:border-[#7C2D12] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#4A3D32]">Autor(es)</label>
                <input
                  type="text"
                  value={meta.author}
                  onChange={(e) => setMeta({ ...meta, author: e.target.value })}
                  className="mt-1 w-full rounded-md border border-[#D8CBB4] bg-[#FFFDF8] px-3 py-2 text-sm text-[#1C1612] focus:border-[#7C2D12] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#4A3D32]">Año</label>
                <input
                  type="text"
                  value={meta.year}
                  onChange={(e) => setMeta({ ...meta, year: e.target.value })}
                  className="mt-1 w-full rounded-md border border-[#D8CBB4] bg-[#FFFDF8] px-3 py-2 font-mono text-sm tabular-nums text-[#1C1612] focus:border-[#7C2D12] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#4A3D32]">Editorial / Colección</label>
                <input
                  type="text"
                  value={meta.publisher}
                  onChange={(e) => setMeta({ ...meta, publisher: e.target.value })}
                  className="mt-1 w-full rounded-md border border-[#D8CBB4] bg-[#FFFDF8] px-3 py-2 text-sm text-[#1C1612] focus:border-[#7C2D12] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#4A3D32]">Ciudad / Edición</label>
                <div className="mt-1 grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    placeholder="Ciudad"
                    value={meta.city}
                    onChange={(e) => setMeta({ ...meta, city: e.target.value })}
                    className="w-full rounded-md border border-[#D8CBB4] bg-[#FFFDF8] px-3 py-2 text-sm text-[#1C1612] focus:border-[#7C2D12] focus:outline-none"
                  />
                  <input
                    type="text"
                    placeholder="Edición"
                    value={meta.edition}
                    onChange={(e) => setMeta({ ...meta, edition: e.target.value })}
                    className="w-full rounded-md border border-[#D8CBB4] bg-[#FFFDF8] px-3 py-2 text-sm text-[#1C1612] focus:border-[#7C2D12] focus:outline-none"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
