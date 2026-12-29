import { writable, get } from './store';

// Offline status store - reactive across the app
export const isOffline = writable<boolean>(false);
export const lastSyncTime = writable<Date | null>(null);

const DB_NAME = 'superapp-offline';
const DB_VERSION = 2;

// Store names for different data types
const STORES = {
  API_CACHE: 'apiCache',
  PENDING_MUTATIONS: 'pendingMutations',
  USER_DATA: 'userData'
} as const;

export type PendingMutation = {
  id: string;
  endpoint: string;
  method: 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  body?: unknown;
  createdAt: number;
  retryCount: number;
};

export type CachedResponse = {
  url: string;
  data: unknown;
  cachedAt: number;
  expiresAt: number;
};

// Initialize offline detection
export function initOfflineDetection(): void {
  if (typeof window === 'undefined') return;

  const updateStatus = () => {
    isOffline.set(!navigator.onLine);
  };

  updateStatus();
  window.addEventListener('online', () => {
    isOffline.set(false);
    syncPendingMutations();
  });
  window.addEventListener('offline', () => isOffline.set(true));
}

// Check if currently online
export function checkOnline(): boolean {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine;
}

// Check if we're in browser environment
function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof indexedDB !== 'undefined';
}

// Open IndexedDB
function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!isBrowser()) {
      reject(new Error('IndexedDB not available'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      
      if (!db.objectStoreNames.contains(STORES.API_CACHE)) {
        const cacheStore = db.createObjectStore(STORES.API_CACHE, { keyPath: 'url' });
        cacheStore.createIndex('expiresAt', 'expiresAt', { unique: false });
      }
      
      if (!db.objectStoreNames.contains(STORES.PENDING_MUTATIONS)) {
        const mutationStore = db.createObjectStore(STORES.PENDING_MUTATIONS, { keyPath: 'id' });
        mutationStore.createIndex('createdAt', 'createdAt', { unique: false });
      }
      
      if (!db.objectStoreNames.contains(STORES.USER_DATA)) {
        db.createObjectStore(STORES.USER_DATA, { keyPath: 'key' });
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// Generic store operation helper
async function withStore<T>(
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest | Promise<T>
): Promise<T> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    
    const result = fn(store);
    
    if (result instanceof IDBRequest) {
      result.onsuccess = () => resolve(result.result as T);
      result.onerror = () => reject(result.error);
    } else {
      Promise.resolve(result).then(resolve).catch(reject);
    }
    
    tx.onerror = () => reject(tx.error);
  });
}

// Cache API response
export async function cacheApiResponse(
  url: string,
  data: unknown,
  ttlSeconds: number = 3600
): Promise<void> {
  if (!isBrowser()) return;
  try {
    const now = Date.now();
    const cached: CachedResponse = {
      url,
      data,
      cachedAt: now,
      expiresAt: now + ttlSeconds * 1000
    };
    
    await withStore(STORES.API_CACHE, 'readwrite', (store) => store.put(cached));
  } catch {
    // Silently fail on server
  }
}

// Get cached API response
export async function getCachedResponse<T>(url: string): Promise<T | null> {
  if (!isBrowser()) return null;
  try {
    const cached = await withStore<CachedResponse | undefined>(
      STORES.API_CACHE,
      'readonly',
      (store) => store.get(url)
    );
    
    if (!cached) return null;
    
    // Check if expired (but still return if offline)
    const isExpired = cached.expiresAt < Date.now();
    if (isExpired && checkOnline()) {
      // Remove expired entry
      await withStore(STORES.API_CACHE, 'readwrite', (store) => store.delete(url));
      return null;
    }
    
    return cached.data as T;
  } catch {
    return null;
  }
}

// Clear expired cache entries
export async function clearExpiredCache(): Promise<number> {
  if (!isBrowser()) return 0;
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORES.API_CACHE, 'readwrite');
      const store = tx.objectStore(STORES.API_CACHE);
      const index = store.index('expiresAt');
      const now = Date.now();
      
      let deleted = 0;
      const range = IDBKeyRange.upperBound(now);
      const cursor = index.openCursor(range);
      
      cursor.onsuccess = (event) => {
        const c = (event.target as IDBRequest<IDBCursorWithValue>).result;
        if (c) {
          c.delete();
          deleted++;
          c.continue();
        }
      };
      
      tx.oncomplete = () => resolve(deleted);
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    return 0;
  }
}

