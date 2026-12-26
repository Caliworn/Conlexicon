import { h, type FunctionalComponent } from "vue";
import { fuzzyScore, type SearchQueryOptions } from "../lib/entry-search-model.mts";

// Offsets refer to the unmodified user text. A single grapheme can account for
// several search matches after normalization. Merge overlapping ranges before
// rendering so that the original spelling is preserved exactly once.
type Range = { start: number; end: number };
export type Highlight = string | { text: string; matches: Range[] };
export function highlight(text: string, query: string, options: SearchQueryOptions, fuzzy = false): Highlight {
  if (!text || !query) return text;
  const normalized = options.normalizeTextWithMap(text);
  const matches: Range[] = [];
  let index = normalized.text.indexOf(query);
  while (index >= 0) {
    const covered = normalized.map.slice(index, index + query.length);
    if (covered.length) {
      let start = text.length;
      let end = 0;
      for (const point of covered) {
        start = Math.min(start, point.start);
        end = Math.max(end, point.end);
      }
      const previous = matches.at(-1);
      if (previous && start <= previous.end) previous.end = Math.max(previous.end, end);
      else matches.push({ start, end });
    }
    index = normalized.text.indexOf(query, index + query.length);
  }
  if (!matches.length && fuzzy && fuzzyScore(text, query, options) > 0) {
    let cursor = 0;
    let offset = 0;
    for (const char of text) {
      if (options.normalizeText(char) === query[cursor]) {
        matches.push({ start: offset, end: offset + char.length });
        if (++cursor === query.length) break;
      }
      offset += char.length;
    }
  }
  return matches.length ? { text, matches } : text;
}

export const MarkedText: FunctionalComponent<{ value: Highlight }> = ({ value }) => {
  if (typeof value === "string") return value;
  const { text, matches } = value;
  let previous = 0;
  const result = [];
  for (const { start, end } of matches) {
    if (start > previous) result.push(text.slice(previous, start));
    result.push(h("mark", text.slice(start, end)));
    previous = end;
  }
  if (previous < text.length) result.push(text.slice(previous));
  return result;
};
MarkedText.props = ["value"];
