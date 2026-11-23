import { useState } from "react";
import type { AnnotatedDocument, Span } from "./types";
import { AnnotatedText } from "./display/AnnotatedText";
import { EntityList } from "./display/EntityList";
import { Legend } from "./display/Legend";
import { TYPE_COLORS } from "./display/colors";
import { entityText } from "./display/spans";
import { SAMPLE_DOCS } from "./data/samples";
import { FileControls } from "./io/FileControls";

export default function App() {
  // The samples plus any uploaded files. Kept in state so uploads (and later,
  // Person B's edits) can change it.
  const [docs, setDocs] = useState<AnnotatedDocument[]>(SAMPLE_DOCS);
  const [index, setIndex] = useState(0);
  const doc = docs[index];

  // Shared by the text and the entity list, so they stay in sync.
  const [hovered, setHovered] = useState<string[]>([]); // under the pointer right now
  const [selected, setSelected] = useState<string[]>([]); // last clicked (Person B's edit menu will use this)
  const [scrollTo, setScrollTo] = useState<{ id: string } | null>(null);
  const highlighted = hovered.length ? hovered : selected;

  // Preview of the in-progress outline. Once Person B's code exists, B's
  // state (the fragments selected so far) replaces this.
  const [previewPending, setPreviewPending] = useState(false);
  const pendingSpans: Span[] = previewPending && doc.entities.length ? [doc.entities[0].spans[0]] : [];

  function switchDocument(i: number) {
    setIndex(i);
    setHovered([]);
    setSelected([]);
  }

  // An uploaded file is added to the list and shown.
  function addDocument(newDoc: AnnotatedDocument) {
    setDocs([...docs, newDoc]);
    switchDocument(docs.length);
  }

  const selectedEntities = doc.entities.filter((e) => selected.includes(e.id));

  return (
    <main className="app">
      <header className="app-header">
        <h1>Discontinuous NER annotator</h1>
        <label>
          Document{" "}
          <select value={index} onChange={(e) => switchDocument(Number(e.target.value))}>
            {/* key is the index: the same file can be uploaded twice. */}
            {docs.map((d, i) => (
              <option key={i} value={i}>
                {d.id ?? `document ${i + 1}`}
              </option>
            ))}
          </select>
        </label>
        <FileControls doc={doc} onLoad={addDocument} />
      </header>
      <Legend typeColors={TYPE_COLORS} />

      <div className="workspace">
        <section>
          <AnnotatedText
            doc={doc}
            typeColors={TYPE_COLORS}
            highlighted={highlighted}
            pendingSpans={pendingSpans}
            onEntityHover={setHovered}
            onEntityClick={setSelected}
            scrollTo={scrollTo}
          />
        </section>
        <EntityList
          doc={doc}
          typeColors={TYPE_COLORS}
          highlighted={highlighted}
          onEntityHover={setHovered}
          onEntityClick={(ids) => {
            setSelected(ids);
            setScrollTo({ id: ids[0] });
          }}
        />
      </div>

      {/* Development panel: shows what the display reports, for testing and for Person B. */}
      <footer className="dev-panel">
        <span>
          <strong>Selected:</strong>{" "}
          {selectedEntities.length
            ? selectedEntities.map((e) => `${e.id} "${entityText(doc.text, e)}"`).join(", ")
            : "nothing (click an underline, a word, or an entry in the list)"}
        </span>
        <label>
          <input
            type="checkbox"
            checked={previewPending}
            onChange={(e) => setPreviewPending(e.target.checked)}
          />{" "}
          Preview in-progress outline
        </label>
      </footer>
    </main>
  );
}
