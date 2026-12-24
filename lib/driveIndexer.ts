import { isSafeDriveUrl } from './catalogClassifier.ts';

export const DEFAULT_DRIVE_URL =
  'https://drive.google.com/drive/folders/1UOebmXCpCdayOq8pn8jT4vn16F7RZmX1';
const CACHE_TTL_MS = 1000 * 60 * 30; // 30 minutes
const REQUEST_TIMEOUT_MS = 10000;
const FILE_TIMEOUT_MS = 25000;
const USER_AGENT = 'Mozilla/5.0 (compatible; BibliotecaSanJose/2.0)';

export interface DriveCatalogItem {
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
  source: 'drive';
  driveUrl: string;
  lastModified?: string;
}

export interface DriveFacetCount {
  name: string;
  count: number;
}

export interface DriveCatalogPayload {
  rootName: string;
  url: string;
  totalFiles: number;
  totalFolders: number;
  fetchedAt: number;
  facets: {
    faculties: DriveFacetCount[];
    topics: DriveFacetCount[];
    genres: DriveFacetCount[];
    extensions: DriveFacetCount[];
    publishers: DriveFacetCount[];
  };
  items: DriveCatalogItem[];
}

export interface DriveCacheStats {
  cachedFolders: number;
  inFlight: number;
  totalIndexedFiles: number;
}

const driveCache = new Map<string, DriveCatalogPayload>();
const inFlightDriveLoads = new Map<string, Promise<DriveCatalogPayload>>();

const KNOWN_CHOIR_AUTHORS: Array<{ match: RegExp; label: string }> = [
  { match: /\bkairoi\b/i, label: 'Kairoi' },
  { match: /\bgabar[áa]in\b|\bces[áa]reo\b/i, label: 'Cesáreo Gabaráin' },
  { match: /\btaiz[ée]\b/i, label: 'Comunidad de Taizé' },
  { match: /\berdoz[áa]in\b/i, label: 'Carmelo Erdozáin' },
  { match: /\bpalaz[óo]n\b/i, label: 'Francisco Palazón' },
  { match: /\btaul[ée]\b/i, label: 'Alberto Taulé' },
  { match: /\bmat[ée]u\b/i, label: 'Emilio Vicente Matéu' },
  { match: /\bespinosa\b/i, label: 'Juan Antonio Espinosa' },
  { match: /\bbrotes\s+de\s+olivo\b/i, label: 'Brotes de Olivo' },
  { match: /\bixc[íi]s\b/i, label: 'Ixcís' },
  { match: /\bfrisina\b/i, label: 'Marco Frisina' },
  { match: /\bdeiss\b/i, label: 'Lucien Deiss' },
  { match: /\bmanzano\b/i, label: 'Miguel Manzano' },
  { match: /\bmej[íi]a\b/i, label: 'Alejandro Mejía' },
  { match: /\bricordi\b/i, label: 'Editorial Ricordi' },
  { match: /\bgrau\b/i, label: 'Alberto Grau' },
  { match: /\bsolesmes\b|\bantiphonale\b|\bgraduale\b/i, label: 'Abadía de Solesmes / Gregoriano' },
  { match: /\bhaendel\b|\bh[äa]ndel\b/i, label: 'G. F. Händel' },
  { match: /\bbach\b/i, label: 'J. S. Bach' },
  { match: /\bmozart\b/i, label: 'W. A. Mozart' },
  { match: /\bvivaldi\b/i, label: 'A. Vivaldi' },
  { match: /\bpalestrina\b/i, label: 'G. P. da Palestrina' },
  { match: /\bvictoria\b/i, label: 'Tomás Luis de Victoria' },
  { match: /\bperosi\b/i, label: 'Lorenzo Perosi' },
];

export function getDriveCacheStats(): DriveCacheStats {
  let totalIndexedFiles = 0;
  for (const payload of driveCache.values()) {
    totalIndexedFiles += payload.totalFiles;
  }
  return {
    cachedFolders: driveCache.size,
    inFlight: inFlightDriveLoads.size,
    totalIndexedFiles,
  };
}

