// Uses small hand-made posts, not CADEC text: CADEC can't be redistributed,
// so none of it goes in the repo.

import { describe, expect, it } from "vitest";
import { convertBrat } from "./brat.ts";
import { exportJson } from "./exportJson.ts";
import { parseJson } from "./parse.ts";

// Code point offsets (as Python counts):  muscle 6-12, pain 13-17,
// fatigue 22-29, legs 36-40, ache 41-45. The emoji counts as 1 here but as 2
// in JavaScript, so legs and ache are at 37-41 and 42-46 in UTF-16.
const TEXT = "I had muscle pain and fatigue. My 😀 legs ache.";

const ann = (...lines: string[]) => lines.join("\n") + "\n";
const codes = (issues: { code: string }[]) => issues.map((i) => i.code);

describe("convertBrat", () => {
  it("converts continuous and discontinuous entities, keeping CADEC's ids", () => {
    const r = convertBrat("post", TEXT, ann("T1\tADR 6 17\tmuscle pain", "T2\tADR 6 12;22 29\tmuscle fatigue"));
    expect(r.issues).toEqual([]);
    expect(r.doc).toEqual({
      id: "post",
      text: TEXT,
      entities: [
        { id: "T1", type: "ADR", spans: [[6, 17]], text: "muscle pain" },
        { id: "T2", type: "ADR", spans: [[6, 12], [22, 29]], text: "muscle … fatigue" },
      ],
    });
  });

  it("converts Python offsets after an emoji to JavaScript offsets", () => {
    const r = convertBrat("post", TEXT, ann("T3\tADR 36 40;41 45\tlegs ache"));
    expect(r.issues).toEqual([]);
    expect(r.doc?.entities[0].spans).toEqual([[37, 41], [42, 46]]);
    expect(r.doc?.entities[0].text).toBe("legs … ache");
  });

  it("can read files that already use UTF-16 offsets", () => {
    const r = convertBrat("post", TEXT, ann("T3\tADR 37 41;42 46\tlegs ache"), "utf16");
    expect(r.issues).toEqual([]);
    expect(r.doc?.entities[0].spans).toEqual([[37, 41], [42, 46]]);
  });

  it("sorts pieces listed out of order and counts them", () => {
    const r = convertBrat("post", TEXT, ann("T2\tADR 22 29;6 12\tfatigue muscle"));
    expect(r.issues).toEqual([]); // the text matches in the listed order
    expect(r.doc?.entities[0].spans).toEqual([[6, 12], [22, 29]]);
    expect(r.stats.reordered).toBe(1);
  });

  it("keeps offsets that don't match the annotation's text, and reports them", () => {
    const r = convertBrat("post", TEXT, ann("T4\tADR 6 11\tmuscle"));
    expect(codes(r.issues)).toEqual(["text-mismatch"]);
    expect(r.issues[0].where).toBe("post.ann line 1 (T4)");
    expect(r.doc?.entities[0].spans).toEqual([[6, 11]]);
  });

  it("drops annotator notes, counts them, and reports notes about missing entities", () => {
    const r = convertBrat(
      "post",
      TEXT,
      ann("T1\tADR 6 17\tmuscle pain", "#1\tAnnotatorNotes T1\tMuscle pain", "#2\tAnnotatorNotes T9\tabout nothing"),
    );
    expect(r.stats.notesDropped).toBe(2);
    expect(codes(r.issues)).toEqual(["orphan-note"]);
    expect(r.doc?.entities[0]).not.toHaveProperty("note");
  });

  it("skips lines it can't use, reports them, and still converts the rest", () => {
    const r = convertBrat(
      "post",
      TEXT,
      ann(
        "T1\tADR 6 17\tmuscle pain",
        "R1\tCauses Arg1:T1 Arg2:T2",
        "T5\tDrug 1 x\tbad",
        "T6\tADR 40 99\tpast the end",
      ),
    );
    expect(codes(r.issues)).toEqual(["unsupported-annotation", "bad-line", "span-bounds"]);
    expect(r.doc?.entities.map((e) => e.id)).toEqual(["T1"]);
  });

  it("puts entities in reading order and counts them", () => {
    const r = convertBrat(
      "post",
      TEXT,
      ann("T9\tDrug 41 45\tache", "T1\tADR 6 17\tmuscle pain", "T2\tADR 6 12;22 29;36 40\tmuscle fatigue legs"),
    );
    expect(r.doc?.entities.map((e) => e.id)).toEqual(["T1", "T2", "T9"]);
    expect(r.stats).toEqual({
      entities: 3,
      discontinuous: 1,
      threeOrMorePieces: 1,
      reordered: 0,
      notesDropped: 0,
      byType: { ADR: 2, Drug: 1 },
    });
  });

  it("produces a file that loads in the app with no warnings", () => {
    const r = convertBrat(
      "post",
      TEXT,
      ann("T1\tADR 6 17\tmuscle pain", "T2\tADR 22 29;6 12\tfatigue muscle", "T3\tADR 36 40;41 45\tlegs ache"),
    );
    const loaded = parseJson(exportJson(r.doc!), "post.json");
    expect(loaded.errors).toEqual([]);
    expect(loaded.warnings).toEqual([]);
    expect(loaded.doc).toEqual(r.doc);
  });

  it("handles Windows line endings in the .ann file", () => {
    const r = convertBrat("post", TEXT, "T1\tADR 6 17\tmuscle pain\r\n");
    expect(r.issues).toEqual([]);
    expect(r.doc?.entities[0].text).toBe("muscle pain");
  });
});
