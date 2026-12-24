import type { CatalogResponse } from '../types';
import { buildSearchIndex } from '../../lib/catalogClassifier';

const DB_NAME = 'bsj_library_cache_v1';
const DB_VERSION = 1;
const STORE_NAME = 'catalogs';
export const CLIENT_CACHE_TTL_MS = 1000 * 60 * 30; // 30 minutes

interface CachedEntry {
  key: string;
  savedAt: number;
  payload: CatalogResponse;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openCacheDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed to open cache DB'));
  });
  return dbPromise;
}

export function hydrateCatalogSearchIndex(payload: CatalogResponse): CatalogResponse {
  const needsIndex = payload.items.some((item) => !item.searchIndex);
  if (!needsIndex) return payload;
  return {
    ...payload,
    items: payload.items.map((item) =>
      item.searchIndex ? item : { ...item, searchIndex: buildSearchIndex(item) }
    ),
  };
}

export async function readCatalogCache(
  key: string
): Promise<{ payload: CatalogResponse; isFresh: boolean } | null> {
  try {
    const db = await openCacheDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => {
        const entry = req.result as CachedEntry | undefined;
        if (!entry || !entry.payload || !Array.isArray(entry.payload.items)) {
          resolve(null);
          return;
        }
        const isFresh = Date.now() - entry.savedAt < CLIENT_CACHE_TTL_MS;
        resolve({ payload: hydrateCatalogSearchIndex(entry.payload), isFresh });
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function writeCatalogCache(key: string, payload: CatalogResponse): Promise<void> {
  try {
    const db = await openCacheDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const entry: CachedEntry = {
        key,
        savedAt: Date.now(),
        // Store compact payload without duplicating searchIndex strings on disk
        payload: {
          ...payload,
          items: payload.items.map(({ searchIndex: _ignored, ...rest }) => rest),
        },
      };
      tx.objectStore(STORE_NAME).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Gracefully skip persistence when storage quota or privacy mode blocks IndexedDB
  }
}
