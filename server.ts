import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { File as MegaFile } from 'megajs';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';
import { DEFAULT_DRIVE_URL, loadDriveCatalog } from './lib/driveIndexer.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_MEGA_URL = 'https://mega.nz/folder/dMoARKSI#m-9nknJmsMT-pHoVjzmrSw';
const CACHE_TTL_MS = 1000 * 60 * 30; // 30 minutes

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

interface CatalogItem {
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
}

interface FacetCount {
  name: string;
  count: number;
}

interface CatalogPayload {
  rootName: string;
  url: string;
  totalFiles: number;
  totalFolders: number;
  fetchedAt: number;
  facets: {
    faculties: FacetCount[];
    topics: FacetCount[];
    genres: FacetCount[];
    extensions: FacetCount[];
    publishers: FacetCount[];
  };
  items: CatalogItem[];
}

interface CachedFolder {
  payload: CatalogPayload;
  nodesById: Map<string, any>;
}

const folderCache = new Map<string, CachedFolder>();
const inFlightLoads = new Map<string, Promise<CachedFolder>>();

const KNOWN_PUBLISHERS: Array<{ match: RegExp; label: string }> = [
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

const KNOWN_AUTHORS: string[] = [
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

function splitCamelCaseAndClean(raw: string): string {
  // Remove extension
  const lastDot = raw.lastIndexOf('.');
  let base = lastDot > 0 ? raw.slice(0, lastDot) : raw;

  // Replace underscores and common compression artifacts
  base = base
    .replace(/_compress$/i, '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // If string has very few spaces relative to length, it is likely CamelCase concatenated
  const spaceCount = (base.match(/ /g) || []).length;
  if (base.length > 16 && spaceCount <= 2) {
    // Preserve well-known uppercase acronyms before splitting
    base = base
      .replace(/([a-záéíóúñü])([A-ZÁÉÍÓÚÑÜ])/g, '$1 $2')
      .replace(/([A-ZÁÉÍÓÚÑÜ]+)([A-ZÁÉÍÓÚÑÜ][a-záéíóúñü]+)/g, '$1 $2')
      .replace(/([a-záéíóúñüA-ZÁÉÍÓÚÑÜ])(\d+)/g, '$1 $2')
      .replace(/(\d+)([a-záéíóúñüA-ZÁÉÍÓÚÑÜ])/g, '$1 $2');
  }

  return base.replace(/\s+/g, ' ').trim();
}

function extractYear(text: string): string {
  const matches = text.match(/\b(1[5-9]\d{2}|20[0-2]\d)\b/g);
  if (!matches || matches.length === 0) return '';
  // Prefer the last 4-digit year as publication year (avoiding edition/volume numbers)
  return matches[matches.length - 1];
}

function extractPublisher(combinedText: string): string {
  for (const pub of KNOWN_PUBLISHERS) {
    if (pub.match.test(combinedText)) {
      return pub.label;
    }
  }
  return '';
}

function extractAuthor(cleanTitle: string, folderPath: string[]): string {
  const combined = `${cleanTitle} ${folderPath.join(' ')}`;
  for (const author of KNOWN_AUTHORS) {
    if (combined.toLowerCase().includes(author.toLowerCase())) {
      return author;
    }
  }
  // Check "Author - Title" or "Author, Title"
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

function inferTopic(cleanTitle: string, folderPath: string[], faculty: string): string {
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

function inferGenre(cleanTitle: string, folderPath: string[], extension: string): string {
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

function countFacet(items: CatalogItem[], getter: (item: CatalogItem) => string): FacetCount[] {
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

async function loadMegaCatalog(url: string, forceRefresh = false): Promise<CachedFolder> {
  const existing = folderCache.get(url);
  if (!forceRefresh && existing && Date.now() - existing.payload.fetchedAt < CACHE_TTL_MS) {
    return existing;
  }

  if (!forceRefresh && inFlightLoads.has(url)) {
    return inFlightLoads.get(url)!;
  }

  const promise = (async () => {
    const rootFolder = MegaFile.fromURL(url);
    await rootFolder.loadAttributes();

    const items: CatalogItem[] = [];
    const nodesById = new Map<string, any>();
    let totalFolders = 0;

    function walk(node: any, pathSegments: string[]) {
      if (node.directory) {
        totalFolders++;
        const nextPath = node === rootFolder ? [] : [...pathSegments, node.name || 'Carpeta'];
        for (const child of node.children || []) {
          walk(child, nextPath);
        }
        return;
      }

      const rawName: string = node.name || 'Archivo sin nombre';
      // Skip system files like desktop.ini
      if (/^(desktop\.ini|\.ds_store|thumbs\.db)$/i.test(rawName)) {
        return;
      }

      const handleId = Array.isArray(node.downloadId)
        ? node.downloadId[1]
        : typeof node.nodeId === 'string'
          ? node.nodeId
          : `${items.length}-${rawName}`;
      const id = String(handleId);
      nodesById.set(id, node);

      const dotIdx = rawName.lastIndexOf('.');
      const extCandidate = dotIdx > 0 ? rawName.slice(dotIdx + 1).toLowerCase() : '';
      const validExt = /^[a-z0-9]{1,8}$/.test(extCandidate) ? extCandidate : 'archivo';

      const cleanTitle = splitCamelCaseAndClean(rawName);
      const faculty = pathSegments[0] || rootFolder.name || 'Archivo General';
      const combinedForMeta = `${cleanTitle} ${pathSegments.join(' ')}`;
      const year = extractYear(combinedForMeta);
      const publisher = extractPublisher(combinedForMeta);
      const author = extractAuthor(cleanTitle, pathSegments);
      const topic = inferTopic(cleanTitle, pathSegments, faculty);
      const genre = inferGenre(cleanTitle, pathSegments, validExt);

      items.push({
        id,
        name: rawName,
        cleanTitle,
        author,
        year,
        publisher,
        faculty,
        topic,
        genre,
        extension: validExt,
        size: Number(node.size || 0),
        timestamp: Number(node.timestamp || 0),
        folderPath: pathSegments,
        megaUrl: url,
      });
    }

    walk(rootFolder, []);

    const payload: CatalogPayload = {
      rootName: rootFolder.name || 'Biblioteca Digital',
      url,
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

    const cached: CachedFolder = { payload, nodesById };
    folderCache.set(url, cached);
    return cached;
  })();

  inFlightLoads.set(url, promise);
  try {
    return await promise;
  } finally {
    inFlightLoads.delete(url);
  }
}

const MIME_MAP: Record<string, string> = {
  pdf: 'application/pdf',
  epub: 'application/epub+zip',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  txt: 'text/plain; charset=utf-8',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  rar: 'application/vnd.rar',
  zip: 'application/zip',
};

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/mega/catalog', async (req, res) => {
    try {
      const targetUrl = typeof req.query.url === 'string' && req.query.url.trim()
        ? req.query.url.trim()
        : DEFAULT_MEGA_URL;
      const forceRefresh = req.query.refresh === '1';

      if (!targetUrl.includes('mega.nz/')) {
        return res.status(400).json({ error: 'La URL proporcionada no corresponde a una carpeta válida de Mega.nz.' });
      }

      const cached = await loadMegaCatalog(targetUrl, forceRefresh);
      res.json(cached.payload);
    } catch (error: any) {
      console.error('Error loading Mega catalog:', error);
      res.status(500).json({
        error: error?.message || 'No se pudo cargar el índice de Mega.nz.',
      });
    }
  });

  app.get('/api/drive/catalog', async (req, res) => {
    try {
      const targetUrl = typeof req.query.url === 'string' && req.query.url.trim()
        ? req.query.url.trim()
        : DEFAULT_DRIVE_URL;
      const forceRefresh = req.query.refresh === '1';

      const payload = await loadDriveCatalog(targetUrl, forceRefresh);
      res.json(payload);
    } catch (error: any) {
      console.error('Error loading Drive catalog:', error);
      res.status(500).json({
        error: error?.message || 'No se pudo cargar el índice de Google Drive.',
      });
    }
  });

  app.get('/api/drive/file', async (req, res) => {
    try {
      const id = typeof req.query.id === 'string' ? req.query.id.trim() : '';
      const fileName = typeof req.query.name === 'string' ? req.query.name.trim() : 'documento.pdf';
      const asDownload = req.query.download === '1';

      if (!id || !/^[a-zA-Z0-9_-]{10,}$/.test(id)) {
        return res.status(400).json({ error: 'ID de archivo de Google Drive inválido.' });
      }

      const upstream = await fetch(
        `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`,
        {
          redirect: 'follow',
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; BibliotecaSanJose/1.0)',
          },
        }
      );

      if (!upstream.ok) {
        return res.status(upstream.status).json({ error: 'No se pudo obtener el archivo desde Google Drive.' });
      }

      const arrayBuffer = await upstream.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      const isPdf = fileName.toLowerCase().endsWith('.pdf');
      res.setHeader('Content-Type', isPdf ? 'application/pdf' : upstream.headers.get('content-type') || 'application/octet-stream');
      res.setHeader('Content-Length', String(buffer.length));
      res.setHeader(
        'Content-Disposition',
        `${asDownload ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(fileName)}`
      );
      res.send(buffer);
    } catch (error: any) {
      console.error('Drive file proxy error:', error);
      res.status(500).json({ error: error?.message || 'Error al transmitir el archivo desde Google Drive.' });
    }
  });

  app.get('/api/mega/stream/:nodeId', async (req, res) => {
    try {
      const { nodeId } = req.params;
      const targetUrl = typeof req.query.url === 'string' && req.query.url.trim()
        ? req.query.url.trim()
        : DEFAULT_MEGA_URL;
      const asDownload = req.query.download === '1';

      const cached = await loadMegaCatalog(targetUrl, false);
      const node = cached.nodesById.get(nodeId);

      if (!node) {
        return res.status(404).json({ error: 'Archivo no encontrado en el índice actual.' });
      }

      const fileName: string = node.name || 'documento.pdf';
      const dotIdx = fileName.lastIndexOf('.');
      const ext = dotIdx > 0 ? fileName.slice(dotIdx + 1).toLowerCase() : '';
      const contentType = MIME_MAP[ext] || 'application/octet-stream';

      res.setHeader('Content-Type', contentType);
      if (node.size) {
        res.setHeader('Content-Length', String(node.size));
      }
      const encodedName = encodeURIComponent(fileName);
      res.setHeader(
        'Content-Disposition',
        `${asDownload ? 'attachment' : 'inline'}; filename*=UTF-8''${encodedName}`
      );
      res.setHeader('Cache-Control', 'public, max-age=1800');

      const stream = node.download();
      stream.on('error', (err: any) => {
        console.error('Mega stream error:', err);
        if (!res.headersSent) {
          res.status(500).json({ error: 'Error al descargar o descifrar el archivo desde Mega.' });
        } else {
          res.end();
        }
      });

      req.on('close', () => {
        if (typeof stream.destroy === 'function') {
          stream.destroy();
        }
      });

      stream.pipe(res);
    } catch (error: any) {
      console.error('Stream route error:', error);
      if (!res.headersSent) {
        res.status(500).json({ error: error?.message || 'Error al transmitir el archivo.' });
      }
    }
  });

  app.post('/api/ai/enrich-citation', async (req, res) => {
    try {
      const { name, cleanTitle, folderPath, extractedText } = req.body || {};
      if (!name && !cleanTitle) {
        return res.status(400).json({ error: 'Faltan datos del documento para catalogar la cita.' });
      }

      const prompt = `Analiza el siguiente archivo académico perteneciente a la biblioteca digital y extrae sus metadatos bibliográficos más probables y precisos en español.

Nombre de archivo original: ${name || ''}
Título preliminar limpio: ${cleanTitle || ''}
Ruta de carpetas en la biblioteca: ${Array.isArray(folderPath) ? folderPath.join(' > ') : ''}
${extractedText ? `Extracto de las primeras páginas del PDF:\n"""\n${String(extractedText).slice(0, 6000)}\n"""` : ''}

Devuelve los campos bibliográficos limpios. Si un dato como ciudad o edición no consta con seguridad, déjalo como cadena vacía "".`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING, description: 'Título completo y limpio de la obra.' },
              author: { type: Type.STRING, description: 'Autor o autores en formato Nombre Apellido.' },
              year: { type: Type.STRING, description: 'Año de publicación de 4 dígitos si consta, o "".' },
              publisher: { type: Type.STRING, description: 'Editorial o institución publicadora.' },
              city: { type: Type.STRING, description: 'Ciudad de publicación si consta, o "".' },
              edition: { type: Type.STRING, description: 'Número o mención de edición si consta, o "".' },
            },
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      res.json(parsed);
    } catch (error: any) {
      console.error('Gemini enrich-citation error:', error);
      res.status(500).json({
        error: error?.message || 'No se pudo completar la catalogación bibliográfica con IA.',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
