import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  checkDesignRefs,
  citations,
  designDocs,
  docId,
  headings,
  stepDocsFromPr,
} from './design-refs.mjs';

test('docId takes the leading numbers of a design file', () => {
  assert.equal(docId('13-Line-kit.md'), '13');
  assert.equal(docId('docs/21-Home-main-devices/21-01-Lights.md'), '21-01');
  assert.equal(docId('README.md'), null);
});

test('headings reads numbered headings and skips code fences', () => {
  const md = '# T\n## 7. Testing\n### 7.1 Cases\n```\n## 9. Not a heading\n```\n## Untitled\n';
  assert.deepEqual(headings(md), [
    { section: '7', title: 'Testing' },
    { section: '7.1', title: 'Cases' },
  ]);
});

test('citations finds [doc §section] in test titles', () => {
  const src = "it('[13 §7] a path is rejected'); it('[21-01 §3.2] x'); it('[no cite]');";
  assert.deepEqual(citations(src), [
    { doc: '13', section: '7' },
    { doc: '21-01', section: '3.2' },
  ]);
});

test('designDocs reads the Design line of a Task', () => {
  assert.deepEqual(designDocs('Parent: #12 · Design: 06 §2–§4, 13 §7\nScope: x'), ['06', '13']);
  assert.deepEqual(designDocs('Design: 12\n'), ['12']);
  assert.deepEqual(designDocs('no design here'), []);
});

const docs = new Map([
  [
    '13',
    [
      { section: '6', title: 'Consumers' },
      { section: '7', title: 'Testing' },
    ],
  ],
  [
    '12',
    [
      { section: '14', title: 'Testing' },
      { section: '14.2', title: 'Tier 2' },
    ],
  ],
]);

test('a cited section must exist', () => {
  assert.deepEqual(checkDesignRefs(docs, [{ doc: '13', section: '7' }], null), []);
  assert.equal(checkDesignRefs(docs, [{ doc: '13', section: '9' }], null).length, 1);
  assert.equal(checkDesignRefs(docs, [{ doc: '99', section: '1' }], null).length, 1);
});

test('every Testing section of a step doc is cited, a subsection counts', () => {
  assert.deepEqual(checkDesignRefs(docs, [{ doc: '12', section: '14.2' }], ['12']), []);
  assert.deepEqual(checkDesignRefs(docs, [], ['13']), ['13 §7 (Testing) is cited by no test']);
  assert.deepEqual(checkDesignRefs(docs, [], ['77']), ['step design document 77 does not exist']);
});

test('stepDocsFromPr gives null without a Task, and throws when the Task cannot be read', () => {
  const task = () => ({ body: 'Design: 13 §7' });
  const broken = () => {
    throw new Error('HTTP 502');
  };
  assert.deepEqual(stepDocsFromPr('Closes #5', 'o/r', task), ['13']);
  assert.equal(stepDocsFromPr('Refs #5', 'o/r', broken), null);
  assert.equal(stepDocsFromPr('Closes #5', undefined, broken), null);
  assert.throws(() => stepDocsFromPr('Closes #5', 'o/r', broken), /HTTP 502/);
});
