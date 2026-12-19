const memory = new Map<string, unknown>();
let opening: Promise<IDBDatabase> | undefined;

function database() {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('tenki-yoho', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('data');
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        opening = undefined;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('端末の保存領域を開けません。'));
  }).catch((error) => {
    opening = undefined;
    throw error;
  });
  return opening;
}

export async function readLocal<T>(key: string): Promise<T | undefined> {
  try {
    const db = await database();
    return await new Promise<T | undefined>((resolve, reject) => {
      const request = db.transaction('data').objectStore('data').get(key);
      request.onsuccess = () => resolve((memory.has(key) ? memory.get(key) : request.result) as T | undefined);
      request.onerror = () => reject(request.error);
    });
  } catch {
    return memory.get(key) as T | undefined;
  }
}

export async function writeLocal<T>(key: string, value: T): Promise<boolean> {
  try {
    const db = await database();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('data', 'readwrite');
      transaction.objectStore('data').put(value, key);
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
    memory.delete(key);
    return true;
  } catch {
    memory.set(key, value);
    return false;
  }
}

export async function updateLocal<T>(key: string, change: (current: T | undefined) => T): Promise<T> {
  const db = await database();
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction('data', 'readwrite');
    const store = transaction.objectStore('data');
    const read = store.get(key);
    let result: T;
    read.onsuccess = () => {
      result = change(read.result as T | undefined);
      store.put(result, key);
    };
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(transaction.error);
  });
}

const pending = new Map<string, Promise<unknown>>();

export function cached<T>(key: string, load: () => Promise<T>, ttl = Infinity): Promise<T> {
  const running = pending.get(key);
  if (running) return running as Promise<T>;
  const request = (async () => {
    const entry = await readLocal<{ value: T; savedAt: number }>(key);
    if (entry && (Date.now() - entry.savedAt < ttl || globalThis.navigator?.onLine === false)) return entry.value;
    const value = await load();
    await writeLocal(key, { value, savedAt: Date.now() });
    return value;
  })().finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}
