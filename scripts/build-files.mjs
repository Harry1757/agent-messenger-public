import {mkdirSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
if(process.platform==='darwin' || process.platform==='linux') {
  mkdirSync('desktop-dist/native',{recursive:true});
  execFileSync('clang',['-std=c11','-O2','-Wall','-Wextra','daemon/native/safe-files.c','-o','desktop-dist/native/safe-files'],{stdio:'inherit'});
}
