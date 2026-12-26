/**
 * config.js — Committed Firebase Web configuration for static hosting (GitHub Pages).
 *
 * Fill in your Firebase Web App credentials from:
 *   Firebase Console -> Project Settings -> Your apps -> Web app -> SDK setup
 *
 * Lock down database access using ./firestore.rules (request.auth.uid == userId).
 * Leave these values blank to run Kosmo in 100% local-only mode without errors.
 */

export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyAl472UKe2M3gcE3sBrcLs15yFpJIGMzXI',
  authDomain: 'kosmo-app-3068c.firebaseapp.com',
  projectId: 'kosmo-app-3068c',
  storageBucket: 'kosmo-app-3068c.firebasestorage.app',
  messagingSenderId: '744264939835',
  appId: '1:744264939835:web:3d4e3df3ced60a74a75f1e',
};

/**
 * Returns true when Firebase Web config is populated and ready for Google Sign-In + Firestore sync.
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
