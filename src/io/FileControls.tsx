import { useEffect, useRef, useState, type ChangeEvent } from "react";
import type { AnnotatedDocument } from "../types.ts";
import { loadFile } from "./readFile.ts";
import { checkExport, downloadName, exportJson } from "./exportJson.ts";
import { saveTextFile } from "./download.ts";
import { plural, type Issue } from "./validate.ts";
import "./FileControls.css";

interface Props {
  /** The document on screen. Download saves this one. */
  doc: AnnotatedDocument;
  /** Called with the new document when a file loads without errors. Not called if loading was blocked. */
  onLoad: (doc: AnnotatedDocument) => void;
}

interface Report {
  tone: "ok" | "warning" | "error";
  title: string;
  issues: Issue[];
}

/**
 * Upload (.txt, .json or .docx) and Download (.json) buttons, plus a small panel
 * listing any problems found. The panel floats in the corner, so it doesn't
 * change the page layout.
 */
export function FileControls({ doc, onLoad }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [report, setReport] = useState<Report | null>(null);

  // Plain "done" messages go away on their own; problems stay until dismissed.
  useEffect(() => {
    if (report?.tone !== "ok") return;
    const timer = setTimeout(() => setReport(null), 4000);
    return () => clearTimeout(timer);
  }, [report]);

  async function handleFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // so picking the same file again still counts as a change
    if (!file) return;

    const result = await loadFile(file);
    if (result.doc) {
      onLoad(result.doc);
      const n = result.doc.entities.length;
      const w = result.warnings.length;
      setReport({
        tone: w ? "warning" : "ok",
        title: `Loaded ${file.name}: ${plural(n, "entity")}` + (w ? `, ${plural(w, "warning")}` : "") + ".",
        issues: result.warnings,
      });
    } else {
      setReport({
        tone: "error",
        title: `Couldn't load ${file.name} (${plural(result.errors.length, "problem")}). Nothing was changed.`,
        issues: [...result.errors, ...result.warnings],
      });
    }
  }

  function handleDownload() {
    const json = exportJson(doc);
    const fileName = downloadName(doc);
    // Always save, even if the check finds problems: losing someone's work is worse.
    saveTextFile(fileName, json);
    const issues = checkExport(doc, json);
    setReport(
      issues.length
        ? {
            tone: issues.some((i) => i.severity === "error") ? "error" : "warning",
            title: `Downloaded ${fileName}, but it has ${plural(issues.length, "problem")}. It was saved anyway so no work is lost.`,
            issues,
          }
        : { tone: "ok", title: `Downloaded ${fileName}.`, issues: [] },
    );
  }

  return (
    <div className="file-controls">
      <input
        ref={inputRef}
        type="file"
        accept=".txt,.json,.docx,text/plain,application/json,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        hidden
        onChange={(e) => void handleFile(e)}
      />
      <button type="button" onClick={() => inputRef.current?.click()}>
        Upload .txt / .json / .docx
      </button>
      <button type="button" onClick={handleDownload}>
        Download .json
      </button>

      {report && (
        <div className={`file-report file-report-${report.tone}`} role="status" aria-live="polite">
          <div className="file-report-head">
            <strong>{report.title}</strong>
            <button type="button" className="file-report-close" aria-label="Dismiss" onClick={() => setReport(null)}>
              ×
            </button>
          </div>
          {report.issues.length > 0 && (
            <ul>
              {report.issues.map((issue, i) => (
                <li key={i} className={`issue-${issue.severity}`}>
                  {issue.where && <code>{issue.where}</code>} {issue.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
