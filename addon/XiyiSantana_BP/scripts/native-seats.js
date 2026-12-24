/** True seats in the car's 19..22 slots; keep old proxy types for collision/UI.
 * No public indexed addRider. To target a hole we preserve the matching prefix
 * and reinstall only the fixed four-seat suffix, verifying the returned list.
 */
export function createNativeSeatRouter({system, proxyIds, fillerType, ride, playerType="minecraft:player", sameMount, mountedOn, preventTransition, verifyPosition=()=>true,seatOffsets=()=>undefined}) {
 const slots=["door_front_l","door_front_r","door_rear_l","door_rear_r"];
 const defaultOffsets=[[.514,.264,.09125],[-.514,.264,.09125],[.493,.256,-1.14375],[-.493,.256,-1.14375]];
 const offsets=car=>seatOffsets(car)??defaultOffsets;
 const sessions=new Map(), suspended=new Map();
 const valid=e=>e?.isValid===true;
 const type=e=>e?.typeId;
 const isPlayer=e=>type(e)===playerType&&valid(e);
 const isFill=e=>type(e)===fillerType&&valid(e);
 const parts=car=>car.getComponent(ride);
 const enabled=car=>{try {return ["xiyi_santana:santana","xiyi_jetta:gli_2025"].includes(car?.typeId)&&parts(car)?.seatCount===4;}catch{return false;}};
 function snapshot(car){
  let all;try{all=parts(car)?.getRiders()??[];}catch{return undefined;}
  const tail=all;
  return tail.length<=4&&tail.every(e=>isPlayer(e)||isFill(e))?tail:undefined;
 }
 function remembered(car,player){try{const d=JSON.parse(car.getDynamicProperty("xiyi_santana:native_seat_rows")??"{}");const i=slots.indexOf(d[player.id]);return i>=0?i:undefined;}catch{return undefined;}}
 function save(car,tail){
  try{
   const table={};for(let i=0;i<tail.length;i++)if(isPlayer(tail[i]))table[tail[i].id]=slots[i];
   const s=JSON.stringify(table);
   if(car.getDynamicProperty("xiyi_santana:native_seat_rows")!==s)car.setDynamicProperty("xiyi_santana:native_seat_rows",s);
  }catch{}
 }
 function active(car){const j=sessions.get(car.id);return j&&system.currentTick-j.start<=40?j:undefined;}
 function pending(player){return (suspended.get(player.id)??-1)>=system.currentTick;}
 function role(car,player){
  if(!enabled(car)||!sameMount(player,car)||pending(player))return undefined;
  const tail=snapshot(car);if(!tail)return undefined;
  const at=tail.findIndex(e=>e.id===player.id&&isPlayer(e));
  if(at<0||at>=4)return undefined;
  const old=remembered(car,player);
  // A compressed list during native dismount is not allowed to promote
  // passengers silently. Wait for the stable suffix to be rebuilt.
  if(old!==at)return undefined;
  if(!verifyPosition(car,player,offsets(car)[at]))return undefined;
  return slots[at];
 }
 function slotPos(car,door){const i=slots.indexOf(door);return i>=0?offsets(car)[i]:undefined;}
 function allowed(car){try{return !preventTransition(car);}catch{return false;}}
 function spawn(car){
  const f=car.dimension.spawnEntity(fillerType,car.location);
  f.setDynamicProperty("xiyi_santana:owner",car.id);
  return f;
 }
 function clearJob(job,ok){
  sessions.delete(job.car.id);
  for(const p of job.desired)if(isPlayer(p))suspended.delete(p.id);
  if(job.rider){
   suspended.delete(job.rider.id);
   if(ok)try{job.accept?.();}catch{}
  }
 }
 function validatePlayer(car,p,requireNear=true){
  try{
   if(!isPlayer(p)||p.isSneaking||p.dimension.id!==car.dimension.id)return false;
   const old=mountedOn(p);
   if(old&&old.id!==car.id)return false;
   const a=p.location,b=car.location;
   return !requireNear||(Math.hypot(a.x-b.x,a.z-b.z)<=4.5&&Math.abs(a.y-b.y)<4.2);
  }catch{return false;}
 }
 function start(car,tail,desired,initiator,accept){
  // The engine places first-free sequentially, so only holes BEFORE a
  // selected passenger require fillers. Driver alone never needs one.
  let end=desired.length;while(end&&!isPlayer(desired[end-1]))end--;
  const first=desired.slice(0,end).findIndex((d,i)=>(d?.id??null)!==(tail[i]?.id??null)||!tail[i]);
  if(first<0){
   if(initiator&&verifyPosition(car,initiator,offsets(car)[desired.indexOf(initiator)])){save(car,tail);try{accept?.();}catch{}return true;}
   if(!initiator)save(car,tail);
   return false;
  }
  const t=system.currentTick,job={car,desired,first,stage:"trim",next:t,start:t,end,rider:initiator,accept};
  for(const p of desired.slice(first))if(isPlayer(p))suspended.set(p.id,t+42);
  sessions.set(car.id,job);return true;
 }
 function board(car,p,door,accept){
  try{
   if(!enabled(car)||active(car)||!allowed(car)||!validatePlayer(car,p))return false;
   const i=slots.indexOf(door),tail=snapshot(car);
   if(i<0||!tail||(isPlayer(tail[i])&&tail[i].id!==p.id))return false;
   const row=Array.from({length:4},(_,j)=>tail[j]?.id===p.id?undefined:tail[j]);
   // Do not trust a compacted row whose shifted player has a different
   // last confirmed slot while the user is trying to board.
   for(let j=0;j<row.length;j++)if(isPlayer(row[j])){
    const old=remembered(car,row[j]);if(old!==undefined&&old!==j)return false;
   }
   row[i]=p;return start(car,tail,row,p,accept);
  }catch{return false;}
 }
 function recoverShape(car,tail){
  const row=new Array(4);const players=tail.filter(isPlayer);
  if(!players.length)return Array.from({length:4},(_,i)=>isFill(tail[i])?tail[i]:undefined);
  for(const p of players){const old=remembered(car,p);if(old!==undefined&&!row[old])row[old]=p;}
  for(const p of players){if(row.includes(p))continue;const n=tail.indexOf(p);row[!row[n]?n:row.findIndex(x=>!x)]=p;}
  for(let i=0;i<4;i++)if(!row[i]&&isFill(tail[i]))row[i]=tail[i];
  return row;
 }
 function tick(car){
  if(!enabled(car))return;
  const t=system.currentTick,job=sessions.get(car.id);
  if(job&&t-job.start>40){
   try{if(job.rider&&remembered(car,job.rider)===undefined&&sameMount(job.rider,car))parts(car)?.ejectRider(job.rider);}catch{}
   clearJob(job,false);return;
  }
  const tail=snapshot(car);
  if(!tail||!allowed(car))return;
  if(!job){
   // Preserve occupied slots across natural dismount/compaction. Don't spawn
   // four unnecessary entities until an existing or requested rider needs them.
   if(!tail.length)return;
   if(!tail.some(isPlayer)){for(const f of tail)try{f.remove();}catch{}return;}
   const unrequested=tail.find(p=>isPlayer(p)&&remembered(car,p)===undefined);
   if(unrequested){try{parts(car)?.ejectRider(unrequested);}catch{}return;}
   const row=recoverShape(car,tail);
   if(!start(car,tail,row))save(car,tail);
   return;
  }
  if(t<job.next)return;
  const comp=parts(car);
  try{
   // Confirm the unchanged head. A caller or a client filling directly at
   // the same time must not eject an unrelated live player.
   if(job.stage==="trim"){
    job.trimmedIds=new Set(tail.slice(job.first).map(x=>x.id));
    if(tail.slice(job.first).some(x=>isPlayer(x)&&!job.desired.some(y=>y?.id===x.id))){clearJob(job,false);return;}
    for(let i=tail.length-1;i>=job.first;i--){
     const e=tail[i];comp.ejectRider(e);
     if(isFill(e)&&!job.desired.slice(0,job.first).includes(e))try{e.remove();}catch{}
    }
    job.stage="append";job.next=t+1;return;
   }
   // Update head from actual ordered links; append only when no later rider
   // remains, and do not put a filler on an unrelated occupied seat.
   for(let i=0;i<tail.length;i++) {
    const p=job.desired[i];
    if((isPlayer(p)&&tail[i].id===p.id)||(!isPlayer(p)&&isFill(tail[i])))continue;
    if(job.trimmedIds?.has(tail[i].id)&&i>=job.first){job.next=t+1;return;}
    clearJob(job,false);return;
   }
   if(tail.length>=job.end){
    // Engine list order alone is not guaranteed by the public API. Wait
    // for the actual player's physical seat before committing the door.
    if(tail.some((p,i)=>isPlayer(p)&&!verifyPosition(car,p,offsets(car)[i]))){job.next=t+1;return;}
    const ok=!job.rider||tail.some((p,i)=>p.id===job.rider.id&&p.id===job.desired[i]?.id);
    save(car,tail);clearJob(job,ok);return;
   }
   // Wait for the engine to publish each confirmed link before selecting the next hole.
   for(let i=tail.length;i<Math.min(tail.length+1,job.end);i++){
    let p=job.desired[i],f;
    if(!isPlayer(p)||!validatePlayer(car,p))p=f=spawn(car);
    else if(sameMount(p,car)){job.next=t+1;return;}
    let added=false;try{added=comp.addRider(p);}catch{}
    if(!added){if(f)f.remove();job.next=t+2;return;}
   }
   job.next=t+1;
  }catch{job.next=t+2;}
 }
 function forgetRole(car,p){try{const key="xiyi_santana:native_seat_rows",table=JSON.parse(car.getDynamicProperty(key)??"{}");if(Object.hasOwn(table,p.id)){delete table[p.id];car.setDynamicProperty(key,JSON.stringify(table));}}catch{}}
 function release(car){
  const job=sessions.get(car.id);if(job)clearJob(job,false);
 }
 return {enabled,role,slotPos,board,tick,snapshot,pending,release,forgetRole,slots};
}