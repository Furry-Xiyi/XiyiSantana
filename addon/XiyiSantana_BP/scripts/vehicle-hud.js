// All variable fields are letters, not numeric strings: JSON UI can coerce
// "00" / "000" to number zero when evaluating string subtraction. Letter-only
// sprite IDs avoid the missing-texture and blank-number failure on Preview.
export const VEHICLE_HUD_PREFIX="XYVJ";
const clamp=(v,min,max)=>Math.min(max,Math.max(min,Number.isFinite(v)?v:0));
const letter=n=>String.fromCharCode(97+n);
const digitLetters=(n,width)=>String(n).padStart(width,'0').split('').map(c=>letter(Number(c))).join('');
export function vehicleHudPayload(state,gear,maxSpeed=170,capacity=60){
 const speed=Math.round(clamp(Math.abs(state.motion??0),0,maxSpeed));
 const actual=Math.round(clamp(gear,-1,5));
 const selected=state.selector===-1?'b':actual>0?letter(actual+1):'a';
 const fuel=Math.round(clamp(state.fuel??capacity,0,capacity)*10);
 const gli=maxSpeed===203,scale=gli?210:170;
 const dial=Math.round(speed/scale*85),bar=Math.round(fuel/(capacity*10)*20);
 return VEHICLE_HUD_PREFIX+digitLetters(speed,3)+selected+digitLetters(fuel,3)+letter(Math.floor(dial/26))+letter(dial%26)+letter(bar)+(gli?"b":"a")+digitLetters(Math.round(clamp(state.durability??100,0,100)),3);
}
export function createVehicleHud(){
 const last=new Map();
 return {
  tick(player,state,gear,tick,maxSpeed=170){
   const data=vehicleHudPayload(state,gear,maxSpeed);
   const old=last.get(player.id);
   if(old&&((tick-old.tick)<4||(data===old.data&&tick-old.tick<20)))return;
   try{player.onScreenDisplay.setTitle(data,{fadeInDuration:0,stayDuration:60,fadeOutDuration:0});last.set(player.id,{data,tick});}catch{}
  },
  leave(player){if(!last.delete(player.id))return;try{player.onScreenDisplay.setTitle("XYVO",{fadeInDuration:0,stayDuration:1,fadeOutDuration:0});}catch{}},
  prune(online){for(const id of last.keys())if(!online.has(id))last.delete(id);}
 };
}
