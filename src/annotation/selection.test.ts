// spanFromRange needs a real page (it reads the browser's selection), so it
// was tested in a browser; mergeSpans is plain logic and is tested here.

import { describe, expect, it } from "vitest";
import { mergeSpans } from "./selection.ts";
import type { Span } from "../types.ts";

//            0         1         2         3
//            0123456789012345678901234567890123456
const TEXT = "my ankles and feet were swollen today";
const at = (word: string): Span => {
  const i = TEXT.indexOf(word);
  return [i, i + word.length];
};

describe("mergeSpans", () => {
  it("joins words picked one by one into a single fragment", () => {
    expect(mergeSpans(TEXT, [at("feet"), at("were"), at("swollen")])).toEqual([[14, 31]]);
  });

  it("keeps real gaps, so a discontinuous entity stays discontinuous", () => {
    expect(mergeSpans(TEXT, [at("swollen"), at("ankles")])).toEqual([at("ankles"), at("swollen")]);
  });

  it("adds a word picked twice only once", () => {
    expect(mergeSpans(TEXT, [at("ankles"), at("ankles")])).toEqual([at("ankles")]);
  });

  it("joins overlapping and touching picks", () => {
    expect(mergeSpans(TEXT, [[3, 9], [5, 13]])).toEqual([[3, 13]]);
    expect(mergeSpans(TEXT, [[3, 6], [6, 9]])).toEqual([[3, 9]]);
  });

  it("joins across line breaks too, when nothing but whitespace is between", () => {
    const text = "muscle\n\npain";
    expect(mergeSpans(text, [[0, 6], [8, 12]])).toEqual([[0, 12]]);
  });

  it("leaves an empty list empty and doesn't change its input", () => {
    expect(mergeSpans(TEXT, [])).toEqual([]);
    const input: Span[] = [at("were"), at("feet")];
    mergeSpans(TEXT, input);
    expect(input).toEqual([at("were"), at("feet")]);
  });
});
