import { useEffect, useRef, type CSSProperties } from "react";
import type { Entity } from "../types";
import { CADEC_TYPES } from "../types";
import { entityText } from "../display/spans";
import { FALLBACK_COLOR } from "../display/colors";
import "./Popup.css";

interface CreateProps {
  mode: "create";
  position: { x: number; y: number };
  fragmentCount: number;
  typeColors: Record<string, string>;
  onPickType: (type: string) => void;
  onAddAnother: () => void;
  onCancel: () => void;
}

interface EditProps {
  mode: "edit";
  position: { x: number; y: number };
  entity: Entity;
  docText: string;
  typeColors: Record<string, string>;
  onChangeType: (type: string) => void;
  onAddFragment: () => void;
  onRemoveFragment: (index: number) => void;
  onDelete: () => void;
  onClose: () => void;
}

type Props = CreateProps | EditProps;

export function Popup(props: Props) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handler(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        if (props.mode === "create") props.onCancel();
        else props.onClose();
      }
    }
    const id = setTimeout(() => document.addEventListener("mousedown", handler), 0);
    return () => {
      clearTimeout(id);
      document.removeEventListener("mousedown", handler);
    };
  });

  const style: CSSProperties = {
    position: "fixed",
    left: Math.min(props.position.x, window.innerWidth - 240),
    top: Math.min(props.position.y + 8, window.innerHeight - 300),
    zIndex: 1000,
  };

  if (props.mode === "create") {
    return (
      <div ref={ref} className="popup" style={style}>
        <div className="popup-header">
          {props.fragmentCount > 0
            ? `${props.fragmentCount + 1} fragments selected`
            : "New entity"}
        </div>
        <div className="popup-types">
          {CADEC_TYPES.map((t) => (
            <button
              key={t}
              className="popup-type-btn"
              onClick={() => props.onPickType(t)}
            >
              <span
                className="popup-dot"
                style={{ background: props.typeColors[t] ?? FALLBACK_COLOR }}
              />
              {t}
            </button>
          ))}
        </div>
        <div className="popup-actions">
          <button className="popup-action" onClick={props.onAddAnother}>
            + Add another fragment
          </button>
          <button className="popup-action popup-cancel" onClick={props.onCancel}>
            Cancel
          </button>
        </div>
      </div>
    );
  }

  const { entity, docText } = props;
  return (
    <div ref={ref} className="popup" style={style}>
      <div className="popup-header">
        Edit {entity.id}: {entityText(docText, entity)}
      </div>
      <div className="popup-section-label">Change type</div>
      <div className="popup-types">
        {CADEC_TYPES.map((t) => (
          <button
            key={t}
            className={`popup-type-btn${t === entity.type ? " active" : ""}`}
            onClick={() => props.onChangeType(t)}
          >
            <span
              className="popup-dot"
              style={{ background: props.typeColors[t] ?? FALLBACK_COLOR }}
            />
            {t}
          </button>
        ))}
      </div>
      {entity.spans.length > 1 && (
        <>
          <div className="popup-section-label">Fragments</div>
          <div className="popup-fragments">
            {entity.spans.map((span, i) => (
              <div key={i} className="popup-fragment">
                <span className="popup-fragment-text">
                  "{docText.slice(span[0], span[1])}"
                </span>
                <button
                  className="popup-remove-btn"
                  onClick={() => props.onRemoveFragment(i)}
                  title="Remove fragment"
                >
                  x
                </button>
              </div>
            ))}
          </div>
        </>
      )}
      <div className="popup-actions">
        <button className="popup-action" onClick={props.onAddFragment}>
          + Add fragment
        </button>
        <button className="popup-action popup-danger" onClick={props.onDelete}>
          Delete entity
        </button>
        <button className="popup-action popup-cancel" onClick={props.onClose}>
          Done
        </button>
      </div>
    </div>
  );
}
