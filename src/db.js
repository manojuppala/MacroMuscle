/**
 * Persistence. All app data lives in this browser's IndexedDB. Each address
 * (localhost, a LAN IP, a deployed domain) has its own separate copy.
 */
import { mergeSnapshots } from "./backup.js";

export const DB_NAME = "macromuscle";
export const DB_VERSION = 2;

const STORES = {
  settings: "settings",
  history: "history",
  meals: "meals",
};

export function openDatabase(factory = globalThis.indexedDB) {
  if (!factory) {
    return Promise.reject(new Error("IndexedDB is not available in this browser."));
  }
  return new Promise((resolve, reject) => {
    let request;
    try {
      request = factory.open(DB_NAME, DB_VERSION);
    } catch (error) {
      reject(error);
      return;
    }
    const fail = () => reject(request.error ?? new Error("Could not open local storage."));
    const timer = setTimeout(() => {
      reject(new Error("Opening local storage timed out."));
    }, 4000);
    const done = (value) => {
      clearTimeout(timer);
      resolve(value);
    };
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORES.settings)) {
        db.createObjectStore(STORES.settings, { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains(STORES.history)) {
        const history = db.createObjectStore(STORES.history, { keyPath: "id" });
        history.createIndex("createdAt", "createdAt");
      }
      if (!db.objectStoreNames.contains(STORES.meals)) {
        const meals = db.createObjectStore(STORES.meals, { keyPath: "id" });
        meals.createIndex("createdAt", "createdAt");
      }
    };
    request.onsuccess = () => done(request.result);
    request.onerror = fail;
    request.onblocked = fail;
  });
}

function withStore(storeName, mode, fn, factory) {
  return openDatabase(factory).then((db) => new Promise((resolve, reject) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      db.close();
      resolve(value);
    };
    const fail = (error) => {
      if (settled) return;
      settled = true;
      db.close();
      reject(error);
    };

    const tx = db.transaction(storeName, mode);
    let request;
    try {
      request = fn(tx.objectStore(storeName));
    } catch (error) {
      fail(error);
      return;
    }
    const isRequest = request && typeof request === "object" && "result" in request && "onsuccess" in request;
    tx.oncomplete = () => finish(isRequest ? request.result : request);
    tx.onerror = () => fail(tx.error);
    tx.onabort = () => fail(tx.error ?? new Error("Transaction aborted"));
  }));
}

export function saveSetting(key, value, factory) {
  const updatedAt = new Date().toISOString();
  return withStore(STORES.settings, "readwrite", (store) => {
    store.put({ key, value, updatedAt });
  }, factory);
}

export async function getSetting(key, factory) {
  const row = await withStore(
    STORES.settings,
    "readonly",
    (store) => store.get(key),
    factory,
  );
  return row ? row.value : null;
}

function newId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) crypto.getRandomValues(bytes);
  else bytes.forEach((_, index) => { bytes[index] = Math.floor(Math.random() * 256); });
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function saveHistoryEntry(entry, factory) {
  const record = {
    id: entry.id ?? newId(),
    createdAt: entry.createdAt ?? new Date().toISOString(),
    profile: entry.profile,
    result: entry.result,
  };
  return withStore(STORES.history, "readwrite", (store) => {
    store.put(record);
    return record;
  }, factory).then(() => record);
}

export async function listHistory(factory) {
  const rows = await withStore(
    STORES.history,
    "readonly",
    (store) => store.getAll(),
    factory,
  );
  return (rows ?? []).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export function deleteHistoryEntry(id, factory) {
  return withStore(STORES.history, "readwrite", (store) => store.delete(id), factory);
}

export function clearHistory(factory) {
  return withStore(STORES.history, "readwrite", (store) => store.clear(), factory);
}

export function saveMeal(entry, factory) {
  const record = {
    id: entry.id ?? newId(),
    createdAt: entry.createdAt ?? new Date().toISOString(),
    food: entry.food,
    quantity: entry.quantity,
    unit: entry.unit === "pc" ? "pc" : entry.unit === "g" ? "g" : "",
    calories: entry.calories,
    protein: entry.protein,
    carbs: entry.carbs,
    fat: entry.fat,
    icon: entry.icon || "",
  };
  return withStore(STORES.meals, "readwrite", (store) => {
    store.put(record);
    return record;
  }, factory).then(() => record);
}

export function deleteMeal(id, factory) {
  return withStore(STORES.meals, "readwrite", (store) => store.delete(id), factory);
}

/** Everything the app stores in this browser, in the shape used by backups. */
export async function readSnapshot(factory) {
  const [rows, history, meals] = await Promise.all([
    withStore(STORES.settings, "readonly", (store) => store.getAll(), factory),
    listHistory(factory),
    listMeals(factory),
  ]);
  const settings = {};
  for (const row of rows ?? []) settings[row.key] = { value: row.value, updatedAt: row.updatedAt ?? "" };
  return { settings, history, meals };
}

/** Merge a backup into this browser's data. Nothing is removed. */
export async function importSnapshot(incoming, factory) {
  const merged = mergeSnapshots(await readSnapshot(factory), incoming);
  await withStore(STORES.settings, "readwrite", (store) => {
    for (const [key, row] of Object.entries(merged.settings)) {
      store.put({ key, value: row.value, updatedAt: row.updatedAt });
    }
  }, factory);
  await withStore(STORES.history, "readwrite", (store) => {
    for (const row of merged.history) store.put(row);
  }, factory);
  await withStore(STORES.meals, "readwrite", (store) => {
    for (const row of merged.meals) store.put(row);
  }, factory);
  return merged;
}

/** Remove everything stored by the app in this browser. */
export function deleteAllData(factory) {
  return Promise.all(Object.values(STORES).map((name) => (
    withStore(name, "readwrite", (store) => store.clear(), factory)
  ))).then(() => undefined);
}

export async function listMeals(factory) {
  const rows = await withStore(
    STORES.meals,
    "readonly",
    (store) => store.getAll(),
    factory,
  );
  return (rows ?? []).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

