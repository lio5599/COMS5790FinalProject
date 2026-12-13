// Turning what the user clicked or dragged over into a span of the text.

import type { Span } from "../types.ts";

/**
 * The words a text selection touches, as one span from the first word's start
 * to the last word's end. A word counts if at least one of its letters is
 * selected, so a drag may start or end on a space, past the end of a line, or
 * partway through a word. (A Windows double-click selects the word plus the
 * space after it; the space doesn't count.)
 *
 * `container` holds the word elements, each with data-start and data-end.
 * Returns null if no word's letters are selected.
 */
export function spanFromRange(container: HTMLElement, range: Range): Span | null {
  let start = Infinity;
  let end = -Infinity;
  for (const word of container.querySelectorAll<HTMLElement>("[data-start][data-end]")) {
    if (!range.intersectsNode(word) || !selectsALetter(range, word)) continue;
    start = Math.min(start, Number(word.dataset.start));
    end = Math.max(end, Number(word.dataset.end));
  }
  return start < end ? [start, end] : null;
}

/** True if the range covers at least one non-space character of the element's text. */
function selectsALetter(range: Range, el: HTMLElement): boolean {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent ?? "";
    for (let i = 0; i < text.length; i++) {
      if (/\s/.test(text[i])) continue;
      // Character i lies between points i and i + 1; both must be inside the range.
      if (range.comparePoint(node, i) === 0 && range.comparePoint(node, i + 1) === 0) return true;
    }
  }
  return false;
}

/**
 * Sorts fragments and joins any that overlap, touch, or are separated only by
 * spaces. "feet" + "were" + "swollen" picked one by one becomes the single
 * fragment "feet were swollen", and picking a word twice adds it once. Real
 * gaps (other words in between) stay, so discontinuous entities are kept.
 */
export function mergeSpans(text: string, spans: Span[]): Span[] {
  const sorted = [...spans].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Span[] = [];
  for (const [s, e] of sorted) {
    const last = merged[merged.length - 1];
    if (last && (s <= last[1] || text.slice(last[1], s).trim() === "")) {
      last[1] = Math.max(last[1], e);
    } else {
      merged.push([s, e]);
    }
  }
  return merged;
}
