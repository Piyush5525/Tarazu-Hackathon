import fs from 'node:fs';
import assert from 'node:assert/strict';
import {lookup,gtin14} from './catalogue_lookup.mjs';
const b=JSON.parse(fs.readFileSync(new URL('india_catalogue.json',import.meta.url)));
const t=JSON.parse(fs.readFileSync(new URL('lookup_fixtures.json',import.meta.url)));
for(const [k,v] of t.known)assert.equal(lookup(b,k)?.gtin14,v);
assert.equal(lookup(b,t.unknown),null);
assert.equal(lookup(b,'123'),null);
assert.equal(gtin14('12345670','UPCE'),null);
const start=performance.now();
for(let i=0;i<b.rows.length;i++){
 const key=b.rows[i][0];
 assert.equal(gtin14(key),key);
 if(i)assert.ok(b.rows[i-1][0]<key);
 assert.equal(lookup(b,key).gtin14,key);
}
console.log('PASS',b.rows.length,'catalogue lookups; elapsed ms',Math.round(performance.now()-start));