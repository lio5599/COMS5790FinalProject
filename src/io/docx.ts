// Reads the text of a Word document (.docx), so it can be annotated.
//
// A .docx file is a zip archive. The text is in one XML file inside it,
// usually word/document.xml, where each paragraph is a <w:p> element and its
// text sits in <w:t> elements:
//
//   <w:p><w:r><w:t>muscle </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>pain</w:t></w:r></w:p>
//
// Only the text is kept. Bold, fonts, images and so on are dropped, and so are
// headers, footers, footnotes and comments, which live in other files.
//
// The text we produce is what the annotations' offsets count in, and it is
// saved in the downloaded JSON. The .docx file itself is never changed and
// isn't needed again after loading.
//
// We don't use a library such as mammoth.js: its plain-text output drops line
// breaks inside a paragraph (Shift+Enter), which glues words together
// ("pain" + line break + "and" becomes "painand").

import { listZip, readZipEntry } from "./zip.ts";

/** Between paragraphs. A line break inside a paragraph (Shift+Enter) becomes a single "\n". */
export const PARAGRAPH_BREAK = "\n\n";

/** Elements whose contents are skipped entirely. */
const SKIPPED = new Set([
  "w:pPr", // paragraph settings; its <w:tab> elements are tab stops, not tabs
  "w:rPr", // character settings (bold, font, ...)
  "w:del", // tracked change: deleted text
  "w:moveFrom", // tracked change: text moved away from here (it appears again where it was moved to)
  "mc:Fallback", // a second copy of a text box, for older versions of Word
]);

/** A start tag, end tag or self-closing tag, with attribute values in quotes. */
const TAG = /<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;

/** Turns the XML of word/document.xml into plain text. */
export function documentXmlToText(xml: string): string {
  xml = xml.replace(/\r\n?/g, "\n"); // as any XML parser would

  const paragraphs: string[] = [];
  const open: string[] = []; // paragraphs not closed yet; a text box's paragraphs sit inside another one
  let inText = false;
  let skipping: string | null = null;
  let skipDepth = 0;
  let last = 0;

  const add = (s: string) => {
    if (open.length > 0) open[open.length - 1] += s;
  };

  for (const m of xml.matchAll(TAG)) {
    if (inText && skipping === null) add(decodeEntities(xml.slice(last, m.index)));
    last = m.index + m[0].length;

    const closing = m[1] === "/";
    const name = m[2];
    const selfClosing = m[4] === "/";

    if (skipping !== null) {
      if (name === skipping && !selfClosing) skipDepth += closing ? -1 : 1;
      if (skipDepth === 0) skipping = null;
      continue;
    }
    if (SKIPPED.has(name)) {
      if (!closing && !selfClosing) {
        skipping = name;
        skipDepth = 1;
      }
      continue;
    }

    switch (name) {
      case "w:p":
        if (selfClosing) break; // an empty paragraph
        if (closing) paragraphs.push(open.pop() ?? "");
        else open.push("");
        break;
      case "w:t":
        inText = !closing && !selfClosing;
        break;
      case "w:tab":
      case "w:ptab":
        if (!closing) add("\t");
        break;
      case "w:br":
      case "w:cr":
        if (!closing) add("\n");
        break;
      case "w:noBreakHyphen":
        if (!closing) add("-");
        break;
    }
  }

  // Empty paragraphs are just spacing, so they're dropped.
  return paragraphs.filter((p) => p.trim() !== "").join(PARAGRAPH_BREAK);
}

/** Reads the text of a .docx file. Throws an Error saying what went wrong if it can't. */
export async function docxToText(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const entries = listZip(bytes);

  // The package's relationships file says where the main document is.
  // It's almost always word/document.xml, but it doesn't have to be.
  let path = "word/document.xml";
  const rels = entries.get("_rels/.rels");
  if (rels) {
    for (const m of decodeXml(await readZipEntry(bytes, rels)).matchAll(/<Relationship\b[^>]*>/g)) {
      const type = /\bType\s*=\s*"([^"]*)"/.exec(m[0])?.[1] ?? "";
      const target = /\bTarget\s*=\s*"([^"]*)"/.exec(m[0])?.[1];
      if (type.endsWith("/officeDocument") && target) path = decodeEntities(target).replace(/^\//, "");
    }
  }

  const document = entries.get(path);
  if (!document) throw new Error("there's no document inside it");
  return documentXmlToText(decodeXml(await readZipEntry(bytes, document)));
}

/** XML inside a .docx is UTF-8, or (rarely) UTF-16 with a byte-order mark. */
function decodeXml(bytes: Uint8Array<ArrayBuffer>): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  return new TextDecoder("utf-8").decode(bytes);
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** "&amp;" → "&", "&#233;" → "é", "&#x2019;" → "’". */
function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (_, e: string) =>
    e[0] === "#" ? String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : NAMED[e],
  );
}