export function extractDriveFolderId(input: string): string {
  const trimmed = input.trim();
  if (/^[a-zA-Z0-9_-]{20,}$/.test(trimmed)) return trimmed;
  if (!isSafeDriveUrl(trimmed)) return '';
  const folderMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (folderMatch) return folderMatch[1];
  const idMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idMatch) return idMatch[1];
  return '';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithRetry(
  url: string,
  timeoutMs = REQUEST_TIMEOUT_MS,
  retries = 2
): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent': USER_AGENT,
        },
      });
      if (res.status === 429 || (res.status >= 500 && res.status <= 599)) {
        if (attempt < retries) {
          await sleep(250 * Math.pow(2, attempt));
          continue;
        }
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await sleep(250 * Math.pow(2, attempt));
        continue;
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Error de red al conectar con Google Drive.');
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function cleanChoirTitle(raw: string): string {
  const lastDot = raw.lastIndexOf('.');
  let base = lastDot > 0 ? raw.slice(0, lastDot) : raw;
  base = base.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  return base || raw;
}

function inferChoirTopic(cleanTitle: string, folderPath: string[]): string {
  const hay = `${folderPath.join(' ')} ${cleanTitle}`.toLowerCase();

  if (/adviento|navidad|villancico|nochebuena|epifan[íi]a|reyes/.test(hay)) {
    return 'Adviento y Navidad';
  }
  if (/cuaresma|semana\s*santa|viernes\s*santo|pasi[óo]n|ramos|ceniza|v[íi]a\s*crucis/.test(hay)) {
    return 'Cuaresma y Semana Santa';
  }
  if (/pascua|resurrecci[óo]n|pentecost[ée]s|ascensi[óo]n|aleluya\s*pascual/.test(hay)) {
    return 'Pascua y Pentecostés';
  }
  if (/salmo\s*responsorial|salmos|aclamaci[óo]n|ciclo\s*[abc]|a[ñn]o\s*lit[úu]rgico/.test(hay)) {
    return 'Salmos y Aclamaciones';
  }
  if (/eucar[íi]st|adoraci[óo]n|comuni[óo]n|sant[íi]simo|corpus|pan\s+de\s+vida/.test(hay)) {
    return 'Eucaristía y Adoración';
  }
  if (/liturgia\s*de\s*la[s]?\s*horas|salmodia|v[íi]speras|laudes|completas|oficio/.test(hay)) {
    return 'Liturgia de las Horas y Salmodia';
  }
  if (/gradual|gregoriano|antiphonale|ant[íi]fona|lat[íi]n|kyriale|misal\s*romano/.test(hay)) {
    return 'Graduales y Canto Gregoriano';
  }
  if (/mar[íi]a|mariano|marianas|virgen|salve|ave\s*mar[íi]a|magnificat|guadalupe|lourdes|f[áa]tima/.test(hay)) {
    return 'Cantos Marianos';
  }
  if (/exequias|difuntos|requiem|r[ée]quiem|funeral/.test(hay)) {
    return 'Exequias y Difuntos';
  }
  if (/direcci[óo]n\s*coral|director\s*de\s*coro|t[ée]cnica\s*vocal|solfeo|armon[íi]a|acompa[ñn]amiento/.test(hay)) {
    return 'Dirección y Técnica Coral';
  }
  if (/esquema[s]?\s*de\s*cantos|gu[íi]a\s*de\s*cantos|repertorio\s*dominical/.test(hay)) {
    return 'Esquemas de Cantos';
  }
  if (/tiempo\s*ordinario|entrada|ofertorio|piedad|gloria|santo|cordero|env[íi]o|despedida/.test(hay)) {
    return 'Tiempo Ordinario y Ordinario de la Misa';
  }
  return folderPath[0] || 'Repertorio General';
}

function inferChoirGenre(cleanTitle: string, folderPath: string[], ext: string): string {
  const lowerExt = ext.toLowerCase();
  if (['mp3', 'wav', 'ogg', 'm4a'].includes(lowerExt)) {
    return 'Audio / Grabación';
  }
  if (['mp4', 'mov', 'webm', 'avi'].includes(lowerExt)) {
    return 'Video / Ensayo';
  }
  if (['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(lowerExt)) {
    return 'Imagen / Partitura Gráfica';
  }
  if (['doc', 'docx', 'txt'].includes(lowerExt)) {
    return 'Letra / Guion (Documento)';
  }

  const hay = `${folderPath.join(' ')} ${cleanTitle}`.toLowerCase();
  if (/salmo\s*responsorial|salmos|salmodia/.test(hay)) {
    return 'Salmo Responsorial';
  }
  if (/esquema[s]?\s*de\s*cantos|repertorio\s*dominical/.test(hay)) {
    return 'Esquema Litúrgico';
  }
  if (/direcci[óo]n\s*coral|director\s*de\s*coro|acompa[ñn]amiento|manual|m[ée]todo/.test(hay)) {
    return 'Tratado / Dirección Coral';
  }
  if (/gradual|antiphonale|ant[íi]fona|gregoriano|misal/.test(hay)) {
    return 'Antífona / Gradual';
  }
  if (/polifon[íi]a|4\s*voces|satb|coral|misa\s+a\s+/.test(hay)) {
    return 'Partitura Polifónica / Coral';
  }
  return 'Partitura / Canto Litúrgico';
}

function inferChoirAuthor(cleanTitle: string, folderPath: string[]): string {
  const combined = `${cleanTitle} ${folderPath.join(' ')}`;
  for (const entry of KNOWN_CHOIR_AUTHORS) {
    if (entry.match.test(combined)) {
      return entry.label;
    }
  }
  const folderAuthor = folderPath.find((seg) => /autores/i.test(seg));
  if (folderAuthor && folderPath.length > 1) {
    const idx = folderPath.indexOf(folderAuthor);
    if (folderPath[idx + 1]) {
      return folderPath[idx + 1];
    }
  }
  return '';
}

function countFacet(items: DriveCatalogItem[], getter: (item: DriveCatalogItem) => string): DriveFacetCount[] {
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

export async function loadDriveCatalog(
  url: string = DEFAULT_DRIVE_URL,
  forceRefresh = false
): Promise<DriveCatalogPayload> {
  const folderId = extractDriveFolderId(url);
  if (!folderId) {
    throw new Error('La URL proporcionada no corresponde a una carpeta válida de Google Drive.');
  }

  const canonicalUrl = `https://drive.google.com/drive/folders/${folderId}`;
  const cached = driveCache.get(folderId);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached;
  }

  if (!forceRefresh && inFlightDriveLoads.has(folderId)) {
    return inFlightDriveLoads.get(folderId)!;
  }

  const promise = (async () => {
    let rootName = 'Cantos litúrgicos';
    const items: DriveCatalogItem[] = [];
    let totalFolders = 0;
    const seenFolders = new Set<string>([folderId]);
    const queue: Array<{ id: string; path: string[]; isRoot?: boolean }> = [
      { id: folderId, path: [], isRoot: true },
    ];
    let active = 0;
    const CONCURRENCY = 24;

    await new Promise<void>((resolve, reject) => {
      let rootFailed: Error | null = null;

      function next() {
        while (active < CONCURRENCY && queue.length > 0) {
          const task = queue.shift()!;
          active++;

          fetchWithRetry(
            `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(task.id)}`,
            REQUEST_TIMEOUT_MS,
            task.isRoot ? 2 : 1
          )
            .then(async (res) => {
              if (!res.ok) {
                throw new Error(`Google Drive devolvió estado ${res.status}`);
              }
              const html = await res.text();
              if (task.isRoot) {
                const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
                if (titleMatch && titleMatch[1]) {
                  rootName = decodeHtmlEntities(titleMatch[1].trim());
                }
                if (
                  html.includes('ServiceLogin') ||
                  html.includes('accounts.google.com')
                ) {
                  throw new Error(
                    'La carpeta de Google Drive es privada o requiere inicio de sesión.'
                  );
                }
              }

              const entryRegex =
                /id="entry-([^"]+)"[\s\S]*?<a href="([^"]+)"[\s\S]*?class="flip-entry-title">([^<]+)<\/div>[\s\S]*?class="flip-entry-last-modified"><div>([^<]*)<\/div>/g;
              for (const m of html.matchAll(entryRegex)) {
                const entryId = m[1];
                const href = m[2];
                const rawName = decodeHtmlEntities(m[3].trim());
                const lastMod = decodeHtmlEntities(m[4].trim());

                if (href.includes('/drive/folders/')) {
                  if (!seenFolders.has(entryId)) {
                    seenFolders.add(entryId);
                    totalFolders++;
                    queue.push({ id: entryId, path: [...task.path, rawName] });
                  }
                } else {
                  const dotIdx = rawName.lastIndexOf('.');
                  const extCandidate = dotIdx > 0 ? rawName.slice(dotIdx + 1).toLowerCase() : '';
                  const validExt = /^[a-z0-9]{1,8}$/.test(extCandidate) ? extCandidate : 'archivo';

                  const cleanTitle = cleanChoirTitle(rawName);
                  const faculty = task.path[0] || rootName;
                  const topic = inferChoirTopic(cleanTitle, task.path);
                  const genre = inferChoirGenre(cleanTitle, task.path, validExt);
                  const author = inferChoirAuthor(cleanTitle, task.path);
                  const yearMatch = `${cleanTitle} ${lastMod}`.match(/\b(19\d{2}|20[0-2]\d)\b/);
                  const year = yearMatch ? yearMatch[1] : '';

                  items.push({
                    id: entryId,
                    name: rawName,
                    cleanTitle,
                    author,
                    year,
                    publisher: author,
                    faculty,
                    topic,
                    genre,
                    extension: validExt,
                    size: 0,
                    timestamp: 0,
                    folderPath: task.path,
                    megaUrl: canonicalUrl,
                    source: 'drive',
                    driveUrl: `https://drive.google.com/file/d/${entryId}/view`,
                    lastModified: lastMod,
                  });
                }
              }
            })
            .catch((err) => {
              if (task.isRoot) {
                rootFailed = err instanceof Error ? err : new Error(String(err));
              }
            })
            .finally(() => {
              active--;
              if (rootFailed && active === 0) {
                reject(rootFailed);
                return;
              }
              if (queue.length === 0 && active === 0) {
                if (rootFailed) reject(rootFailed);
                else resolve();
              } else {
                next();
              }
            });
        }
      }

      next();
    });

    const payload: DriveCatalogPayload = {
      rootName,
      url: canonicalUrl,
      totalFiles: items.length,
      totalFolders,
      fetchedAt: Date.now(),
      facets: {
        faculties: countFacet(items, (i) => i.faculty),
        topics: countFacet(items, (i) => i.topic),
        genres: countFacet(items, (i) => i.genre),
        extensions: countFacet(items, (i) => i.extension.toUpperCase()),
        publishers: countFacet(items, (i) => i.publisher),
      },
      items,
    };

    driveCache.set(folderId, payload);
    return payload;
  })();

  inFlightDriveLoads.set(folderId, promise);
  try {
    return await promise;
  } finally {
    inFlightDriveLoads.delete(folderId);
  }
}

export async function fetchDriveFileResponse(id: string): Promise<Response> {
  if (!id || !/^[a-zA-Z0-9_-]{10,}$/.test(id)) {
    throw new Error('ID de archivo de Google Drive inválido.');
  }

  const initialUrl = `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`;
  const upstream = await fetchWithRetry(initialUrl, FILE_TIMEOUT_MS, 2);

  if (!upstream.ok) {
    throw new Error(`Google Drive respondió con estado ${upstream.status}.`);
  }

  const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
  // Google Drive returns an HTML confirmation interstitial for larger files
  if (contentType.includes('text/html')) {
    const html = await upstream.text();
    const uuidMatch = html.match(/name="uuid"\s+value="([^"]+)"/);
    const confirmMatch = html.match(/name="confirm"\s+value="([^"]+)"/) || html.match(/confirm=([0-9A-Za-z_-]+)/);
    if (uuidMatch || confirmMatch) {
      const params = new URLSearchParams({
        id,
        export: 'download',
        confirm: confirmMatch ? confirmMatch[1] : 't',
      });
      if (uuidMatch) {
        params.set('uuid', uuidMatch[1]);
      }
      const confirmedRes = await fetchWithRetry(
        `https://drive.usercontent.google.com/download?${params.toString()}`,
        FILE_TIMEOUT_MS,
        1
      );
      if (!confirmedRes.ok) {
        throw new Error(`No se pudo confirmar la descarga en Google Drive (${confirmedRes.status}).`);
      }
      return confirmedRes;
    }
    throw new Error('El archivo en Google Drive requiere acceso público o excede la descarga directa.');
  }

  return upstream;
}
