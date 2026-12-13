'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { diffLines } = require('diff');
const { parseDocument, serializeDocument, matchesWriteResult } = require('../public/assets/workbench-model');

test('unmodified editor content round trips byte-for-byte without diffing', () => {
  for (const source of ['', '\uFEFF', '\n', '\r\n', 'x', 'cat\r\ndog\n', '\uFEFF中文\r\n\r\n', 'x\ry\nz\r']) {
    const format = parseDocument(source);
    assert.equal(serializeDocument(format, format.text), source);
  }
});

test('mixed CSV keeps quoted line breaks, BOM and final separator after edits', () => {
  const csv = '\uFEFFid,notes\r\n1,"one\ntwo"\r\n2,done\r\n';
  const doc = parseDocument(csv);
  assert.equal(doc.text, 'id,notes\n1,"one\ntwo"\n2,done');
  assert.equal(serializeDocument(doc, doc.text.replace('one', 'ONE'), diffLines), csv.replace('one', 'ONE'));
  assert.equal(serializeDocument(doc, doc.text.replace('1,', '0,new\n1,'), diffLines), csv.replace('1,', '0,new\r\n1,'));
  assert.equal(serializeDocument(doc, doc.text.slice(9), diffLines), csv.replace('id,notes\r\n', ''));
  assert.throws(() => serializeDocument(doc, 'new', () => undefined), /混合换行符/);
});

test('ordinary edits preserve uniform line endings and final newline policy', () => {
  assert.equal(serializeDocument(parseDocument('\uFEFFa\r\nb\r\n'), 'c\nd'), '\uFEFFc\r\nd\r\n');
  assert.equal(serializeDocument(parseDocument('a\nb'), 'c\nd'), 'c\nd');
  assert.equal(serializeDocument(parseDocument('a\rb\r'), 'c\nd'), 'c\rd\r');
});

test('a successful status alone cannot confirm a file write', () => {
  const result = { path: '/doc', content: '中', size: 3, version: 'a'.repeat(64) };
  assert.ok(matchesWriteResult(result, '/doc', '中'));
  for (const change of [{ size: 1 }, { path: '/old' }, { content: '另' }, { content: undefined }, { version: '' }]) {
    assert.equal(matchesWriteResult({ ...result, ...change }, '/doc', '中'), false);
  }
});
