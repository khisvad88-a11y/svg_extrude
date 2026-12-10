import { build } from 'esbuild';
import { mkdir,readFile,writeFile } from 'node:fs/promises';
const result = await build({entryPoints:['app.js'],bundle:true,minify:true,legalComments:'inline',write:false});
const template = await readFile('template.html','utf8');
await mkdir('dist',{recursive:true});
await writeFile('dist/index.html',template.replace('/*APP*/',()=>result.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')));
