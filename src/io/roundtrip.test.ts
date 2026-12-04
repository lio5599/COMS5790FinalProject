// Task 3: downloading a document and uploading it again must not lose or
// change anything. Every test goes through the same path a real user does:
// export → bytes in a File → loadFile → document.

import { describe, expect, it } from "vitest";
import { CADEC_TYPES, type AnnotatedDocument, type Entity, type Span } from "../types.ts";
import { SAMPLE_DOCS } from "../data/samples.ts";
import { entityText, sortEntities } from "../display/spans.ts";
import { assignLanes } from "../display/lanes.ts";
import { tokenize } from "../display/tokenize.ts";
import { exportJson } from "./exportJson.ts";
import { parseJson } from "./parse.ts";
import { loadFile } from "./readFile.ts";
import { splitsSurrogatePair } from "./offsets.ts";

/** Download then upload, through real bytes. */
async function roundTrip(doc: AnnotatedDocument) {
  const json = exportJson(doc);
  const bytes = new TextEncoder().encode(json);
  return loadFile(new File([bytes], "roundtrip.json"));
}

/** What Link's display code assumes about every document it is given. */
function expectDisplayCanUse(doc: AnnotatedDocument) {
  const ids = doc.entities.map((e) => e.id);
  expect(new Set(ids).size).toBe(ids.length); // unique: lanes are a Map keyed by id
  for (const e of doc.entities) {
    expect(e.id).toMatch(/^\S+$/); // no spaces: AnnotatedText finds entities with [data-entities~="id"]
    expect(e.spans.length).toBeGreaterThan(0); // lanes reads spans[0]
    e.spans.forEach(([start, end], i) => {
      expect(start).toBeGreaterThanOrEqual(0);
      expect(start).toBeLessThan(end);
      expect(end).toBeLessThanOrEqual(doc.text.length);
      if (i > 0) expect(start).toBeGreaterThan(e.spans[i - 1][1]); // sorted, no overlap or touching
    });
  }
  // And Link's functions run on it.
  expect(() => tokenize(doc.text)).not.toThrow();
  expect(assignLanes(doc.entities).size).toBe(doc.entities.length);
  expect(sortEntities(doc.entities)).toHaveLength(doc.entities.length);
}

describe("round trip of the sample documents", () => {
  it.each(SAMPLE_DOCS.map((d) => [d.id, d] as const))("%s comes back identical, with no warnings", async (_id, doc) => {
    const r = await roundTrip(doc);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.doc).toEqual(doc);
    expectDisplayCanUse(r.doc!);
  });

  it.each(SAMPLE_DOCS.map((d) => [d.id, d] as const))("%s: exporting twice gives the same file", (_id, doc) => {
    const once = exportJson(doc);
    expect(exportJson(parseJson(once).doc!)).toBe(once);
  });
});

/** Entity covering the given pieces of `text`, found by searching for each in order. */
function entity(text: string, id: string, ...pieces: string[]): Entity {
  let from = 0;
  const spans: Span[] = pieces.map((p) => {
    const start = text.indexOf(p, from);
    if (start < 0) throw new Error(`"${p}" not found`);
    from = start + p.length;
    return [start, from];
  });
  return { id, type: "ADR", spans, text: entityText(text, { id, type: "ADR", spans }) };
}

