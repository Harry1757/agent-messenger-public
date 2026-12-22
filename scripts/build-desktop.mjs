import {build} from 'esbuild';
import {cpSync,mkdirSync} from 'node:fs';
import './build-files.mjs';
mkdirSync('desktop-dist',{recursive:true});
await build({entryPoints:['desktop/main.ts'],outfile:'desktop-dist/main.cjs',bundle:true,platform:'node',format:'cjs',target:'node22',external:['electron','node-notifier','electron-updater']});
await build({entryPoints:['daemon/main.ts'],outfile:'desktop-dist/daemon.mjs',bundle:true,platform:'node',format:'esm',target:'node22',packages:'external'});
for(const name of ['preload.cjs','messenger-preload.cjs','setup.html','setup.js'])cpSync(`desktop/${name}`,`desktop-dist/${name}`);
cpSync('build/icon.png','desktop-dist/icon.png');
