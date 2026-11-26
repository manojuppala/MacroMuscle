/**
 * Minimal IndexedDB stand-in for Node tests. Supports the operations the app
 * uses: open, upgrade, object stores, keyPath get/put/delete/clear/getAll.
 */

class FakeRequest {
  constructor() {
    this.result = undefined;
    this.error = null;
    this.onsuccess = null;
    this.onerror = null;
    this.onupgradeneeded = null;
  }

  succeed(result) {
    this.result = result;
    queueMicrotask(() => this.onsuccess?.());
  }

  fail(error) {
    this.error = error;
    queueMicrotask(() => this.onerror?.());
  }
}

class FakeStore {
  constructor(name, options, db) {
    this.name = name;
    this.keyPath = options.keyPath;
    this.db = db;
    this.records = db.data.get(name) ?? new Map();
    db.data.set(name, this.records);
    this.indexes = new Map();
  }

  createIndex(name) {
    this.indexes.set(name, true);
  }

  put(value) {
    const key = value[this.keyPath];
    this.records.set(key, structuredClone(value));
    return this.#request(key);
  }

  get(key) {
    const value = this.records.get(key);
    return this.#request(value ? structuredClone(value) : undefined);
  }

  getAll() {
    return this.#request([...this.records.values()].map((row) => structuredClone(row)));
  }

  delete(key) {
    this.records.delete(key);
    return this.#request(undefined);
  }

  clear() {
    this.records.clear();
    return this.#request(undefined);
  }

  #request(result) {
    const request = new FakeRequest();
    request.result = result;
    return request;
  }
}

class FakeTransaction {
  constructor(db, storeNames, mode) {
    this.db = db;
    this.mode = mode;
    this.storeNames = storeNames;
    this.oncomplete = null;
    this.onerror = null;
    this.onabort = null;
    this.error = null;
    queueMicrotask(() => this.oncomplete?.());
  }

  objectStore(name) {
    return this.db.stores.get(name);
  }
}

class FakeDatabase {
  constructor(name, factory) {
    this.name = name;
    this.factory = factory;
    this.objectStoreNames = {
      contains: (storeName) => this.stores.has(storeName),
    };
    this.stores = factory.stores.get(name) ?? new Map();
    factory.stores.set(name, this.stores);
    this.data = factory.data.get(name) ?? new Map();
    factory.data.set(name, this.data);
  }

  createObjectStore(name, options = {}) {
    const store = new FakeStore(name, options, this);
    this.stores.set(name, store);
    return store;
  }

  transaction(storeNames) {
    return new FakeTransaction(this, storeNames, arguments[1]);
  }

  close() {}
}

export class FakeIndexedDB {
  constructor() {
    this.databases = new Map();
    this.stores = new Map();
    this.data = new Map();
  }

  open(name, version) {
    const request = new FakeRequest();
    const existing = this.databases.get(name);
    const db = new FakeDatabase(name, this);
    const needsUpgrade = !existing || existing.version < version;
    this.databases.set(name, { version, db });
    request.result = db;
    queueMicrotask(() => {
      if (needsUpgrade) request.onupgradeneeded?.({ target: request });
      request.onsuccess?.({ target: request });
    });
    return request;
  }
}
