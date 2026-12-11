// Tests for the cloud-save helpers that don't need Firebase. The Firebase
// calls themselves (firebaseClient.ts) were tested end to end against the
// Firebase emulators when this was written.

import { describe, expect, it } from "vitest";
import {
  cloudName,
  docIdFor,
  friendlyError,
  parseRecord,
  readConfig,
  recordFields,
  sortNewestFirst,
  summarize,
  type CloudDocSummary,
} from "./cloudStore.ts";
import { exportJson } from "../io/exportJson.ts";
import { SAMPLE_DOCS } from "../data/samples.ts";
import type { AnnotatedDocument } from "../types.ts";

const ENV = {
  VITE_FIREBASE_API_KEY: "AIzaTest",
  VITE_FIREBASE_AUTH_DOMAIN: "demo.firebaseapp.com",
  VITE_FIREBASE_PROJECT_ID: "demo",
  VITE_FIREBASE_APP_ID: "1:1:web:1",
};

const DOC: AnnotatedDocument = {
  id: "post-12",
  text: "I had muscle pain and fatigue",
  entities: [
    { id: "T1", type: "ADR", spans: [[6, 17]] },
    { id: "T2", type: "ADR", spans: [[6, 12], [22, 29]] },
  ],
};

describe("readConfig", () => {
  it("reads the four required values and the two optional ones, trimmed", () => {
    expect(readConfig({ ...ENV, VITE_FIREBASE_PROJECT_ID: " demo ", VITE_FIREBASE_MESSAGING_SENDER_ID: "123" })).toEqual({
      apiKey: "AIzaTest",
      authDomain: "demo.firebaseapp.com",
      projectId: "demo",
      appId: "1:1:web:1",
      messagingSenderId: "123",
    });
  });

  it("returns null (cloud save hidden) if any required value is missing or blank", () => {
    expect(readConfig({})).toBeNull();
    for (const key of Object.keys(ENV)) {
      expect(readConfig({ ...ENV, [key]: undefined })).toBeNull();
      expect(readConfig({ ...ENV, [key]: "  " })).toBeNull();
    }
  });
});

describe("names and IDs", () => {
  it("uses the same name as the Download file, without .json", () => {
    expect(cloudName(DOC)).toBe("post-12");
    expect(cloudName({ text: "", entities: [] })).toBe("annotations");
    expect(cloudName({ id: 'a/b:c*"d', text: "", entities: [] })).toBe("a_b_c__d");
  });

  it("never makes an ID Firestore refuses", () => {
    const id = (s: string) => docIdFor({ id: s, text: "", entities: [] });
    expect(id("post 12")).toBe("post 12");
    expect(id(".")).toBe("_.");
    expect(id("..")).toBe("_..");
    expect(id("__name__")).toBe("___name__");
    expect(id("x".repeat(300))).toHaveLength(200);
    expect(id("x".repeat(300))).not.toContain("/");
  });
});

describe("records", () => {
  it("stores the Download JSON, the name and the entity count", () => {
    expect(recordFields(DOC)).toEqual({ name: "post-12", json: exportJson(DOC), entityCount: 2 });
  });

  it.each(SAMPLE_DOCS.map((d) => [d.id, d] as const))("%s comes back from the cloud unchanged", (_id, doc) => {
    const r = parseRecord(recordFields(doc));
    expect(r.errors).toEqual([]);
    expect(r.doc).toEqual(doc);
  });

  it("keeps a discontinuous entity's spans", () => {
    expect(parseRecord(recordFields(DOC)).doc?.entities[1]).toEqual({
      id: "T2",
      type: "ADR",
      spans: [[6, 12], [22, 29]],
      text: "muscle … fatigue",
    });
  });

  it("uses the saved name for a document without an id, even with a dot in it", () => {
    const noId: AnnotatedDocument = { text: "hi", entities: [] };
    expect(parseRecord({ name: "dr.smith", json: exportJson(noId) }).doc?.id).toBe("dr.smith");
  });

  it("refuses damaged records instead of guessing", () => {
    expect(parseRecord({ name: "x" }).errors[0].code).toBe("damaged-record");
    expect(parseRecord({ name: "x", json: "{not json" }).errors[0].code).toBe("invalid-json");
  });
});

describe("the My documents list", () => {
  const at = (iso: string) => ({ toDate: () => new Date(iso) });

  it("reads a record's name, count and save time, with fallbacks", () => {
    expect(summarize("post-12", { name: "post-12", entityCount: 3, updatedAt: at("2026-12-10T22:00:00Z") })).toEqual({
      id: "post-12",
      name: "post-12",
      entityCount: 3,
      updatedAt: new Date("2026-12-10T22:00:00Z"),
    });
    expect(summarize("abc", {})).toEqual({ id: "abc", name: "abc", entityCount: 0, updatedAt: null });
  });

  it("lists newest first, with unsaved-yet ones on top", () => {
    const item = (name: string, iso: string | null): CloudDocSummary => ({
      id: name,
      name,
      entityCount: 0,
      updatedAt: iso ? new Date(iso) : null,
    });
    const sorted = sortNewestFirst([item("old", "2026-12-01T00:00:00Z"), item("pending", null), item("new", "2026-12-10T00:00:00Z")]);
    expect(sorted.map((d) => d.name)).toEqual(["pending", "new", "old"]);
  });
});

describe("friendlyError", () => {
  const err = (code: string, message = "x") => Object.assign(new Error(message), { code });

  it("explains common Firebase errors in plain words", () => {
    expect(friendlyError(err("auth/popup-closed-by-user"))).toBe("Sign-in was cancelled.");
    expect(friendlyError(err("auth/popup-blocked"))).toContain("Allow pop-ups");
    expect(friendlyError(err("auth/unauthorized-domain"))).toContain("Authorized domains");
    expect(friendlyError(err("auth/operation-not-allowed"))).toContain("Sign-in method");
    expect(friendlyError(err("permission-denied"))).toContain("security rules");
    expect(friendlyError(err("unavailable"))).toContain("internet");
    expect(friendlyError(err("auth/internal-error"))).toContain("blockers");
    expect(friendlyError(new Error("Failed to get document because the client is offline."))).toContain("internet");
  });

  it("still says something useful for anything else", () => {
    expect(friendlyError(new Error("boom"))).toBe("Something went wrong with cloud save: boom");
    expect(friendlyError("boom")).toBe("Something went wrong with cloud save: boom");
  });
});
