// Helpers for the two ways offsets go wrong between tools.
//
// 1. JavaScript strings count UTF-16 code units; Python counts code points.
//    An emoji such as "😀" is 1 code point but 2 UTF-16 units, so every
//    offset after it is off by one per emoji.
// 2. Line endings: if a tool counted offsets in a copy of the text with
//    "\r\n" turned into "\n", offsets drift by one per line break.
//
// Our format uses UTF-16 offsets into the text exactly as it is in the file.

/** True if `offset` falls between the two halves of one character (e.g. inside an emoji). */
export function splitsSurrogatePair(text: string, offset: number): boolean {
  if (offset <= 0 || offset >= text.length) return false;
  const before = text.charCodeAt(offset - 1);
  const after = text.charCodeAt(offset);
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
}

/**
 * Lookup table from code point offsets (Python) to UTF-16 offsets (JavaScript).
 * table[i] is the UTF-16 offset of code point i; the last entry is text.length.
 * Example: for "😀 a", table = [0, 2, 3, 4], so Python's offset 2 ("a") is 3 here.
 */
export function codePointToUtf16Table(text: string): number[] {
  const table: number[] = [];
  let offset = 0;
  for (const ch of text) {
    // `for...of` walks code points, so ch.length is 2 for an emoji, else 1.
    table.push(offset);
    offset += ch.length;
  }
  table.push(offset);
  return table;
}

/**
 * Lookup table from offsets counted with "\r\n" written as "\n" to offsets in
 * the real text. table[i] is where character i of the "\n" version sits here.
 */
export function lfToCrlfTable(text: string): number[] {
  const table: number[] = [];
  for (let i = 0; i < text.length; i++) {
    table.push(i);
    if (text[i] === "\r" && text[i + 1] === "\n") i++; // the pair counts as one character
  }
  table.push(text.length);
  return table;
}
