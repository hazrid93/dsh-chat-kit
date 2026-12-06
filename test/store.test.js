// The store must work with any table name and without a database, so a new
// platform can try it before wiring Postgres.
import assert from 'node:assert/strict';
import test from 'node:test';
import { openMirror, recordMirrorEvent, finishMirror, getMirror, attachMirrorStore } from '../packages/core/src/mirror-store.js';

test('a mirror records reasoning, requests and responses in order', async () => {
  attachMirrorStore(null); // memory only
  const id = await openMirror({ chatId: 'c1', question: 'hello' });
  recordMirrorEvent(id, { type: 'reasoning', text: 'thinking about it' });
  recordMirrorEvent(id, { type: 'tool_start', tool: 'bash', callId: 'a', arguments: '{"command":"whoami"}' });
  recordMirrorEvent(id, { type: 'tool_result', callId: 'a', status: 'ok', result: 'ubuntu' });
  await finishMirror(id, { answer: 'done' });

  const m = await getMirror(id);
  assert.equal(m.done, true);
  assert.equal(m.answer, 'done');
  assert.deepEqual(m.events.map((e) => e.kind), ['reasoning', 'tool']);
  assert.equal(m.events[1].tool, 'bash');
  assert.match(m.events[1].request, /whoami/);
  assert.equal(m.events[1].response, 'ubuntu');
});

test('secrets in tool payloads are redacted before publish', async () => {
  attachMirrorStore(null);
  const id = await openMirror({ chatId: 'c2', question: 'q' });
  recordMirrorEvent(id, { type: 'tool_start', tool: 'bash', callId: 'b', arguments: 'export KEY=sk-live-abcdef1234567890' });
  recordMirrorEvent(id, { type: 'tool_result', callId: 'b', status: 'ok', result: 'mail me@x.com or +60123456789 at /home/u/secret.js' });
  await finishMirror(id, { answer: '' });
  const m = await getMirror(id);
  const blob = JSON.stringify(m);
  assert.ok(!blob.includes('sk-live-abcdef1234567890'), 'key leaked');
  assert.ok(!blob.includes('me@x.com'), 'email leaked');
  assert.ok(!blob.includes('60123456789'), 'phone leaked');
});

test('a finished mirror survives a missing database', async () => {
  attachMirrorStore(null);
  const id = await openMirror({ chatId: 'c3', question: 'q' });
  await finishMirror(id, { answer: 'kept' });
  const m = await getMirror(id);
  assert.equal(m?.answer, 'kept');
});

test('unknown and malformed ids resolve to null', async () => {
  attachMirrorStore(null);
  assert.equal(await getMirror('nope'), null);
  assert.equal(await getMirror(''), null);
});

test('SQL queries use request_mirrors by default matching sql/mirrors.sql', async () => {
  const seenSql = [];
  attachMirrorStore(async (sql) => {
    seenSql.push(sql);
    return { rows: [], rowCount: 1 };
  });
  try {
    const id = await openMirror({ chatId: 'c4', question: 'sql check' });
    await finishMirror(id, { answer: 'ok' });
    assert.ok(seenSql.some((s) => s.includes('INSERT INTO request_mirrors')));
    assert.ok(seenSql.some((s) => s.includes('UPDATE request_mirrors')));
    assert.ok(seenSql.every((s) => !s.includes('whatsapp_request_mirrors')));
  } finally {
    attachMirrorStore(null);
  }
});

test('advisor notes are accepted after finishMirror and Droid hint fields work', async () => {
  attachMirrorStore(null);
  const id = await openMirror({ chatId: 'c5', question: 'hints' });
  recordMirrorEvent(id, { type: 'tool_start', tool: 'Execute', callId: 'e1', args: { summary: 'list project files' } });
  recordMirrorEvent(id, { type: 'tool_result', callId: 'e1', status: 'ok', result: 'ok' });
  await finishMirror(id, { answer: 'done' });
  recordMirrorEvent(id, { type: 'advice', id: 'a1', severity: 'nit', text: 'add tests' });

  const m = await getMirror(id);
  assert.equal(m.events[0].hint, 'list project files');
  assert.equal(m.events[1].kind, 'advice');
  assert.equal(m.events[1].trace, 'add tests');
});

