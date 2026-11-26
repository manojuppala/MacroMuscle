import test from "node:test";
import assert from "node:assert/strict";
import {
  clearHistory,
  deleteAllData,
  deleteHistoryEntry,
  deleteMeal,
  getSetting,
  importSnapshot,
  listHistory,
  listMeals,
  readSnapshot,
  saveHistoryEntry,
  saveMeal,
  saveSetting,
} from "../src/db.js";
import {
  backupFileName,
  backupOverdue,
  buildBackup,
  daysSinceBackup,
  parseBackup,
} from "../src/backup.js";
import { FakeIndexedDB } from "./fake-idb.js";

test("settings round-trip through IndexedDB", async () => {
  const factory = new FakeIndexedDB();
  assert.equal(await getSetting("profile", factory), null);
  await saveSetting("profile", { age: 30, gender: "female" }, factory);
  assert.deepEqual(await getSetting("profile", factory), { age: 30, gender: "female" });
  await saveSetting("profile", { age: 31 }, factory);
  assert.deepEqual(await getSetting("profile", factory), { age: 31 });
});

test("history is stored locally and returned newest first", async () => {
  const factory = new FakeIndexedDB();
  await saveHistoryEntry({
    id: "older",
    createdAt: "2026-01-01T00:00:00.000Z",
    profile: { age: 25 },
    result: { calories: 2000 },
  }, factory);
  await saveHistoryEntry({
    id: "newer",
    createdAt: "2026-06-01T00:00:00.000Z",
    profile: { age: 26 },
    result: { calories: 2200 },
  }, factory);

  const rows = await listHistory(factory);
  assert.deepEqual(rows.map((row) => row.id), ["newer", "older"]);
  assert.equal(rows[0].result.calories, 2200);
});

test("history entries can be deleted or cleared", async () => {
  const factory = new FakeIndexedDB();
  await saveHistoryEntry({ id: "a", createdAt: "2026-01-01T00:00:00.000Z", profile: {}, result: {} }, factory);
  await saveHistoryEntry({ id: "b", createdAt: "2026-01-02T00:00:00.000Z", profile: {}, result: {} }, factory);
  await deleteHistoryEntry("a", factory);
  assert.deepEqual((await listHistory(factory)).map((row) => row.id), ["b"]);
  await clearHistory(factory);
  assert.deepEqual(await listHistory(factory), []);
});

test("deleting all app data empties settings, history, and meals", async () => {
  const factory = new FakeIndexedDB();
  await saveSetting("profile", { age: 30 }, factory);
  await saveSetting("theme", "dark", factory);
  await saveHistoryEntry({ id: "a", createdAt: "2026-01-01T00:00:00.000Z", profile: {}, result: {} }, factory);
  await saveMeal({ id: "m", createdAt: "2026-01-01T08:00:00.000Z", food: "Egg", quantity: 1 }, factory);

  await deleteAllData(factory);

  assert.equal(await getSetting("profile", factory), null);
  assert.equal(await getSetting("theme", factory), null);
  assert.deepEqual(await listHistory(factory), []);
  assert.deepEqual(await listMeals(factory), []);
});

test("a backup restores into an empty database and merges into an existing one", async () => {
  const source = new FakeIndexedDB();
  await saveSetting("profile", { age: 30 }, source);
  await saveSetting("goals", { "2026-12-01": { calories: 2000 } }, source);
  await saveHistoryEntry({ id: "h1", createdAt: "2026-12-01T08:00:00.000Z", profile: {}, result: { calories: 2000 } }, source);
  await saveMeal({ id: "m1", createdAt: "2026-12-01T09:00:00.000Z", food: "Egg", quantity: 2, unit: "pc" }, source);

  const text = JSON.stringify(buildBackup(await readSnapshot(source)));
  const backup = parseBackup(text);

  const fresh = new FakeIndexedDB();
  await importSnapshot(backup, fresh);
  assert.deepEqual(await getSetting("profile", fresh), { age: 30 });
  assert.deepEqual((await listMeals(fresh)).map((row) => row.food), ["Egg"]);
  assert.deepEqual((await listHistory(fresh)).map((row) => row.id), ["h1"]);

  const existing = new FakeIndexedDB();
  await saveMeal({ id: "m2", createdAt: "2026-12-02T09:00:00.000Z", food: "Rice", quantity: 100, unit: "g" }, existing);
  await new Promise((resolve) => setTimeout(resolve, 15));
  await saveSetting("profile", { age: 99 }, existing);
  await importSnapshot(backup, existing);
  assert.deepEqual((await listMeals(existing)).map((row) => row.id).sort(), ["m1", "m2"], "nothing is removed");
  assert.deepEqual(await getSetting("profile", existing), { age: 99 }, "the newer local setting wins");
});

