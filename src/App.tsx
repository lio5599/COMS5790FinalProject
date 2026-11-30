import { useState, useCallback, useRef } from "react";
import type { AnnotatedDocument } from "./types";
import { AnnotatedText } from "./display/AnnotatedText";
import { EntityList } from "./display/EntityList";
import { Legend } from "./display/Legend";
import { TYPE_COLORS } from "./display/colors";
import { entityText } from "./display/spans";
import { SAMPLE_DOCS } from "./data/samples";
import { useAnnotation, snapToWords } from "./annotation/useAnnotation";
import { Popup } from "./annotation/Popup";

function downloadJson(doc: AnnotatedDocument) {
  const out: AnnotatedDocument = {
    id: doc.id,
    text: doc.text,
    entities: doc.entities.map((e) => ({
      id: e.id,
      type: e.type,
      spans: e.spans,
      text: e.spans.map(([s, end]) => doc.text.slice(s, end)).join(" ... "),
    })),
  };
  const blob = new Blob([JSON.stringify(out, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${doc.id ?? "annotations"}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function App() {
  const [documents, setDocuments] = useState<AnnotatedDocument[]>(SAMPLE_DOCS);
  const [index, setIndex] = useState(0);
  const baseDoc = documents[index];

  const ann = useAnnotation(baseDoc);
  const doc = { ...baseDoc, entities: ann.entities };

  const [hovered, setHovered] = useState<string[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [scrollTo, setScrollTo] = useState<{ id: string } | null>(null);
  const highlighted = hovered.length ? hovered : selected;

  const [popupPos, setPopupPos] = useState<{ x: number; y: number } | null>(null);
  const [popupMode, setPopupMode] = useState<"create" | "edit" | null>(null);
  const [addFragmentTo, setAddFragmentTo] = useState<string | null>(null);

  const textRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  function switchDocument(i: number) {
    setIndex(i);
    setHovered([]);
    setSelected([]);
    setPopupMode(null);
    setPopupPos(null);
    setAddFragmentTo(null);
  }

  function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = reader.result as string;
      let newDoc: AnnotatedDocument;
      if (file.name.endsWith(".json")) {
        try {
          const parsed = JSON.parse(content);
          newDoc = {
            id: parsed.id ?? file.name.replace(/\.json$/, ""),
            text: parsed.text ?? "",
            entities: Array.isArray(parsed.entities) ? parsed.entities : [],
          };
        } catch {
          alert("Invalid JSON file.");
          return;
        }
      } else {
        newDoc = {
          id: file.name.replace(/\.[^.]+$/, ""),
          text: content,
          entities: [],
        };
      }
      setDocuments((prev) => [...prev, newDoc]);
      setIndex(documents.length);
      setHovered([]);
      setSelected([]);
      setPopupMode(null);
      setPopupPos(null);
      setAddFragmentTo(null);
    };
    reader.readAsText(file);
    e.target.value = "";
  }

  const handleMouseUp = useCallback(() => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.toString().trim()) return;
    if (!textRef.current) return;

    const range = sel.getRangeAt(0);
    const startEl = findTokenElement(range.startContainer);
    const endEl = findTokenElement(range.endContainer);
    if (!startEl || !endEl) return;

    const rawStart = Number(startEl.dataset.start);
    const rawEnd = Number(endEl.dataset.end);
    if (isNaN(rawStart) || isNaN(rawEnd) || rawStart >= rawEnd) return;

    const snapped = snapToWords(textRef.current, rawStart, rawEnd);
    if (!snapped) return;

    sel.removeAllRanges();
    const rect = range.getBoundingClientRect();

    if (addFragmentTo) {
      ann.addFragment(addFragmentTo, snapped);
      setAddFragmentTo(null);
      setPopupMode(null);
      setPopupPos(null);
      return;
    }

    ann.addPending(snapped);
    setPopupPos({ x: rect.left, y: rect.bottom });
    setPopupMode("create");
  }, [ann, addFragmentTo]);

  function findTokenElement(node: Node): HTMLElement | null {
    const el = node instanceof Element ? node : node.parentElement;
    return el?.closest<HTMLElement>("[data-start][data-end]") ?? null;
  }

  function handleEntityClick(ids: string[]) {
    if (popupMode === "create") return;
    setSelected(ids);
    if (ids.length === 1) {
      const el = textRef.current?.querySelector(`[data-entities~="${CSS.escape(ids[0])}"]`);
      if (el) {
        const rect = el.getBoundingClientRect();
        setPopupPos({ x: rect.left, y: rect.bottom });
      }
      ann.startEditing(ids[0]);
      setPopupMode("edit");
    } else {
      setPopupMode(null);
      setPopupPos(null);
      ann.startEditing(null);
    }
  }

  const editingEntity = ann.editingId ? ann.entities.find((e) => e.id === ann.editingId) : null;
  const selectedEntities = doc.entities.filter((e) => selected.includes(e.id));

  return (
    <main className="app">
      <header className="app-header">
        <h1>Discontinuous NER annotator</h1>
        <div className="header-controls">
          <label>
            Document{" "}
            <select value={index} onChange={(e) => switchDocument(Number(e.target.value))}>
              {documents.map((d, i) => (
                <option key={`${d.id}-${i}`} value={i}>
                  {d.id}
                </option>
              ))}
            </select>
          </label>
          <input
            ref={fileInputRef}
            type="file"
            accept=".txt,.json"
            style={{ display: "none" }}
            onChange={handleFileUpload}
          />
          <button className="toolbar-btn" onClick={() => fileInputRef.current?.click()}>
            Upload
          </button>
          <button className="toolbar-btn" onClick={() => downloadJson(doc)}>
            Download JSON
          </button>
          <span className="undo-redo">
            <button disabled={!ann.canUndo} onClick={ann.undoAction} title="Undo (Ctrl+Z)">
              Undo
            </button>
            <button disabled={!ann.canRedo} onClick={ann.redoAction} title="Redo (Ctrl+Shift+Z)">
              Redo
            </button>
          </span>
        </div>
      </header>
      <Legend typeColors={TYPE_COLORS} />

      {addFragmentTo && (
        <div className="status-bar">
          Select text to add a fragment to entity {addFragmentTo}.{" "}
          <button onClick={() => { setAddFragmentTo(null); setPopupMode(null); }}>Cancel</button>
        </div>
      )}

      <div className="workspace">
        <section ref={textRef} onMouseUp={handleMouseUp}>
          <AnnotatedText
            doc={doc}
            typeColors={TYPE_COLORS}
            highlighted={highlighted}
            pendingSpans={ann.pending}
            onEntityHover={setHovered}
            onEntityClick={handleEntityClick}
            scrollTo={scrollTo}
          />
        </section>
        <EntityList
          doc={doc}
          typeColors={TYPE_COLORS}
          highlighted={highlighted}
          onEntityHover={setHovered}
          onEntityClick={(ids) => {
            handleEntityClick(ids);
            setScrollTo({ id: ids[0] });
          }}
        />
      </div>

      {popupMode === "create" && popupPos && (
        <Popup
          mode="create"
          position={popupPos}
          fragmentCount={ann.pending.length - 1}
          typeColors={TYPE_COLORS}
          onPickType={(type) => {
            ann.commitEntity(type);
            setPopupMode(null);
            setPopupPos(null);
          }}
          onAddAnother={() => {
            setPopupMode(null);
            setPopupPos(null);
          }}
          onCancel={() => {
            ann.cancelPending();
            setPopupMode(null);
            setPopupPos(null);
          }}
        />
      )}

      {popupMode === "edit" && popupPos && editingEntity && (
        <Popup
          mode="edit"
          position={popupPos}
          entity={editingEntity}
          docText={doc.text}
          typeColors={TYPE_COLORS}
          onChangeType={(type) => ann.changeType(editingEntity.id, type)}
          onAddFragment={() => {
            setAddFragmentTo(editingEntity.id);
            setPopupMode(null);
            setPopupPos(null);
          }}
          onRemoveFragment={(i) => ann.removeFragment(editingEntity.id, i)}
          onDelete={() => {
            ann.deleteEntity(editingEntity.id);
            setPopupMode(null);
            setPopupPos(null);
            setSelected([]);
          }}
          onClose={() => {
            ann.startEditing(null);
            setPopupMode(null);
            setPopupPos(null);
          }}
        />
      )}

      <footer className="dev-panel">
        <span>
          <strong>Selected:</strong>{" "}
          {selectedEntities.length
            ? selectedEntities.map((e) => `${e.id} "${entityText(doc.text, e)}"`).join(", ")
            : "nothing (click an underline, or select text to annotate)"}
        </span>
        <span>{doc.entities.length} entities</span>
      </footer>
    </main>
  );
}
