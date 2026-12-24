import 'dotenv/config';
import express from 'express';
import path from 'path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'url';
import { File as MegaFile } from 'megajs';
import {
  buildFacets,
  extractAuthor,
  extractPublisher,
  extractYear,
  inferGenre,
  inferTopic,
  isSafeDriveUrl,
  isSafeMegaUrl,
  splitCamelCaseAndClean,
  type SharedCatalogFacets,
  type SharedCatalogItem,
} from './lib/catalogClassifier.ts';
import {
  DEFAULT_DRIVE_URL,
  fetchDriveFileResponse,
  getDriveCacheStats,
  loadDriveCatalog,
} from './lib/driveIndexer.ts';
import { enrichCitationMetadata } from './lib/citationEnricher.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_MEGA_URL = 'https://mega.nz/folder/dMoARKSI#m-9nknJmsMT-pHoVjzmrSw';
const CACHE_TTL_MS = 1000 * 60 * 30; // 30 minutes

interface CatalogPayload {
  rootName: string;
  url: string;
  totalFiles: number;
  totalFolders: number;
  fetchedAt: number;
  facets: SharedCatalogFacets;
  items: SharedCatalogItem[];
}

interface CachedFolder {
  payload: CatalogPayload;
  nodesById: Map<string, any>;
}

const folderCache = new Map<string, CachedFolder>();
const inFlightLoads = new Map<string, Promise<CachedFolder>>();

async function loadMegaCatalog(url: string, forceRefresh = false): Promise<CachedFolder> {
  if (!isSafeMegaUrl(url)) {
    throw new Error('La URL proporcionada no corresponde a una carpeta válida de Mega.nz.');
  }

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

    const items: SharedCatalogItem[] = [];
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

      items.push({
        id,
        name: rawName,
        cleanTitle,
        author: extractAuthor(cleanTitle, pathSegments),
        year: extractYear(combinedForMeta),
        publisher: extractPublisher(combinedForMeta),
        faculty,
        topic: inferTopic(cleanTitle, pathSegments, faculty),
        genre: inferGenre(cleanTitle, pathSegments, validExt),
        extension: validExt,
        size: Number(node.size || 0),
        timestamp: Number(node.timestamp || 0),
        folderPath: pathSegments,
        megaUrl: url,
        source: 'mega',
      });
    }

    walk(rootFolder, []);

    const payload: CatalogPayload = {
      rootName: rootFolder.name || 'Biblioteca Digital',
      url,
      totalFiles: items.length,
      totalFolders,
      fetchedAt: Date.now(),
      facets: buildFacets(items),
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
  app.disable('x-powered-by');
  app.use(express.json({ limit: '4mb' }));

  // Lightweight security headers (frame-safe for preview environments)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.get('/api/health', (_req, res) => {
    let totalMegaFiles = 0;
    for (const c of folderCache.values()) {
      totalMegaFiles += c.payload.totalFiles;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      timestamp: Date.now(),
      megaCache: {
        cachedFolders: folderCache.size,
        inFlight: inFlightLoads.size,
        totalIndexedFiles: totalMegaFiles,
      },
      driveCache: getDriveCacheStats(),
    });
  });

  app.get('/api/mega/catalog', async (req, res) => {
    try {
      const targetUrl =
        typeof req.query.url === 'string' && req.query.url.trim()
          ? req.query.url.trim()
          : DEFAULT_MEGA_URL;
      const forceRefresh = req.query.refresh === '1';

      if (!isSafeMegaUrl(targetUrl)) {
        return res
          .status(400)
          .json({ error: 'La URL proporcionada no corresponde a una carpeta válida de Mega.nz.' });
      }

      const cached = await loadMegaCatalog(targetUrl, forceRefresh);
      const etag = `W/"mega-${cached.payload.totalFiles}-${cached.payload.totalFolders}-${cached.payload.fetchedAt}"`;
      res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=1800');
      res.setHeader('ETag', etag);

      if (!forceRefresh && req.headers['if-none-match'] === etag) {
        return res.status(304).end();
      }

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
      const targetUrl =
        typeof req.query.url === 'string' && req.query.url.trim()
          ? req.query.url.trim()
          : DEFAULT_DRIVE_URL;
      const forceRefresh = req.query.refresh === '1';

      if (!isSafeDriveUrl(targetUrl)) {
        return res
          .status(400)
          .json({ error: 'La URL proporcionada no corresponde a una carpeta válida de Google Drive.' });
      }

      const payload = await loadDriveCatalog(targetUrl, forceRefresh);
      const etag = `W/"drive-${payload.totalFiles}-${payload.totalFolders}-${payload.fetchedAt}"`;
      res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=1800');
      res.setHeader('ETag', etag);

      if (!forceRefresh && req.headers['if-none-match'] === etag) {
        return res.status(304).end();
      }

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
      const fileName =
        typeof req.query.name === 'string' ? req.query.name.trim().slice(0, 200) : 'documento.pdf';
      const asDownload = req.query.download === '1';

      if (!id || !/^[a-zA-Z0-9_-]{10,}$/.test(id)) {
        return res.status(400).json({ error: 'ID de archivo de Google Drive inválido.' });
      }

      const upstream = await fetchDriveFileResponse(id);
      const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
      const contentLength = upstream.headers.get('content-length');
      const isPdf = fileName.toLowerCase().endsWith('.pdf');

      res.setHeader('Content-Type', isPdf ? 'application/pdf' : contentType);
      if (contentLength) {
        res.setHeader('Content-Length', contentLength);
      }
      res.setHeader(
        'Content-Disposition',
        `${asDownload ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(fileName)}`
      );
      res.setHeader('Cache-Control', 'public, max-age=1800');

      if (upstream.body) {
        const nodeStream = Readable.fromWeb(upstream.body as any);
        nodeStream.on('error', (err) => {
          console.error('Drive stream error:', err);
          if (!res.writableEnded) res.end();
        });
        req.on('close', () => {
          if (!nodeStream.destroyed) nodeStream.destroy();
        });
        nodeStream.pipe(res);
      } else {
        const buffer = Buffer.from(await upstream.arrayBuffer());
        res.send(buffer);
      }
    } catch (error: any) {
      console.error('Drive file proxy error:', error);
      if (!res.headersSent) {
        res.status(502).json({
          error: error?.message || 'Error al transmitir el archivo desde Google Drive.',
        });
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });

  app.get('/api/mega/stream/:nodeId', async (req, res) => {
    try {
      const { nodeId } = req.params;
      const targetUrl =
        typeof req.query.url === 'string' && req.query.url.trim()
          ? req.query.url.trim()
          : DEFAULT_MEGA_URL;
      const asDownload = req.query.download === '1';

      if (!isSafeMegaUrl(targetUrl)) {
        return res.status(400).json({ error: 'URL de Mega.nz inválida.' });
      }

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
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(500).json({
        error: 'Falta configurar GEMINI_API_KEY en las variables de entorno del servidor.',
      });
    }

    try {
      const { name, cleanTitle, folderPath, extractedText, source } = req.body || {};
      if (!name && !cleanTitle) {
        return res
          .status(400)
          .json({ error: 'Faltan datos del documento para catalogar la cita.' });
      }

      const enriched = await enrichCitationMetadata(
        { name, cleanTitle, folderPath, extractedText, source },
        apiKey
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json(enriched);
    } catch (error: any) {
      console.error('Gemini enrich-citation error:', error);
      const status = error?.status === 429 ? 429 : 500;
      res.status(status).json({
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
    app.use(express.static(distPath, { maxAge: '1h' }));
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
