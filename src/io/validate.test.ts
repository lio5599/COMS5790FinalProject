import { describe, expect, it } from "vitest";
import { parseJson } from "./parse.ts";
import type { LoadResult } from "./validate.ts";

// "I had muscle pain and fatigue after Lipitor."
//  muscle = [6, 12], pain = [13, 17], fatigue = [22, 29], Lipitor = [36, 43]
const TEXT = "I had muscle pain and fatigue after Lipitor.";

const load = (value: unknown) => parseJson(JSON.stringify(value), "test.json");
const doc = (entities: unknown[]) => load({ id: "d", text: TEXT, entities });
const codes = (r: LoadResult) => [...r.errors, ...r.warnings].map((i) => i.code);
const errorCodes = (r: LoadResult) => r.errors.map((i) => i.code);

describe("blocks files it can't load safely", () => {
  it.each([
    ["not valid JSON", "{ text: 'x' }", "invalid-json"],
    ["a list of documents", JSON.stringify([{ text: "a", entities: [] }]), "multiple-documents"],
    ["a string", JSON.stringify("hello"), "not-an-object"],
    ["null", "null", "not-an-object"],
    ["no text", JSON.stringify({ entities: [] }), "missing-text"],
    ["text that isn't a string", JSON.stringify({ text: 5, entities: [] }), "missing-text"],
    ["entities that aren't a list", JSON.stringify({ text: TEXT, entities: {} }), "entities-not-list"],
  ])("%s", (_name, raw, code) => {
    const r = parseJson(raw);
    expect(r.doc).toBeNull();
    expect(errorCodes(r)).toEqual([code]);
  });

  it.each([
    ["an entity that isn't an object", [5], "entity-not-object"],
    ["a missing type", [{ id: "T1", spans: [[6, 12]] }], "missing-type"],
    ["an empty type", [{ id: "T1", type: " ", spans: [[6, 12]] }], "missing-type"],
    ["missing spans", [{ id: "T1", type: "ADR" }], "missing-spans"],
    ["an empty span list", [{ id: "T1", type: "ADR", spans: [] }], "missing-spans"],
    ["a span with one number", [{ id: "T1", type: "ADR", spans: [[6]] }], "bad-span"],
    ["a span with a string", [{ id: "T1", type: "ADR", spans: [["6", 12]] }], "bad-span"],
    ["a span with a fraction", [{ id: "T1", type: "ADR", spans: [[6.5, 12]] }], "bad-span"],
    ["a flat span (not nested)", [{ id: "T1", type: "ADR", spans: [6, 12] }], "bad-span"],
    ["a negative start", [{ id: "T1", type: "ADR", spans: [[-1, 3]] }], "span-bounds"],
    ["start after end", [{ id: "T1", type: "ADR", spans: [[12, 6]] }], "span-bounds"],
    ["an empty span", [{ id: "T1", type: "ADR", spans: [[6, 6]] }], "span-bounds"],
    ["a span past the end", [{ id: "T1", type: "ADR", spans: [[40, 45]] }], "span-bounds"],
  ])("%s", (_name, entities, code) => {
    const r = doc(entities);
    expect(r.doc).toBeNull();
    expect(errorCodes(r)).toContain(code);
  });

  it("reports every problem at once, with where it is", () => {
    const r = doc([
      { id: "T1", type: "ADR", spans: [[40, 45]] },
      { id: "T2", spans: [[6, 12]] },
    ]);
    expect(r.errors.map((e) => e.where)).toEqual(["entities[0] (T1).spans[0]", "entities[1] (T2).type"]);
    expect(r.errors[0].message).toContain("past the end of the text (length 44)");
  });
});

