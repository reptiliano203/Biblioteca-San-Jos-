export default async function handler(req: any, res: any) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Método no permitido.' });
    return;
  }

  const id = typeof req.query?.id === 'string' ? req.query.id.trim() : '';
  const fileName = typeof req.query?.name === 'string' ? req.query.name.trim() : 'documento.pdf';
  const asDownload = req.query?.download === '1';

  if (!id || !/^[a-zA-Z0-9_-]{10,}$/.test(id)) {
    res.status(400).json({ error: 'ID de archivo de Google Drive inválido.' });
    return;
  }

  try {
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
      res.status(upstream.status).json({ error: 'No se pudo descargar el archivo desde Google Drive.' });
      return;
    }

    const arrayBuffer = await upstream.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
    const isPdf = fileName.toLowerCase().endsWith('.pdf');
    res.setHeader('Content-Type', isPdf ? 'application/pdf' : contentType);
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader(
      'Content-Disposition',
      `${asDownload ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(fileName)}`
    );
    res.setHeader('Cache-Control', 'public, max-age=1800');
    res.status(200).send(buffer);
  } catch (error: any) {
    console.error('Vercel drive file error:', error);
    res.status(500).json({ error: error?.message || 'Error al obtener archivo de Google Drive.' });
  }
}
