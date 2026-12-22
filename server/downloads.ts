import { lstat, access } from 'node:fs/promises';
import { constants, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Express } from 'express';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const daemon = 'agent-messenger.zip';
const artifacts = /^(?:agent-messenger-(?:[\w.+-]+-)?(?:win-x64\.exe|mac-arm64\.(?:dmg|zip))(?:\.blockmap)?|latest(?:-mac)?\.yml|version\.json)$/;

async function available(path: string) {
  try {
    const file = await lstat(path);
    if (!file.isFile() || !file.size) return false;
    await access(path, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

export function mountDownloads(app: Express, root = process.cwd()) {
  const downloads = resolve(root, 'web/downloads');
  const directories = [resolve(root, 'app-downloads'), join(downloads, 'apps')];

  // Use the same precedence for discovery and delivery, including old installations.
  async function find(names: string[]) {
    for (const dir of directories) {
      for (const name of names) {
        const path = join(dir, name);
        if (await available(path)) return { path, url: '/downloads/apps/' + name };
      }
    }
    return null;
  }

  async function installer(...targets: string[]) {
    const file = await find([version + '-', ''].flatMap(prefix =>
      targets.map(target => 'agent-messenger-' + prefix + target)));
    return file?.url ?? null;
  }

  app.use('/downloads', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.get('/downloads/available.json', async (_req, res) => {
    const [mac, windows, zip] = await Promise.all([
      installer('mac-arm64.zip', 'mac-arm64.dmg'), installer('win-x64.exe'), available(join(downloads, daemon)),
    ]);
    res.json({ mac, windows, daemon: zip ? '/downloads/' + daemon : null });
  });
  app.get('/downloads/' + daemon, async (_req, res) => {
    const path = join(downloads, daemon);
    if (!await available(path)) return res.sendStatus(404);
    res.download(path);
  });
  app.get('/downloads/apps/:name', async (req, res) => {
    const name = req.params.name;
    const file = artifacts.test(name) && await find([name]);
    if (!file) return res.sendStatus(404);
    if (/\.(exe|dmg|zip)$/.test(name)) res.attachment(name);
    res.sendFile(file.path);
  });
  app.use('/downloads/apps', (_req, res) => res.sendStatus(404));
}