describe("round trip of texts that are easy to damage", () => {
  const cases: [string, string, string[][]][] = [
    ["Windows line endings", "leg pain\r\nand back pain\r\n", [["pain\r\nand"], ["leg", "back pain"]]],
    ["old Mac line endings", "leg pain\rback pain", [["pain\rback"]]],
    ["tabs and trailing spaces", "\tpain   \n  fatigue  ", [["pain"], ["fatigue"]]],
    ["emoji", "😀 muscle pain 💊 then 👍🏽 fatigue", [["muscle", "fatigue"], ["💊"], ["👍🏽"]]],
    ["combining accents", "cafe\u0301 and café", [["cafe\u0301"], ["café"]]],
    ["Unicode line separators", "pain\u2028line\u2029para", [["pain\u2028line"]]],
    ["a BOM inside the text", "\uFEFFpain at the start", [["\uFEFFpain"]]],
    ["a lone surrogate", "bad \uD800 char then pain", [["pain"]]],
    ["quotes and backslashes", 'he said "pain" \\ C:\\path', [['"pain"'], ["C:\\path"]]],
    ["an empty document", "", []],
  ];

  it.each(cases)("%s", async (_name, text, entityPieces) => {
    const doc: AnnotatedDocument = {
      id: "case",
      text,
      entities: entityPieces.map((pieces, i) => entity(text, `T${i + 1}`, ...pieces)),
    };
    const r = await roundTrip(doc);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.doc!.text).toBe(text); // same characters, same length
    expect(r.doc).toEqual(doc);
    for (const e of r.doc!.entities) expect(entityText(r.doc!.text, e)).toBe(e.text);
  });
});

// --- Random documents ---------------------------------------------------------

/** Small seeded random number generator (mulberry32), so failures can be reproduced. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PIECES = ["pain", "muscle", "Lipitor", " ", " ", " ", "\r\n", "\n", "\t", ",", "’", "😀", "é", "e\u0301", "\u2028", '"'];

function randomDoc(rand: () => number, n: number): AnnotatedDocument {
  const pick = <T,>(list: readonly T[]) => list[Math.floor(rand() * list.length)];
  let text = "";
  const pieces = 5 + Math.floor(rand() * 60);
  for (let i = 0; i < pieces; i++) text += pick(PIECES);

  // Places a span may start or end: anywhere except inside an emoji.
  const cuts: number[] = [];
  for (let i = 0; i <= text.length; i++) if (!splitsSurrogatePair(text, i)) cuts.push(i);

  const entities: Entity[] = [];
  const count = Math.floor(rand() * 9);
  for (let i = 0; i < count; i++) {
    const fragments = 1 + Math.floor(rand() * 3);
    if (cuts.length < fragments * 2) break;
    const chosen = new Set<number>();
    while (chosen.size < fragments * 2) chosen.add(pick(cuts));
    const sorted = [...chosen].sort((a, b) => a - b);
    // Distinct, sorted cut points: spans are non-empty, in order, and never touch.
    const spans: Span[] = [];
    for (let f = 0; f < fragments; f++) spans.push([sorted[2 * f], sorted[2 * f + 1]]);
    const e: Entity = { id: `T${entities.length + 1}`, type: pick(CADEC_TYPES), spans };
    // Skip exact duplicates: loading rightly warns about those.
    if (entities.some((o) => o.type === e.type && JSON.stringify(o.spans) === JSON.stringify(spans))) continue;
    entities.push({ ...e, text: entityText(text, e) });
  }
  return { id: `random-${n}`, text, entities };
}

describe("round trip of 200 random documents", () => {
  it("every one comes back identical, and the display can use it", async () => {
    const rand = random(5790);
    for (let n = 0; n < 200; n++) {
      const doc = randomDoc(rand, n);
      const r = await roundTrip(doc);
      expect(r.errors, `random-${n}`).toEqual([]);
      expect(r.warnings, `random-${n}`).toEqual([]);
      expect(r.doc, `random-${n}`).toEqual(doc);
      expectDisplayCanUse(r.doc!);
    }
  });
});

describe("documents that needed repairs", () => {
  it("are still usable by the display", () => {
    const messy = parseJson(
      JSON.stringify({
        text: "muscle pain and fatigue",
        entities: [
          { type: "ADR", spans: [[16, 23], [0, 6]] }, // no id, unsorted
          { id: "T1", type: "ADR", spans: [[0, 6], [6, 11]] }, // touching spans
          { id: "T1", type: "ADR", spans: [[0, 4], [2, 11]] }, // duplicate id, overlapping spans
          { id: "my id", type: "Custom", spans: [[12, 15]] }, // space in id, unknown type
        ],
      }),
    );
    expect(messy.errors).toEqual([]);
    expectDisplayCanUse(messy.doc!);
  });
});
