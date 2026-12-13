/**
 * Firestore-backed persistence. Mirrors every export of src/db.js so app.js
 * can switch between the two adapters by changing one import path.
 *
 * Data layout:
 *   users/{uid}/settings/{key}  →  { key, value, updatedAt }
 *   users/{uid}/history/{id}    →  { id, createdAt, profile, result }
 *   users/{uid}/meals/{id}      →  { id, createdAt, food, quantity, unit,
 *                                    calories, protein, carbs, fat, icon }
 *
 * Offline writes are queued automatically by Firestore's persistent cache
 * (configured in src/firebase.js) and replayed when connectivity returns.
 */
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getDocsFromCache,
  orderBy,
  query,
  setDoc,
  writeBatch,
} from "firebase/firestore";
import { auth, firestoreDb } from "./firebase.js";
import { mergeSnapshots } from "./backup.js";

/** Returns the signed-in user's UID, or throws a readable error. */
function requireUid() {
  const user = auth.currentUser;
  if (!user) throw new Error("Sign in to sync your data.");
  return user.uid;
}

function newId() {
  return crypto.randomUUID();
}

/** Collection reference for one of the three stores. */
function colRef(store) {
  return collection(firestoreDb, "users", requireUid(), store);
}

/** Document reference within a store. */
function docRef(store, id) {
  return doc(firestoreDb, "users", requireUid(), store, String(id));
}

// ─── Settings ────────────────────────────────────────────────────────────────

export async function saveSetting(key, value) {
  const updatedAt = new Date().toISOString();
  await setDoc(docRef("settings", key), { key, value, updatedAt });
}

export async function getSetting(key) {
  const snap = await getDoc(docRef("settings", key));
  return snap.exists() ? snap.data().value : null;
}

// ─── History ─────────────────────────────────────────────────────────────────

export async function saveHistoryEntry(entry) {
  const record = {
    id: entry.id ?? newId(),
    createdAt: entry.createdAt ?? new Date().toISOString(),
    profile: entry.profile,
    result: entry.result,
  };
  await setDoc(docRef("history", record.id), record);
  return record;
}

export async function listHistory() {
  const snap = await getDocs(query(colRef("history"), orderBy("createdAt", "desc")));
  return snap.docs.map((d) => d.data());
}

export async function deleteHistoryEntry(id) {
  await deleteDoc(docRef("history", id));
}

export async function clearHistory() {
  const snap = await getDocs(colRef("history"));
  if (snap.empty) return;
  const batch = writeBatch(firestoreDb);
  snap.docs.forEach((d) => batch.delete(d.ref));
  await batch.commit();
}

// ─── Meals ───────────────────────────────────────────────────────────────────

export async function saveMeal(entry) {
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
  await setDoc(docRef("meals", record.id), record);
  return record;
}

export async function deleteMeal(id) {
  await deleteDoc(docRef("meals", id));
}

export async function listMeals() {
  const snap = await getDocs(query(colRef("meals"), orderBy("createdAt", "desc")));
  return snap.docs.map((d) => d.data());
}

// ─── Snapshot (backup / import / delete) ─────────────────────────────────────

export async function readSnapshot() {
  const [settingsSnap, historySnap, mealsSnap] = await Promise.all([
    getDocs(colRef("settings")),
    getDocs(query(colRef("history"), orderBy("createdAt", "desc"))),
    getDocs(query(colRef("meals"), orderBy("createdAt", "desc"))),
  ]);
  const settings = {};
  for (const d of settingsSnap.docs) {
    const { key, value, updatedAt } = d.data();
    settings[key] = { value, updatedAt: updatedAt ?? "" };
  }
  return {
    settings,
    history: historySnap.docs.map((d) => d.data()),
    meals: mealsSnap.docs.map((d) => d.data()),
  };
}

/** Merge a backup snapshot into Firestore. Nothing is removed. */
export async function importSnapshot(incoming) {
  const merged = mergeSnapshots(await readSnapshot(), incoming);
  const userId = requireUid();
  const batch = writeBatch(firestoreDb);
  for (const [key, row] of Object.entries(merged.settings)) {
    batch.set(doc(firestoreDb, "users", userId, "settings", key), { key, value: row.value, updatedAt: row.updatedAt });
  }
  for (const row of merged.history) {
    batch.set(doc(firestoreDb, "users", userId, "history", row.id), row);
  }
  for (const row of merged.meals) {
    batch.set(doc(firestoreDb, "users", userId, "meals", row.id), row);
  }
  await batch.commit();
  return merged;
}

/**
 * Read app data instantly from Firestore's local IndexedDB cache.
 * Does NOT need Auth or a network connection — it queries the same IndexedDB
 * that the Firestore SDK maintains automatically on every read/write.
 * Throws if the cache has never been populated (first-ever load on this device).
 * @param {string} uid — the user's Firebase UID (from readProfileCache())
 */
export async function readSnapshotFromCache(uid) {
  const col = (store) => collection(firestoreDb, "users", uid, store);
  const [settingsSnap, historySnap, mealsSnap] = await Promise.all([
    getDocsFromCache(col("settings")),
    getDocsFromCache(col("history")),
    getDocsFromCache(col("meals")),
  ]);
  const settings = {};
  for (const d of settingsSnap.docs) {
    const { key, value, updatedAt } = d.data();
    settings[key] = { value, updatedAt: updatedAt ?? "" };
  }
  const history = historySnap.docs.map((d) => d.data())
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  const meals = mealsSnap.docs.map((d) => d.data())
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  return { settings, history, meals };
}

/** Remove all of this user's data from Firestore. */
export async function deleteAllData() {
  const userId = requireUid();
  const stores = ["settings", "history", "meals"];
  const snaps = await Promise.all(
    stores.map((s) => getDocs(collection(firestoreDb, "users", userId, s))),
  );
  if (snaps.every((s) => s.empty)) return;
  const batch = writeBatch(firestoreDb);
  snaps.forEach((snap) => snap.docs.forEach((d) => batch.delete(d.ref)));
  await batch.commit();
}
