/**
 * config.example.js — Firebase Web App configuration template for Kosmo Cloud Sync.
 *
 * Since Kosmo deploys to static hosting (GitHub Pages, Netlify, Vercel) without a
 * build-time .env bundler, copy these fields into ./config.js and fill in your
 * Firebase project's public web config values.
 *
 * Security note: Firebase Web API keys identify your Firebase project—they are NOT
 * private server secrets. Access to user data is enforced by Firebase Auth + the
 * Firestore Security Rules in ./firestore.rules (request.auth.uid == userId).
 */

export const FIREBASE_CONFIG = {
  apiKey: '',
  authDomain: '',
  projectId: '',
  storageBucket: '',
  messagingSenderId: '',
  appId: '',
};

/**
 * Returns true once the required Firebase project fields have been filled in.
 * When false, Kosmo runs cleanly in 100% offline/local mode with zero errors.
 * @returns {boolean}
 */
export function isFirebaseConfigured() {
  return Boolean(
    FIREBASE_CONFIG &&
      typeof FIREBASE_CONFIG.apiKey === 'string' &&
      FIREBASE_CONFIG.apiKey.trim() &&
      typeof FIREBASE_CONFIG.authDomain === 'string' &&
      FIREBASE_CONFIG.authDomain.trim() &&
      typeof FIREBASE_CONFIG.projectId === 'string' &&
      FIREBASE_CONFIG.projectId.trim() &&
      typeof FIREBASE_CONFIG.appId === 'string' &&
      FIREBASE_CONFIG.appId.trim()
  );
}
