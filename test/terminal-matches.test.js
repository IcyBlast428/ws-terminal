'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { matchLimit, scan } = require('./build/terminal-matches');

// Each entry is one physical cell. null trails a wide glyph, '' is an unused
// cell, and a combining sequence occupies the same cell as its base glyph.
function line(cells, isWrapped = false) {
  const text = Array.from(cells, (chars) => (chars === null ? '' : chars || ' ')).join('');
  return {
    isWrapped,
    length: cells.length,
    translateToString: (trimRight) => (trimRight ? text.trimEnd() : text),
    getCell(x) {
      if (x < 0 || x >= cells.length) return undefined;
      return {
        getChars: () => cells[x] || '',
        getWidth: () => (cells[x] === null ? 0 : cells[x + 1] === null ? 2 : 1)
      };
    }
  };
}

function buffer(...lines) {
  return { length: lines.length, getLine: (row) => lines[row] };
}

test('wide glyphs use cell columns and respect case sensitivity', () => {
  const output = buffer(line(['A', '北', null, '京', null, 'X']));
  assert.deepEqual(scan(output, 6, '北京', true), [{ row: 0, col: 1, width: 4 }]);
  assert.deepEqual(scan(output, 6, '京x', false), [{ row: 0, col: 3, width: 3 }]);
  assert.deepEqual(scan(output, 6, '京x', true), []);
});

test('soft wraps skip wide-glyph padding but preserve explicit spaces and hard breaks', () => {
  const wrapped = line(['北', null, '京', null], true);
  const padded = buffer(line(['a', 'b', 'c', '']), wrapped, line('tail'));
  const spaced = buffer(line('abc '), wrapped);
  assert.deepEqual(scan(padded, 4, 'c北', true), [{ row: 0, col: 2, width: 4 }]);
  assert.deepEqual(scan(padded, 4, '北京', true), [{ row: 1, col: 0, width: 4 }]);
  assert.deepEqual(scan(padded, 4, 'c 北', true), []);
  assert.deepEqual(scan(padded, 4, '京tail', true), []);
  assert.deepEqual(scan(spaced, 4, 'c北', true), []);
  assert.deepEqual(scan(spaced, 4, 'c 北', true), [{ row: 0, col: 2, width: 4 }]);
});

test('partial combining sequences highlight the entire cell and retain later column positions', () => {
  const output = buffer(line(['e\u0301', '😀', null, 'Z']));
  assert.deepEqual(scan(output, 4, 'e', true), [{ row: 0, col: 0, width: 1 }]);
  assert.deepEqual(scan(output, 4, '\u0301😀', true), [{ row: 0, col: 0, width: 3 }]);
  assert.deepEqual(scan(output, 4, 'Z', true), [{ row: 0, col: 3, width: 1 }]);
});

test('queries treat regex metacharacters, including quantifiers and braces, literally', () => {
  const literal = '{}.*+?^$()|[]\\';
  const text = 'aa a{2} ' + literal;
  const output = buffer(line(text));
  assert.deepEqual(scan(output, text.length, 'a{2}', true), [{ row: 0, col: 3, width: 4 }]);
  assert.deepEqual(scan(output, text.length, literal, false), [{ row: 0, col: 8, width: literal.length }]);
  assert.deepEqual(scan(output, text.length, '', true), []);
});

test('searching one 131072-character wrapped line takes linear buffer reads, including misses', () => {
  const cols = 32;
  const rows = 4096;
  const first = line('x'.repeat(cols));
  const continuation = line('x'.repeat(cols), true);
  const end = line(['北', null, '京', null, ...Array(cols - 4).fill('')], true);
  function search(query) {
    let reads = 0;
    const output = {
      length: rows + 1,
      getLine(row) {
        // Check work directly instead of comparing wall-clock times on different machines.
        assert.ok(++reads <= 3 * this.length, 'repeatedly scanned the same wrapped rows');
        if (row === 0) return first;
        if (row === rows) return end;
        return row < rows ? continuation : undefined;
      }
    };
    return scan(output, cols, query, true);
  }
  assert.deepEqual(search('xx北京'), [{ row: rows - 1, col: cols - 2, width: 6 }]);
  assert.deepEqual(search('xx东京'), []);
});

test('only one extra match is retained to distinguish truncation from an exact limit', () => {
  const hit = line('x');
  const search = (size) => scan(buffer(...Array(size).fill(hit)), 1, 'x', true);
  assert.equal(search(matchLimit).length, matchLimit);
  const truncated = search(matchLimit + 50);
  assert.equal(truncated.length, matchLimit + 1);
  assert.deepEqual(truncated.at(-1), { row: matchLimit, col: 0, width: 1 });
});
