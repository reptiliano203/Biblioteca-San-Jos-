import { gzipSync } from 'node:zlib';

const gzipCache = new WeakMap<object, Buffer>();

export function sendCompressedJson(
  req: any,
  res: any,
  payload: object,
  options: { etag: string; cacheControl: string; forceRefresh?: boolean }
): void {
  res.setHeader('Cache-Control', options.cacheControl);
  res.setHeader('ETag', options.etag);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Vary', 'Accept-Encoding');

  if (!options.forceRefresh && req.headers?.['if-none-match'] === options.etag) {
    res.status(304).end();
    return;
  }

  const acceptEncoding = String(req.headers?.['accept-encoding'] || '');
  if (acceptEncoding.includes('gzip')) {
    let gz = gzipCache.get(payload);
    if (!gz) {
      gz = gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'), { level: 6 });
      gzipCache.set(payload, gz);
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Content-Length', String(gz.byteLength));
    res.status(200).end(gz);
    return;
  }

  res.status(200).json(payload);
}
