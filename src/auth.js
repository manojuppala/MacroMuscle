import { Capacitor } from "@capacitor/core";
import {
  GoogleAuthProvider,
  onAuthStateChanged as _onAuthStateChanged,
  signInWithPopup,
  signOut as _signOut,
} from "firebase/auth";
import { auth } from "./firebase.js";

const provider = new GoogleAuthProvider();

export async function signInWithGoogle() {
  if (Capacitor.isNativePlatform()) {
    const { FirebaseAuthentication } = await import("@capacitor-firebase/authentication");
    try {
      await FirebaseAuthentication.signInWithGoogle();
      return auth.currentUser;
    } catch (error) {
      if (error.message?.includes("cancelled") || error.message?.includes("canceled")) {
        throw new Error("Sign-in was cancelled.");
      }
      if (error.code === "auth/network-request-failed") {
        throw new Error("Could not reach Google. Check your connection and try again.");
      }
      throw new Error("Sign-in failed. Please try again.");
    }
  }

  try {
    const result = await signInWithPopup(auth, provider);
    return result.user;
  } catch (error) {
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

export function signOut() {
  return _signOut(auth);
}

export function onAuthStateChanged(callback) {
  return _onAuthStateChanged(auth, callback);
}

export function getCurrentUser() {
  return auth.currentUser;
}
