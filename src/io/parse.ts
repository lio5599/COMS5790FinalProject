// Turns file contents (already decoded to a string) into a document.

import { checkDocument, type LoadResult } from "./validate.ts";

/** File name without folders or extension: "data/post 12.json" → "post 12". */
export function baseName(fileName: string): string {
  const name = fileName.split(/[\\/]/).pop() ?? fileName;
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

/**
 * Use case 1: a raw .txt file. The text is kept exactly as it is (line endings
 * included), because every offset will be counted in it.
 */
export function parseTxt(text: string, fileName: string): LoadResult {
  const warnings =
    text.length === 0
      ? [{ severity: "warning" as const, code: "empty-file", where: "", message: "The file is empty, so there is nothing to annotate." }]
      : [];
  return { doc: { id: baseName(fileName), text, entities: [] }, errors: [], warnings };
}

/** Use case 2: a .json file in our format (src/types.ts), possibly with entities already. */
export function parseJson(raw: string, fileName?: string): LoadResult {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    return {
      doc: null,
      errors: [{ severity: "error", code: "invalid-json", where: "", message: `This isn't valid JSON: ${detail}` }],
      warnings: [],
    };
  }
  return checkDocument(value, fileName === undefined ? undefined : baseName(fileName));
}
