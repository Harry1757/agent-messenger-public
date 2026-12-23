// Run with node --experimental-strip-types --experimental-sqlite test/conversation-browser.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { openDb } from '../server/db.ts';
import { buildApp } from '../server/routes.ts';

test('local sign-in, drafts, failed sends, and room changes', async (t) => {
  const db = openDb(':memory:');
  const server = buildApp(db).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
    db.close();
  });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  page.setDefaultTimeout(5500);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const base = 'http://127.0.0.1:' + server.address().port;
  const name = '예제사용자',
    password = randomUUID();
  await page.goto(base);
  const field = (id) => page.locator('#' + id);
  await field('signupName').fill(name);
  await field('signupPassword').fill(password);
  await page.locator('#signupForm button[type=submit]').click();
  await field('continueBtn').click();
  await field('statusText').filter({ hasText: '연결됨' }).waitFor();
  async function create(title) {
    await field('newThreadBtn').click();
    await field('newThreadTitle').fill(title);
    await page.locator('#newThreadForm button[type=submit]').click();
    await field('threadTitle').filter({ hasText: title }).waitFor();
    await page.locator('[data-route-mode=direct]').click();
  }
  await create('첫 대화');
  await create('두 번째 대화');
  const input = field('input'),
    send = field('send');
  const messages = '**/api/threads/*/messages';
  await page.route(messages, (r) =>
    r.request().method() === 'POST' ? r.fulfill({ status: 503, body: 'test offline' }) : r.continue(),
  );
  await input.fill('다시 보낼 문장');
  await send.click();
  await field('composerError').filter({ hasText: 'test offline' }).waitFor();
  assert.equal(await input.inputValue(), '다시 보낼 문장');
  await page.unroute(messages);
  let release,
    posts = 0;
  const waiting = new Promise((resolve) => {
    release = resolve;
  });
  await page.route(messages, async (r) => {
    if (r.request().method() === 'POST') {
      posts++;
      await waiting;
    }
    await r.continue();
  });
  const req = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/messages'));
  await send.click();
  await req;
  await input.fill('작성 중인 다음 문장');
  await input.press('Enter');
  release();
  await field('messages').getByText('다시 보낼 문장', { exact: true }).waitFor();
  await page.locator('#send:enabled').waitFor();
  assert.equal(posts, 1);
  assert.equal(await input.inputValue(), '작성 중인 다음 문장');
  await input.clear();
  await field('threads')
    .getByRole('button', { name: /첫 대화/ })
    .click();
  await field('threadTitle').filter({ hasText: '첫 대화' }).waitFor();
  assert.equal(await field('messages').getByText('다시 보낼 문장', { exact: true }).count(), 0);
  await page.locator('#accountSettings > summary').click();
  await field('logoutBtn').click();
  await field('tabLogin').click();
  await field('loginName').fill(name);
  await field('loginPassword').fill(password);
  await page.locator('#loginForm button[type=submit]').click();
  await field('threads')
    .getByRole('button', { name: /두 번째 대화/ })
    .click();
  await field('messages').getByText('다시 보낼 문장', { exact: true }).waitFor();
  assert.equal(await field('messages').getByText('다시 보낼 문장', { exact: true }).count(), 1);
  assert.deepEqual(errors, []);
});
