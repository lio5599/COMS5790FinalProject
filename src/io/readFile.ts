// Reads an uploaded file without changing a single character.
//
// We don't use file.text(): it silently drops a byte-order mark (BOM) and
// replaces bytes that aren't valid UTF-8 with "�". Both would change the text
// that every offset is counted in, without telling anyone.

import { parseJson, parseTxt } from "./parse.ts";
import type { LoadResult } from "./validate.ts";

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

/** Reads a .txt or .json file chosen by the user and turns it into a document. */
export async function loadFile(file: File): Promise<LoadResult> {
  const ext = file.name.slice(file.name.lastIndexOf(".") + 1).toLowerCase();
  if (!file.name.includes(".") || (ext !== "txt" && ext !== "json")) {
    return failed("unsupported-file", `Can't open "${file.name}": only .txt and .json files are supported.`);
  }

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
