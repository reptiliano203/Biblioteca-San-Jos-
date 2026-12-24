export interface SharedCatalogItem {
  id: string;
  name: string;
  cleanTitle: string;
  author: string;
  year: string;
  publisher: string;
  faculty: string;
  topic: string;
  genre: string;
  extension: string;
  size: number;
  timestamp: number;
  folderPath: string[];
  megaUrl: string;
  source?: 'mega' | 'drive';
  driveUrl?: string;
  lastModified?: string;
  searchIndex?: string;
  megaKey?: string;
}

export interface SharedFacetCount {
  name: string;
  count: number;
}

export interface SharedCatalogFacets {
  faculties: SharedFacetCount[];
  topics: SharedFacetCount[];
  genres: SharedFacetCount[];
  extensions: SharedFacetCount[];
  publishers: SharedFacetCount[];
}

export const KNOWN_PUBLISHERS: Array<{ match: RegExp; label: string }> = [
  { match: /\bherder\b/i, label: 'Editorial Herder' },
  { match: /\brialp\b/i, label: 'Ediciones Rialp' },
  { match: /\beunsa\b/i, label: 'EUNSA' },
  { match: /\bs[íi]gueme\b/i, label: 'Ediciones Sígueme' },
  { match: /\bgredos\b/i, label: 'Editorial Gredos' },
  { match: /\bencuentro\b/i, label: 'Ediciones Encuentro' },
  { match: /\bverbo\s*divino\b/i, label: 'Editorial Verbo Divino' },
  { match: /\bdescl[ée]e\b/i, label: 'Desclée de Brouwer' },
  { match: /\bfondo\s*(de\s*)?cultura\s*econ[óo]mica\b|\bfce\b/i, label: 'Fondo de Cultura Económica' },
  { match: /\bbac\b|biblioteca\s+de\s+autores\s+cristianos/i, label: 'BAC (Biblioteca de Autores Cristianos)' },
  { match: /\btrotta\b/i, label: 'Editorial Trotta' },
  { match: /\bpaid[óo]s\b/i, label: 'Editorial Paidós' },
  { match: /\balianza\b/i, label: 'Alianza Editorial' },
  { match: /\bc[áa]tedra\b/i, label: 'Ediciones Cátedra' },
  { match: /\btecnos\b/i, label: 'Editorial Tecnos' },
  { match: /\bakal\b/i, label: 'Ediciones Akal' },
  { match: /\bsal\s*terrae\b/i, label: 'Sal Terrae' },
  { match: /\bsan\s*pablo\b|\bpaulinas\b/i, label: 'San Pablo / Paulinas' },
  { match: /\bsecretariado\s*trinitario\b/i, label: 'Secretariado Trinitario' },
  { match: /\bciudad\s*nueva\b/i, label: 'Ciudad Nueva' },
  { match: /\bclie\b/i, label: 'Editorial CLIE' },
  { match: /\bpalabra\b/i, label: 'Ediciones Palabra' },
];

export const KNOWN_AUTHORS: string[] = [
  'Michael Schmaus',
  'Joseph Ratzinger',
  'Benedicto XVI',
  'Johann Auer',
  'Karl Rahner',
  'Hans Küng',
  'Yves Congar',
  'Wolfgang Beinert',
  'San Agustín',
  'Agustín de Hipona',
  'Santo Tomás de Aquino',
  'Tomás de Aquino',
  'Frederick Copleston',
  'Guillermo Fraile',
  'Giovanni Reale',
  'Darío Antiseri',
  'Luis Alonso Schökel',
  'José Luis Sicre',
  'Xabier Pikaza',
  'Alfred Wikenhauser',
  'José María Bover',
  'Antonio Royo Marín',
  'Yannis Spiteris',
  'Josef Lenzenweger',
  'Leonardo Boff',
  'Walter Kasper',
  'Hans Urs von Balthasar',
  'Henri de Lubac',
  'Étienne Gilson',
  'Jacques Maritain',
  'Xavier Zubiri',
  'José Ortega y Gasset',
  'Julián Marías',
  'Aristóteles',
  'Platón',
  'Immanuel Kant',
  'Georg Wilhelm Friedrich Hegel',
  'Martin Heidegger',
  'Edmund Husserl',
  'Paul Ricoeur',
  'Emmanuel Levinas',
  'Hannah Arendt',
  'Michel Foucault',
  'Jürgen Habermas',
  'Max Scheler',
  'Edith Stein',
  'Simone Weil',
  'Romano Guardini',
  'Mircea Eliade',
  'J. B. Libanio',
  'José Morales',
];

