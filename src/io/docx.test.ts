// The .docx files here are built in memory, so each test shows the exact XML
// it reads. Real files from python-docx, LibreOffice and pandoc were also
// checked by hand when this was written.

import { describe, expect, it } from "vitest";
import { documentXmlToText, docxToText } from "./docx.ts";
import { loadFile } from "./readFile.ts";
import { exportJson } from "./exportJson.ts";
import { parseJson } from "./parse.ts";

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const xmlDoc = (body: string) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<w:document ${W}><w:body>${body}<w:sectPr/></w:body></w:document>`;
const p = (...runs: string[]) => `<w:p>${runs.join("")}</w:p>`;
const r = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;
const text = (body: string) => documentXmlToText(xmlDoc(body));

describe("documentXmlToText", () => {
  it("joins a paragraph's runs and puts a blank line between paragraphs", () => {
    // Word splits text into runs wherever formatting changes, even mid-word.
    const bold = `<w:r><w:rPr><w:b/></w:rPr><w:t>cle</w:t></w:r>`;
    expect(text(p(r("I had mus"), bold, r(" pain.")) + p(r("Second paragraph.")))).toBe(
      "I had muscle pain.\n\nSecond paragraph.",
    );
  });

  it("keeps line breaks and tabs, but not tab stops from the paragraph settings", () => {
    const tabStop = `<w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr>`;
    expect(text(`<w:p>${tabStop}${r("muscle pain")}<w:r><w:br/></w:r>${r("and")}<w:r><w:tab/></w:r>${r("fatigue")}</w:p>`)).toBe(
      "muscle pain\nand\tfatigue",
    );
  });

  it("keeps inserted text and drops deleted text (tracked changes)", () => {
    const ins = `<w:ins w:id="1" w:author="A"><w:r><w:t>Lipitor</w:t></w:r></w:ins>`;
    const del = `<w:del w:id="2" w:author="A"><w:r><w:delText>Crestor</w:delText><w:tab/></w:r></w:del>`;
    expect(text(p(r("I took "), del, ins, r(".")))).toBe("I took Lipitor.");
  });

  it("decodes escaped characters", () => {
    expect(text(p(r("AT&amp;T &lt;b&gt; caf&#233; don&#x2019;t &quot;x&quot;")))).toBe('AT&T <b> café don’t "x"');
  });

  it("reads a text box once, not twice", () => {
    const box = (s: string) => `<w:txbxContent>${p(r(s))}</w:txbxContent>`;
    const alt = `<mc:AlternateContent><mc:Choice Requires="wps">${box("In a box.")}</mc:Choice><mc:Fallback>${box("In a box.")}</mc:Fallback></mc:AlternateContent>`;
    expect(text(p(r("Before."), `<w:r>${alt}</w:r>`, r(" After.")))).toBe("In a box.\n\nBefore. After.");
  });

  it("drops empty paragraphs and keeps spaces inside the text", () => {
    expect(text(p(r("  indented")) + "<w:p/>" + p() + p(r("   ")) + p(r("end  ")))).toBe("  indented\n\nend  ");
  });

  it("reads each table cell as its own paragraph", () => {
    const cell = (s: string) => `<w:tc><w:tcPr/>${p(r(s))}</w:tc>`;
    expect(text(`<w:tbl><w:tr>${cell("Drug")}${cell("Lipitor")}</w:tr></w:tbl>`)).toBe("Drug\n\nLipitor");
  });

  it("keeps a field's result but not its code, and a link's text", () => {
    const field =
      `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> PAGE </w:instrText></w:r>` +
      `<w:r><w:fldChar w:fldCharType="separate"/></w:r>${r("3")}<w:r><w:fldChar w:fldCharType="end"/></w:r>`;
    const link = `<w:hyperlink r:id="rId5">${r("this forum")}</w:hyperlink>`;
    expect(text(p(r("Page "), field, r(" of "), link))).toBe("Page 3 of this forum");
  });

  it("returns an empty string for an empty document", () => {
    expect(text("")).toBe("");
  });
});

// ---- Building .docx files (zip archives) in memory ----

function crc32(bytes: Uint8Array): number {
  let c = ~0;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

async function deflateRaw(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function makeZip(files: Record<string, string>, compress = true): Promise<Uint8Array<ArrayBuffer>> {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = enc.encode(content);
    const data = compress ? await deflateRaw(raw) : raw;
    const nameBytes = enc.encode(name);
    const header = (size: number, sig: number, at: number) => {
      const h = new Uint8Array(size + nameBytes.length);
      const v = new DataView(h.buffer);
      v.setUint32(0, sig, true);
      v.setUint16(at + 4, 20, true); // version needed
      v.setUint16(at + 8, compress ? 8 : 0, true);
      v.setUint32(at + 14, crc32(raw), true);
      v.setUint32(at + 18, data.length, true);
      v.setUint32(at + 22, raw.length, true);
      v.setUint16(at + 26, nameBytes.length, true);
      h.set(nameBytes, size);
      return { h, v };
    };
    parts.push(header(30, 0x04034b50, 0).h, data);
    const { h, v } = header(46, 0x02014b50, 2); // directory entries have 2 more bytes before the same fields
    v.setUint32(42, offset, true);
    directory.push(h);
    offset += 30 + nameBytes.length + data.length;
  }
  const dirSize = directory.reduce((n, d) => n + d.length, 0);
  const end = new Uint8Array(22);
  const v = new DataView(end.buffer);
  v.setUint32(0, 0x06054b50, true);
  v.setUint16(8, directory.length, true);
  v.setUint16(10, directory.length, true);
  v.setUint32(12, dirSize, true);
  v.setUint32(16, offset, true);
  const all = [...parts, ...directory, end];
  const out = new Uint8Array(all.reduce((n, a) => n + a.length, 0));
  let at = 0;
  for (const a of all) {
    out.set(a, at);
    at += a.length;
  }
  return out;
}

const RELS = (target: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="${target}"/></Relationships>`;

