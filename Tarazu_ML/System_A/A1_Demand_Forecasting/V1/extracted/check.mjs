import {forecast,movement,reorder,expiry} from './systemA.mjs';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const read=p=>JSON.parse(fs.readFileSync(new URL(p,import.meta.url),'utf8'));
const b=read('experiment.json'),v=read('parity.json');
let count=0;
for(const row of v.rows){
 const days=row.history.map(units=>({units,fullStock:true}));
 for(const h of [7,15,30]){
   for(const [bundle,goal] of [[b,row.selected[h]],[v.forest,row.forest[h]]]){
     assert.ok(Math.abs(forecast(days,h,bundle).units-goal)<1e-6);count++;
   }
 }
}
assert.equal(forecast([],7).units,null);
assert.equal(movement([{units:0,fullStock:false}],7).rate,null);
assert.equal(forecast(Array(28).fill({units:8,fullStock:true}),7).units,56);
assert.equal(reorder(56,20,10,8,6),36);
assert.equal(reorder(null,20,10,8,6),null);
assert.deepEqual(expiry([{qty:50,days:12},{qty:30,days:5}],4).map(l=>l.atRisk),[10,22]);
assert.equal(expiry([{qty:8,days:0}],4)[0].atRisk,8);
console.log('PASS',count,'forecast comparisons plus shop rule checks');
