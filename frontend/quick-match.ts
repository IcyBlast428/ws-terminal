import type { PickerItem } from './types.js';

export function indexItem(item: PickerItem) {
  // Command IDs also make the Chinese commands searchable in English.
  const alias = item.kind === 'command' && 'id' in item && typeof item.id === 'string' ? item.id : '';
  const fields = [item.label, item.detail || alias, item.shortcut || ''];
  return { item, fields, lower: fields.map((field) => field.toLowerCase()) };
}

export type IndexedItem = ReturnType<typeof indexItem>;
type Range = [number, number];

// Rank contiguous matches above subsequences. Collect offsets only when painting visible rows.
function match(text: string, word: string, hits?: Range[]) {
  const at = text.indexOf(word);
  if (at >= 0) {
    hits?.push([at, at + word.length]);
    if (text === word) return 1000;
    return at === 0 ? 750 : 600 - Math.min(at, 80);
  }
  let start = -1;
  let end = 0;
  const previous = hits?.length ?? 0;
  for (const char of word) {
    const pos = text.indexOf(char, end);
    if (pos < 0) {
      if (hits) hits.length = previous;
      return 0;
    }
    if (start === -1) start = pos;
    end = pos + char.length;
    hits?.push([pos, end]);
  }
  return 300 - Math.min(250, start + 4 * (end - start - word.length));
}

function score({ lower }: IndexedItem, query: string, words: string[]) {
  if (lower[0] === query) return Infinity;
  let total = 0;
  for (const word of words) {
    const name = match(lower[0], word);
    const best = Math.max(name && name + 150, match(lower[1], word), match(lower[2], word));
    if (!best) return 0;
    total += best;
  }
  return total;
}

export function findItems(items: IndexedItem[], value: string, kind?: PickerItem['kind']) {
  const query = value.trim().toLowerCase();
  const candidates = kind ? items.filter((row) => row.item.kind === kind) : items;
  if (!query) return { rows: candidates, words: [] };
  const words = [...new Set(query.split(/\s+/))];
  const rows = candidates
    .map((row) => ({ row, rank: score(row, query, words) }))
    .filter((result) => result.rank > 0)
    .sort((a, b) => b.rank - a.rank || a.row.item.label.length - b.row.item.label.length)
    .map(({ row }) => row);
  return { rows, words };
}

export function highlight(host: HTMLElement, text: string, words: string[]) {
  const hits: Range[] = [];
  const lower = text.toLowerCase();
  for (const word of words) match(lower, word, hits);
  hits.sort((a, b) => a[0] - b[0]);
  // Lowercasing can expand a character (e.g. İ). Map the offsets back to the original spelling.
  if (hits.length && lower.length !== text.length) {
    const offsets = [0];
    let end = 0;
    for (const char of text) {
      end += char.length;
      for (let i = 0; i < char.toLowerCase().length; i++) offsets.push(end);
    }
    for (const hit of hits) {
      hit[0] = offsets[hit[0]];
      hit[1] = offsets[hit[1]];
    }
  }
  let offset = 0;
  for (let i = 0; i < hits.length; i++) {
    const start = hits[i][0];
    let end = hits[i][1];
    while (i + 1 < hits.length && hits[i + 1][0] <= end) end = Math.max(end, hits[++i][1]);
    if (offset < start) host.append(text.slice(offset, start));
    const mark = document.createElement('mark');
    mark.textContent = text.slice(start, end);
    host.append(mark);
    offset = end;
  }
  if (offset < text.length) host.append(text.slice(offset));
  return hits.length > 0;
}