const makeDocx = (body: string, compress = true) =>
  makeZip({ "[Content_Types].xml": "<Types/>", "_rels/.rels": RELS("word/document.xml"), "word/document.xml": xmlDoc(body) }, compress);

const POST = "I had muscle pain and fatigue after starting Lipitor.";

describe("docxToText", () => {
  it("reads compressed and uncompressed .docx files", async () => {
    expect(await docxToText(await makeDocx(p(r(POST))))).toBe(POST);
    expect(await docxToText(await makeDocx(p(r(POST)), false))).toBe(POST);
  });

  it("finds the document where the package says it is", async () => {
    const zip = await makeZip({ "_rels/.rels": RELS("/word/main.xml"), "word/main.xml": xmlDoc(p(r(POST))) });
    expect(await docxToText(zip)).toBe(POST);
  });

  it("explains what's wrong with files it can't read", async () => {
    await expect(docxToText(new TextEncoder().encode("just text"))).rejects.toThrow("it isn't a zip archive");
    await expect(docxToText(await makeZip({ "notes.txt": "hi" }))).rejects.toThrow("there's no document inside it");
  });
});

describe("loadFile with a .docx file", () => {
  const docxFile = async (body: string, name = "post 12.docx") => new File([await makeDocx(body)], name);

  it("loads the text as a new document with no annotations, named after the file", async () => {
    const r1 = await loadFile(await docxFile(p(r(POST))));
    expect(r1.doc).toEqual({ id: "post 12", text: POST, entities: [] });
    expect(r1.errors).toEqual([]);
    expect((await loadFile(await docxFile(p(r(POST)), "POST.DOCX"))).doc?.text).toBe(POST);
  });

  it("warns about a document with no text, like an empty .txt file", async () => {
    const r1 = await loadFile(await docxFile(""));
    expect(r1.doc?.text).toBe("");
    expect(r1.warnings.map((w) => w.code)).toEqual(["empty-file"]);
  });

  it("refuses a file that isn't really a Word document, and says what to do", async () => {
    const r1 = await loadFile(new File(["plain text"], "post.docx"));
    expect(r1.doc).toBeNull();
    expect(r1.errors[0].code).toBe("unreadable-docx");
    expect(r1.errors[0].message).toContain("Save As");
  });

  it("annotates and saves the extracted text like any other document", async () => {
    // "muscle … fatigue" is one discontinuous entity: [6,12] + [22,29].
    const loaded = (await loadFile(await docxFile(p(r("I had mus"), r("cle pain and fatigue after starting Lipitor."))))).doc!;
    const annotated = { ...loaded, entities: [{ id: "T1", type: "ADR", spans: [[6, 12], [22, 29]] as [number, number][] }] };
    const reloaded = parseJson(exportJson(annotated), "post 12.json").doc!;
    expect(reloaded.text).toBe(POST);
    expect(reloaded.entities).toEqual([{ id: "T1", type: "ADR", spans: [[6, 12], [22, 29]], text: "muscle … fatigue" }]);
  });
});
