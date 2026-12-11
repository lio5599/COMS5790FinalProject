import { useEffect, useRef, useState } from "react";
import type { AnnotatedDocument } from "../types.ts";
import { checkExport, exportJson } from "../io/exportJson.ts";
import { plural, type Issue } from "../io/validate.ts";
import { cloudName, friendlyError, readConfig, type CloudClient, type CloudDocSummary, type CloudUser, type FirebaseConfig } from "./cloudStore.ts";
import "./CloudControls.css";

interface Props {
  /** The document on screen. "Save to cloud" saves this one. */
  doc: AnnotatedDocument;
  /** Called with a document opened from the cloud, like an upload. */
  onLoad: (doc: AnnotatedDocument) => void;
}

// Read once: .env.local is fixed while the app runs (Vite reads it at startup).
const CONFIG = readConfig(import.meta.env);
const USE_EMULATORS = import.meta.env.VITE_FIREBASE_USE_EMULATORS === "true";

/**
 * Sign in with Google, "Save to cloud", and a "My documents" list.
 * Shows nothing at all if .env.local has no Firebase config.
 */
export function CloudControls(props: Props) {
  if (!CONFIG) return null;
  return <CloudPanel {...props} config={CONFIG} useEmulators={USE_EMULATORS} />;
}

interface Report {
  tone: "ok" | "warning" | "error";
  title: string;
  issues: Issue[];
}

type Busy = "sign-in" | "save" | "list" | "open" | "delete" | null;

