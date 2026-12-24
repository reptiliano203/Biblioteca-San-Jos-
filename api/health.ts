import { getDriveCacheStats } from '../lib/driveIndexer.ts';
import { getMegaCacheStats } from '../lib/megaIndexer.ts';

export default async function handler(_req: any, res: any) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    ok: true,
    timestamp: Date.now(),
    megaCache: getMegaCacheStats(),
    driveCache: getDriveCacheStats(),
  });
}
