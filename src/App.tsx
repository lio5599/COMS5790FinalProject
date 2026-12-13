import { useState, useCallback, useEffect, useRef } from "react";
import type { AnnotatedDocument, Span } from "./types";
import { AnnotatedText } from "./display/AnnotatedText";
import { EntityList } from "./display/EntityList";
import { Legend } from "./display/Legend";
import { TYPE_COLORS } from "./display/colors";
import { entityText } from "./display/spans";
import { SAMPLE_DOCS } from "./data/samples";
import { useAnnotation } from "./annotation/useAnnotation";
import { spanFromRange } from "./annotation/selection";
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

  // True right after a drag was turned into a fragment, so the click the
  // browser fires at the end of that drag isn't taken as a second pick.
  const justSelected = useRef(false);

  // Puts picked words to use: a new fragment for the entity being edited, or
  // the start (or next piece) of a new entity, with the type popup under it.
  const pickSpan = useCallback(
    (span: Span, anchor: DOMRect) => {
      if (addFragmentTo) {
        ann.addFragment(addFragmentTo, span);
        setAddFragmentTo(null);
        setPopupMode(null);
        setPopupPos(null);
        return;
      }
      ann.addPending(span);
      setPopupPos({ x: anchor.left, y: anchor.bottom });
      setPopupMode("create");
    },
    [ann, addFragmentTo],
  );

  // A drag over the text. Every word with a selected letter counts, so the
  // drag may start or end on a space or past the end of a line. Listening on
  // the whole page means letting go outside the text area still works.
  const handleMouseUp = useCallback(() => {
    const sel = window.getSelection();
    const container = textRef.current;
    if (!sel || sel.isCollapsed || sel.rangeCount === 0 || !container) return;
    const range = sel.getRangeAt(0);
    if (!range.intersectsNode(container)) return; // text selected somewhere else on the page
    const span = spanFromRange(container, range);
    if (!span) return;
    const rect = range.getBoundingClientRect();
    sel.removeAllRanges();
    justSelected.current = true;
    pickSpan(span, rect);
  }, [pickSpan]);

  useEffect(() => {
    document.addEventListener("mouseup", handleMouseUp);
    return () => document.removeEventListener("mouseup", handleMouseUp);
  }, [handleMouseUp]);

  // A single click on a word picks it, like dragging over it, when the word
  // isn't annotated yet or an entity is being built. Clicking an annotated
  // word otherwise opens that entity, as before.
  function handleWordClick(span: Span, ids: string[], word: HTMLElement) {
    if (justSelected.current) {
      justSelected.current = false;
      return;
    }
    const building = addFragmentTo !== null || ann.pending.length > 0;
    if (building || ids.length === 0) {
      if (popupMode === "edit") ann.startEditing(null);
      pickSpan(span, word.getBoundingClientRect());
      return;
    }
    handleEntityClick(ids);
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

      {addFragmentTo ? (
        <div className="status-bar">
          Click a word or drag over text to add a fragment to entity {addFragmentTo}.{" "}
          <button onClick={() => { setAddFragmentTo(null); setPopupMode(null); }}>Cancel</button>
        </div>
      ) : (
        ann.pending.length > 0 &&
        popupMode === null && (
          <div className="status-bar">
            Click a word or drag over text to add the next fragment.{" "}
            <button onClick={() => ann.cancelPending()}>Cancel</button>
          </div>
        )
      )}

      <div className="workspace">
        <section ref={textRef} onMouseDown={() => (justSelected.current = false)}>
          <AnnotatedText
            doc={doc}
            typeColors={TYPE_COLORS}
            highlighted={highlighted}
            pendingSpans={ann.pending}
            onEntityHover={setHovered}
            onEntityClick={(ids) => {
              if (justSelected.current) {
                justSelected.current = false;
                return;
              }
              handleEntityClick(ids);
            }}
            onWordClick={handleWordClick}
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