function CloudPanel({ doc, onLoad, config, useEmulators }: Props & { config: FirebaseConfig; useEmulators: boolean }) {
  const [client, setClient] = useState<CloudClient | null>(null);
  /** undefined = still finding out whether someone is signed in. */
  const [user, setUser] = useState<CloudUser | null | undefined>(undefined);
  const [busy, setBusy] = useState<Busy>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [docs, setDocs] = useState<CloudDocSummary[] | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // Load the Firebase code, connect, and follow sign-in and sign-out.
  useEffect(() => {
    let stop = () => {};
    let cancelled = false;
    import("./firebaseClient.ts")
      .then(({ getCloudClient }) => {
        if (cancelled) return;
        const c = getCloudClient(config, useEmulators);
        setClient(c);
        stop = c.watchUser(setUser);
      })
      .catch((e: unknown) => setReport({ tone: "error", title: friendlyError(e), issues: [] }));
    return () => {
      cancelled = true;
      stop();
    };
  }, [config, useEmulators]);

  // Plain "done" messages go away on their own; problems stay until dismissed.
  useEffect(() => {
    if (report?.tone !== "ok") return;
    const timer = setTimeout(() => setReport(null), 4000);
    return () => clearTimeout(timer);
  }, [report]);

  // Close the list when clicking elsewhere or pressing Escape.
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  /** Runs one cloud action, showing a friendly message if it fails. */
  async function run(kind: Busy, action: () => Promise<void>) {
    setBusy(kind);
    try {
      await action();
    } catch (e) {
      const message = friendlyError(e);
      // Closing the sign-in window isn't a problem, just a note.
      setReport({ tone: message === "Sign-in was cancelled." ? "ok" : "error", title: message, issues: [] });
    } finally {
      setBusy(null);
    }
  }

  const refreshList = (c: CloudClient) =>
    run("list", async () => {
      setDocs(await c.list());
    });

  function signIn() {
    if (client) void run("sign-in", () => client.signIn());
  }

  function signOut() {
    if (!client) return;
    setMenuOpen(false);
    setDocs(null);
    void run(null, () => client.signOut());
  }

  function save() {
    if (!client) return;
    void run("save", async () => {
      const { replaced } = await client.save(doc);
      const name = cloudName(doc);
      const issues = checkExport(doc, exportJson(doc));
      setReport(
        issues.length
          ? {
              tone: issues.some((i) => i.severity === "error") ? "error" : "warning",
              title: `Saved ${name} to the cloud, but it has ${plural(issues.length, "problem")}. It was saved anyway so no work is lost.`,
              issues,
            }
          : { tone: "ok", title: `Saved ${name} to the cloud${replaced ? ", replacing the earlier copy" : ""}.`, issues: [] },
      );
      if (menuOpen) setDocs(await client.list());
    });
  }

  function toggleMenu() {
    if (!client) return;
    setConfirmDelete(null);
    if (menuOpen) {
      setMenuOpen(false);
      return;
    }
    setMenuOpen(true);
    setDocs(null);
    void refreshList(client);
  }

  function open(item: CloudDocSummary) {
    if (!client) return;
    void run("open", async () => {
      const result = await client.open(item.id);
      if (result.doc) {
        onLoad(result.doc);
        setMenuOpen(false);
        const w = result.warnings.length;
        setReport({
          tone: w ? "warning" : "ok",
          title: `Opened ${item.name} from the cloud: ${plural(result.doc.entities.length, "entity")}` + (w ? `, ${plural(w, "warning")}` : "") + ".",
          issues: result.warnings,
        });
      } else {
        setReport({
          tone: "error",
          title: `Couldn't open ${item.name} (${plural(result.errors.length, "problem")}). Nothing was changed.`,
          issues: [...result.errors, ...result.warnings],
        });
      }
    });
  }

  function remove(item: CloudDocSummary) {
    if (!client) return;
    // First click asks, second click deletes.
    if (confirmDelete !== item.id) {
      setConfirmDelete(item.id);
      return;
    }
    setConfirmDelete(null);
    void run("delete", async () => {
      await client.remove(item.id);
      setDocs((current) => current?.filter((d) => d.id !== item.id) ?? null);
      setReport({ tone: "ok", title: `Deleted ${item.name} from the cloud.`, issues: [] });
    });
  }

  return (
    <div className="cloud-controls" ref={menuRef}>
      {!client || user === undefined ? (
        <button type="button" disabled>
          Cloud…
        </button>
      ) : user === null ? (
        <button type="button" onClick={signIn} disabled={busy !== null}>
          {busy === "sign-in" ? "Signing in…" : "Sign in to save online"}
        </button>
      ) : (
        <>
          <button type="button" onClick={save} disabled={busy !== null}>
            {busy === "save" ? "Saving…" : "Save to cloud"}
          </button>
          <button type="button" onClick={toggleMenu} aria-expanded={menuOpen} aria-haspopup="dialog">
            My documents ▾
          </button>
        </>
      )}

      {menuOpen && user && (
        <div className="cloud-menu" role="dialog" aria-label="My documents">
          <div className="cloud-account">
            <span title={user.email}>
              Signed in as <strong>{user.name || user.email}</strong>
            </span>
            <button type="button" className="cloud-link" onClick={signOut}>
              Sign out
            </button>
          </div>
          {docs === null ? (
            <p className="cloud-empty">Loading…</p>
          ) : docs.length === 0 ? (
            <p className="cloud-empty">Nothing saved yet. Use “Save to cloud” to keep the document on screen.</p>
          ) : (
            <ul className="cloud-list">
              {docs.map((d) => (
                <li key={d.id}>
                  <button type="button" className="cloud-open" onClick={() => open(d)} disabled={busy !== null} title={`Open ${d.name}`}>
                    <span className="cloud-name">{d.name}</span>
                    <span className="cloud-meta">
                      {plural(d.entityCount, "entity")} · {formatTime(d.updatedAt)}
                    </span>
                  </button>
                  <button
                    type="button"
                    className={`cloud-delete${confirmDelete === d.id ? " confirm" : ""}`}
                    onClick={() => remove(d)}
                    disabled={busy !== null}
                    aria-label={confirmDelete === d.id ? `Really delete ${d.name}?` : `Delete ${d.name}`}
                    title={confirmDelete === d.id ? "Click again to delete" : "Delete from the cloud"}
                  >
                    {confirmDelete === d.id ? "Delete?" : "✕"}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {report && (
        <div className={`file-report cloud-report file-report-${report.tone}`} role="status" aria-live="polite">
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

/** "Dec 10, 4:31 PM"; "just now" until the server's timestamp arrives. */
function formatTime(date: Date | null): string {
  if (!date) return "just now";
  return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}
