import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { mountDownloads } from '../server/downloads.ts';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const mac = 'agent-messenger-' + version + '-mac-arm64.dmg';
const win = 'agent-messenger-win-x64.exe';

async function fixture(t: import('node:test').TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'downloads-'));
  const current = join(root, 'app-downloads');
  const legacy = join(root, 'web/downloads/apps');
  const zip = join(root, 'web/downloads/agent-messenger.zip');
  const app = express();
  mountDownloads(app, root);
  app.use(express.static(join(root, 'web')));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => {
    server.closeAllConnections();
    server.close();
    rmSync(root, {recursive:true, force:true});
  });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const get = (url: string, init?: RequestInit) => fetch('http://127.0.0.1:' + address.port + url, init);
  const files = async () => {
    const response = await get('/downloads/available.json');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return response.json();
  };
  return { current, legacy, zip, get, files };
}

test('missing, empty and removed files are not offered, including the daemon ZIP', async t => {
  const { current, legacy, zip, files, get } = await fixture(t);
  const empty = { mac:null, windows:null, daemon:null };
  assert.deepEqual(await files(), empty);
  mkdirSync(current);
  mkdirSync(legacy, { recursive:true });
  writeFileSync(join(current, mac), '');
  mkdirSync(join(legacy, win));
  writeFileSync(zip, '');
  assert.deepEqual(await files(), empty);
  assert.equal((await get('/downloads/agent-messenger.zip')).status, 404);
  writeFileSync(zip, 'daemon');
  const result = await files();
  assert.deepEqual(result, { ...empty, daemon:'/downloads/agent-messenger.zip' });
  assert.equal(await (await get(result.daemon)).text(), 'daemon');
  rmSync(zip);
  assert.deepEqual(await files(), empty);
});

test('both roots support single-platform installs, aliases, and legacy fallback', async t => {
  const { current, legacy, files, get } = await fixture(t);
  mkdirSync(legacy, { recursive:true });
  writeFileSync(join(legacy, mac), 'legacy');
  const url = '/downloads/apps/' + mac;
  assert.deepEqual(await files(), { mac:url, windows:null, daemon:null });
  mkdirSync(current);
  writeFileSync(join(current, mac), 'current');
  writeFileSync(join(current, win), 'win');
  const both = await files();
  assert.equal(both.windows, '/downloads/apps/' + win);
  assert.equal(await (await get(both.windows)).text(), 'win');
  const head = await get(url, {method:'HEAD'});
  assert.equal(head.status, 200);
  assert.match(head.headers.get('content-disposition')!, /^attachment/);
  assert.equal(head.headers.get('cache-control'), 'no-store');
  assert.equal(await (await get(url)).text(), 'current');
  rmSync(join(current, mac));
  assert.equal(await (await get(url)).text(), 'legacy');
});

test('updater files and ranges work without publishing unrelated files', async t => {
  const { current, legacy, get } = await fixture(t);
  mkdirSync(current);
  mkdirSync(legacy, { recursive:true });
  for (const name of ['latest.yml', 'version.json', win + '.blockmap']) {
    writeFileSync(join(current, name), 'abcdef');
    const response = await get('/downloads/apps/' + name, {headers:{Range:'bytes=1-3'}});
    assert.equal(response.status, 206);
    assert.equal(await response.text(), 'bcd');
  }
  writeFileSync(join(current, 'private.txt'), 'private');
  writeFileSync(join(legacy, 'private.txt'), 'private');
  assert.equal((await get('/downloads/apps/private.txt')).status, 404);
});

test('public Mac ZIP is an attachment, honours directory priority and excludes arbitrary ZIPs',async t=>{
  const {current,legacy,get,files}=await fixture(t);
  const name=mac.replace(/dmg$/,'zip');
  mkdirSync(current);
  mkdirSync(legacy,{recursive:true});
  writeFileSync(join(legacy,name),'legacy');
  writeFileSync(join(current,mac),'local');
  assert.equal((await files()).mac,'/downloads/apps/'+mac);
  writeFileSync(join(current,name),'public');
  const result=await files();
  assert.equal(result.mac,'/downloads/apps/'+name);
  const response=await get(result.mac);
  assert.match(response.headers.get('content-disposition')!,/^attachment/);
  assert.equal(await response.text(),'public');
  writeFileSync(join(current,'personal.zip'),'excluded');
  assert.equal((await get('/downloads/apps/personal.zip')).status,404);
});
