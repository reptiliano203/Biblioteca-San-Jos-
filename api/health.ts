import { getDriveCacheStats } from '../lib/driveIndexer.ts';

export default async function handler(_req: any, res: any) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    ok: true,
    timestamp: Date.now(),
    driveCache: getDriveCacheStats(),
  });
}
