import { useState, useCallback, useEffect } from "react";
import type { AnnotatedDocument, Entity, Span } from "../types";
import { mergeSpans } from "./selection";

export interface AnnotationState {
  doc: AnnotatedDocument;
  pending: Span[];
  editingId: string | null;
}

interface UndoStack {
  past: Entity[][];
  future: Entity[][];
}

function nextId(entities: Entity[]): string {
  const nums = entities.map((e) => parseInt(e.id.replace("T", ""), 10)).filter((n) => !isNaN(n));
  return `T${(nums.length ? Math.max(...nums) : 0) + 1}`;
}

export function snapToWords(container: HTMLElement, start: number, end: number): Span | null {
  const tokens = container.querySelectorAll<HTMLElement>("[data-start][data-end]");
  let snapStart = Infinity;
  let snapEnd = -Infinity;
  for (const tok of tokens) {
    const tStart = Number(tok.dataset.start);
    const tEnd = Number(tok.dataset.end);
    if (tStart < end && start < tEnd) {
      snapStart = Math.min(snapStart, tStart);
      snapEnd = Math.max(snapEnd, tEnd);
    }
  }
  if (snapStart === Infinity) return null;
  return [snapStart, snapEnd];
}

export function useAnnotation(initialDoc: AnnotatedDocument) {
  const [entities, setEntities] = useState(initialDoc.entities);
  const [pending, setPending] = useState<Span[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [undo, setUndo] = useState<UndoStack>({ past: [], future: [] });

  useEffect(() => {
    setEntities(initialDoc.entities);
    setPending([]);
    setEditingId(null);
    setUndo({ past: [], future: [] });
  }, [initialDoc]);

  const pushState = useCallback(
    (next: Entity[]) => {
      setUndo((u) => ({ past: [...u.past, entities], future: [] }));
      setEntities(next);
    },
    [entities],
  );

  const undoAction = useCallback(() => {
    setUndo((u) => {
      if (!u.past.length) return u;
      const prev = u.past[u.past.length - 1];
      setEntities(prev);
      return { past: u.past.slice(0, -1), future: [...u.future, entities] };
    });
    setPending([]);
    setEditingId(null);
  }, [entities]);

  const redoAction = useCallback(() => {
    setUndo((u) => {
      if (!u.future.length) return u;
      const next = u.future[u.future.length - 1];
      setEntities(next);
      return { past: [...u.past, entities], future: u.future.slice(0, -1) };
    });
    setPending([]);
    setEditingId(null);
  }, [entities]);

  useEffect(() => {
    function handler(e: KeyboardEvent) {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key === "z" && !e.shiftKey) {
        e.preventDefault();
        undoAction();
      } else if (mod && ((e.key === "z" && e.shiftKey) || e.key === "y")) {
        e.preventDefault();
        redoAction();
      }
    }
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [undoAction, redoAction]);

  // Picking a word twice adds it once, and neighbouring picks join up
  // ("feet" + "were" + "swollen" becomes "feet were swollen").
  const text = initialDoc.text;
  const addPending = useCallback(
    (span: Span) => {
      setPending((p) => mergeSpans(text, [...p, span]));
    },
    [text],
  );

  const cancelPending = useCallback(() => {
    setPending([]);
  }, []);

  const commitEntity = useCallback(
    (type: string) => {
      if (!pending.length) return;
      const id = nextId(entities);
      const newEntity: Entity = { id, type, spans: pending };
      pushState([...entities, newEntity]);
      setPending([]);
    },
    [entities, pending, pushState],
  );

  const deleteEntity = useCallback(
    (id: string) => {
      pushState(entities.filter((e) => e.id !== id));
      setEditingId(null);
    },
    [entities, pushState],
  );

  const changeType = useCallback(
    (id: string, type: string) => {
      pushState(entities.map((e) => (e.id === id ? { ...e, type } : e)));
    },
    [entities, pushState],
  );

  const addFragment = useCallback(
    (id: string, span: Span) => {
      pushState(
        entities.map((e) =>
          e.id === id ? { ...e, spans: mergeSpans(text, [...e.spans, span]) } : e,
        ),
      );
    },
    [entities, pushState, text],
  );

  const removeFragment = useCallback(
    (id: string, fragIndex: number) => {
      const entity = entities.find((e) => e.id === id);
      if (!entity) return;
      if (entity.spans.length <= 1) {
        deleteEntity(id);
        return;
      }
      pushState(
        entities.map((e) =>
          e.id === id ? { ...e, spans: e.spans.filter((_, i) => i !== fragIndex) } : e,
        ),
      );
    },
    [entities, pushState, deleteEntity],
  );

  const startEditing = useCallback((id: string | null) => {
    setEditingId(id);
    setPending([]);
  }, []);

  return {
    entities,
    pending,
    editingId,
    canUndo: undo.past.length > 0,
    canRedo: undo.future.length > 0,
    addPending,
    cancelPending,
    commitEntity,
    deleteEntity,
    changeType,
    addFragment,
    removeFragment,
    startEditing,
    undoAction,
    redoAction,
  };
}
