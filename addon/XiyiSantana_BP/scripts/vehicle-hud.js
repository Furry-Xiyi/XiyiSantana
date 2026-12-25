// All variable fields are letters, not numeric strings: JSON UI can coerce
// "00" / "000" to number zero when evaluating string subtraction. Letter-only
// sprite IDs avoid the missing-texture and blank-number failure on Preview.
export const VEHICLE_HUD_PREFIX="XYVJ";
const clamp=(v,min,max)=>Math.min(max,Math.max(min,Number.isFinite(v)?v:0));
const letter=n=>String.fromCharCode(97+n);
const digitLetters=(n,width)=>String(n).padStart(width,'0').split('').map(c=>letter(Number(c))).join('');
export function vehicleHudPayload(state,gear,maxSpeed=170,capacity=60,touch=false){
 const speed=Math.round(clamp(Math.abs(state.motion??0),0,maxSpeed));
 const actual=Math.round(clamp(gear,-1,5));
 const selected=state.selector===-1?'b':actual>0?letter(actual+1):'a';
 const fuel=Math.round(clamp(state.fuel??capacity,0,capacity)*10);
 const gli=maxSpeed===203,scale=gli?210:170;
 const dial=Math.round(speed/scale*85),bar=Math.round(fuel/(capacity*10)*20);
 return VEHICLE_HUD_PREFIX+digitLetters(speed,3)+selected+digitLetters(fuel,3)+letter(Math.floor(dial/26))+letter(dial%26)+letter(bar)+(gli?"b":"a")+digitLetters(Math.round(clamp(state.durability??100,0,100)),3)+(touch?"t":"k");
}
export function createVehicleHud(){
 const last=new Map();
 const lastTouch=new Map(), clearing=new Map();
 return {
  tick(player,state,gear,tick,maxSpeed=170){
   clearing.delete(player.id);
   let touch=false;try{touch=player.inputInfo?.lastInputModeUsed==="Touch"||player.clientSystemInfo?.platformType==="Mobile";}catch{} if(touch)lastTouch.set(player.id,tick); else touch=tick-(lastTouch.get(player.id)??-Infinity)<=40;
   const data=vehicleHudPayload(state,gear,maxSpeed,60,touch);
   const old=last.get(player.id);
   if(old&&((tick-old.tick)<4||(data===old.data&&tick-old.tick<20)))return;
   try{player.onScreenDisplay.setTitle(data,{fadeInDuration:0,stayDuration:60,fadeOutDuration:0});last.set(player.id,{data,tick});}catch{}
  },
  leave(player,tick=0){
   lastTouch.delete(player.id);
   const prior=last.get(player.id);
   let q=clearing.get(player.id);
   if(prior){q={data:"XYVO"+prior.data.slice(4),start:tick,next:tick,remaining:3};clearing.set(player.id,q);last.delete(player.id);}
   if(!q||tick<q.next)return;
   try{
    player.onScreenDisplay.setTitle(q.data,{fadeInDuration:0,stayDuration:20,fadeOutDuration:0});
    if(--q.remaining===0)clearing.delete(player.id);else q.next=tick+(q.remaining===2?4:8);
   }catch{q.next=tick+1;if(tick-q.start>40)clearing.delete(player.id);}
  },
  prune(online){for(const id of last.keys())if(!online.has(id)){last.delete(id);lastTouch.delete(id);}for(const id of clearing.keys())if(!online.has(id))clearing.delete(id);}
 };
}
