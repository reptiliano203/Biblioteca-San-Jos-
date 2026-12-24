import { enrichCitationMetadata } from '../../lib/citationEnricher.ts';

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Método no permitido.' });
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    res.status(500).json({
      error: 'Falta configurar GEMINI_API_KEY en las variables de entorno del proyecto.',
    });
    return;
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    const { name, cleanTitle, folderPath, extractedText, source } = body;

    if (!name && !cleanTitle) {
      res.status(400).json({ error: 'Faltan datos del documento para catalogar la cita.' });
      return;
    }

    const enriched = await enrichCitationMetadata(
      { name, cleanTitle, folderPath, extractedText, source },
      apiKey
    );
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).json(enriched);
  } catch (error: any) {
    console.error('Vercel enrich-citation error:', error);
    const status = error?.status === 429 ? 429 : 500;
    res.status(status).json({
      error: error?.message || 'No se pudo completar la catalogación bibliográfica con IA.',
    });
  }
}
