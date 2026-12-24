import {
  DEFAULT_MEGA_URL,
  MegaHttpError,
  streamMegaFile,
} from '../../../lib/megaIndexer.ts';

export default async function handler(req: any, res: any) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.status(405).json({ error: 'Método no permitido.' });
    return;
  }

  const nodeId = typeof req.query?.nodeId === 'string' ? req.query.nodeId.trim() : '';
  const targetUrl =
    typeof req.query?.url === 'string' && req.query.url.trim()
      ? req.query.url.trim()
      : DEFAULT_MEGA_URL;
  const asDownload = req.query?.download === '1';

  try {
    await streamMegaFile(req, res, nodeId, targetUrl, asDownload);
  } catch (error: any) {
    if (error?.name === 'AbortError') {
      if (!res.writableEnded) res.end();
      return;
    }
    console.error('Vercel Mega stream error:', error);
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
}
