import type { CatalogItem, CitationFormat, CitationMetadata } from '../types';

export function normalizeText(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx++;
  }
  return `${value.toFixed(idx === 0 ? 0 : 1).replace('.', ',')} ${units[idx]}`;
}

export function itemToCitationMetadata(item: CatalogItem): CitationMetadata {
  return {
    id: item.id,
    title: item.cleanTitle || item.name,
    author: item.author || 'Autor por determinar',
    year: item.year || 's. f.',
    publisher: item.publisher || 'Archivo Digital Biblioteca San José',
    city: '',
    edition: '',
    url: item.driveUrl || item.megaUrl,
    topic: item.topic,
    format: item.extension.toUpperCase(),
  };
}

function splitAuthorLastFirst(author: string): { last: string; initials: string; full: string } {
  const clean = author.trim();
  if (!clean || clean === 'Autor por determinar') {
    return { last: 'S. A.', initials: '', full: 'Autor por determinar' };
  }
  if (clean.includes(',')) {
    const [last, rest = ''] = clean.split(',').map((s) => s.trim());
    const initials = rest
      .split(/\s+/)
      .filter(Boolean)
      .map((p) => `${p[0].toUpperCase()}.`)
      .join(' ');
    return { last, initials, full: `${rest} ${last}`.trim() };
  }
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    return { last: parts[0], initials: '', full: parts[0] };
  }
  const last = parts[parts.length - 1];
  const given = parts.slice(0, -1);
  const initials = given.map((p) => `${p[0].toUpperCase()}.`).join(' ');
  return { last, initials, full: clean };
}

export function formatCitation(meta: CitationMetadata, format: CitationFormat): string {
  const authorClean = meta.author?.trim() || 'Autor por determinar';
  const yearClean = meta.year?.trim() || 's. f.';
  const titleClean = meta.title?.trim() || 'Documento sin título';
  const publisherClean = meta.publisher?.trim() || 'Biblioteca Digital';
  const cityClean = meta.city?.trim();
  const editionClean = meta.edition?.trim();
  const parsedAuthor = splitAuthorLastFirst(authorClean);

  switch (format) {
    case 'APA': {
      const authorPart = parsedAuthor.initials
        ? `${parsedAuthor.last}, ${parsedAuthor.initials}`
        : parsedAuthor.last;
      const editionPart = editionClean ? ` (${editionClean})` : '';
      return `${authorPart} (${yearClean}). *${titleClean}*${editionPart}. ${publisherClean}. ${meta.url}`;
    }
    case 'MLA': {
      const authorPart = parsedAuthor.initials
        ? `${parsedAuthor.last}, ${parsedAuthor.full.replace(parsedAuthor.last, '').trim()}`
        : parsedAuthor.last;
      const editionPart = editionClean ? `, ${editionClean}` : '';
      const repoLabel = meta.url.includes('drive.google.com')
        ? 'Archivo digital en Google Drive'
        : 'Archivo digital en Mega.nz';
      return `${authorPart}. *${titleClean}*${editionPart}. ${publisherClean}, ${yearClean}. ${repoLabel}, ${meta.url}.`;
    }
    case 'Chicago': {
      const authorPart = parsedAuthor.initials
        ? `${parsedAuthor.last}, ${parsedAuthor.full.replace(parsedAuthor.last, '').trim()}`
        : parsedAuthor.last;
      const placePub = cityClean ? `${cityClean}: ${publisherClean}` : publisherClean;
      const editionPart = editionClean ? ` ${editionClean}.` : '';
      return `${authorPart}. *${titleClean}*.${editionPart} ${placePub}, ${yearClean}. ${meta.url}.`;
    }
    case 'ISO690': {
      const authorPart = parsedAuthor.initials
        ? `${parsedAuthor.last.toUpperCase()}, ${parsedAuthor.full.replace(parsedAuthor.last, '').trim()}`
        : parsedAuthor.last.toUpperCase();
      const placePub = cityClean ? `${cityClean}: ${publisherClean}` : publisherClean;
      return `${authorPart}. *${titleClean}* [en línea]. ${editionClean ? `${editionClean}. ` : ''}${placePub}, ${yearClean}. Disponible en: ${meta.url}`;
    }
    case 'BibTeX': {
      const keyAuthor = parsedAuthor.last
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9]/g, '')
        .toLowerCase() || 'autor';
      const keyYear = yearClean.replace(/[^0-9]/g, '') || 'sf';
      const keyWord = titleClean
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .split(/\s+/)[0]
        ?.replace(/[^a-zA-Z0-9]/g, '')
        .toLowerCase() || 'obra';
      const lines = [
        `@book{${keyAuthor}${keyYear}${keyWord},`,
        `  author    = {${authorClean}},`,
        `  title     = {${titleClean}},`,
        `  year      = {${yearClean}},`,
        `  publisher = {${publisherClean}},`,
        cityClean ? `  address   = {${cityClean}},` : null,
        editionClean ? `  edition   = {${editionClean}},` : null,
        `  url       = {${meta.url}}`,
        `}`,
      ].filter(Boolean);
      return lines.join('\n');
    }
  }
}

export function triggerTextDownload(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function triggerBytesDownload(filename: string, bytes: Uint8Array, mime = 'application/pdf') {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
