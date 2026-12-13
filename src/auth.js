/**
 * Authentication helpers. All sign-in is done via Google through Firebase Auth.
 *
 * This module replaces the Google OAuth flow in drive.js (which only existed
 * to authorise Drive API calls). Firebase Auth gives us a persistent user
 * identity that also secures Firestore access via Security Rules.
 */
import {
  GoogleAuthProvider,
  onAuthStateChanged as _onAuthStateChanged,
  signInWithPopup,
  signOut as _signOut,
} from "firebase/auth";
import { auth } from "./firebase.js";

const provider = new GoogleAuthProvider();

/**
 * Open a Google sign-in popup. Resolves with the Firebase User on success,
 * or throws an error with a human-readable message.
 */
export async function signInWithGoogle() {
  try {
    const result = await signInWithPopup(auth, provider);
    return result.user;
  } catch (error) {
    // Map Firebase error codes to messages the UI can show directly.
    if (error.code === "auth/popup-closed-by-user" || error.code === "auth/cancelled-popup-request") {
      throw new Error("Sign-in was cancelled.");
    }
    if (error.code === "auth/popup-blocked") {
      throw new Error("Sign-in popup was blocked. Allow popups for this site and try again.");
    }
    if (error.code === "auth/network-request-failed") {
      throw new Error("Could not reach Google. Check your connection and try again.");
    }
    throw new Error("Sign-in failed. Please try again.");
  }
}

/**
 * Sign the current user out. Firestore's offline cache is kept so the app
 * can still display previously loaded data while offline.
 */
export function signOut() {
  return _signOut(auth);
}

/**
 * Subscribe to auth state changes. The callback is called immediately with
 * the current user (or null if signed out), then again on every change.
 * Returns an unsubscribe function.
 *
 * @param {(user: import("firebase/auth").User | null) => void} callback
 * @returns {() => void} unsubscribe
 */
export function onAuthStateChanged(callback) {
  return _onAuthStateChanged(auth, callback);
}

/** The currently signed-in Firebase User, or null if signed out. */
export function getCurrentUser() {
  return auth.currentUser;
}
