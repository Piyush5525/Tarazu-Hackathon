export function gtin14(raw,format=''){
 if(typeof raw!=='string'||format==='UPCE')return null;
 const s=raw.trim();
 if(!/^(?:[0-9]{8}|[0-9]{12}|[0-9]{13}|[0-9]{14})$/.test(s)||/^0+$/.test(s))return null;
 const sum=[...s.slice(0,-1)].reverse().reduce((a,c,i)=>a+Number(c)*(i%2===0?3:1),0);
 return (10-sum%10)%10===Number(s.at(-1))?s.padStart(14,'0'):null;
}
export function lookup(bundle,raw,format=''){
 const key=gtin14(raw,format);
 if(!key)return null;
 let lo=0,hi=bundle.rows.length;
 while(lo<hi){
 const mid=Math.floor((lo+hi)/2);
 if(bundle.rows[mid][0]<key)lo=mid+1;else hi=mid;
 }
 if(bundle.rows[lo]?.[0]!==key)return null;
 return Object.fromEntries(bundle.meta.fields.map((f,i)=>[f,bundle.rows[lo][i]]));
}