// Add pending mutation for sync when online
export async function addPendingMutation(
  endpoint: string,
  method: 'POST' | 'PUT' | 'DELETE' | 'PATCH',
  body?: unknown
): Promise<string> {
  const id = `${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  if (!isBrowser()) return id;
  
  try {
    const mutation: PendingMutation = {
      id,
      endpoint,
      method,
      body,
      createdAt: Date.now(),
      retryCount: 0
    };
    
    await withStore(STORES.PENDING_MUTATIONS, 'readwrite', (store) => store.add(mutation));
  } catch {
    // Silently fail on server
  }
  return id;
}

// Get all pending mutations
export async function getPendingMutations(): Promise<PendingMutation[]> {
  if (!isBrowser()) return [];
  try {
    return await withStore<PendingMutation[]>(STORES.PENDING_MUTATIONS, 'readonly', (store) => {
      return new Promise((resolve, reject) => {
        const req = store.getAll();
        req.onsuccess = () => resolve((req.result as PendingMutation[]) || []);
        req.onerror = () => reject(req.error);
      });
    });
  } catch {
    return [];
  }
}

// Remove pending mutation after successful sync
export async function removePendingMutation(id: string): Promise<void> {
  if (!isBrowser()) return;
  try {
    await withStore(STORES.PENDING_MUTATIONS, 'readwrite', (store) => store.delete(id));
  } catch {
    // Silently fail
  }
}

// Update retry count for failed mutation
export async function updateMutationRetry(id: string): Promise<void> {
  if (!isBrowser()) return;
  try {
    const mutation = await withStore<PendingMutation | undefined>(
    STORES.PENDING_MUTATIONS,
    'readonly',
    (store) => store.get(id)
  );
  
  if (mutation) {
    mutation.retryCount++;
    if (mutation.retryCount > 5) {
      // Give up after 5 retries
      await removePendingMutation(id);
    } else {
      await withStore(STORES.PENDING_MUTATIONS, 'readwrite', (store) => store.put(mutation));
    }
  }
  } catch {
    // Silently fail
  }
}

// Sync pending mutations when online
export async function syncPendingMutations(): Promise<{ synced: number; failed: number }> {
  if (!isBrowser() || !checkOnline()) {
    return { synced: 0, failed: 0 };
  }
  
  const mutations = await getPendingMutations();
  let synced = 0;
  let failed = 0;
  
  // Get auth token
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('auth_token') : null;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json'
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  
  for (const mutation of mutations.sort((a, b) => a.createdAt - b.createdAt)) {
    try {
      const response = await fetch(mutation.endpoint, {
        method: mutation.method,
        headers,
        body: mutation.body ? JSON.stringify(mutation.body) : undefined
      });
      
      if (response.ok || response.status < 500) {
        // Success or client error (don't retry client errors)
        await removePendingMutation(mutation.id);
        synced++;
      } else {
        // Server error - retry later
        await updateMutationRetry(mutation.id);
        failed++;
      }
    } catch {
      await updateMutationRetry(mutation.id);
      failed++;
    }
  }
  
  if (synced > 0) {
    lastSyncTime.set(new Date());
  }
  
  return { synced, failed };
}

// Store user-specific data
export async function storeUserData(key: string, data: unknown): Promise<void> {
  if (!isBrowser()) return;
  try {
    await withStore(STORES.USER_DATA, 'readwrite', (store) => 
      store.put({ key, data, updatedAt: Date.now() })
    );
  } catch {
    // Silently fail
  }
}

// Get user-specific data
export async function getUserData<T>(key: string): Promise<T | null> {
  if (!isBrowser()) return null;
  try {
    const result = await withStore<{ key: string; data: T } | undefined>(
      STORES.USER_DATA,
      'readonly',
      (store) => store.get(key)
    );
    return result?.data ?? null;
  } catch {
    return null;
  }
}

// Wrapper for fetch with offline support
export async function offlineFetch<T>(
  url: string,
  options: RequestInit & { 
    cacheTTL?: number;
    cacheKey?: string;
    skipCache?: boolean;
  } = {}
): Promise<{ data: T | null; fromCache: boolean; error?: string }> {
  const { cacheTTL = 3600, cacheKey, skipCache = false, ...fetchOptions } = options;
  const effectiveCacheKey = cacheKey || url;
  
  // Only cache GET requests
  const isGetRequest = !fetchOptions.method || fetchOptions.method === 'GET';
  
  if (checkOnline()) {
    try {
      const response = await fetch(url, fetchOptions);
      
      if (!response.ok) {
        // Try cache on error
        if (isGetRequest && !skipCache) {
          const cached = await getCachedResponse<T>(effectiveCacheKey);
          if (cached !== null) {
            return { data: cached, fromCache: true };
          }
        }
        return { data: null, fromCache: false, error: `HTTP ${response.status}` };
      }
      
      const data = await response.json() as T;
      
      // Cache successful GET responses
      if (isGetRequest && !skipCache) {
        await cacheApiResponse(effectiveCacheKey, data, cacheTTL);
      }
      
      return { data, fromCache: false };
    } catch (error) {
      // Network error - try cache
      if (isGetRequest && !skipCache) {
        const cached = await getCachedResponse<T>(effectiveCacheKey);
        if (cached !== null) {
          return { data: cached, fromCache: true };
        }
      }
      return { data: null, fromCache: false, error: String(error) };
    }
  } else {
    // Offline - use cache for GET, queue mutations for others
    if (isGetRequest && !skipCache) {
      const cached = await getCachedResponse<T>(effectiveCacheKey);
      if (cached !== null) {
        return { data: cached, fromCache: true };
      }
    }
    return { data: null, fromCache: false, error: 'offline' };
  }
}

// Get pending mutation count (for UI badge)
export async function getPendingMutationCount(): Promise<number> {
  if (!isBrowser()) return 0;
  const mutations = await getPendingMutations();
  return mutations.length;
}

// Clear all offline data (for logout)
export async function clearAllOfflineData(): Promise<void> {
  if (!isBrowser()) return;
  try {
    const db = await openDB();
    const tx = db.transaction([STORES.API_CACHE, STORES.PENDING_MUTATIONS, STORES.USER_DATA], 'readwrite');
    
    tx.objectStore(STORES.API_CACHE).clear();
    tx.objectStore(STORES.PENDING_MUTATIONS).clear();
    tx.objectStore(STORES.USER_DATA).clear();
    
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Silently fail on server
  }
}