describe("repairs problems that can't change the meaning", () => {
  it('treats a missing "entities" as an empty list', () => {
    const r = load({ text: TEXT });
    expect(r.doc?.entities).toEqual([]);
    expect(codes(r)).toEqual(["missing-entities"]);
  });

  it("uses the file name when the document has no id", () => {
    expect(parseJson(JSON.stringify({ text: TEXT, entities: [] }), "data/post 12.json").doc?.id).toBe("post 12");
    expect(load({ id: "keep-me", text: TEXT, entities: [] }).doc?.id).toBe("keep-me");
  });

  it("gives entities without an id the next free one", () => {
    const r = doc([
      { id: "T1", type: "ADR", spans: [[6, 12]] },
      { type: "ADR", spans: [[13, 17]] },
      { id: "T7", type: "Drug", spans: [[36, 43]] },
    ]);
    expect(r.doc?.entities.map((e) => e.id)).toEqual(["T1", "T8", "T7"]);
    expect(codes(r)).toEqual(["id-assigned"]);
  });

  it("renames a duplicate id but keeps the first one", () => {
    const r = doc([
      { id: "T1", type: "ADR", spans: [[6, 12]] },
      { id: "T1", type: "ADR", spans: [[13, 17]] },
    ]);
    expect(r.doc?.entities.map((e) => e.id)).toEqual(["T1", "T2"]);
    expect(r.warnings[0].message).toContain('Duplicate id "T1"');
  });

  it("replaces ids the display can't use (numbers, spaces)", () => {
    const r = doc([
      { id: 5, type: "ADR", spans: [[6, 12]] },
      { id: "my entity", type: "ADR", spans: [[13, 17]] },
    ]);
    expect(r.doc?.entities.every((e) => typeof e.id === "string" && !/\s/.test(e.id))).toBe(true);
    expect(codes(r)).toEqual(["id-assigned", "id-assigned"]);
  });

  it("sorts spans that are out of order", () => {
    const r = doc([{ id: "T1", type: "ADR", spans: [[22, 29], [6, 12]], text: "fatigue … muscle" }]);
    expect(r.doc?.entities[0].spans).toEqual([[6, 12], [22, 29]]);
    expect(codes(r)).toEqual(["spans-sorted"]); // the old "text" matches the old order: no mismatch warning
  });

  it("merges spans that overlap or touch", () => {
    const overlap = doc([{ id: "T1", type: "ADR", spans: [[6, 12], [10, 17]] }]);
    expect(overlap.doc?.entities[0].spans).toEqual([[6, 17]]);
    const touch = doc([{ id: "T1", type: "ADR", spans: [[6, 12], [12, 17]] }]);
    expect(touch.doc?.entities[0].spans).toEqual([[6, 17]]);
    expect(codes(touch)).toEqual(["spans-merged"]);
  });
});

describe("warns about valid but suspicious documents", () => {
  it("accepts types outside CADEC, with one warning per type", () => {
    const r = doc([
      { id: "T1", type: "Person", spans: [[6, 12]] },
      { id: "T2", type: "Person", spans: [[13, 17]] },
    ]);
    expect(r.doc?.entities).toHaveLength(2);
    expect(codes(r)).toEqual(["unknown-type"]);
    expect(r.warnings[0].message).toContain("2 entities");
  });

  it('flags an entity whose "text" doesn\'t match its spans, and keeps the spans', () => {
    const r = doc([{ id: "T1", type: "ADR", spans: [[6, 12]], text: "muscle pain" }]);
    expect(r.doc?.entities[0].spans).toEqual([[6, 12]]);
    expect(codes(r)).toEqual(["text-mismatch"]);
  });

  it("recognises Python (code point) offsets after an emoji", () => {
    // In Python, "muscle" is at [2, 8]; in JavaScript the emoji takes 2 units, so it's [3, 9].
    const r = load({ text: "😀 muscle", entities: [{ id: "T1", type: "ADR", spans: [[2, 8]], text: "muscle" }] });
    expect(codes(r)).toEqual(["text-mismatch"]);
    expect(r.warnings[0].message).toContain("code points");
  });

  it('recognises offsets counted with "\\n" in a "\\r\\n" text', () => {
    // With "\n", "muscle" is at [9, 15]; with "\r\n" it's at [10, 16].
    const r = load({ text: "line one\r\nmuscle", entities: [{ id: "T1", type: "ADR", spans: [[9, 15]], text: "muscle" }] });
    expect(codes(r)).toEqual(["text-mismatch"]);
    expect(r.warnings[0].message).toContain("line endings");
  });

  it("flags a span that cuts an emoji in half", () => {
    const r = load({ text: "😀😀", entities: [{ id: "T1", type: "ADR", spans: [[1, 3]] }] });
    expect(codes(r)).toContain("splits-character");
  });

  it('drops a "text" field that isn\'t a string', () => {
    const r = doc([{ id: "T1", type: "ADR", spans: [[6, 12]], text: 5 }]);
    expect(r.doc?.entities[0].text).toBeUndefined();
    expect(codes(r)).toEqual(["text-not-string"]);
  });

  it("keeps duplicate entities but says so", () => {
    const r = doc([
      { id: "T1", type: "ADR", spans: [[6, 12]] },
      { id: "T2", type: "ADR", spans: [[6, 12]] },
    ]);
    expect(r.doc?.entities).toHaveLength(2);
    expect(codes(r)).toEqual(["duplicate-entity"]);
  });

  it("keeps extra fields it doesn't know", () => {
    const r = load({ text: TEXT, source: "cadec", entities: [{ id: "T1", type: "ADR", spans: [[6, 12]], notes: "check" }] });
    expect(r.doc).toMatchObject({ source: "cadec", entities: [{ notes: "check" }] });
    expect(codes(r)).toEqual(["extra-fields"]);
  });
});
