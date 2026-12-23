import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createThreadReader, mergeMessages } from '../web/threads.js';
import { createRealtime } from '../web/realtime.js';

test('live message arriving before history appears once and wins over the old copy', () => {
  const live = [{ id: 3 }, { id: 2, body: 'live' }];
  const merged = mergeMessages([{ id: 1 }, { id: 2, body: 'stale' }], live);
  assert.deepEqual(merged, [{ id: 1 }, { id: 2, body: 'live' }, { id: 3 }]);
  assert.equal(live[0].id, 3);
});
test('a stale history request cannot replace messages when revisiting the same room', async () => {
  const context = { current: { id: 'A' }, messages: [], token: 'session' };
  const waiting: any[] = [],
    applied: any[] = [];
  const reader = createThreadReader({
    read: () => context,
    apply: (rows: any[]) => applied.push(rows),
    api: () => new Promise((resolve, reject) => waiting.push({ resolve, reject })),
  });
  const old = reader.reload();
  context.current = { id: 'B' };
  const other = reader.reload();
  context.current = { id: 'A' };
  const latest = reader.reload();
  waiting[2].resolve([{ id: 5 }]);
  assert.equal(await latest, true);
  waiting[0].resolve([{ id: 1 }]);
  waiting[1].reject(new Error('old request'));
  assert.equal(await old, false);
  assert.equal(await other, false);
  assert.deepEqual(applied, [[{ id: 5 }]]);
});
test('logout invalidates pending reads even if the next account opens the same conversation', async () => {
  const context = { current: { id: 'A' }, messages: [], token: 'before' };
  let resolve: any;
  const reader = createThreadReader({
    read: () => context,
    apply: assert.fail,
    api: () =>
      new Promise((r) => {
        resolve = r;
      }),
  });
  const pending = reader.reload();
  context.token = 'after';
  resolve([{ id: 1 }]);
  assert.equal(await pending, false);
});
test('only the current stream can publish events and connection status', async () => {
  const streams: any[] = [],
    statuses: string[] = [],
    messages: number[] = [];
  let resume: any;
  const events = createRealtime({
    open: () => {
      const stream = {
        closed: false,
        close() {
          this.closed = true;
        },
      };
      streams.push(stream);
      return stream;
    },
    onSync: () =>
      new Promise((r) => {
        resume = r;
      }),
    onEvent: ({ id }: { id: number }) => messages.push(id),
    onStatus: (status: string) => statuses.push(status),
  });
  events.connect('first');
  const first = streams[0].onopen();
  events.connect('next');
  assert.equal(streams[0].closed, true);
  resume();
  await first;
  streams[0].onerror();
  await streams[0].onmessage({ data: '{"id":1}' });
  await streams[1].onmessage({ data: '{"id":2}' });
  assert.deepEqual(statuses, []);
  events.disconnect();
  assert.equal(streams[1].closed, true);
  await streams[1].onmessage({ data: '{"id":3}' });
  assert.deepEqual(messages, [2]);
});
