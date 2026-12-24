import { DEFAULT_DRIVE_URL, loadDriveCatalog } from '../../lib/driveIndexer.ts';
import { sendCompressedJson } from '../../lib/httpUtils.ts';

export default async function handler(req: any, res: any) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Método no permitido.' });
    return;
  }

  try {
    const rawUrl =
      typeof req.query?.url === 'string' && req.query.url.trim()
        ? req.query.url.trim()
        : DEFAULT_DRIVE_URL;
    const forceRefresh = req.query?.refresh === '1';

    const payload = await loadDriveCatalog(rawUrl, forceRefresh);
    const etag = `W/"drive-${payload.totalFiles}-${payload.totalFolders}-${payload.fetchedAt}"`;

    sendCompressedJson(req, res, payload, {
      etag,
      cacheControl: 'public, s-maxage=1800, stale-while-revalidate=3600',
      forceRefresh,
    });
  } catch (error: any) {
    console.error('Vercel drive catalog error:', error);
    res.status(500).json({
      error: error?.message || 'No se pudo cargar el índice de la carpeta de Google Drive.',
    });
  }
}
