import { isSafeMegaUrl } from '../../lib/catalogClassifier.ts';
import { DEFAULT_MEGA_URL, loadMegaCatalog } from '../../lib/megaIndexer.ts';
import { sendCompressedJson } from '../../lib/httpUtils.ts';

export default async function handler(req: any, res: any) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Método no permitido.' });
    return;
  }

  try {
    const targetUrl =
      typeof req.query?.url === 'string' && req.query.url.trim()
        ? req.query.url.trim()
        : DEFAULT_MEGA_URL;
    const forceRefresh = req.query?.refresh === '1';

    if (!isSafeMegaUrl(targetUrl)) {
      res
        .status(400)
        .json({ error: 'La URL proporcionada no corresponde a una carpeta válida de Mega.nz.' });
      return;
    }

    const cached = await loadMegaCatalog(targetUrl, forceRefresh);
    const etag = `W/"mega-${cached.payload.totalFiles}-${cached.payload.totalFolders}-${cached.payload.fetchedAt}"`;

    sendCompressedJson(req, res, cached.payload, {
      etag,
      cacheControl: 'public, s-maxage=1800, stale-while-revalidate=3600',
      forceRefresh,
    });
  } catch (error: any) {
    console.error('Vercel Mega catalog error:', error);
    res.status(500).json({
      error: error?.message || 'No se pudo cargar el índice de Mega.nz.',
    });
  }
}
