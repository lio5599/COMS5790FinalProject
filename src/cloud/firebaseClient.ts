// Everything that talks to Firebase. CloudControls loads this file only when
// .env.local has a Firebase config, so people without one never download the
// Firebase library at all.

import { initializeApp } from "firebase/app";
import { GoogleAuthProvider, connectAuthEmulator, getAuth, onAuthStateChanged, signInWithPopup, signOut } from "firebase/auth";
import {
  collection,
  connectFirestoreEmulator,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  serverTimestamp,
  setDoc,
} from "firebase/firestore";
import {
  docIdFor,
  parseRecord,
  recordFields,
  sortNewestFirst,
  summarize,
  type CloudClient,
  type FirebaseConfig,
} from "./cloudStore.ts";

let client: CloudClient | null = null;

/**
 * Connects to Firebase once and returns the same client every time after.
 * (React runs startup code twice in development, and Firebase refuses to be
 * set up twice.)
 *
 * useEmulators: talk to Firebase's local emulators instead of the real
 * project, for testing without touching real data. Turned on by
 * VITE_FIREBASE_USE_EMULATORS=true in .env.local; off normally.
 */
export function getCloudClient(config: FirebaseConfig, useEmulators = false): CloudClient {
  if (client) return client;

  const app = initializeApp(config);
  const auth = getAuth(app);
  const db = getFirestore(app);
  if (useEmulators) {
    connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
    connectFirestoreEmulator(db, "127.0.0.1", 8080);
  }

  /** The signed-in user's folder: users/<uid>/documents. */
  const folder = () => {
    const user = auth.currentUser;
    if (!user) throw Object.assign(new Error("Not signed in"), { code: "not-signed-in" });
    return collection(db, "users", user.uid, "documents");
  };

  client = {
    watchUser: (callback) =>
      onAuthStateChanged(auth, (u) =>
        callback(u ? { uid: u.uid, name: u.displayName ?? "", email: u.email ?? "" } : null),
      ),

    async signIn() {
      await signInWithPopup(auth, new GoogleAuthProvider());
    },

    signOut: () => signOut(auth),

    async save(annotated) {
      const ref = doc(folder(), docIdFor(annotated));
      const replaced = (await getDoc(ref)).exists();
      await setDoc(ref, { ...recordFields(annotated), updatedAt: serverTimestamp() });
      return { id: ref.id, replaced };
    },

    async list() {
      const snapshot = await getDocs(folder());
      return sortNewestFirst(snapshot.docs.map((d) => summarize(d.id, d.data())));
    },

    async open(id) {
      const snapshot = await getDoc(doc(folder(), id));
      if (!snapshot.exists()) {
        return {
          doc: null,
          errors: [{ severity: "error", code: "not-found", where: "", message: "That document isn't in the cloud anymore. It may have been deleted." }],
          warnings: [],
        };
      }
      return parseRecord(snapshot.data());
    },

    async remove(id) {
      await deleteDoc(doc(folder(), id));
    },
  };
  return client;
}
