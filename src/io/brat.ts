// Converts one post in brat standoff format (CADEC's text/X.txt plus
// original/X.ann) into our JSON format (src/types.ts).
//
// A brat entity line has three tab-separated parts:
//   T14   ADR 860 866;872 876   muscle pain
//   id    type and offsets      the covered text
// ";" separates the pieces of a discontinuous entity, and the covered text
// joins the pieces with one space, in the order they are listed.
// Lines starting with "#" are annotator notes about an entity:
//   #1    AnnotatorNotes T1     Drowsy
//
// Decisions (agreed with the team):
// - Offsets are converted from code points (Python, which produced CADEC) to
//   UTF-16 units (JavaScript). For CADEC they're equal (no emoji), but the
//   conversion keeps this correct for any brat data.
// - Pieces listed out of order are sorted, as our format requires. The
//   original reading order is lost ("swelling feet" becomes "feet … swelling").
// - If the offsets don't cover the text the annotation says, the offsets are
//   kept unchanged and the mismatch is reported. This is gold data: we don't
//   edit it, we flag it.
// - Annotator notes are dropped (and counted).

import { type AnnotatedDocument, type Entity, type Span } from "../types.ts";
import { entityText, sortEntities } from "../display/spans.ts";
import { codePointToUtf16Table } from "./offsets.ts";
import { checkDocument, normalizeSpans, type Issue } from "./validate.ts";

/** How the .ann file counts characters. Python tools (like CADEC's) count code points. */
export type OffsetUnit = "codepoints" | "utf16";

export interface ConversionStats {
  entities: number;
  /** Entities with two or more pieces. */
  discontinuous: number;
  /** Entities with three or more pieces. */
  threeOrMorePieces: number;
  /** Entities whose pieces were listed out of order and had to be sorted. */
  reordered: number;
  /** "#" annotator notes that were dropped. */
  notesDropped: number;
  byType: Record<string, number>;
}

export interface Conversion {
  /** The converted document, or null if it couldn't be built. */
  doc: AnnotatedDocument | null;
  issues: Issue[];
  stats: ConversionStats;
}

// T<number> TAB type SPACE offsets TAB covered text
const ENTITY_LINE = /^(T\S*)\t(\S+) ([0-9 ;]+)\t(.*)$/;

const short = (line: string) => (line.length > 80 ? line.slice(0, 77) + "..." : line);

export function convertBrat(name: string, text: string, ann: string, offsets: OffsetUnit = "codepoints"): Conversion {
  const issues: Issue[] = [];
  const report = (severity: Issue["severity"], code: string, where: string, message: string) =>
    issues.push({ severity, code, where, message });
  const stats: ConversionStats = {
    entities: 0,
    discontinuous: 0,
    threeOrMorePieces: 0,
    reordered: 0,
    notesDropped: 0,
    byType: {},
  };

  // Offset in the .ann file → offset in our text, or null if it's past the end.
  const table = offsets === "codepoints" ? codePointToUtf16Table(text) : null;
  const toUtf16 = (o: number): number | null =>
    table ? (o < table.length ? table[o] : null) : o <= text.length ? o : null;
  const length = table ? table.length - 1 : text.length;

  const entities: Entity[] = [];
  const notes: { where: string; target: string }[] = [];

  ann.split("\n").forEach((rawLine, i) => {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (line.trim() === "") return;
    const where = `${name}.ann line ${i + 1}`;

    if (line.startsWith("#")) {
      stats.notesDropped++;
      const target = /^#\S*\tAnnotatorNotes (\S+)/.exec(line)?.[1];
      if (target) notes.push({ where, target });
      return;
    }
    if (!line.startsWith("T")) {
      report("warning", "unsupported-annotation", where, `Skipped an annotation our format doesn't have (relation, event or attribute): ${short(line)}`);
      return;
    }

    const m = ENTITY_LINE.exec(line);
    const pieces = m?.[3].split(";").map((p) => p.trim().split(/\s+/).map(Number));
    if (!m || !pieces || pieces.some((p) => p.length !== 2 || p.some((n) => !Number.isInteger(n)))) {
      report("error", "bad-line", where, `Couldn't read this entity line, so it was skipped: ${short(line)}`);
      return;
    }
    const [, id, type, , bratText] = m;

    const spans: Span[] = [];
    for (const [s, e] of pieces) {
      const start = toUtf16(s);
      const end = toUtf16(e);
      if (start === null || end === null || start >= end) {
        report("error", "span-bounds", `${where} (${id})`, `Offsets ${s} ${e} don't fit the text (${length} characters), so the entity was skipped.`);
        return;
      }
      spans.push([start, end]);
    }

    // brat's covered text joins the pieces with one space, in the listed order.
    const covered = spans.map(([s, e]) => text.slice(s, e)).join(" ");
    if (covered !== bratText) {
      report("warning", "text-mismatch", `${where} (${id})`, `The annotation says ${JSON.stringify(bratText)}, but its offsets cover ${JSON.stringify(covered)}. The offsets were kept unchanged.`);
    }

    const norm = normalizeSpans(spans);
    if (norm.sorted) stats.reordered++;
    if (norm.merged) report("warning", "spans-merged", `${where} (${id})`, "Pieces that overlap or touch were merged into one.");
    entities.push({ id, type, spans: norm.spans });
  });

  const ids = new Set(entities.map((e) => e.id));
  for (const { where, target } of notes) {
    if (!ids.has(target)) report("warning", "orphan-note", where, `An annotator note refers to ${target}, which isn't in the file.`);
  }

  // Reading order, each with its text in our format ("muscle … fatigue").
  const ordered = sortEntities(entities).map((e) => ({ ...e, text: entityText(text, e) }));

  // The app's own checks: guarantees the file loads in the app.
  const checked = checkDocument({ id: name, text, entities: ordered });
  for (const issue of [...checked.errors, ...checked.warnings]) {
    issues.push({ ...issue, where: `${name}: ${issue.where}` });
  }

  for (const e of checked.doc?.entities ?? []) {
    stats.entities++;
    if (e.spans.length >= 2) stats.discontinuous++;
    if (e.spans.length >= 3) stats.threeOrMorePieces++;
    stats.byType[e.type] = (stats.byType[e.type] ?? 0) + 1;
  }

  return { doc: checked.doc, issues, stats };
}
