/**
 * User profile document — stored at users/{uid} in Firestore.
 *
 * This is a single top-level document per user (not a subcollection).
 * It holds account-level data that is not app-preference settings:
 *   - subscriptionType  "free" | "pro"
 *   - subscriptionExpiresAt  ISO string or null
 *   - createdAt  ISO string — when the account was first created here
 *
 * The document is created automatically on first login and never overwritten
 * by subsequent logins, so manually updating subscriptionType in the Firebase
 * Console is safe and will persist across sessions.
 *
 * This module is intentionally separate from storage.js because subscription
 * data is cloud-only — it has no IndexedDB equivalent and is only meaningful
 * for signed-in users.
 */
import { doc, getDoc, setDoc } from "firebase/firestore";
import { auth, firestoreDb } from "./firebase.js";

/** @returns {import("firebase/firestore").DocumentReference} */
function userDocRef(uid) {
  return doc(firestoreDb, "users", uid);
}

/**
 * Read the signed-in user's profile from Firestore.
 * Returns the profile object, or null if not signed in or document missing.
 *
 * @returns {Promise<{subscriptionType: string, subscriptionExpiresAt: string|null, createdAt: string}|null>}
 */
export async function getUserProfile() {
  const user = auth.currentUser;
  if (!user) return null;
  const snap = await getDoc(userDocRef(user.uid));
  return snap.exists() ? snap.data() : null;
}

/**
 * Create the user profile document on first login.
 * Uses getDoc before setDoc so existing data (e.g. a manually set
 * subscriptionType) is never overwritten.
 * Safe to call on every login.
 *
 * @returns {Promise<{subscriptionType: string, subscriptionExpiresAt: string|null, createdAt: string}|null>}
 */
export async function ensureUserProfile() {
  const user = auth.currentUser;
  if (!user) return null;

  const ref = userDocRef(user.uid);
  const snap = await getDoc(ref);

  if (snap.exists()) {
    return snap.data();
  }

  const profile = {
    subscriptionType: "free",
    subscriptionExpiresAt: null,
    createdAt: new Date().toISOString(),
  };
  await setDoc(ref, profile);
  return profile;
}

/**
 * Convenience helper — returns the subscription type for the current user,
 * or "free" as the default when not signed in or the document is missing.
 *
 * @returns {Promise<"free"|"pro">}
 */
export async function getSubscriptionType() {
  const profile = await getUserProfile();
  return profile?.subscriptionType ?? "free";
}

// ─── Local cache ─────────────────────────────────────────────────────────────
// Stores the last-known profile in localStorage so the UI can render instantly
// on page load without waiting for Firebase Auth + Firestore to resolve.

const CACHE_KEY = "macromuscle-profile-cache";

/**
 * Read the cached profile synchronously.
 * Shape: { uid, displayName, email, photoURL, subscriptionType }
 * Returns null if nothing is cached yet.
 */
export function readProfileCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

/** Clear the cache (called on sign-out). */
export function clearProfileCache() {
  try { localStorage.removeItem(CACHE_KEY); } catch { /* ignore */ }
}

/**
 * Fetch the latest profile from Firestore + Firebase Auth, write it to the
 * cache, and return the merged object. Call this after every sign-in.
 *
 * The profile photo is fetched and stored as a base64 data URL so it loads
 * from cache without a network connection on subsequent visits.
 *
 * @param {import("firebase/auth").User} authUser
 * @returns {Promise<{uid:string, displayName:string, email:string, photoURL:string, photoDataURL:string, subscriptionType:string}>}
 */
export async function refreshProfileCache(authUser) {
  const profile = await getUserProfile();
  const data = {
    uid: authUser.uid,
    displayName: authUser.displayName || "",
    email: authUser.email || "",
    photoURL: authUser.photoURL || "",
    photoDataURL: "",
    subscriptionType: profile?.subscriptionType ?? "free",
  };

  if (authUser.photoURL) {
    try {
      const response = await fetch(authUser.photoURL);
      const blob = await response.blob();
      data.photoDataURL = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(/** @type {string} */ (reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
    } catch { /* network unavailable — fall back to the remote URL */ }
  }

  try { localStorage.setItem(CACHE_KEY, JSON.stringify(data)); } catch { /* ignore */ }
  return data;
}
