import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';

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
    const { name, cleanTitle, folderPath, extractedText } = body;

    if (!name && !cleanTitle) {
      res.status(400).json({ error: 'Faltan datos del documento para catalogar la cita.' });
      return;
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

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
    res.status(200).json(parsed);
  } catch (error: any) {
    console.error('Vercel enrich-citation error:', error);
    res.status(500).json({
      error: error?.message || 'No se pudo completar la catalogación bibliográfica con IA.',
    });
  }
}
