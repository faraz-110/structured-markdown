// Run: npx tsx --test src/parse.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMarkdownStructure, extractUIBlocks, stripNonDisplayBlocks } from './parse';

const doc = `# Plan

Quick intro.

## Overview
Summary text.

### Goals
- ship

### Risks
- time

---

## Code
\`\`\`md
## not a heading
\`\`\`
`;

test('splits title, intro, sections and subsections', () => {
  const s = parseMarkdownStructure(doc);
  assert.equal(s.title, 'Plan');
  assert.equal(s.intro, 'Quick intro.');
  assert.deepEqual(s.sections.map((x) => x.title), ['Overview', 'Code']);
  assert.equal(s.sections[0].content, 'Summary text.');
  assert.deepEqual(s.sections[0].subsections.map((x) => x.title), ['Goals', 'Risks']);
  assert.equal(s.sections[0].subsections[1].content, '- time'); // hr dropped
});

test('headings inside code fences stay as content', () => {
  const s = parseMarkdownStructure(doc);
  assert.match(s.sections[1].content, /## not a heading/);
});

test('ignores a half-typed heading while streaming', () => {
  const s = parseMarkdownStructure('## One\nbody\n## Tw', true);
  assert.equal(s.sections.length, 1);
  assert.equal(s.sections[0].isStreaming, true);
});

test('extracts ui blocks and strips them from text', () => {
  const md = 'Pick one:\n```ui:choice\nid: color\nlabel: Color\noptions:\n  - id: red\n    label: Red\n  - id: blue\n    label: Blue\n```\n';
  const [block] = extractUIBlocks(md);
  assert.equal(block.type, 'choice');
  assert.deepEqual(block.options, [{ id: 'red', label: 'Red' }, { id: 'blue', label: 'Blue' }]);
  assert.equal(stripNonDisplayBlocks(md).text, 'Pick one:');
});

test('flags a ui block that is still streaming', () => {
  const r = stripNonDisplayBlocks('Hi\n:::thinking\nhmm:::\n```ui:choice\nid: x', true);
  assert.deepEqual(r, { text: 'Hi', pendingUIBlock: true });
});
