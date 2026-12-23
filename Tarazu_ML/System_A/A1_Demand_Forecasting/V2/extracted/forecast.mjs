export function predict(bundle,key,u,p,category,day){
 const s=bundle.models[key],h=s.h,annual=key.startsWith('annual_');
 const ok=a=>a.every(z=>Number.isFinite(z)&&z>=0);
 if(u.length<90||p.length!==28||!ok(u.slice(-90))||!ok(p)||p.includes(0)||!Number.isInteger(category)||!bundle.categories[category])return null;
 const sum=a=>a.reduce((a,b)=>a+b,0),mean=a=>sum(a)/a.length;
 const d=new Date(day+'T00:00:00Z'),month=d.getUTCMonth()+1;
 if(!Number.isFinite(+d))return null;
 const a=u.slice(-28),b=mean(a);
 const x=[7,14,28,60,90].map(n=>mean(u.slice(-n)));
 let we=0,hol=0;
 for(let j=0;j<h;j++){
   const t=new Date(+d+j*86400000);
   if([0,6].includes(t.getUTCDay()))we++;
   if(bundle.holidays.includes(t.toISOString().slice(0,10)))hol++;
 }
 x.push(Math.sqrt(mean(a.map(z=>(z-b)**2))),Math.max(...a),mean(p.slice(-7))/mean(p),category,month,Math.ceil(month/3),(d.getUTCDay()+6)%7,we,hol);
 if(annual){
   const last=new Date(+d);last.setUTCFullYear(d.getUTCFullYear()-1);
   if(last.getUTCMonth()!==d.getUTCMonth())last.setUTCDate(0);
   const start=u.length-(d-last)/86400000;
   if(start<0||!ok(u.slice(start,start+h)))return null;
   x.push(sum(u.slice(start,start+h)));
 }
 if(s.trees)return mean(s.trees.map(t=>{
   let i=0;
   while(t[i].length>1){
     const [f,cut,l,r]=t[i];i=Math.fround(x[f])<=cut?l:r;
   }
   return t[i][0];
 }));
 return ({avg7:x[0]*h,avg28:b*h,avg90:x[4]*h,annual:x[14],blend:.75*x[14]+.25*b*h})[s.name];
}