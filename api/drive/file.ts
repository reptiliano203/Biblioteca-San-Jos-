import { Readable } from 'node:stream';
import { fetchDriveFileResponse } from '../../lib/driveIndexer.ts';

export default async function handler(req: any, res: any) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Método no permitido.' });
    return;
  }

  const id = typeof req.query?.id === 'string' ? req.query.id.trim() : '';
  const fileName =
    typeof req.query?.name === 'string' ? req.query.name.trim().slice(0, 200) : 'documento.pdf';
  const asDownload = req.query?.download === '1';

  if (!id || !/^[a-zA-Z0-9_-]{10,}$/.test(id)) {
    res.status(400).json({ error: 'ID de archivo de Google Drive inválido.' });
    return;
  }

  try {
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
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=1800');
    res.status(200);

    if (upstream.body) {
      const nodeStream = Readable.fromWeb(upstream.body as any);
      nodeStream.on('error', (err) => {
        console.error('Drive stream pipe error:', err);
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
    console.error('Vercel drive file error:', error);
    if (!res.headersSent) {
      res.status(502).json({
        error: error?.message || 'Error al obtener archivo de Google Drive.',
      });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
}
