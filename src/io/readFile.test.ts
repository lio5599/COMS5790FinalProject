import { describe, expect, it } from "vitest";
import { decodeUtf8, loadFile } from "./readFile.ts";
import { checkExport, downloadName, exportJson } from "./exportJson.ts";
import type { AnnotatedDocument } from "../types.ts";

const file = (content: string | Uint8Array, name: string) => new File([content as BlobPart], name);

describe("loadFile", () => {
  it("keeps a .txt file's text exactly, including every kind of line ending", async () => {
    const text = "line one\r\nline two\rline three\n\ttabbed  \n";
    const r = await loadFile(file(text, "post.txt"));
    expect(r.doc).toEqual({ id: "post", text, entities: [] });
    expect(r.warnings).toEqual([]);
  });

  it("removes a BOM from the start of a .txt file and says so", async () => {
    const r = await loadFile(file("\uFEFFhello", "post.txt"));
    expect(r.doc?.text).toBe("hello");
    expect(r.warnings.map((w) => w.code)).toEqual(["bom-removed"]);
  });

  it("reads a .json file that starts with a BOM, keeping a BOM inside the text", async () => {
    const json = "\uFEFF" + JSON.stringify({ text: "\uFEFFhello", entities: [] });
    const r = await loadFile(file(json, "post.json"));
    expect(r.doc?.text).toBe("\uFEFFhello");
    expect(r.warnings).toEqual([]);
  });

  it("refuses files that aren't UTF-8 instead of guessing", async () => {
    // "café" saved as Windows-1252 / Latin-1: é is the single byte 0xE9.
    const r = await loadFile(file(new Uint8Array([0x63, 0x61, 0x66, 0xe9]), "latin1.txt"));
    expect(r.doc).toBeNull();
    expect(r.errors[0].code).toBe("not-utf8");
  });

  it("accepts upper-case extensions and refuses other file types", async () => {
    expect((await loadFile(file("hi", "POST.TXT"))).doc?.text).toBe("hi");
    expect((await loadFile(file("hi", "post.pdf"))).errors[0].code).toBe("unsupported-file");
    expect((await loadFile(file("hi", "post.doc"))).errors[0].code).toBe("old-word-file");
    expect((await loadFile(file("hi", "txt"))).errors[0].code).toBe("unsupported-file");
  });
});

describe("decodeUtf8", () => {
  it("keeps a BOM and rejects invalid bytes", () => {
    expect(decodeUtf8(new Uint8Array([0xef, 0xbb, 0xbf, 0x61]))).toBe("\uFEFFa");
    expect(decodeUtf8(new Uint8Array([0xff, 0xfe, 0x61, 0x00]))).toBeNull(); // a UTF-16 file
  });
});

describe("exportJson", () => {
  const doc: AnnotatedDocument = {
    id: "post-1",
    text: "muscle pain and fatigue",
    entities: [
      { id: "T1", type: "ADR", spans: [[0, 11]], text: "muscle pain" },
      { id: "T2", type: "ADR", spans: [[0, 6], [16, 23]], text: "stale text" },
    ],
  };

  it("writes one entity per line and rewrites each entity's text from its spans", () => {
    expect(exportJson(doc)).toBe(
      "{\n" +
        '  "id": "post-1",\n' +
        '  "text": "muscle pain and fatigue",\n' +
        '  "entities": [\n' +
        '    {"id": "T1", "type": "ADR", "spans": [[0, 11]], "text": "muscle pain"},\n' +
        '    {"id": "T2", "type": "ADR", "spans": [[0, 6], [16, 23]], "text": "muscle … fatigue"}\n' +
        "  ]\n" +
        "}\n",
    );
  });

  it("writes an empty entity list and leaves out a missing id", () => {
    expect(exportJson({ text: "hi", entities: [] })).toBe('{\n  "text": "hi",\n  "entities": []\n}\n');
  });

  it("is valid JSON", () => {
    expect(() => JSON.parse(exportJson(doc))).not.toThrow();
  });

  it("makes a safe file name from the id", () => {
    expect(downloadName(doc)).toBe("post-1.json");
    expect(downloadName({ id: 'a/b:c*"d', text: "", entities: [] })).toBe("a_b_c__d.json");
    expect(downloadName({ text: "", entities: [] })).toBe("annotations.json");
  });

  it("reports nothing for a good document, and finds problems an editing bug could cause", () => {
    expect(checkExport(doc)).toEqual([]);
    const broken: AnnotatedDocument = { text: "hi", entities: [{ id: "T1", type: "ADR", spans: [[1, 1]] }] };
    expect(checkExport(broken).map((i) => i.code)).toEqual(["span-bounds"]);
    // A custom type is fine in a downloaded file: no complaint.
    expect(checkExport({ text: "hi", entities: [{ id: "T1", type: "Person", spans: [[0, 2]] }] })).toEqual([]);
  });
});
