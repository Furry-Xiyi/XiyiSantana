// TODO: Bedrock EntityRideableComponent has no addRider(seatIndex), nor API
// returning each ridden player's actual seat index. These are LOGICAL roles,
// assigned in boarding order. Never infer a seat from world-space coordinates,
// never assume getRiders order is the physical slot order, never eject/re-add
// a player to try to correct a seat. The native engine owns physical position.
export function createNativeSeatRouter({system,fillerType,ride,playerType="minecraft:player",sameMount,mountedOn,preventTransition,seatOffsets=()=>undefined,unrequestedDoor=()=>undefined}){
 const slots=["door_front_l","door_front_r","door_rear_l","door_rear_r"];
 const requests=new Map(),firstSeen=new Map(),denied=new Set();
 const key="xiyi_santana:native_seat_rows";
 const t=()=>system.currentTick;
 const isPlayer=e=>e?.isValid===true&&e.typeId===playerType;
 const comp=car=>car.getComponent(ride);
 const enabled=car=>{try{return ["xiyi_santana:santana","xiyi_jetta:gli_2025"].includes(car?.typeId)&&comp(car)?.seatCount===4;}catch{return false;}};
 function raw(car){try{return comp(car)?.getRiders()??[];}catch{return undefined;}}
 function actual(car,p,rr=raw(car)){try{return isPlayer(p)&&sameMount(p,car)&&!!rr?.some(x=>x.id===p.id);}catch{return false;}}
 function memory(car){try{return JSON.parse(car.getDynamicProperty(key)??"{}");}catch{return {};}}
 function write(car,table){try{const value=JSON.stringify(table);if(car.getDynamicProperty(key)!==value)car.setDynamicProperty(key,value);}catch{}}
 function snapshot(car,rr=raw(car)){
  if(!rr)return;
  const row=new Array(4),m=memory(car);
  for(const p of rr)if(actual(car,p,rr)){
   const i=slots.indexOf(m[p.id]);
   if(i>=0&&!row[i])row[i]=p;
  }
  return row;
 }
 function role(car,p){
  if(!enabled(car)||!actual(car,p))return undefined;
  const row=snapshot(car);if(!row)return;
  const i=row.findIndex(q=>q?.id===p.id);return i<0?undefined:slots[i];
 }
 function intent(car,p){const r=requests.get(p.id);return r?.car.id===car.id&&r.until>=t()?r:undefined;}
 function reserve(car,p,door){
  if(!enabled(car)||!isPlayer(p)||!slots.includes(door))return false;
  const old=intent(car,p);
  if(old?.started)return true;
  requests.set(p.id,{car,p,door,until:t()+30});return true;
 }
 function cancelReservation(car,p){if(intent(car,p))requests.delete(p.id);}
 function pending(p){const r=requests.get(p.id);return !!r?.started&&r.until>=t();}
 function allowed(car){try{return !preventTransition(car);}catch{return false;}}
 function taken(car,door,except){
  const i=slots.indexOf(door);if(i<0)return true;
  const row=snapshot(car),p=row?.[i];if(p&&p.id!==except?.id)return true;
  return [...requests.values()].some(r=>r.car.id===car.id&&r.started&&r.role===door&&r.until>=t()&&r.p.id!==except?.id);
 }
 function nextDoor(car,p){
  return slots.find(d=>!taken(car,d,p));
 }
 function commit(car,p,d){
  if(!actual(car,p)||!slots.includes(d)||taken(car,d,p))return undefined;
  const row=snapshot(car);if(!row)return;
  const table={};
  for(let i=0;i<4;i++)if(row[i]?.id&&row[i].id!==p.id)table[row[i].id]=slots[i];
  table[p.id]=d;write(car,table);return d;
 }
 function finalize(car,r){
  if(!actual(car,r.p))return false;
  const d=role(car,r.p)??commit(car,r.p,r.role??nextDoor(car,r.p));
  if(!d)return false;
  requests.delete(r.p.id);firstSeen.delete(r.p.id);denied.delete(r.p.id);
  try{r.accept?.(d);}catch{}
  return true;
 }
 function board(car,p,door,accept){
  try{
   if(!enabled(car)||!isPlayer(p)||!slots.includes(door)||!allowed(car)){cancelReservation(car,p);return false;}
   const mounted=mountedOn(p);if(mounted&&mounted.id!==car.id)return false;
   const already=role(car,p);if(already){cancelReservation(car,p);accept?.(already);return true;}
   const r=intent(car,p);
   if(r?.started)return true;
   // The clicked door starts boarding only. First logical free slot wins,
   // even when the first player clicked a rear door. No physical guarantee.
   const d=nextDoor(car,p);if(!d)return false;
   const job={car,p,door,role:d,accept,started:true,until:t()+20};
   requests.set(p.id,job);
   if(actual(car,p))return finalize(car,job);
   if(!comp(car).addRider(p)){requests.delete(p.id);return false;}
   // Native membership can publish one tick later. Observe only, never retry.
   finalize(car,job);return true;
  }catch{cancelReservation(car,p);return false;}
 }
 function tick(car){
  if(!enabled(car))return;
  const rr=raw(car);if(!rr)return;
  const live=rr.filter(p=>actual(car,p,rr));
  for(const [id,r] of requests)if(r.car.id===car.id){
   if(r.started&&finalize(car,r))continue;
   if(r.until<t())requests.delete(id);
  }
  // Former invisible filler entities are no longer created. Clear only after
  // all real riders are gone, preserving all live native player links.
  if(!live.length){
   for(const e of rr)if(e.typeId===fillerType)try{e.remove();}catch{}
   for(const [id,q] of firstSeen)if(q.car===car.id){firstSeen.delete(id);denied.delete(id);}
   return;
  }
  for(const p of live){
   if(role(car,p)){firstSeen.delete(p.id);continue;}
   if(intent(car,p))continue;
   const old=firstSeen.get(p.id);
   if(old?.car!==car.id){firstSeen.set(p.id,{car:car.id,at:t()});continue;}
   if(t()-old.at<4||!allowed(car))continue;
   const d=nextDoor(car,p);if(!d)continue;
   // Unrequested native links (e.g. a client prediction) can be adopted
   // only if gameplay authorizes entry. The callback is an eligibility
   // check; never interpret its return as proof of actual physical seat.
   const ok=unrequestedDoor(car,p,slots.indexOf(d),slots);
   if(ok===undefined){
    // Invalid native mounts (locked/wrecked) are denied once, no re-mount.
    if(!denied.has(p.id)){denied.add(p.id);try{comp(car).ejectRider(p);}catch{}}
    continue;
   }
   commit(car,p,d);firstSeen.delete(p.id);denied.delete(p.id);
  }
  for(const [id,q] of firstSeen)if(q.car===car.id&&!live.some(p=>p.id===id)){firstSeen.delete(id);denied.delete(id);}
 }
 function forgetRole(car,p){
  const table=memory(car);delete table[p.id];write(car,table);
  cancelReservation(car,p);firstSeen.delete(p.id);denied.delete(p.id);
 }
 function release(car){
  for(const [id,r] of requests)if(r.car.id===car.id)requests.delete(id);
  for(const [id,q] of firstSeen)if(q.car===car.id){firstSeen.delete(id);denied.delete(id);}
 }
 const slotPos=(car,d)=>(seatOffsets(car)??[[.514,.264,.09125],[-.514,.264,.09125],[.493,.256,-1.14375],[-.493,.256,-1.14375]])[slots.indexOf(d)];
 return {enabled,role,slotPos,board,tick,snapshot,pending,release,forgetRole,slots,reserve,cancelReservation,taken,hasIntent:(car,p)=>!!intent(car,p)};
}