test('meta, usage, plan handoff, thinking alias, args fallback, and detail fallback work and round-trip via DB', async () => {
  const rowsById = new Map();
  attachMirrorStore(async (sql, params) => {
    if (sql.includes('INSERT INTO')) {
      rowsById.set(params[0], {
        id: params[0],
        chat_id: params[1],
        question: params[2],
        events: params.length > 3 ? JSON.parse(params[3]) : [],
        answer: '',
        done: false,
        error: false,
        started_at: new Date(),
        finished_at: null,
      });
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('UPDATE')) {
      const row = rowsById.get(params[0]);
      if (row) {
        row.events = JSON.parse(params[1]);
        row.answer = params[2];
        row.done = params[3];
        row.error = params[4];
        row.finished_at = params[5];
      }
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('SELECT')) {
      const row = rowsById.get(params[0]);
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    }
    return { rows: [], rowCount: 0 };
  });

  try {
    const id = await openMirror({
      chatId: 'c6',
      question: 'orchestrate',
      meta: { model: 'agy-harness-orchestrator-neon', provider: 'litellm' },
    });
    recordMirrorEvent(id, {
      type: 'meta',
      agyModel: 'gemini-pro-orchestrator-neon',
      executor: 'Gemini 4 Hydrogen (XHigh)',
      phase: 'planner',
    });
    recordMirrorEvent(id, { type: 'thinking', content: 'planning step', phase: 'planner' });
    recordMirrorEvent(id, {
      type: 'plan',
      callId: 'p1',
      hint: 'Planner → Gemini 4 Hydrogen (XHigh)',
      text: '1. Run command',
      durationMs: 1200,
    });
    recordMirrorEvent(id, {
      type: 'tool_start',
      tool: 'run_command',
      callId: 'r1',
      phase: 'executor',
      args: { CommandLine: 'echo ok', unused: undefined },
    });
    recordMirrorEvent(id, {
      type: 'tool_result',
      callId: 'r1',
      status: 'ok',
      detail: 'ok\n',
    });
    recordMirrorEvent(id, {
      type: 'usage',
      usage: { input_tokens: 1000, output_tokens: 200, thinking_tokens: 50, total_tokens: 1200 },
      numTurns: 1,
    });
    await finishMirror(id, { answer: 'all good' });

    const liveSnap = await getMirror(id);
    assert.equal(liveSnap.meta.agyModel, 'gemini-pro-orchestrator-neon');
    assert.equal(liveSnap.meta.executor, 'Gemini 4 Hydrogen (XHigh)');
    assert.equal(liveSnap.meta.usage.totalTokens, 1200);
    assert.deepEqual(liveSnap.events.map((e) => e.kind), ['reasoning', 'plan', 'tool']);
    assert.equal(liveSnap.events[2].tool, 'bash');
    assert.match(liveSnap.events[2].request, /echo ok/);
    assert.doesNotMatch(liveSnap.events[2].request, /unused/);
    assert.equal(liveSnap.events[2].response, 'ok\n');

    // Verify DB JSONB carries __meta__ and DB read restores meta cleanly without leaking __meta__ into events.
    const storedRow = rowsById.get(id);
    assert.ok(storedRow.events.some((e) => e.kind === '__meta__'));
    // Simulate reading from DB for a fresh mirror ID row copy.
    const dbOnlyId = 'abcdef1234567890abcdef12';
    rowsById.set(dbOnlyId, { ...storedRow, id: dbOnlyId });
    const dbSnap = await getMirror(dbOnlyId);
    assert.equal(dbSnap.meta.agyModel, 'gemini-pro-orchestrator-neon');
    assert.equal(dbSnap.meta.usage.totalTokens, 1200);
    assert.ok(dbSnap.events.every((e) => e.kind !== '__meta__'));
    assert.deepEqual(dbSnap.events.map((e) => e.kind), ['reasoning', 'plan', 'tool']);
  } finally {
    attachMirrorStore(null);
  }
});
