// Tarazu System A. Units are whole packs. Series ordered oldest to newest.
const sum=a=>a.reduce((x,y)=>x+y,0);
const valid=x=>Number.isSafeInteger(x)&&x>=0;
export function movement(days,n){
  if(![7,15,30].includes(n)) throw Error('window');
  const a=days.slice(-n), good=a.filter(d=>d&&valid(d.units));
  const observed=good.filter(d=>d.fullStock===true);
  return {days:n,recordedUnits:sum(good.map(d=>d.units)),missing:n-good.length,
    availableDays:observed.length,rate:observed.length?sum(observed.map(d=>d.units))/observed.length:null};
}
export function forecast(days,h,bundle=null){
  if(![7,15,30].includes(h)) throw Error('horizon');
  const b=movement(days,30),a=days.slice(-28);
  if(a.length<28||Array.from(a).some(d=>!d||!valid(d.units)||d.fullStock!==true)){
    return b.availableDays>=7?{units:b.rate*h,method:'limited-history',review:true}:
      {units:null,method:'insufficient',review:true};
  }
  const v=a.map(d=>d.units),w=v.slice(-7);
  const x=[sum(w)/7,sum(v)/28,sum(v.slice(-14,-7))/7,v[27],v.filter(z=>z>0).length,Math.max(...v)];
  // Default uses shop history only. SmartMart model bundles are explicit experiments.
  const m=bundle?.[h]?.method??'avg28';
  let units;
  if(m==='avg7') units=x[0]*h;
  else if(m==='avg28') units=x[1]*h;
  else if(m==='weekly') units=sum(Array.from({length:h},(_,i)=>w[i%7]));
  else if(m==='forest'){
    const trees=bundle[h].trees;
    units=sum(trees.map(t=>{
      let i=0;
      while(t[i].length>1){
        const [f,cut,left,right]=t[i];
        i=Math.fround(x[f])<=cut?left:right;
      }
      return t[i][0];
    }))/trees.length;
  } else throw Error('unsupported method');
  if(!Number.isFinite(units)||units<0) throw Error('forecast');
  return {units,method:m,review:true};
}
export function reorder(expected,usable,inbound,safety,pack){
  if(!Number.isFinite(expected)||expected<0||![usable,inbound,safety,pack].every(valid)||!pack) return null;
  return Math.ceil(Math.max(0,expected+safety-usable-inbound)/pack)*pack;
}
export function expiry(lots,daily){
  if(!Number.isFinite(daily)||daily<0) throw Error('daily rate');
  // days = confirmed remaining sellable days. Zero means hold now.
  const ordered=lots.map(l=>({...l})).sort((a,b)=>a.days-b.days);
  let allocated=0;
  return ordered.map(l=>{
    if(!valid(l.days)||!valid(l.qty)) throw Error('verify lot');
    const sell=Math.min(l.qty,Math.max(0,Math.floor(l.days*daily)-allocated));
    allocated+=sell;
    return {...l,projectedSold:sell,atRisk:l.qty-sell};
  });
}
