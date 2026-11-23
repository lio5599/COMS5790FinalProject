// Converts the CADEC corpus (brat format) into our JSON format.
//
// Usage:
//   npm run convert-cadec -- "C:\path\to\CADEC.v2\cadec" [output folder]
//
// Reads   <cadec>/text/*.txt and <cadec>/original/*.ann  (never modifies them)
// Writes  one JSON file per post, plus conversion-report.json, to the output
//         folder (default: private-data/cadec, which Git ignores).
//
// CADEC's licence doesn't allow redistribution: never commit the output.
// Each teammate downloads CADEC and runs this on their own copy.
// Needs Node 22.18 or newer (it runs the TypeScript directly).

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { convertBrat, type ConversionStats } from "../src/io/brat.ts";
import { exportJson } from "../src/io/exportJson.ts";
import { decodeUtf8 } from "../src/io/readFile.ts";
import type { Issue } from "../src/io/validate.ts";

export interface PostResult {
  name: string;
  /** The JSON file contents, or null if the post couldn't be converted. */
  json: string | null;
  issues: Issue[];
  stats: ConversionStats | null;
}

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

function namesIn(dir: string, ext: string): string[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(ext))
    .map((f) => f.slice(0, -ext.length));
}

function convertPost(cadecDir: string, name: string): PostResult {
  const fail = (code: string, message: string): PostResult => ({
    name,
    json: null,
    issues: [{ severity: "error", code, where: name, message }],
    stats: null,
  });
  const txtPath = join(cadecDir, "text", `${name}.txt`);
  const annPath = join(cadecDir, "original", `${name}.ann`);
  if (!existsSync(txtPath)) return fail("missing-text", `There is an .ann file but no text/${name}.txt.`);
  if (!existsSync(annPath)) return fail("missing-ann", `There is a .txt file but no original/${name}.ann.`);

  // Decoded exactly, like the app does: no BOM removal, no line-ending changes.
  const text = decodeUtf8(readFileSync(txtPath));
  const ann = decodeUtf8(readFileSync(annPath));
  if (text === null || ann === null) return fail("not-utf8", "The file isn't valid UTF-8.");

  const { doc, issues, stats } = convertBrat(name, text, ann);
  return { name, json: doc ? exportJson(doc) : null, issues, stats };
}

/** Converts every post in a CADEC folder (the one containing text/ and original/). Writes nothing. */
export function convertFolder(cadecDir: string): PostResult[] {
  for (const sub of ["text", "original"]) {
    if (!existsSync(join(cadecDir, sub))) {
      throw new Error(`Expected a "${sub}" folder inside ${cadecDir}. Point this at the "cadec" folder from CADEC.v2.zip.`);
    }
  }
  const names = new Set([...namesIn(join(cadecDir, "text"), ".txt"), ...namesIn(join(cadecDir, "original"), ".ann")]);
  return [...names].sort(byName).map((name) => convertPost(cadecDir, name));
}

/** Adds up the statistics of all converted posts. */
export function totalStats(results: PostResult[]): ConversionStats {
  const total: ConversionStats = { entities: 0, discontinuous: 0, threeOrMorePieces: 0, reordered: 0, notesDropped: 0, byType: {} };
  for (const { stats } of results) {
    if (!stats) continue;
    total.entities += stats.entities;
    total.discontinuous += stats.discontinuous;
    total.threeOrMorePieces += stats.threeOrMorePieces;
    total.reordered += stats.reordered;
    total.notesDropped += stats.notesDropped;
    for (const [type, n] of Object.entries(stats.byType)) total.byType[type] = (total.byType[type] ?? 0) + n;
  }
  return total;
}

function main(args: string[]) {
  const [cadecDir, outDir = join("private-data", "cadec")] = args;
  if (!cadecDir) {
    console.error('Usage: npm run convert-cadec -- "<path to CADEC.v2/cadec>" [output folder]');
    process.exitCode = 2;
    return;
  }

  const results = convertFolder(resolve(cadecDir));
  mkdirSync(outDir, { recursive: true });
  for (const r of results) if (r.json) writeFileSync(join(outDir, `${r.name}.json`), r.json);

  const converted = results.filter((r) => r.json).length;
  const totals = totalStats(results);
  const problems = results.flatMap((r) => r.issues.map((issue) => ({ post: r.name, ...issue })));
  const pct = (n: number) => `${((100 * n) / Math.max(totals.entities, 1)).toFixed(1)}%`;

  const report = {
    source: basename(resolve(cadecDir)),
    posts: results.length,
    converted,
    failed: results.length - converted,
    totals,
    postsWithProblems: [...new Set(problems.map((p) => p.post))],
    problems,
  };
  writeFileSync(join(outDir, "conversion-report.json"), JSON.stringify(report, null, 2) + "\n");

  console.log(`Converted ${converted} of ${results.length} posts into ${outDir}`);
  console.log(`Entities: ${totals.entities}`);
  for (const [type, n] of Object.entries(totals.byType).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${type.padEnd(8)} ${String(n).padStart(5)}  (${pct(n)})`);
  }
  console.log(`Discontinuous: ${totals.discontinuous} (${pct(totals.discontinuous)}), ${totals.threeOrMorePieces} with 3+ pieces`);
  console.log(`Pieces re-sorted: ${totals.reordered} entities;  annotator notes dropped: ${totals.notesDropped}`);
  console.log(`Problems: ${problems.length} (details in conversion-report.json)`);
  for (const p of problems) console.log(`  [${p.severity}] ${p.where}: ${p.message}`);

  if (converted < results.length) process.exitCode = 1;
}

// Run only when started from the command line, not when a test imports this file.
// (Compared case-insensitively: Windows may report the drive as c: or C:.)
const thisFile = fileURLToPath(import.meta.url).toLowerCase();
if (process.argv[1] && resolve(process.argv[1]).toLowerCase() === thisFile) {
  main(process.argv.slice(2));
}
