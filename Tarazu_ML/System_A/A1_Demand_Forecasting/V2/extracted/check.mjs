import fs from 'node:fs';
import {predict} from './forecast.mjs';
const load=f=>JSON.parse(fs.readFileSync(new URL(f,import.meta.url),'utf8'));
const b=load('bundle.json'),rows=load('fixtures.json');
for(const [key,u,p,c,d,y] of rows){
 const v=predict(b,key,u,p,c,d);
 if(!Number.isFinite(v)||Math.abs(v-y)>1e-5)throw Error(key+' '+d+' '+v+' vs '+y);
}
console.log('PASS',rows.length,'offline comparisons');