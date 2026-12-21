import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RUNS_KEY, createRunRecords } from './runRecords.mjs';

/** A stand-in for localStorage: string values by key. */
function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    raw: (k) => map.get(k),
  };
}

test('a record is kept under simplijutsu.runs and read back', () => {
  const storage = memoryStorage();
  const records = createRunRecords({ storage });
  records.put('take-a', { promptIds: ['p1'], chained: false, status: 'queued' });
  assert.equal(RUNS_KEY, 'simplijutsu.runs');
  assert.deepEqual(JSON.parse(storage.raw('simplijutsu.runs')), {
    'take-a': { promptIds: ['p1'], chained: false, status: 'queued' },
  });
  // A new page reads what the last one wrote.
  assert.deepEqual(createRunRecords({ storage }).get('take-a'), { promptIds: ['p1'], chained: false, status: 'queued' });
  assert.equal(records.get('take-b'), null);
});

test('put replaces a take\'s record and drop removes it, leaving the others', () => {
  const storage = memoryStorage();
  const records = createRunRecords({ storage });
  records.put('take-a', { promptIds: ['p1'], chained: true, status: 'running' });
  records.put('take-b', { promptIds: ['p2'], chained: false, status: 'queued' });
  records.put('take-a', { promptIds: ['p1', 'p3'], chained: true, status: 'done', resultHandle: 'output/simplijutsu/take-a/chained.mp4' });
  assert.equal(records.get('take-a').resultHandle, 'output/simplijutsu/take-a/chained.mp4');
  records.drop('take-a');
  assert.equal(records.get('take-a'), null);
  assert.equal(records.get('take-b').status, 'queued');
});

test('unreadable or unavailable storage reads as no records and never throws', () => {
  const broken = memoryStorage({ 'simplijutsu.runs': '{not json' });
  assert.equal(createRunRecords({ storage: broken }).get('take-a'), null);
  const refusing = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('full'); }, removeItem: () => {} };
  const records = createRunRecords({ storage: refusing });
  records.put('take-a', { promptIds: [], chained: false, status: 'queued' });
  assert.equal(records.get('take-a'), null);
  records.drop('take-a');
  const none = createRunRecords({ storage: null });
  none.put('take-a', { promptIds: [], chained: false, status: 'queued' });
  assert.equal(none.get('take-a'), null);
});