test("backup files are checked before anything is imported", () => {
  const good = buildBackup({ settings: {}, history: [], meals: [] });
  assert.equal(parseBackup(JSON.stringify(good)).meals.length, 0);
  assert.throws(() => parseBackup("not json"), /isn't a MacroMuscle backup/);
  assert.throws(() => parseBackup(JSON.stringify({ app: "other", version: 1 })), /isn't a MacroMuscle backup/);
  assert.throws(() => parseBackup(JSON.stringify({ ...good, version: 99 })), /newer version/);

  const cleaned = parseBackup(JSON.stringify({
    ...good,
    settings: { theme: { value: "dark" }, navTabs: { value: ["home"] }, evil: { value: 1 } },
    meals: [{ id: "ok" }, { food: "no id" }, null],
  }));
  assert.deepEqual(Object.keys(cleaned.settings), ["theme", "navTabs"]);
  assert.deepEqual(cleaned.meals.map((row) => row.id), ["ok"]);
  assert.match(backupFileName(new Date(2026, 11, 6)), /^macromuscle-backup-2026-12-06\.json$/);
});

test("a backup is overdue when there is none or the last one is over a week old", () => {
  const now = new Date("2026-12-10T12:00:00.000Z");
  const ago = (days, extraHours = 0) => new Date(now.getTime() - (days * 24 + extraHours) * 3600 * 1000).toISOString();

  assert.equal(backupOverdue(null, now), true, "never backed up");
  assert.equal(backupOverdue("garbage", now), true);
  assert.equal(backupOverdue(ago(0), now), false);
  assert.equal(backupOverdue(ago(7), now), false, "exactly a week is not yet over a week");
  assert.equal(backupOverdue(ago(7, 1), now), true);
  assert.equal(backupOverdue(ago(30), now), true);

  assert.equal(daysSinceBackup(null, now), null);
  assert.equal(daysSinceBackup(ago(9, 5), now), 9);
  assert.equal(daysSinceBackup(ago(0, 3), now), 0);
});

test("a Drive backup writes a new file, then removes the older ones so only one remains", async () => {
  const realFetch = globalThis.fetch;
  const storage = new Map();
  const calls = [];
  let searchResult = [];
  let created = 0;
  globalThis.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };
  globalThis.document = { createElement: () => ({}), head: { append: (script) => queueMicrotask(() => script.onload()) } };
  globalThis.window = {
    google: { accounts: { oauth2: { initTokenClient: () => ({
      requestAccessToken() { this.callback({ access_token: "token", expires_in: 3600 }); },
    }) } } },
  };
  globalThis.fetch = async (url, options = {}) => {
    const method = options.method ?? "GET";
    const { pathname, searchParams } = new URL(url);
    calls.push(`${method} ${pathname}`);
    const id = pathname.split("/").pop();
    if (method === "GET" && searchParams.has("q")) {
      return { ok: true, status: 200, json: async () => ({ files: searchResult }) };
    }
    if (method === "POST") {
      created += 1;
      return { ok: true, status: 200, json: async () => ({ id: `file-${created}` }) };
    }
    if (method === "DELETE") return id === "gone" ? { ok: false, status: 404 } : { ok: true, status: 204 };
    throw new Error(`unexpected ${method} ${pathname}`);
  };
  const { uploadBackup } = await import("../src/drive.js");
  const writes = () => calls.filter((call) => !call.startsWith("GET"));
  try {
    await uploadBackup("one");
    assert.deepEqual(writes(), ["POST /upload/drive/v3/files"], "nothing to remove the first time");

    calls.length = 0;
    await uploadBackup("two");
    assert.deepEqual(writes(), [
      "POST /upload/drive/v3/files",
      "DELETE /drive/v3/files/file-1",
    ], "the previous backup is removed even when Drive search hasn't listed it yet");
    assert.equal(storage.get("macromuscle-drive-file"), "file-2");

    calls.length = 0;
    searchResult = [{ id: "file-3" }, { id: "dup-a" }, { id: "gone" }];
    await uploadBackup("three");
    assert.deepEqual(writes().sort(), [
      "DELETE /drive/v3/files/dup-a",
      "DELETE /drive/v3/files/file-2",
      "DELETE /drive/v3/files/gone",
      "POST /upload/drive/v3/files",
    ], "duplicates are cleaned up, a failed delete is ignored, and the new file is kept");
    assert.equal(storage.get("macromuscle-drive-file"), "file-3");
  } finally {
    globalThis.fetch = realFetch;
    delete globalThis.localStorage;
    delete globalThis.document;
    delete globalThis.window;
  }
});

test("the app uses the browser's IndexedDB by default and makes no network requests", async () => {
  const realFetch = globalThis.fetch;
  let requests = 0;
  globalThis.indexedDB = new FakeIndexedDB();
  globalThis.fetch = async () => {
    requests += 1;
    throw new Error("unexpected network request");
  };
  try {
    await saveMeal({ id: "egg", createdAt: "2026-01-03T08:00:00.000Z", food: "Egg", quantity: 1 });
    await saveSetting("theme", "dark");
    assert.deepEqual((await listMeals()).map((row) => row.id), ["egg"]);
    assert.equal(await getSetting("theme"), "dark");

    await deleteMeal("egg");
    assert.deepEqual(await listMeals(), []);
    assert.equal(requests, 0);
  } finally {
    globalThis.fetch = realFetch;
    delete globalThis.indexedDB;
  }
});

test("meals are stored locally and returned newest first", async () => {
  const factory = new FakeIndexedDB();
  await saveMeal({
    id: "breakfast",
    createdAt: "2026-11-27T08:00:00.000Z",
    food: "Egg",
    quantity: 2,
    unit: "pc",
    calories: 144,
    protein: 12.6,
    carbs: 0.8,
    fat: 9.6,
    icon: "egg",
  }, factory);
  await saveMeal({
    id: "lunch",
    createdAt: "2026-11-27T12:00:00.000Z",
    food: "Apple",
    quantity: 100,
    calories: 52,
    protein: 0.3,
    carbs: 14,
    fat: 0.2,
    icon: "fruit",
  }, factory);

  const rows = await listMeals(factory);
  assert.deepEqual(rows.map((row) => row.food), ["Apple", "Egg"]);
  assert.equal(rows[1].unit, "pc");
  assert.equal(rows[0].unit, "");
  await deleteMeal("breakfast", factory);
  assert.deepEqual((await listMeals(factory)).map((row) => row.id), ["lunch"]);
  assert.equal(rows[1].icon, "egg");
});
