import 'dotenv/config';
import express from 'express';
import path from 'path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'url';
import { isSafeDriveUrl, isSafeMegaUrl } from './lib/catalogClassifier.ts';
import {
  DEFAULT_DRIVE_URL,
  fetchDriveFileResponse,
  getDriveCacheStats,
  loadDriveCatalog,
} from './lib/driveIndexer.ts';
import {
  DEFAULT_MEGA_URL,
  MegaHttpError,
  getMegaCacheStats,
  loadMegaCatalog,
  streamMegaFile,
} from './lib/megaIndexer.ts';
import { sendCompressedJson } from './lib/httpUtils.ts';
import { enrichCitationMetadata } from './lib/citationEnricher.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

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
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      timestamp: Date.now(),
      megaCache: getMegaCacheStats(),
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
      sendCompressedJson(req, res, cached.payload, {
        etag,
        cacheControl: 'public, max-age=300, stale-while-revalidate=1800',
        forceRefresh,
      });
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
      sendCompressedJson(req, res, payload, {
        etag,
        cacheControl: 'public, max-age=300, stale-while-revalidate=1800',
        forceRefresh,
      });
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

  // High-speed HTTP 206 Range streaming + HEAD pre-warm for Mega.nz files
  app.all('/api/mega/stream/:nodeId', async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return res.status(405).json({ error: 'Método no permitido.' });
    }
    try {
      const { nodeId } = req.params;
      const targetUrl =
        typeof req.query.url === 'string' && req.query.url.trim()
          ? req.query.url.trim()
          : DEFAULT_MEGA_URL;
      const asDownload = req.query.download === '1';

      await streamMegaFile(req, res, nodeId, targetUrl, asDownload);
    } catch (error: any) {
      if (error?.name === 'AbortError') {
        if (!res.writableEnded) res.end();
        return;
      }
      console.error('Stream route error:', error);
      if (!res.headersSent) {
        const status = error instanceof MegaHttpError ? error.status : 500;
        if (error instanceof MegaHttpError && error.retryAfterSeconds) {
          res.setHeader('Retry-After', String(error.retryAfterSeconds));
        }
        res.status(status).json({ error: error?.message || 'Error al transmitir el archivo.' });
      } else if (!res.writableEnded) {
        res.end();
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

    // Warm default Mega & Drive catalogs in background so first click is instant
    setTimeout(() => {
      void loadMegaCatalog(DEFAULT_MEGA_URL, false).catch((err) =>
        console.warn('Mega warmup skipped:', err?.message || err)
      );
      void loadDriveCatalog(DEFAULT_DRIVE_URL, false).catch((err) =>
        console.warn('Drive warmup skipped:', err?.message || err)
      );
    }, 250);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
