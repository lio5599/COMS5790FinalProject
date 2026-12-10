// Reads an uploaded file without changing a single character.
//
// We don't use file.text(): it silently drops a byte-order mark (BOM) and
// replaces bytes that aren't valid UTF-8 with "�". Both would change the text
// that every offset is counted in, without telling anyone.
//
// A .docx file is different: its text has to be pulled out of the Word file
// first (see docx.ts). That text is what gets annotated and saved.

import { docxToText } from "./docx.ts";
import { parseJson, parseTxt } from "./parse.ts";
import type { LoadResult } from "./validate.ts";

const SUPPORTED = ["txt", "json", "docx"];

const BOM = "\uFEFF";

/** Decodes UTF-8 exactly (a BOM is kept as "\uFEFF"). Returns null if the bytes aren't valid UTF-8. */
export function decodeUtf8(bytes: ArrayBuffer | Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

function failed(code: string, message: string): LoadResult {
  return { doc: null, errors: [{ severity: "error", code, where: "", message }], warnings: [] };
}

/**
 * Reads a .txt, .json or .docx file and turns it into a document.
 * Any File works, whether the user picked it on their computer or it was
 * downloaded from somewhere else (such as Google Drive) and wrapped in a File.
 */
export async function loadFile(file: File): Promise<LoadResult> {
  const ext = file.name.slice(file.name.lastIndexOf(".") + 1).toLowerCase();
  if (file.name.includes(".") && ext === "doc") {
    return failed(
      "old-word-file",
      `Can't open "${file.name}": it's in the old Word format (.doc). Open it in Word, choose File → Save As → Word Document (.docx), and upload that file instead.`,
    );
  }
  if (!file.name.includes(".") || !SUPPORTED.includes(ext)) {
    return failed("unsupported-file", `Can't open "${file.name}": only .txt, .json and .docx files are supported.`);
  }

  if (ext === "docx") return loadDocx(file);

  const decoded = decodeUtf8(await file.arrayBuffer());
  if (decoded === null) {
    return failed(
      "not-utf8",
      `"${file.name}" isn't UTF-8 text, so it can't be read without changing characters. Re-save it as UTF-8 (in VS Code: "Save with Encoding" → UTF-8) and try again.`,
    );
  }

  // A BOM at the very start belongs to the file, not to the text:
  // - .txt: no annotations exist yet, so removing it can't shift any offset.
  // - .json: it sits before the "{" and JSON.parse would fail on it.
  //   (A "\uFEFF" inside the "text" value is part of the text and is kept.)
  const hadBom = decoded.startsWith(BOM);
  const content = hadBom ? decoded.slice(1) : decoded;

  if (ext === "json") return parseJson(content, file.name);

  const result = parseTxt(content, file.name);
  if (hadBom) {
    result.warnings.unshift({
      severity: "warning",
      code: "bom-removed",
      where: "",
      message: "Removed an invisible byte-order mark (BOM) from the start of the file. There were no annotations yet, so no offsets are affected.",
    });
  }
  return result;
}

/** A Word document: its text becomes a new document with no annotations yet, like a .txt file. */
async function loadDocx(file: File): Promise<LoadResult> {
  let text: string;
  try {
    text = await docxToText(new Uint8Array(await file.arrayBuffer()));
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    return failed(
      "unreadable-docx",
      `Can't read "${file.name}" as a Word document: ${reason}. If it opens in Word, choose File → Save As → Word Document (.docx) and try again.`,
    );
  }
  return parseTxt(text, file.name);
}
