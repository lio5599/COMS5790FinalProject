// Checks a parsed JSON value and turns it into an AnnotatedDocument.
//
// One rule decides what happens to each problem:
//   - BLOCK  (error)   when we can't build a valid document or can't tell
//                      what the person meant, e.g. a span past the end of the text.
//   - REPAIR (warning) when the fix covers exactly the same characters with
//                      the same type, so the meaning can't change, e.g. sorting spans.
//   - WARN   (warning) when the document is valid but looks suspicious, e.g. an
//                      entity's "text" doesn't match its spans.
// All problems are collected in one pass so the person sees them at once.
//
// The result always satisfies what the display (src/display) assumes:
// every entity has a unique id with no spaces, a type, and at least one span;
// spans are sorted, don't overlap or touch, and lie inside the text.

import { CADEC_TYPES, type AnnotatedDocument, type Entity, type Span } from "../types.ts";
import { entityText } from "../display/spans.ts";
import { codePointToUtf16Table, lfToCrlfTable, splitsSurrogatePair } from "./offsets.ts";

export interface Issue {
  severity: "error" | "warning";
  /** Short machine-readable name, e.g. "span-bounds". Used by tests and by the download check. */
  code: string;
  /** Where in the file, e.g. "entities[3] (T4).spans[1]". "" means the whole file. */
  where: string;
  /** Plain-language explanation for the person loading the file. */
  message: string;
}

export interface LoadResult {
  /** The loaded document, or null if any error blocked loading. */
  doc: AnnotatedDocument | null;
  errors: Issue[];
  warnings: Issue[];
}

const DOC_KEYS = new Set(["id", "text", "entities"]);
const ENTITY_KEYS = new Set(["id", "type", "spans", "text"]);
const KNOWN_TYPES: ReadonlySet<string> = new Set(CADEC_TYPES);

type Obj = Record<string, unknown>;

