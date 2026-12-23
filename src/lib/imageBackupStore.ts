const DB_NAME = 'alurstudio_asset_cache_v1';
const STORE_NAME = 'images';

let persistRequested = false;

export function makeSlotBackupKey(sceneId: string, shotId: string): string {
  return `slot:${sceneId}:${shotId || 'primary'}`;
}

export function makeCharSheetBackupKey(slotId: string): string {
  return `slot:char_sheet_${slotId}`;
}

export function makeProjectCharSheetBackupKey(charId: string): string {
  return `slot:project_char_sheet_${charId}`;
}

export async function ensurePersistentStorage(): Promise<void> {
  if (persistRequested || typeof navigator === 'undefined') return;
  persistRequested = true;
  try {
    if (navigator.storage?.persist) {
      await navigator.storage.persist();
    }
  } catch {
    // Ignore unsupported storage persist errors
  }
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function createCompactBackupDataUrl(dataUrl: string): Promise<string> {
  if (typeof document === 'undefined' || !dataUrl.startsWith('data:image/')) {
    return dataUrl;
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const maxDim = 1800;
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round((img.width || 1) * scale));
        canvas.height = Math.max(1, Math.round((img.height || 1) * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const compressed = canvas.toDataURL('image/jpeg', 0.88);
        resolve(compressed && compressed.length < dataUrl.length ? compressed : dataUrl);
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

function putKeys(
  db: IDBDatabase,
  keys: string[],
  value: string,
): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const k of keys) {
        store.put(value, k);
      }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function saveImageBackup(
  key: string,
  dataUrl: string,
  extraKeys?: Array<string | undefined | null>,
): Promise<void> {
  const allKeys = Array.from(
    new Set(
      [key, ...(extraKeys || [])].filter(
        (k): k is string => typeof k === 'string' && k.trim().length > 0,
      ),
    ),
  );
  if (allKeys.length === 0 || !dataUrl) return;

  void ensurePersistentStorage();
  const db = await openDb();
  if (!db) return;

  // Keep original resolution under 5.5MB; compress huge 6MB+ PNGs so mobile Chrome IDB quota won't drop them
  let valueToStore = dataUrl;
  if (valueToStore.length > 5_500_000) {
    valueToStore = await createCompactBackupDataUrl(valueToStore);
  }

  const ok = await putKeys(db, allKeys, valueToStore);
  if (!ok) {
    const compacted = await createCompactBackupDataUrl(dataUrl);
    if (compacted !== valueToStore) {
      await putKeys(db, allKeys, compacted);
    }
  }
}

export async function getImageBackup(key: string): Promise<string | null> {
  if (!key) return null;
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => {
        resolve(typeof req.result === 'string' ? req.result : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function getImageBackupAny(
  ...keys: Array<string | undefined | null>
): Promise<string | null> {
  const validKeys = Array.from(
    new Set(
      keys.filter((k): k is string => typeof k === 'string' && k.trim().length > 0),
    ),
  );
  if (validKeys.length === 0) return null;

  const db = await openDb();
  if (!db) return null;

  for (const k of validKeys) {
    const found = await new Promise<string | null>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(k);
        req.onsuccess = () => {
          resolve(typeof req.result === 'string' ? req.result : null);
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    if (found) return found;
  }
  return null;
}

export async function removeImageBackup(
  ...keys: Array<string | undefined | null>
): Promise<void> {
  const validKeys = Array.from(
    new Set(
      keys.filter((k): k is string => typeof k === 'string' && k.trim().length > 0),
    ),
  );
  if (validKeys.length === 0) return;

  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const k of validKeys) {
        store.delete(k);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