export function normalizeSearchText(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function buildSearchIndex(item: SharedCatalogItem): string {
  return normalizeSearchText(
    `${item.cleanTitle} ${item.name} ${item.author} ${item.topic} ${item.genre} ${item.publisher} ${item.year} ${item.extension} ${item.folderPath.join(' ')}`
  );
}

export function splitCamelCaseAndClean(raw: string): string {
  const lastDot = raw.lastIndexOf('.');
  let base = lastDot > 0 ? raw.slice(0, lastDot) : raw;

  base = base
    .replace(/_compress$/i, '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const spaceCount = (base.match(/ /g) || []).length;
  if (base.length > 16 && spaceCount <= 2) {
    base = base
      .replace(/([a-záéíóúñü])([A-ZÁÉÍÓÚÑÜ])/g, '$1 $2')
      .replace(/([A-ZÁÉÍÓÚÑÜ]+)([A-ZÁÉÍÓÚÑÜ][a-záéíóúñü]+)/g, '$1 $2')
      .replace(/([a-záéíóúñüA-ZÁÉÍÓÚÑÜ])(\d+)/g, '$1 $2')
      .replace(/(\d+)([a-záéíóúñüA-ZÁÉÍÓÚÑÜ])/g, '$1 $2');
  }

  return base.replace(/\s+/g, ' ').trim();
}

export function extractYear(text: string): string {
  const matches = text.match(/\b(1[5-9]\d{2}|20[0-2]\d)\b/g);
  if (!matches || matches.length === 0) return '';
  return matches[matches.length - 1];
}

export function extractPublisher(combinedText: string): string {
  for (const pub of KNOWN_PUBLISHERS) {
    if (pub.match.test(combinedText)) {
      return pub.label;
    }
  }
  return '';
}

export function extractAuthor(cleanTitle: string, folderPath: string[]): string {
  const combined = `${cleanTitle} ${folderPath.join(' ')}`;
  const combinedLower = combined.toLowerCase();
  for (const author of KNOWN_AUTHORS) {
    if (combinedLower.includes(author.toLowerCase())) {
      return author;
    }
  }
  const dashMatch = cleanTitle.match(/^([A-ZÁÉÍÓÚÑ][^–—\-:]{3,42}?)\s+[-–—]\s+(.{4,})$/);
  if (dashMatch) {
    const candidate = dashMatch[1].trim();
    if (!/^(tomo|vol|parte|cap|curso|manual|editorial|colecci[óo]n|herder|gredos|bac|eunsa|rialp)/i.test(candidate)) {
      return candidate;
    }
  }
  const commaMatch = cleanTitle.match(/^([A-ZÁÉÍÓÚÑ][a-záéíóúñü]+(?:\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñü]+){0,2}),\s+(.{6,})$/);
  if (commaMatch) {
    return commaMatch[1].trim();
  }
  return '';
}

export function inferTopic(cleanTitle: string, folderPath: string[], faculty: string): string {
  const hay = `${folderPath.join(' ')} ${cleanTitle}`.toLowerCase();

  if (/diccionario|enciclopedia|glosario|l[ée]xico|atlas\s+universal|vocabulario/.test(hay)) {
    return 'Diccionarios y Enciclopedias';
  }
  if (/revista\s+concilium|concilium|bolet[íi]n|anuario|revista/.test(hay)) {
    return 'Revistas y Publicaciones';
  }
  if (/derecho\s+can[óo]nico|derecho\s+de\s+la\s+iglesia|c[óo]digo\s+de\s+derecho/.test(hay)) {
    return 'Derecho Canónico';
  }
  if (/patrolog[íi]a|patr[íi]stica|padres\s+de\s+la\s+iglesia|san\s+agust[íi]n|suma\s+teol[óo]gica|tom[áa]s\s+de\s+aquino/.test(hay)) {
    return 'Patrología y Pensamiento Medieval';
  }
  if (/doctrina\s+social|enc[íi]clica|justicia\s+social/.test(hay)) {
    return 'Doctrina Social de la Iglesia';
  }
  if (/[ée]tica|bio[ée]tica|teolog[íi]a\s+moral|moral\s+fundamental/.test(hay)) {
    return 'Ética y Teología Moral';
  }
  if (/antropolog[íi]a/.test(hay)) {
    return 'Antropología';
  }
  if (/historia\s+de\s+la\s+iglesia|concilio|vaticano|reforma|cismas|herej[íi]as/.test(hay)) {
    return 'Historia de la Iglesia y Concilios';
  }
  if (/historia\s+de\s+la\s+filosof|manuales\s+de\s+historia|reale|copleston|fraile/.test(hay)) {
    return 'Historia de la Filosofía';
  }
  if (/sagrada\s+escritura|pentateuco|evangelio|nuevo\s+testamento|antiguo\s+testamento|hechos\s+de\s+los\s+ap[óo]stoles|salmos|salmista|san\s+pablo|profetas|ex[ée]gesis|b[íi]blic/.test(hay) || /sagrada\s+escritura/i.test(faculty)) {
    return 'Sagrada Escritura y Exégesis';
  }
  if (/dogm[áa]tica|trinidad|cristolog[íi]a|eclesiolog[íi]a|gracia|sacramentos|eucarist[íi]a|escatolog[íi]a|mariolog[íi]a|virgen\s+mar[íi]a|esp[íi]ritu\s+santo|sapientia\s+fidei|teolog[íi]a\s+fundamental|introducci[óo]n\s+a\s+la\s+teolog[íi]a/.test(hay)) {
    return 'Teología Dogmática y Fundamental';
  }
  if (/espiritualidad|liturgia|pastoral|catequesis|pedagog[íi]a\s+de\s+la\s+fe|oraci[óo]n|m[íi]stica/.test(hay)) {
    return 'Espiritualidad, Liturgia y Pastoral';
  }
  if (/filosof[íi]a|metaf[íi]sica|ontolog[íi]a|epistemolog[íi]a|l[óo]gica|gredos|opuscula\s+philosophica|fondo\s+cultura\s+econ[óo]mica|aprender\s+a\s+pensar/.test(hay) || /filosof/i.test(faculty)) {
    return 'Filosofía y Pensamiento';
  }
  if (/teolog/i.test(faculty)) {
    return 'Estudios Teológicos';
  }
  return folderPath[folderPath.length - 1] || 'Colección General';
}

export function inferGenre(cleanTitle: string, folderPath: string[], extension: string): string {
  const ext = extension.toLowerCase();
  if (['mp3', 'wav', 'ogg', 'mp4', 'mkv', 'avi'].includes(ext)) {
    return 'Audio y Multimedia';
  }
  if (['jpg', 'jpeg', 'png', 'webp'].includes(ext)) {
    return 'Láminas e Imágenes';
  }
  if (['pptx', 'ppt', 'key'].includes(ext)) {
    return 'Presentaciones y Clases';
  }
  if (['rar', 'zip', '7z'].includes(ext)) {
    return 'Archivo Compilado';
  }

  const hay = `${folderPath.join(' ')} ${cleanTitle}`.toLowerCase();
  if (/diccionario|enciclopedia|glosario|atlas|vocabulario/.test(hay)) {
    return 'Diccionario / Enciclopedia';
  }
  if (/revista|concilium|cuadernillos|bolet[íi]n|anuario/.test(hay)) {
    return 'Revista / Publicación Periódica';
  }
  if (/obras\s+completas|suma\s+teol[óo]gica|gredos|di[áa]logos|confesiones|patrolog[íi]a|scriptorum/.test(hay)) {
    return 'Fuente Primaria / Obra Clásica';
  }
  if (/comentario|hechos\s+de\s+los\s+ap[óo]stoles|pentateuco|ex[ée]gesis|introducci[óo]n\s+al\s+nuevo|introducci[óo]n\s+al\s+antiguo/.test(hay)) {
    return 'Comentario y Exégesis';
  }
  if (/manual|curso|tratado|introducci[óo]n|proped[ée]utico|compendio|historia\s+de\s+la\s+filosof|teolog[íi]a\s+dogm[áa]tica/.test(hay)) {
    return 'Tratado / Manual Académico';
  }
  return 'Monografía / Ensayo';
}

export function countFacet(
  items: SharedCatalogItem[],
  getter: (item: SharedCatalogItem) => string
): SharedFacetCount[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    const val = getter(item);
    if (!val) continue;
    counts.set(val, (counts.get(val) || 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);
}

export function buildFacets(items: SharedCatalogItem[]): SharedCatalogFacets {
  return {
    faculties: countFacet(items, (i) => i.faculty),
    topics: countFacet(items, (i) => i.topic),
    genres: countFacet(items, (i) => i.genre),
    extensions: countFacet(items, (i) => i.extension.toUpperCase()),
    publishers: countFacet(items, (i) => i.publisher),
  };
}

export function isSafeMegaUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'mega.nz' || host === 'www.mega.nz' || host === 'mega.co.nz' || host === 'www.mega.co.nz';
  } catch {
    return false;
  }
}

export function isSafeDriveUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'drive.google.com' || host === 'docs.google.com';
  } catch {
    return false;
  }
}