function isObject(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Describes a value for an error message: "a number (5)", "a list", "nothing". */
function describe(value: unknown): string {
  if (value === undefined) return "nothing";
  if (value === null) return "null";
  if (Array.isArray(value)) return "a list";
  if (typeof value === "object") return "an object";
  const shown = JSON.stringify(value);
  const short = shown.length > 30 ? shown.slice(0, 27) + "..." : shown;
  return `a ${typeof value} (${short})`;
}

/** "1 entity", "2 entities", "3 documents". */
export function plural(n: number, word: string): string {
  if (n === 1) return `${n} ${word}`;
  return `${n} ${word.endsWith("y") ? word.slice(0, -1) + "ies" : word + "s"}`;
}

/** Sorts spans and merges any that overlap or touch. Returns new arrays. */
export function normalizeSpans(spans: Span[]): { spans: Span[]; sorted: boolean; merged: boolean } {
  const ordered = [...spans].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const sorted = ordered.some((s, i) => s !== spans[i]);
  const out: Span[] = [];
  let merged = false;
  for (const [start, end] of ordered) {
    const last = out[out.length - 1];
    if (last && start <= last[1]) {
      // Overlaps or touches the previous span: same characters, one piece.
      last[1] = Math.max(last[1], end);
      merged = true;
    } else {
      out.push([start, end]);
    }
  }
  return { spans: out, sorted, merged };
}

const formatSpans = (spans: Span[]) => JSON.stringify(spans).replace(/,/g, ", ");

/**
 * Checks `value` (already JSON.parse'd) and builds the document.
 * `fallbackId` (usually the file name) is used when the document has no id.
 */
export function checkDocument(value: unknown, fallbackId?: string): LoadResult {
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const error = (code: string, where: string, message: string) =>
    errors.push({ severity: "error", code, where, message });
  const warn = (code: string, where: string, message: string) =>
    warnings.push({ severity: "warning", code, where, message });
  const blocked = (): LoadResult => ({ doc: null, errors, warnings });

  // --- The document as a whole ---------------------------------------------
  if (Array.isArray(value)) {
    error("multiple-documents", "", `The file contains a list of ${plural(value.length, "document")}. Load one document at a time.`);
    return blocked();
  }
  if (!isObject(value)) {
    error("not-an-object", "", `Expected a JSON object with "text" and "entities", found ${describe(value)}.`);
    return blocked();
  }
  const text = value.text;
  if (typeof text !== "string") {
    error("missing-text", "text", `"text" must be the document text as a string, found ${describe(text)}.`);
    return blocked();
  }

  let docId: string | undefined;
  if (typeof value.id === "string") docId = value.id;
  else {
    if (value.id !== undefined) warn("doc-id-replaced", "id", `The document id should be a string, found ${describe(value.id)}; using the file name instead.`);
    docId = fallbackId;
  }

  let rawEntities: unknown[];
  if (value.entities === undefined) {
    warn("missing-entities", "entities", 'No "entities" list; starting with no entities.');
    rawEntities = [];
  } else if (!Array.isArray(value.entities)) {
    error("entities-not-list", "entities", `"entities" must be a list, found ${describe(value.entities)}.`);
    return blocked();
  } else {
    rawEntities = value.entities;
  }

  // Lookup tables for the offset hints; built only if some text doesn't match.
  let tables: { codePoints: number[]; lf: number[] } | null = null;
  function offsetHint(spans: Span[], expected: string): string {
    tables ??= { codePoints: codePointToUtf16Table(text as string), lf: lfToCrlfTable(text as string) };
    const matchesWith = (table: number[]) => {
      const mapped = spans.map(([s, e]): Span | null =>
        s < table.length && e < table.length ? [table[s], table[e]] : null,
      );
      if (mapped.some((s) => s === null)) return false;
      return entityText(text as string, { id: "", type: "", spans: mapped as Span[] }) === expected;
    };
    if (matchesWith(tables.codePoints))
      return " The offsets look like they count code points (as Python does). JavaScript counts UTF-16 units, so they shift by one after each emoji.";
    if (matchesWith(tables.lf))
      return ' The offsets look like they were counted with "\\n" line endings, but this text has "\\r\\n".';
    return "";
  }

  // --- Each entity: structure, type, spans ----------------------------------
  interface Checked {
    where: string;
    raw: Obj;
    type: string;
    spans: Span[];
    text?: string;
    extras: [string, unknown][];
  }
  const checked: (Checked | null)[] = [];
  const unknownTypes = new Map<string, number>();
  const extraEntityFields = new Map<string, number>();

  rawEntities.forEach((raw, i) => {
    if (!isObject(raw)) {
      error("entity-not-object", `entities[${i}]`, `Each entity must be an object with "type" and "spans", found ${describe(raw)}.`);
      checked.push(null);
      return;
    }
    const where = `entities[${i}]` + (typeof raw.id === "string" && raw.id ? ` (${raw.id})` : "");
    let ok = true;

    // Type
    const type = raw.type;
    if (typeof type !== "string" || type.trim() === "") {
      error("missing-type", `${where}.type`, `Every entity needs a type (e.g. "ADR"), found ${describe(type)}.`);
      ok = false;
    } else if (!KNOWN_TYPES.has(type)) {
      unknownTypes.set(type, (unknownTypes.get(type) ?? 0) + 1);
    }

    // Spans
    const rawSpans = raw.spans;
    const spans: Span[] = [];
    if (!Array.isArray(rawSpans) || rawSpans.length === 0) {
      error("missing-spans", `${where}.spans`, `Every entity needs at least one span [start, end], found ${describe(rawSpans)}.`);
      ok = false;
    } else {
      rawSpans.forEach((s: unknown, j) => {
        const at = `${where}.spans[${j}]`;
        if (!Array.isArray(s) || s.length !== 2 || !Number.isInteger(s[0]) || !Number.isInteger(s[1])) {
          error("bad-span", at, `A span must be two whole numbers [start, end], found ${Array.isArray(s) ? JSON.stringify(s) : describe(s)}.`);
          ok = false;
          return;
        }
        const [start, end] = s as Span;
        let problem = "";
        if (start < 0) problem = `start ${start} is negative.`;
        else if (start >= end) problem = `start ${start} is not before end ${end}; a span must cover at least one character.`;
        else if (end > text.length) problem = `end ${end} is past the end of the text (length ${text.length}).`;
        if (problem) {
          error("span-bounds", at, problem);
          ok = false;
        } else {
          spans.push([start, end]);
        }
      });
    }

    // Extra fields are kept as they are.
    const extras = Object.entries(raw).filter(([k]) => !ENTITY_KEYS.has(k));
    for (const [k] of extras) extraEntityFields.set(k, (extraEntityFields.get(k) ?? 0) + 1);

    if (!ok) {
      checked.push(null);
      return;
    }

    // Repair: sort and merge spans (same characters, same meaning).
    const norm = normalizeSpans(spans);
    if (norm.merged)
      warn("spans-merged", `${where}.spans`, `Spans that overlap or touch were merged: ${formatSpans(spans)} → ${formatSpans(norm.spans)}.`);
    else if (norm.sorted)
      warn("spans-sorted", `${where}.spans`, `Spans were out of order and have been sorted: ${formatSpans(norm.spans)}.`);

    norm.spans.forEach(([start, end], j) => {
      if (splitsSurrogatePair(text, start) || splitsSurrogatePair(text, end))
        warn("splits-character", `${where}.spans[${j}]`, `Span [${start}, ${end}] cuts an emoji or similar character in half. The offsets may count code points (Python) instead of UTF-16 units (JavaScript).`);
    });

    // The optional "text" field: a check on the offsets.
    let entityTextField: string | undefined;
    if (raw.text !== undefined) {
      if (typeof raw.text !== "string") {
        warn("text-not-string", `${where}.text`, `"text" should be a string, found ${describe(raw.text)}. It was dropped and will be rewritten from the spans on download.`);
      } else {
        entityTextField = raw.text;
        const fromSpans = entityText(text, { id: "", type: "", spans: norm.spans });
        const fromOriginal = entityText(text, { id: "", type: "", spans });
        if (raw.text !== fromSpans && raw.text !== fromOriginal) {
          warn("text-mismatch", `${where}.text`, `The entity's "text" is ${JSON.stringify(raw.text)}, but its spans cover ${JSON.stringify(fromSpans)}.` + offsetHint(spans, raw.text));
        }
      }
    }

    checked.push({ where, raw, type: type as string, spans: norm.spans, text: entityTextField, extras });
  });

  // --- Ids: keep valid unique ones, assign new ones otherwise ---------------
  const isValidId = (id: unknown): id is string => typeof id === "string" && id !== "" && !/\s/.test(id);
  const taken = new Set<string>();
  let next = 1;
  for (const raw of rawEntities) {
    if (!isObject(raw) || typeof raw.id !== "string") continue;
    taken.add(raw.id);
    const m = /^T(\d+)$/.exec(raw.id);
    if (m) next = Math.max(next, Number(m[1]) + 1);
  }
  const newId = () => {
    while (taken.has(`T${next}`)) next++;
    const id = `T${next++}`;
    taken.add(id);
    return id;
  };

  const used = new Map<string, string>(); // id -> where it was first used
  const entities: Entity[] = [];
  for (const c of checked) {
    if (!c) continue;
    const rawId = c.raw.id;
    let id: string;
    if (isValidId(rawId) && !used.has(rawId)) {
      id = rawId;
    } else {
      id = newId();
      const reason =
        rawId === undefined ? "Missing id"
        : isValidId(rawId) ? `Duplicate id "${rawId}" (also used by ${used.get(rawId)})`
        : `The id must be a non-empty string without spaces, found ${describe(rawId)}`;
      warn("id-assigned", `${c.where}.id`, `${reason}; assigned "${id}".`);
    }
    used.set(id, c.where);
    const entity: Entity = { id, type: c.type, spans: c.spans };
    if (c.text !== undefined) entity.text = c.text;
    entities.push(Object.assign(entity, Object.fromEntries(c.extras)));
  }

  // --- Suspicious but valid ---------------------------------------------------
  const seen = new Map<string, string>();
  entities.forEach((e) => {
    const key = `${e.type}|${JSON.stringify(e.spans)}`;
    const first = seen.get(key);
    if (first) warn("duplicate-entity", `entities (${e.id})`, `${e.id} has the same type and spans as ${first}. Both were kept.`);
    else seen.set(key, e.id);
  });

  for (const [type, n] of unknownTypes)
    warn("unknown-type", "entities", `Type "${type}" (${plural(n, "entity")}) isn't one of the CADEC types (${CADEC_TYPES.join(", ")}). It will be shown in gray.`);

  const docExtras = Object.entries(value).filter(([k]) => !DOC_KEYS.has(k));
  const extraNotes = [
    ...docExtras.map(([k]) => `"${k}" at the top level`),
    ...[...extraEntityFields].map(([k, n]) => `"${k}" on ${plural(n, "entity")}`),
  ];
  if (extraNotes.length)
    warn("extra-fields", "", `Extra fields were kept as they are, but the app doesn't use them: ${extraNotes.join("; ")}.`);

  if (errors.length) return blocked();

  const doc: AnnotatedDocument = docId === undefined ? { text, entities } : { id: docId, text, entities };
  return { doc: Object.assign(doc, Object.fromEntries(docExtras)), errors, warnings };
}
