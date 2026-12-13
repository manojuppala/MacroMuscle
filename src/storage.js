/**
 * Storage proxy — Phase 6 & 7.
 *
 * Delegates all persistence calls to either the local IndexedDB adapter
 * (src/db.js, used when signed out) or the Firestore adapter
 * (src/firestore-db.js, used when signed in).
 *
 * On every sign-in, any data in IndexedDB is merged into Firestore so that
 * data added while logged out is never lost.
 *
 * initStorage() returns a Promise that resolves once Firebase has determined
 * the initial auth state and the correct adapter is in place. app.js awaits
 * it before loading any data. Subsequent sign-in / sign-out events cause a
 * full page reload so the app always starts cleanly with the right adapter.
 */
import * as local from "./db.js";
import * as cloud from "./firestore-db.js";
import { onAuthStateChanged } from "./auth.js";
import { ensureUserProfile } from "./user-profile.js";

let adapter = local;

// ─── Migration ────────────────────────────────────────────────────────────────

/**
 * Every time the user signs in, merge any local IndexedDB data into Firestore.
 *
 * This runs on every login rather than just the first, so data added while
 * the user was logged out (e.g. between a logout and a later re-login) is
 * always uploaded. mergeSnapshots deduplicates by id and picks the newer
 * value for settings, so re-running this never creates duplicates or loses
 * data already in Firestore.
 */
async function migrateLocal() {
  try {
    const snapshot = await local.readSnapshot();
    const hasData =
      Object.keys(snapshot.settings).length > 0 ||
      snapshot.history.length > 0 ||
      snapshot.meals.length > 0;
    if (hasData) await cloud.importSnapshot(snapshot);
  } catch (err) {
    console.warn("IndexedDB → Firestore migration failed:", err.message);
  }
}

// ─── Initialisation ───────────────────────────────────────────────────────────

/**
 * Resolves once Firebase has determined the initial auth state and the correct
 * adapter is active. app.js should await this before calling loadAppData().
 *
 * After the first resolution, any further auth-state change (sign-in or
 * sign-out while the app is open) triggers a page reload so the app restarts
 * cleanly with the right adapter and fresh data.
 */
export function initStorage() {
  return new Promise((resolve) => {
    let initialised = false;

    const handleChange = async (user) => {
      if (!initialised) {
        // First call: Firebase has resolved the initial auth state.
        initialised = true;
        if (user) {
          adapter = cloud;
          resolve(user);
          // Run these after resolving so startup is not blocked.
          ensureUserProfile().catch((e) => console.warn("ensureUserProfile:", e.message));
          migrateLocal().catch((e) => console.warn("migrateLocal:", e.message));
        } else {
          adapter = local;
          resolve(user);
        }
        return;
      }
      // Subsequent call: auth state changed while the app was open.
      // Reload cleanly so the correct adapter and fresh data are used.
      window.location.reload();
    };

    onAuthStateChanged(handleChange);
  });
}

// ─── Proxy — every db.js export forwarded to the active adapter ───────────────

/**
 * For read-only Firestore calls: if Firestore reports the client is offline
 * (code "unavailable"), fall back to local IndexedDB silently so the app
 * still shows data instead of a raw error message.
 * Write operations are intentionally NOT wrapped — Firestore queues them
 * internally and replays them once connectivity is restored.
 */
function withOfflineFallback(method) {
  return (...args) => {
    if (adapter !== cloud) return local[method](...args);
    return cloud[method](...args).catch((err) => {
      if (err?.code === "unavailable" || (err?.message || "").includes("offline")) {
        console.warn("[storage] Firestore offline, using local cache:", err.message);
        return local[method](...args);
      }
      throw err;
    });
  };
}

// Read operations — fall back to local IndexedDB when Firestore is offline.
export const getSetting    = withOfflineFallback("getSetting");
export const listHistory   = withOfflineFallback("listHistory");
export const listMeals     = withOfflineFallback("listMeals");
export const readSnapshot  = withOfflineFallback("readSnapshot");

// Write operations — Firestore queues these when offline; no fallback needed.
export const saveSetting      = (...args) => adapter.saveSetting(...args);
export const saveHistoryEntry = (...args) => adapter.saveHistoryEntry(...args);
export const deleteHistoryEntry = (...args) => adapter.deleteHistoryEntry(...args);
export const clearHistory     = (...args) => adapter.clearHistory(...args);
export const saveMeal         = (...args) => adapter.saveMeal(...args);
export const deleteMeal       = (...args) => adapter.deleteMeal(...args);
export const importSnapshot   = (...args) => adapter.importSnapshot(...args);

/**
 * Delete all app data from this device (local IndexedDB only).
 * Firestore data is never touched — the user's cloud data remains intact
 * and will re-sync on the next login.
 */
export async function deleteAllData() {
  await local.deleteAllData();
}
