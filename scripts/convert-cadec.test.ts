// Converts the whole real corpus. Skipped unless CADEC_DIR points at the
// "cadec" folder from CADEC.v2.zip, because CADEC isn't in the repo.
//   PowerShell:  $env:CADEC_DIR = "C:\...\CADEC.v2\cadec"; npx vitest run scripts

import { describe, expect, it } from "vitest";
import { convertFolder, totalStats } from "./convert-cadec.ts";
import { parseJson } from "../src/io/parse.ts";

const dir = process.env.CADEC_DIR;

describe.skipIf(!dir)("full CADEC conversion", () => {
  const results = dir ? convertFolder(dir) : [];

  it("converts all 1,250 posts with all 9,111 entities", () => {
    expect(results).toHaveLength(1250);
    expect(results.filter((r) => !r.json).map((r) => r.name)).toEqual([]);
    expect(totalStats(results).entities).toBe(9111);
  });

  it("finds only the known problems in CADEC itself", () => {
    const problems = results.flatMap((r) => r.issues.map((i) => `${r.name} ${i.code}`));
    expect([...problems].sort(byPost)).toEqual([
      "DICLOFENAC-SODIUM.7 text-mismatch", // "renal failure": offsets cover "rena"
      "DICLOFENAC-SODIUM.7 text-mismatch", // "renal and respiratory failure": offsets cover "respiratory failure"
      "LIPITOR.944 text-mismatch", // "microabrasions": offsets cover "microabrasion"
      "VOLTAREN.34 text-mismatch", // "pain in stomach": offsets cover "pain i"
      ...problems.filter((p) => p.endsWith("orphan-note")), // checked separately below
    ].sort(byPost));
    expect(problems.filter((p) => p.endsWith("orphan-note"))).toHaveLength(1);
  });

  it("every converted file loads in the app with no errors or warnings", () => {
    for (const r of results) {
      const loaded = parseJson(r.json!, `${r.name}.json`);
      expect(loaded.errors, r.name).toEqual([]);
      expect(loaded.warnings, r.name).toEqual([]);
    }
  });
});

function byPost(a: string, b: string) {
  return a.localeCompare(b, undefined, { numeric: true });
}
