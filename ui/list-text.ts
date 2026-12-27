const separator = /[,，、]/;
export type SavedText = { text: string; display: string };
export function savedItems(items: string[]): SavedText[] {
  return items.map(text => ({ text, display: text.replace(/[\r\n]/g, "") }));
}
type Segment = { start: number; end: number; text: string };

// An imported item can itself contain a comma. Keep complete items on both
// sides of the edit, and interpret separators only inside the changed span.
// Source completion needs offsets in the original input. Tags may also
// display a space after the comma, outside the tag itself.
export function listSegments(value: string, saved: SavedText[], kind: "sources" | "tags"): Segment[] {
  const parts: Segment[] = [];
  const suffix: Segment[] = [];
  let start = 0, end = value.length;
  for (const { text, display } of saved) {
    const next = start + display.length;
    if (!value.startsWith(display, start) || (next < end && !separator.test(value[next]))) break;
    parts.push({ start, end: next, text });
    start = next + 1;
    if (kind === "tags") while (value[start] === " ") start++;
    if (start > end) return parts;
  }
  for (let i = saved.length - 1; i >= parts.length && end >= start; i--) {
    const { text, display } = saved[i];
    const previous = end - display.length;
    if (previous < start || !value.endsWith(display, end)) break;
    let boundary = previous;
    if (kind === "tags") while (boundary > start && value[boundary - 1] === " ") boundary--;
    if (boundary > start && !separator.test(value[boundary - 1])) break;
    suffix.push({ start: previous, end, text });
    end = boundary - 1;
  }
  if (start <= end) {
    for (const item of value.slice(start, end).split(separator)) {
      parts.push({ start, end: start + item.length, text: item.trim() });
      start += item.length + 1;
    }
  }
  return parts.concat(suffix.reverse());
}
