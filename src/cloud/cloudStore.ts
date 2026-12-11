// The parts of cloud save that don't talk to Firebase: reading the config,
// turning a document into a database record and back, and explaining errors.
// Kept apart from firebaseClient.ts so they can be tested without a network.
//
// Each signed-in user's documents are stored at
//   users/<their user id>/documents/<document name>
// and the security rules (firestore.rules) let a user reach only their own.

import type { AnnotatedDocument } from "../types.ts";
import { downloadName, exportJson } from "../io/exportJson.ts";
import { parseJson } from "../io/parse.ts";
import type { LoadResult } from "../io/validate.ts";

/** The values from the Firebase console (Project settings → Your apps → Config). */
export interface FirebaseConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
  storageBucket?: string;
  messagingSenderId?: string;
}

/**
 * Reads the Firebase config from .env.local (Vite's import.meta.env).
 * Returns null if anything required is missing: cloud save then stays hidden,
 * so the app still works for anyone who hasn't set Firebase up.
 */
export function readConfig(env: Record<string, unknown>): FirebaseConfig | null {
  const get = (name: string) => {
    const v = env[`VITE_FIREBASE_${name}`];
    return typeof v === "string" && v.trim() !== "" ? v.trim() : undefined;
  };
  const apiKey = get("API_KEY");
  const authDomain = get("AUTH_DOMAIN");
  const projectId = get("PROJECT_ID");
  const appId = get("APP_ID");
  if (!apiKey || !authDomain || !projectId || !appId) return null;
  const config: FirebaseConfig = { apiKey, authDomain, projectId, appId };
  const storageBucket = get("STORAGE_BUCKET");
  const messagingSenderId = get("MESSAGING_SENDER_ID");
  if (storageBucket) config.storageBucket = storageBucket;
  if (messagingSenderId) config.messagingSenderId = messagingSenderId;
  return config;
}

/** The signed-in person, as the app needs them. */
export interface CloudUser {
  uid: string;
  name: string;
  email: string;
}

/** One saved document, as shown in the "My documents" list. */
export interface CloudDocSummary {
  /** The record's ID in the database (also its name, made safe). */
  id: string;
  name: string;
  entityCount: number;
  /** When it was last saved; null if the server hasn't set it yet. */
  updatedAt: Date | null;
}

/** What firebaseClient.ts provides. All methods act on the signed-in user's own documents. */
export interface CloudClient {
  /** Calls back now and whenever the user signs in or out. Returns a function that stops it. */
  watchUser(callback: (user: CloudUser | null) => void): () => void;
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  /** Saves the document; `replaced` is true if a copy with the same name was overwritten. */
  save(doc: AnnotatedDocument): Promise<{ id: string; replaced: boolean }>;
  list(): Promise<CloudDocSummary[]>;
  open(id: string): Promise<LoadResult>;
  remove(id: string): Promise<void>;
}

/** The name a document is saved under: the same as its Download file name, without ".json". */
export function cloudName(doc: AnnotatedDocument): string {
  return downloadName(doc).replace(/\.json$/, "");
}

/**
 * The record's ID in the database. It's the document's name, so saving the
 * same document again replaces it instead of making a copy. Firestore IDs
 * can't contain "/", can't be "." or "..", and can't look like "__name__".
 */
export function docIdFor(doc: AnnotatedDocument): string {
  let id = cloudName(doc).replace(/\//g, "_").slice(0, 200);
  if (id === "." || id === ".." || /^__.*__$/.test(id)) id = `_${id}`;
  return id;
}

/** The fields stored for a document (the server adds `updatedAt`). */
export function recordFields(doc: AnnotatedDocument): { name: string; json: string; entityCount: number } {
  // The whole document is stored as the same JSON text the Download button
  // makes. Firestore can't store spans as fields: [[6, 12], [22, 29]] is an
  // array inside an array, which it doesn't allow.
  return { name: cloudName(doc), json: exportJson(doc), entityCount: doc.entities.length };
}

/** Turns a stored record back into a document, with the same checks as uploading a .json file. */
export function parseRecord(data: Record<string, unknown>): LoadResult {
  if (typeof data.json !== "string") {
    return {
      doc: null,
      errors: [{ severity: "error", code: "damaged-record", where: "", message: "This saved document is damaged: it has no document text." }],
      warnings: [],
    };
  }
  const name = typeof data.name === "string" && data.name !== "" ? data.name : "untitled";
  // ".json" so a name with a dot in it ("dr.smith") isn't cut short.
  return parseJson(data.json, `${name}.json`);
}

/** The list entry for a stored record. */
export function summarize(id: string, data: Record<string, unknown>): CloudDocSummary {
  const stamp = data.updatedAt as { toDate?: () => Date } | null | undefined;
  return {
    id,
    name: typeof data.name === "string" && data.name !== "" ? data.name : id,
    entityCount: typeof data.entityCount === "number" ? data.entityCount : 0,
    updatedAt: typeof stamp?.toDate === "function" ? stamp.toDate() : null,
  };
}

/** Newest first; ones the server hasn't stamped yet count as newest. */
export function sortNewestFirst(docs: CloudDocSummary[]): CloudDocSummary[] {
  const time = (d: CloudDocSummary) => d.updatedAt?.getTime() ?? Infinity;
  return [...docs].sort((a, b) => time(b) - time(a) || a.name.localeCompare(b.name));
}

/** A plain-language message for an error from Firebase. */
export function friendlyError(e: unknown): string {
  const code = typeof e === "object" && e !== null && "code" in e ? String((e as { code: unknown }).code) : "";
  switch (code) {
    case "auth/popup-closed-by-user":
    case "auth/cancelled-popup-request":
      return "Sign-in was cancelled.";
    case "auth/popup-blocked":
      return "Your browser blocked the sign-in window. Allow pop-ups for this page and try again.";
    case "auth/unauthorized-domain":
      return `This address (${globalThis.location?.hostname ?? "this page"}) isn't allowed to sign in. Add it in Firebase: Authentication → Settings → Authorized domains.`;
    case "auth/operation-not-allowed":
    case "auth/configuration-not-found":
      return "Google sign-in isn't turned on. Enable it in Firebase: Authentication → Sign-in method → Google.";
    case "auth/invalid-api-key":
    case "auth/api-key-not-valid.-please-pass-a-valid-api-key.":
      return "The Firebase API key in .env.local isn't valid. Check it, then restart npm run dev.";
    case "auth/network-request-failed":
    case "unavailable":
      return "Can't reach Firebase. Check your internet connection and try again.";
    case "auth/internal-error":
      // Usually Google's sign-in script couldn't load (offline, or blocked by an ad or tracker blocker).
      return "Sign-in couldn't start. Check your internet connection, turn off ad or tracker blockers for this page, and try again.";
    case "permission-denied":
      return "The database refused this. Make sure you're signed in and the security rules are published.";
    case "not-signed-in":
      return "Sign in first.";
  }
  const message = e instanceof Error ? e.message : String(e);
  if (/offline/i.test(message)) return "Can't reach Firebase. Check your internet connection and try again.";
  return `Something went wrong with cloud save: ${message}`;
}
