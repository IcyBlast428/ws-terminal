import type { IBuffer, IBufferLine, Terminal } from '@xterm/xterm';

export interface Match {
  row: number;
  col: number;
  width: number;
}

export const matchLimit = 1000;

// Convert a UTF-16 index on one physical row to an xterm cell. A wide character
// has a trailing zero-width cell, and a combining sequence shares a single cell.
function column(line: IBufferLine, offset: number, end: boolean) {
  for (let x = 0; x < line.length; x++) {
    const cell = line.getCell(x);
    if (!cell || !cell.getWidth()) continue;
    if (offset === 0) return x;
    offset -= cell.getChars().length || 1;
    if (offset < 0) return end ? x + cell.getWidth() : x;
  }
  return line.length;
}

// Visit each physical row once. In particular, do not walk back to the start
// of the same logical line for each row in a long, wrapped log entry.
export function scan(
  buffer: Pick<IBuffer, 'length' | 'getLine'>,
  cols: number,
  query: string,
  sensitive: boolean
) {
  const hits: Match[] = [];
  if (!query) return hits;
  const literal = new RegExp(query.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&'), sensitive ? 'gu' : 'giu');
  const parts: string[] = [];
  const starts: number[] = [];
  let length = 0;
  for (let row = 0; row < buffer.length; row++) {
    const line = buffer.getLine(row);
    if (!line) break;
    const next = buffer.getLine(row + 1);
    let part = line.translateToString(!next?.isWrapped);
    // The unused cell before a double-width character is padding, not a space.
    if (next?.isWrapped && next.getCell(0)?.getWidth() === 2) {
      const last = line.getCell(line.length - 1);
      if (last?.getWidth() === 1 && !last.getChars()) part = part.slice(0, -1);
    }
    starts.push(length);
    parts.push(part);
    length += part.length;
    if (next?.isWrapped) continue;
    const text = parts.length === 1 ? part : parts.join('');
    const first = row + 1 - parts.length;
    let index = 0;
    let match;
    while ((match = literal.exec(text))) {
      while (index + 1 < starts.length && starts[index + 1] <= match.index) index++;
      const from = first + index;
      const col = column(buffer.getLine(from)!, match.index - starts[index], false);
      while (index + 1 < starts.length && starts[index + 1] < literal.lastIndex) index++;
      const to = first + index;
      const end = column(buffer.getLine(to)!, literal.lastIndex - starts[index], true);
      hits.push({ row: from, col, width: (to - from) * cols + end - col });
      if (hits.length > matchLimit) return hits;
    }
    parts.length = starts.length = length = 0;
  }
  return hits;
}

export function decorate(term: Terminal, hit: Match, active: boolean, light: boolean) {
  const { baseY, cursorY } = term.buffer.active;
  const marker = term.registerMarker(hit.row - baseY - cursorY);
  if (!marker) return;
  const decoration = term.registerDecoration({
    marker,
    x: hit.col,
    width: Math.min(hit.width, term.cols - hit.col),
    backgroundColor: active ? (light ? '#9fe8cf' : '#1d6654') : light ? '#ffedbb' : '#574327',
    layer: active ? 'top' : 'bottom'
  });
  decoration?.onRender((el) => {
    el.classList.add('terminal-match');
    if (active) el.classList.add('terminal-match-active');
  });
  return marker;
}
