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
import { FileControls } from "./io/FileControls";
import { CloudControls } from "./cloud/CloudControls";

export default function App() {
  // The samples plus any uploaded files. Kept in state so uploads can add to it.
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

  function switchDocument(i: number) {
    setIndex(i);
    setHovered([]);
    setSelected([]);
    setPopupMode(null);
    setPopupPos(null);
    setAddFragmentTo(null);
  }

  // A file loaded by FileControls (already checked by src/io/validate) is
  // added to the list and shown.
  function addDocument(newDoc: AnnotatedDocument) {
    setDocuments((prev) => [...prev, newDoc]);
    switchDocument(documents.length);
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
              {/* key is the index: the same file can be uploaded twice. */}
              {documents.map((d, i) => (
                <option key={i} value={i}>
                  {d.id ?? `document ${i + 1}`}
                </option>
              ))}
            </select>
          </label>
          <FileControls doc={doc} onLoad={addDocument} />
          <CloudControls doc={doc} onLoad={addDocument} />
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