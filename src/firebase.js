/**
 * Firebase initialisation. Exports two singletons used across the app:
 *   auth        — Firebase Authentication instance
 *   firestoreDb — Firestore instance with multi-tab offline persistence
 *
 * Config values come from VITE_FIREBASE_* environment variables (.env file,
 * git-ignored). Firebase web config is intentionally public — security is
 * enforced by Firestore Security Rules and authorised domains, not by hiding
 * these values.
 */
import { initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from "firebase/firestore";

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

const app = initializeApp(firebaseConfig);

/** Firebase Auth instance. */
export const auth = getAuth(app);

/**
 * Firestore instance with persistent multi-tab IndexedDB cache.
 * This gives the app offline read/write capability for free — Firestore
 * queues writes and replays them when connectivity is restored.
 *
 * Uses initializeFirestore (not getFirestore) so the localCache option
 * can be set once at startup. getFirestore called later will return
 * this same configured instance.
 */
export const firestoreDb = initializeFirestore(app, {
  localCache: persistentLocalCache({
    tabManager: persistentMultipleTabManager(),
  }),
});
