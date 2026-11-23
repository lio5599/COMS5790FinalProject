// Turns a document into the JSON file people download.
//
// Format choices:
// - Fields always in the same order (id, text, entities; per entity id, type,
//   spans, text), then any extra fields the file came with, so nothing is lost.
// - One entity per line: still standard JSON, but readable and easy to diff.
// - Each entity's "text" is rewritten from its spans, so it can never be stale.
// - Entities stay in the order they're in; nothing is re-sorted.

import type { AnnotatedDocument, Entity } from "../types";
import { entityText } from "../display/spans";
import { parseJson } from "./parse";
import type { Issue } from "./validate";

const DOC_KEYS = new Set(["id", "text", "entities"]);
const ENTITY_KEYS = new Set(["id", "type", "spans", "text"]);

/** Fields other than the known ones, skipping values JSON can't hold (undefined, functions). */
function extraFields(obj: object, known: Set<string>): [string, string][] {
  const out: [string, string][] = [];
  for (const [key, value] of Object.entries(obj)) {
    if (known.has(key)) continue;
    const json = JSON.stringify(value) as string | undefined;
    if (json !== undefined) out.push([key, json]);
  }
  return out;
}

function entityLine(text: string, e: Entity): string {
  const parts = [
    `"id": ${JSON.stringify(e.id)}`,
    `"type": ${JSON.stringify(e.type)}`,
    `"spans": [${e.spans.map(([s, t]) => `[${JSON.stringify(s)}, ${JSON.stringify(t)}]`).join(", ")}]`,
    `"text": ${JSON.stringify(entityText(text, e))}`,
    ...extraFields(e, ENTITY_KEYS).map(([k, v]) => `${JSON.stringify(k)}: ${v}`),
  ];
  return `{${parts.join(", ")}}`;
}

/** The file contents for a document, ending with a newline. */
export function exportJson(doc: AnnotatedDocument): string {
  const fields: string[] = [];
  if (doc.id !== undefined) fields.push(`  "id": ${JSON.stringify(doc.id)}`);
  fields.push(`  "text": ${JSON.stringify(doc.text)}`);
  fields.push(
    doc.entities.length
      ? `  "entities": [\n${doc.entities.map((e) => "    " + entityLine(doc.text, e)).join(",\n")}\n  ]`
      : `  "entities": []`,
  );
  for (const [k, v] of extraFields(doc, DOC_KEYS)) fields.push(`  ${JSON.stringify(k)}: ${v}`);
  return `{\n${fields.join(",\n")}\n}\n`;
}

/** Download file name from the document id: "post-12" → "post-12.json". */
export function downloadName(doc: AnnotatedDocument): string {
  const base = (doc.id ?? "").replace(/[\\/:*?"<>|]/g, "_").replace(/\p{Cc}/gu, "_").trim();
  return `${base || "annotations"}.json`;
}

// Warnings that are normal in a good file (e.g. a custom type), not signs of a problem.
const EXPECTED_IN_VALID_FILES = new Set(["unknown-type", "extra-fields"]);

/**
 * Loads the exported text back in and reports anything that would not come
 * back the same. Empty for a correct document. Run on every download so an
 * editing bug can't silently produce a file the app can't reopen.
 */
export function checkExport(doc: AnnotatedDocument, json = exportJson(doc)): Issue[] {
  const result = parseJson(json, downloadName(doc));
  return [...result.errors, ...result.warnings].filter((i) => !EXPECTED_IN_VALID_FILES.has(i.code));
}

/** Makes the browser download `content` as a file. */
export function saveTextFile(fileName: string, content: string, type = "application/json"): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  // Revoke after the click has been handled, so the download isn't cancelled.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
