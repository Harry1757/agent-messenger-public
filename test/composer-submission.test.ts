import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSubmission } from '../web/composer.js';
function fixture() {
  const calls: any[] = [],
    button = { disabled: false },
    input = { value: 'hello' };
  let release: () => void = () => {};
  const config = {
    button,
    input,
    read: () => ({ current: { id: 't' }, myName: 'me', privateOn: false }),
    routeKey: () => 'thread',
    currentRoute: () => ({ targets: [] }),
    showError: assert.fail,
    onRouteReset: () => {},
    sendMessage: (...args: any[]) => {
      calls.push(args);
      return new Promise<void>((r) => {
        release = r;
      });
    },
  };
  return { button, calls, config, release: () => release() };
}
test('repeated submit while request is pending sends only once, then unlocks', async () => {
  const f = fixture(),
    sender = createSubmission(f.config);
  const first = sender.submit();
  void sender.submit();
  void sender.submit();
  assert.equal(f.calls.length, 1);
  assert.equal(f.button.disabled, true);
  f.release();
  await first;
  assert.equal(f.button.disabled, false);
  const next = sender.submit();
  assert.equal(f.calls.length, 2);
  f.release();
  await next;
});
test('failed request unlocks the composer for retry', async () => {
  const f = fixture(),
    sender = createSubmission({
      ...f.config,
      sendMessage: async () => {
        throw Error('offline');
      },
    });
  await assert.rejects(sender.submit(), /offline/);
  assert.equal(f.button.disabled, false);
  assert.equal(sender.isSending(), false);
  assert.equal(f.config.input.value, 'hello');
});
test('private messages keep their owner and never reset public routing', async () => {
  const f = fixture();
  const sender = createSubmission({
    ...f.config,
    read: () => ({ ...f.config.read(), privateOn: true }),
    currentRoute: () => ({ targets: ['me'] }),
    onRouteReset: assert.fail,
  });
  const sent = sender.submit();
  assert.deepEqual(f.calls[0], ['@me hello', 'text', 'me', undefined, false]);
  f.release();
  await sent;
});
