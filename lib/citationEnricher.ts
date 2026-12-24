import { GoogleGenAI } from '@google/genai';

export interface EnrichCitationInput {
  name?: string;
  cleanTitle?: string;
  folderPath?: string[];
  extractedText?: string;
  source?: string;
}

export interface EnrichedCitationResult {
  title: string;
  author: string;
  year: string;
  publisher: string;
  city: string;
  edition: string;
}

const CITATION_SCHEMA = {
  type: 'object' as const,
  properties: {
    title: { type: 'string' as const, description: 'Título completo y limpio de la obra o partitura.' },
    author: { type: 'string' as const, description: 'Autor, compositor o autores en formato Nombre Apellido.' },
    year: { type: 'string' as const, description: 'Año de publicación de 4 dígitos si consta, o "".' },
    publisher: { type: 'string' as const, description: 'Editorial, sello o institución publicadora.' },
    city: { type: 'string' as const, description: 'Ciudad de publicación si consta, o "".' },
    edition: { type: 'string' as const, description: 'Número o mención de edición si consta, o "".' },
  },
  required: ['title', 'author', 'year', 'publisher', 'city', 'edition'],
};

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getClient(apiKey: string) {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export async function enrichCitationMetadata(
  input: EnrichCitationInput,
  apiKey: string
): Promise<EnrichedCitationResult> {
  const ai = getClient(apiKey);
  const collectionLabel =
    input.source === 'drive'
      ? 'archivo coral y litúrgico (Google Drive)'
      : 'biblioteca digital académica (Mega.nz)';

  const prompt = `Analiza el siguiente documento perteneciente a nuestra ${collectionLabel} y extrae sus metadatos bibliográficos más probables y precisos en español.

Nombre de archivo original: ${String(input.name || '').slice(0, 300)}
Título preliminar limpio: ${String(input.cleanTitle || '').slice(0, 300)}
Ruta de carpetas: ${Array.isArray(input.folderPath) ? input.folderPath.slice(0, 8).join(' > ') : ''}
${
  input.extractedText
    ? `Extracto de las primeras páginas del PDF:\n"""\n${String(input.extractedText).slice(0, 6000)}\n"""`
    : ''
}

Devuelve los campos bibliográficos limpios. Si un dato como ciudad o edición no consta con seguridad, déjalo como cadena vacía "".`;

  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: prompt,
        system_instruction:
          'Eres un bibliotecario catalogador especializado en teología, filosofía, humanidades y música litúrgica. Responde únicamente con JSON válido siguiendo el esquema.',
        generation_config: {
          thinking_level: 'low',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: CITATION_SCHEMA,
        },
        store: false,
      });

      const rawText = (interaction.output_text ?? '{}').trim();
      const parsed = JSON.parse(rawText);
      return {
        title: typeof parsed.title === 'string' ? parsed.title.trim() : '',
        author: typeof parsed.author === 'string' ? parsed.author.trim() : '',
        year: typeof parsed.year === 'string' ? parsed.year.trim() : '',
        publisher: typeof parsed.publisher === 'string' ? parsed.publisher.trim() : '',
        city: typeof parsed.city === 'string' ? parsed.city.trim() : '',
        edition: typeof parsed.edition === 'string' ? parsed.edition.trim() : '',
      };
    } catch (err: any) {
      lastError = err;
      const status = err?.status || err?.code;
      const retryable = status === 429 || status === 503 || status === 500;
      if (!retryable || attempt === 1) {
        throw err;
      }
      await sleep(450 * (attempt + 1));
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('No se pudo completar la catalogación bibliográfica con IA.');
}
