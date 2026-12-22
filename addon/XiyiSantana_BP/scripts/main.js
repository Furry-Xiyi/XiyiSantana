import { captureBrittleDrive, observeBrittleDrive, breakBrittleContact } from "./fragile-impact.js";
import { rememberFragileTravel, settleFragileTravel } from "./fragile-contact.js";
import { system, world, InputPermissionCategory , ItemStack, CameraShakeType , BlockPermutation, PlayerPermissionLevel } from "@minecraft/server";
import { ActionFormData, uiManager } from "@minecraft/server-ui";
import { IDS, DOOR_IDS, SEAT_IDS, START_TICKS, IGNITION_SOUND_TICKS, EXHAUST_TIP, WHEEL_ANCHORS, HAZARD_TARGET, HEAD_TARGETS, FOLLOW_TARGETS } from "./pack-data.js";
import { CAR_TYPES, CAR_BADGES, isVehicle, profileFor, followerDef, seatAnchor } from "./vehicle-profiles.js";
const NS="xiyi_santana:", RIDE="minecraft:rideable";
const allDims=["overworld","nether","the_end"], cars=new Map(), sound=new Map(), click=new Map(), orphans=new Map();
const CLIP=NS+"engine", CRANK=NS+"ignition", SHIFTER=NS+"shifter", HAZARD=NS+"hazard_switch";
const SPRAY=NS+"santana_spray_gun";
const HEADLIGHT=NS+"headlight_switch", STALK=NS+"beam_stalk", IGNITION=NS+"ignition_switch", IGNITION_LOCK=NS+"ignition_lock";
const IGNITION_CENTER=[.5125,1.0775,.531875], IGNITION_LOCK_CENTER=[.375,1.006,.665];
const IGNITION_ESCROW=NS+"inserted_vehicle_key", IGNITION_STATE=NS+"ignition_state_v2";
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
function aim(e){
 const t=e.getRotation().y*Math.PI/180;
 return {forward:{x:-Math.sin(t),z:Math.cos(t)},right:{x:-Math.cos(t),z:-Math.sin(t)},profile:profileFor(e)};
}
function riddenEntity(e){
 try{return e?.getComponent("minecraft:riding")?.entityRidingOn;}catch{return undefined;}
}
const FOLLOW_BY_SOURCE=Object.fromEntries(Object.entries(FOLLOW_TARGETS).map(([id,def])=>[def.source,id]));
function sourceType(e){return FOLLOW_TARGETS[e?.typeId]?.source??e?.typeId;}
function getCar(e){
 if(isVehicle(e))return e;
 if(FOLLOW_TARGETS[e?.typeId])try{
  const owner=world.getEntity(e.getDynamicProperty(NS+"owner"));
  return owner?.isValid&&isVehicle(owner)&&owner.dimension.id===e.dimension.id?owner:undefined;
 }catch{return undefined;}
 if(e&&IDS.includes(e.typeId))try{
  const v=riddenEntity(e);
  return isVehicle(v)?v:undefined;
 }catch{}
}
const shadowProxyIds=new Set([...IDS,...Object.keys(FOLLOW_TARGETS)]);
const shadowRefresh=new WeakMap(), shadowWarnings=new Set();
function hideProxyShadow(p){
 if(!p?.isValid||!shadowProxyIds.has(p.typeId))return;
 const now=system.currentTick;
 if(now<(shadowRefresh.get(p)??0))return;
 shadowRefresh.set(p,now+1200);
 try{
  const status=p.getEffect("invisibility");
  if(!status||(status.duration>0&&status.duration<2400))
   p.addEffect("invisibility",120000,{showParticles:false});
 }catch(err){
  if(!shadowWarnings.has(p.typeId)){
   shadowWarnings.add(p.typeId);
   console.warn("[Santana proxy shadow] "+p.typeId+": "+err);
  }
 }
}
const HEALTH20_KEY=NS+"health20_migrated";
const FUEL_KEY=NS+"fuel_litres_v1", DURABILITY_KEY=NS+"durability_v1", FUEL_CAPACITY=60;
const lastVehicleHint=new Map();
const WRENCH=NS+"maintenance_wrench", WRECK_REPAIR_KEY=NS+"wreck_repair_progress";
function isWreck(s){return s.conditionLoaded===true&&s.durability<=0;}
function syncWreckVisual(car,s){
 const target=isWreck(s)?2:s.fuelDoorOpen?1:0;
 if(s.visualSkin===target&&(car.getComponent("minecraft:skin_id")?.value??0)===target)return true;
 try{
  car.triggerEvent(NS+(target===2?"wreck_visual":target===1?"fuel_flap_open":"fuel_flap_closed"));
  s.visualSkin=target;return true;
 }catch{return false;}
}
function setFuelDoor(car,s,on){
 on=Boolean(on);
 if(on&&isWreck(s))return false;
 const old=s.fuelDoorOpen;
 s.fuelDoorOpen=on;
 if(syncWreckVisual(car,s))return true;
 s.fuelDoorOpen=old;return false;
}
function ensureHealth20(car,s){
 try{
  const h=car.getComponent("minecraft:health");
  if(!s.conditionLoaded){
   const f=car.getDynamicProperty(FUEL_KEY), wear=car.getDynamicProperty(DURABILITY_KEY);
   s.fuel=typeof f==="number"&&Number.isFinite(f)?clamp(f,0,FUEL_CAPACITY):FUEL_CAPACITY;
   let initial=100;
   if(h&&h.currentValue>0&&h.currentValue<h.effectiveMax){
    const oldMax=car.getDynamicProperty(HEALTH20_KEY)!==true&&h.currentValue<=8?8:h.effectiveMax;
    initial=clamp(h.currentValue/oldMax*100,0,100);
   }
   s.durability=typeof wear==="number"&&Number.isFinite(wear)?clamp(wear,0,100):initial;
   car.setDynamicProperty(FUEL_KEY,s.fuel);
   car.setDynamicProperty(DURABILITY_KEY,s.durability);
   car.setDynamicProperty(HEALTH20_KEY,true);
   const progress=car.getDynamicProperty(WRECK_REPAIR_KEY);
   s.wreckRepair=s.durability<=0&&Number.isInteger(progress)?clamp(progress,0,2):0;
   s.conditionLoaded=true;
   setFuelDoor(car,s,false);
  }
  // Legacy damage is migrated once; native health thereafter stays at 20.
  if(h&&h.currentValue!==h.effectiveMax)h.setCurrentValue(h.effectiveMax);
 }catch{}
}
function fuelLitres(car,s){
 ensureHealth20(car,s);return s.fuel??0;
}
function saveFuel(car,s){
 try{car.setDynamicProperty(FUEL_KEY,s.fuel);s.fuelSavedAt=system.currentTick;}catch{}
}
function showFuelGauge(car,s){
 set(car,s,"fuel_ratio",Math.round(clamp((s.fuel??0)/FUEL_CAPACITY,0,1)*4096)/4096);
}
function addFuel(car,s,litres){
 const current=fuelLitres(car,s);
 if(!Number.isFinite(litres)||litres<=0||isWreck(s)||s.phase==="running"||s.phase==="starting")return 0;
 const amount=Math.min(FUEL_CAPACITY-current,litres);
 if(amount<=0)return 0;
 s.fuel=current+amount;saveFuel(car,s);showFuelGauge(car,s);return amount;
}
function vehicleDurability(car,s){ensureHealth20(car,s);return s.durability??0;}
function changeDurability(car,s,delta){
 const current=vehicleDurability(car,s);
 if(!Number.isFinite(delta))return 0;
 const next=clamp(current+delta,0,100);
 s.durability=next;
 try{car.setDynamicProperty(DURABILITY_KEY,next);}catch{}
 if((current>0&&next<=0)||(current<=0&&next>0)){
  s.wreckRepair=0;car.setDynamicProperty(WRECK_REPAIR_KEY,0);
  s.fuelDoorOpen=false;syncWreckVisual(car,s);
 }
 return next-current;
}
function fuelUsed(blocks,throttle,dt=1/20,starting=false){
 const distance=clamp(blocks,0,1.5)/1.3195;
 const demand=clamp(throttle,0,1);
 // Factory 60 L tank and ~6.9–10 L/100 km economy, plus idle/crank use.
 // Demand, actual travel and seconds, not client FPS or button frequency.
 return distance*(6.9+3.8*demand)/100000+(starting?1.5:.8+1.1*demand)*dt/3600;
}
function stopForCondition(car,s,rider,reason){
 if(s.phase==="off")return;
 abortIgnition(s);s.phase="off";s.beamFlashUntil=undefined;s.coasting=true;
 s.coastStarted=system.currentTick;s.parkedSince=undefined;
 car.triggerEvent(NS+"lock_drive");syncElectrical(car,s);saveFuel(car,s);
 saveIgnitionState(car,"off");actionHint(rider,reason);
}
function tickVehicleCondition(car,s,rider,displacement,throttle){
 ensureHealth20(car,s);
 syncWreckVisual(car,s);
 if(s.phase==="running"||s.phase==="starting"){
  s.fuel=Math.max(0,(s.fuel??0)-fuelUsed(displacement<1.5?displacement:0,throttle,1/20,s.phase==="starting"));
  if(system.currentTick-(s.fuelSavedAt??-999)>=10)saveFuel(car,s);
  if(s.fuel<=.000001){s.fuel=0;stopForCondition(car,s,rider,"fuel_empty");}
  else if(vehicleDurability(car,s)<=0)stopForCondition(car,s,rider,"durability_empty");
 }
 showFuelGauge(car,s);
 if(rider&&system.currentTick%30===0&&system.currentTick-(lastVehicleHint.get(rider.id)??-999)>45&&system.currentTick-(s.stepHudAt??-999)>30){
  try{rider.onScreenDisplay.setActionBar({translate:"xiyi_santana.vehicle_status",with:[(s.fuel??0).toFixed(2),(s.durability??0).toFixed(1)]});}catch{}
 }
}
function externalVehicleWear(car){
 if(!car?.isValid||!isVehicle(car))return;
 const rec=cars.get(car.id)??{e:car,s:{}};
 cars.set(car.id,rec);
 const s=rec.s,now=system.currentTick;
 if(now-(s.lastExternalWear??-999)<12)return;
 s.lastExternalWear=now;changeDurability(car,s,-2);
}
world.afterEvents.dataDrivenEntityTrigger.subscribe(ev=>{
 if(ev.eventId===NS+"external_vehicle_wear")externalVehicleWear(ev.entity);
});
world.afterEvents.entityHitEntity.subscribe(ev=>{
 const car=getCar(ev.hitEntity);
 if(car)externalVehicleWear(car);
});
function wrenchHeld(p){
 const inv=p.getComponent("minecraft:inventory")?.container,slot=p.selectedSlotIndex,item=inv?.getItem(slot);
 if(item?.typeId!==WRENCH)return;
 const durability=item.getComponent("minecraft:durability");
 if(!durability||durability.maxDurability!==60)return;
 return {inv,slot,item,damage:durability.damage,durability};
}
function wrenchSpend(held){
 if(held.damage>=60)return false;
 if(held.damage+1>=60)held.inv.setItem(held.slot,undefined);
 else {held.durability.damage=held.damage+1;held.inv.setItem(held.slot,held.item);}
 return true;
}
function tryRepairCar(p,car,s,snapshot){
 const held=wrenchHeld(p);
 if(!snapshot&&!held)return false;
 // Re-read the selected item after scheduling, so inventory changes between
 // before-event and execution cannot repair with an unequipped wrench.
 if(!held||!snapshot||held.slot!==snapshot.slot||held.damage!==snapshot.damage)return true;
 const v=car.getVelocity();
 if(s.phase!=="off"||Math.hypot(v.x,v.z)>.035||s.fuelDoorOpen||s.collisionSkid||s.collisionRebound||s.rollover){actionHint(p,"repair_stationary");return true;}
 if(lockedCar(car)){actionHint(p,"key_vehicle_locked");return true;}
 const current=vehicleDurability(car,s);
 if(current>=100){actionHint(p,"durability_full");return true;}
 const now=system.currentTick;
 if(now-(s.lastWrenchClick??-999)<6)return true;
 const nextProgress=current<=0?clamp(s.wreckRepair??0,0,2)+1:0;
 if(!wrenchSpend(held))return true;
 s.lastWrenchClick=now;
 if(current<=0){
  if(nextProgress===3){
   changeDurability(car,s,100);s.wreckRepair=0;car.setDynamicProperty(WRECK_REPAIR_KEY,0);
   actionHint(p,"wreck_repaired");
  }else{
   s.wreckRepair=nextProgress;car.setDynamicProperty(WRECK_REPAIR_KEY,nextProgress);
   lastVehicleHint.set(p.id,now);
   try{p.onScreenDisplay.setActionBar({translate:"xiyi_santana.wreck_repair_progress",with:[String(nextProgress),"3"]});}catch{}
  }
 }else{
  changeDurability(car,s,10);actionHint(p,"vehicle_repaired");
 }
 try{car.dimension.playSound("random.anvil_use",car.location,{volume:.25,pitch:1.35});}catch{}
 return true;
}
function ensure(car,s){
 if(!s.paintMigrationDone){if(car.getProperty(NS+"paint_style")===1)car.setProperty(NS+"paint_style",2);s.paintMigrationDone=true;}
 ensureHealth20(car,s);
 if(s.ready && system.currentTick%20!==0)return true;
 const rc=car.getComponent(RIDE),r=rc.getRiders(),parts=r.filter(x=>IDS.includes(x.typeId));
 // Append missing non-seat controls without moving any current occupant
 // or rebuilding the collision proxies in an existing world.
 const optional=[HAZARD,HEADLIGHT,STALK];
 const baseIds=IDS.filter(id=>!optional.includes(id));
 const have=new Set(parts.map(p=>p.typeId));
 for(const p of parts)hideProxyShadow(p);
 if(parts.length===have.size&&baseIds.every(id=>have.has(id))){
  for(const id of optional)if(!have.has(id)){
   let control;
   try{
    control=car.dimension.spawnEntity(id,car.location);
    control.setDynamicProperty(NS+"owner",car.id);
    if(!rc.addRider(control))throw Error("control seat not accepted");
    parts.push(control);
   }catch(err){
    try{control?.remove();}catch{}
    if(!s.hazardMountWarn){s.hazardMountWarn=true;console.warn("[Santana target] "+err);}
    return false;
   }
  }
 }
 if(IDS.every(id=>parts.some(x=>x.typeId===id))&&parts.length===IDS.length){
  if(!s.ready&&!s.followers)for(const p of parts)syncDoorTarget(car,p);
  return s.ready=true;
 }
 s.ready=false;
 if(r.some(x=>x.typeId==="minecraft:player")||parts.some(x=>x.getComponent(RIDE)?.getRiders().some(p=>p.typeId==="minecraft:player")))return false;
 for(const p of parts)p.remove();
 const spawned=[];
 try{
  for(const id of IDS){
   const p=car.dimension.spawnEntity(id,car.location);
   spawned.push(p);
   p.setDynamicProperty(NS+"owner",car.id);
   if(!rc.addRider(p))throw Error("collider seat not accepted: "+id);
   syncDoorTarget(car,p);
   hideProxyShadow(p);
  }
  s.parkedCollision=undefined;s.yawBox=undefined;
  return s.ready=true;
 }catch(e){
  for(const p of spawned)try{p.remove()}catch{}
  if(!s.logged){console.warn("[Santana collision] "+e);s.logged=true;}
  return false;
 }
}
function set(e,s,k,value){
 if(s[k]!==value){e.setProperty(NS+k,value);s[k]=value;}
}
function setBoxForYaw(e,s,parked){
 const y=e.getRotation().y, d=Math.abs(((y+45)%90+90)%90-45);
 const old=s.yawBox;
 const n=old!==undefined&&Math.abs(d-old*5)<3.25?old:Math.min(9,Math.round(d/5));
 if(old!==n){
  for(const p of e.getComponent(RIDE).getRiders())if(p.typeId.startsWith(NS+"support_"))p.triggerEvent(NS+"yaw_box_"+n);
  s.yawBox=n;
 }
 if(!parked&&s.rootYawBox!==n){e.triggerEvent(NS+"yaw_box_"+n);s.rootYawBox=n;}
}
function setParkedCollision(e,s,on){
 setBoxForYaw(e,s,on||s.parkShape===true);
 if(!on){
  if(s.parkedCollision!==false){
   for(const p of e.getComponent(RIDE).getRiders())if(p.typeId.startsWith(NS+"support_"))p.triggerEvent(NS+"moving_clearance");
   s.parkedCollision=false;
  }
  if(s.parkShape!==false){
   e.triggerEvent(NS+"driving_hull");
   s.rootYawBox=undefined;s.parkShape=false;
   setBoxForYaw(e,s,false);
  }
  return;
 }
 if(s.parkShape!==true){
  // The floor pin fits below every stepped collider, so native contact cannot
  // depenetrate the parked vehicle out of its own hood or trunk.
  e.triggerEvent(NS+"parking_pin");
  s.rootYawBox=undefined;s.parkShape=true;s.parkPinTick=system.currentTick;
  return;
 }
 if(s.parkedCollision===true||system.currentTick-s.parkPinTick<2)return;
 for(const p of e.getComponent(RIDE).getRiders())if(p.typeId.startsWith(NS+"support_"))p.triggerEvent(NS+"parked_collision");
 s.parkedCollision=true;
}
const vehicleEntityClasses=new Set(["minecraft:boat","minecraft:chest_boat","minecraft:minecart","minecraft:chest_minecart",
 "minecraft:hopper_minecart","minecraft:tnt_minecart","minecraft:armor_stand"]);
function nearbyBumperTargets(car){
 const targets=[];
 try{
  for(const e of car.dimension.getEntities({location:car.location,maxDistance:9})){
   if(e.id===car.id||!e.isValid||IDS.includes(e.typeId)||FOLLOW_TARGETS[e.typeId])continue;
   try{
    const rider=riddenEntity(e);
    if(rider&&(getCar(rider)?.id===car.id||isVehicle(rider)||SEAT_IDS[rider.typeId]))continue;
    const isCar=isVehicle(e),isPlayer=e.typeId==="minecraft:player",isKnown=vehicleEntityClasses.has(e.typeId)||/_(?:chest_)?boat$/.test(e.typeId);
    if(!isCar&&!isPlayer&&!isKnown&&!e.getComponent("minecraft:health"))continue;
    if(isPlayer&&String(e.getGameMode?.()).toLowerCase()==="spectator")continue;
    const at=e.location;
    if(isCar){targets.push({at:{x:at.x,y:at.y+.82,z:at.z},ey:.73,axis:aim(e),car:e});continue;}
    const b=e.getAABB?.();
    const c=b?.center, x=b?.extent;
    if(c&&x&&x.x>.02&&x.y>.02&&x.z>.02)targets.push({at:c,ey:x.y,ex:x.x,ez:x.z});
    else if(!b){const w=isPlayer?.30:isKnown?.72:.43,h=isKnown?.38:.88;
     targets.push({at:{x:at.x,y:at.y+h,z:at.z},ey:h,ex:w,ez:w});}
   }catch{}
  }
 }catch{}
 return targets;
}
function entityMotionRoom(origin,axis,sense,length,wants,targets){
 let room=wants;
 for(const b of targets){
  const dx=b.at.x-origin.x,dz=b.at.z-origin.z;
  if(b.at.y+b.ey<origin.y+.25||b.at.y-b.ey>origin.y+1.42)continue;
  const along=sense*(dx*axis.forward.x+dz*axis.forward.z);
  if(along<=0)continue; // Still allow backing away from an overlapping object.
  const lateral=Math.abs(dx*axis.right.x+dz*axis.right.z);
  const dot=(a,c)=>Math.abs(a.x*c.x+a.z*c.z);
  const extent=v=>b.axis?(b.axis.profile?.halfLength??2.93)*dot(v,b.axis.forward)+(b.axis.profile?.halfWidth??1.01)*dot(v,b.axis.right):Math.abs(v.x)*b.ex+Math.abs(v.z)*b.ez;
  if(lateral>(axis.profile?.halfWidth??1.01)+.01+extent(axis.right))continue;
  room=Math.min(room,Math.max(0,along-extent(axis.forward)-length-.10));
  if(room<.004)return 0;
 }
 return room;
}
const partialStep=/(?:slab|stairs|wall|fence|pane|door|gate|trapdoor|carpet|snow_layer)$/;
function isCubicTread(b){
 return !!b?.isSolid&&!roadMarker(b)&&!partialStep.test(b.typeId);
}
// Wall and step probes share a single local classification. A full solid
// block with a one-block rise and two clear cells above is terrain, not a wall.
// Do not require both tires to see the same edge: diagonal steps are valid.
const stepBase=o=>Math.floor(o.y+.08);
// Test actual solid collision, not just isAir. Paint, plants and light blocks
// can occupy a cell without obstructing the car. Fences/walls remain obstacles.
function clearStepCell(car,b){
 if(!b)return false;
 if(b.isAir||roadMarker(b))return true;
 if(b.isSolid||b.isLiquid||/(?:wall|fence|pane|door|gate|trapdoor|slab|stairs|snow_layer)$/.test(b.typeId))return false;
 try{
  const {x,y,z}=b.location;
  for(const [dx,dz] of [[.5,.5],[.18,.18],[.82,.82],[.18,.82],[.82,.18]]){
   const hit=car.dimension.getBlockFromRay({x:x+dx,y:y+.999,z:z+dz},{x:0,y:-1,z:0},{maxDistance:1,includeLiquidBlocks:false,includePassableBlocks:false});
   if(hit?.block?.location.y===y&&hit.block.location.x===x&&hit.block.location.z===z)return false;
  }
  return true;
 }catch{return false;}
}
function stepTopCell(car,b){
 if(!b||b.typeId===FUEL_PUMP||b.isAir||roadMarker(b)||b.isLiquid||/(?:wall|fence|pane|door|gate|trapdoor)$/.test(b.typeId))return false;
 if(isCubicTread(b))return true;
 // A custom block with a full-height collision top can report isSolid=false.
 try{
  const {x,y,z}=b.location;
  const hit=car.dimension.getBlockFromRay({x:x+.5,y:y+1.015,z:z+.5},{x:0,y:-1,z:0},{maxDistance:2,includeLiquidBlocks:false,includePassableBlocks:false});
  const fy=hit?.faceLocation?.y;
  return hit?.face==="Up"&&hit.block.location.y===y&&Number.isFinite(fy)&&(Math.abs(fy)<.001||Math.abs(fy-1)<.025);
 }catch{return false;}
}
function treadColumn(car,x,y,z){
 const d=car.dimension;
 try{return stepTopCell(car,d.getBlock({x,y,z}))&&
  clearStepCell(car,d.getBlock({x,y:y+1,z}))&&clearStepCell(car,d.getBlock({x,y:y+2,z}));}catch{return false;}
}
// A second immediately adjacent one-block riser may extend into the bumper's
// overhang while the leading tire is still climbing the first. It is not a
// two-high wall if and only if a real clear intermediate tread precedes it.
function nextStepColumn(car,x,z,base,dir){
 if(!treadColumn(car,x,base+1,z))return false;
 const d=car.dimension;
 for(const k of [.55,.85,1.15,1.45]){
  const px=Math.floor(x+.5-dir.x*k),pz=Math.floor(z+.5-dir.z*k);
  if(px===x&&pz===z)continue;
  if(Math.abs(px-x)>1||Math.abs(pz-z)>1)continue;
  if(treadColumn(car,px,base,pz))return true;
  // The first crossed column must be the intermediate tread. Never jump
  // a gap or treat a free-standing two-block wall as a staircase.
  return false;
 }
 return false;
}
function oneBlockTread(car,origin,b,dir){
 if(!b||b.typeId===FUEL_PUMP||b.isAir||roadMarker(b))return false;
 const {x,y,z}=b.location,base=stepBase(origin);
 if(y===base&&treadColumn(car,x,base,z))return true;
 return (y===base||y===base+1)&&nextStepColumn(car,x,z,base,dir);
}
// Continuous OBB/block-cell intersection in the movement direction.
// Shared by bumper walls and raised-car clearance, independent of wheel offsets.
function cellSweep(c,dir,right,extent,width,x,z,distance){
 const delta={x:x+.5-c.x,z:z+.5-c.z};
 const dot=(a,b)=>a.x*b.x+a.z*b.z;
 let lo=0,hi=distance;
 for(const a of [{x:1,z:0},{x:0,z:1},dir,right]){
  const w=Math.abs(dot(a,right))*width+Math.abs(dot(a,dir))*extent+.5*(Math.abs(a.x)+Math.abs(a.z));
  const p=dot(a,delta),v=dot(a,dir);
  if(Math.abs(v)<1e-6){if(Math.abs(p)>=w-.001)return;continue;}
  const t0=(p-w)/v,t1=(p+w)/v;
  lo=Math.max(lo,Math.min(t0,t1));hi=Math.min(hi,Math.max(t0,t1));
  if(lo>hi)return;
 }
 return lo;
}
function sweptCells(c,dir,right,extent,width,distance,visit){
 const ux=Math.abs(right.x)*width+Math.abs(dir.x)*extent;
 const uz=Math.abs(right.z)*width+Math.abs(dir.z)*extent;
 for(let x=Math.floor(c.x-ux+Math.min(0,dir.x*distance));x<=Math.floor(c.x+ux+Math.max(0,dir.x*distance));x++)
  for(let z=Math.floor(c.z-uz+Math.min(0,dir.z*distance));z<=Math.floor(c.z+uz+Math.max(0,dir.z*distance));z++){
   const lo=cellSweep(c,dir,right,extent,width,x,z,distance);
   if(lo!==undefined&&visit(x,z,lo)===false)return false;
  }
 return true;
}
function blockBumperRoom(car,origin,dir,right,length,distance){
 const depth=.96,extent=depth*.5,width=profileFor(car).halfWidth+.03,skin=.045;
 const c={x:origin.x+dir.x*(length-extent),z:origin.z+dir.z*(length-extent)};
 let limit=distance;
 const y0=Math.floor(origin.y+.70),y1=Math.floor(origin.y+1.15);
 sweptCells(c,dir,right,extent,width,distance+skin,(x,z,lo)=>{
  if(lo>limit+skin)return;
  for(let y=y0;y<=y1;y++)try{
   const b=car.dimension.getBlock({x,y,z});
   // Raycast below resolves the true shape of thin/partial obstacles.
   if(!b||!b.isSolid||roadMarker(b)||partialStep.test(b.typeId))continue;
   if(oneBlockTread(car,origin,b,dir))continue;
   limit=Math.min(limit,Math.max(0,lo-skin));
   if(limit<.004){limit=0;return false;}
  }catch{}
 });
 return limit;
}
function raisedFootprintClear(car,origin,dir,right,base,distance,leadAxle){
 try{
  const landing={x:origin.x+dir.x*distance,z:origin.z+dir.z*distance};
  return sweptCells(origin,dir,right,profileFor(car).halfLength,profileFor(car).halfWidth,distance,(x,z)=>{
   const reach=.5*(Math.abs(dir.x)+Math.abs(dir.z));
   const centerAlong=(x+.5-origin.x)*dir.x+(z+.5-origin.z)*dir.z;
   const along=centerAlong-reach;
   // Reversing away from a tree/wall: the old full raised swept hull
   // includes the obstacle at the *old* bumper, though it is behind the
   // car's motion and not in its actual destination. Only waive that
   // already-overlapping trailing overhang, never a new or cabin obstacle.
   const exiting=centerAlong+reach<-1.40&&
     cellSweep(origin,dir,right,profileFor(car).halfLength,profileFor(car).halfWidth,x,z,0)!==undefined&&
     cellSweep(landing,dir,right,profileFor(car).halfLength-.10,profileFor(car).halfWidth,x,z,0)===undefined;
   if(exiting)return;
   for(const y of [base+1,base+2]){
    const b=car.dimension.getBlock({x,y,z});
    if(clearStepCell(car,b))continue;
    // Only a verified next riser *beyond* the raised leading tire can be
    // under the overhang. A solid roof or wall around the cabin still stops it.
    if(y===base+1&&along>=leadAxle+distance-.08&&nextStepColumn(car,x,z,base,dir))continue;
    return false;
   }
  });
 }catch{return false;}
}
function bumperClearance(car,axis,speed,targets=[],sensor=false){
 if(Math.abs(speed)<.004)return speed;
 const sense=Math.sign(speed), distance=Math.abs(speed);
 // Authored bumper tips (front 2.93, rear 2.91 blocks from the root).
 // Keep the native driving hull inset for actual step-up physics.
 const stopInset=sensor?0:.10;
 const gap=.045,length=(sense>0?profileFor(car).front:profileFor(car).rear)-stopInset,inset=.96,startLong=length-inset;
 const origin=car.location, dir={x:axis.forward.x*sense,y:0,z:axis.forward.z*sense};
 const carHit=vehicleContact(origin,axis,sense,distance,targets,stopInset);
 let allowed=Math.min(carHit?.room??distance,entityMotionRoom(origin,axis,sense,length,distance,targets.filter(b=>!b.car)));
 if(allowed<.004)return 0;
 allowed=blockBumperRoom(car,origin,dir,axis.right,length,allowed);
 if(allowed<.004)return 0;
 const lanes=[[-1.04,.70],[-.52,.70],[0,.70],[.52,.70],[1.04,.70],[-1.00,1.15],[0,1.15],[1.00,1.15]];
 for(const [side,high] of lanes){
  const start={x:origin.x+dir.x*startLong+axis.right.x*side,y:origin.y+high,
               z:origin.z+dir.z*startLong+axis.right.z*side};
  try{
   let offset=0;
   // An ignorable low tread must not mask a real wall/pane behind it.
   // Advance beyond the tread's exact grid cell and continue the same ray.
   for(let i=0;i<8&&offset<=inset+allowed+gap;i++){
    const p={x:start.x+dir.x*offset,y:start.y,z:start.z+dir.z*offset};
    const hit=car.dimension.getBlockFromRay(p,dir,{maxDistance:Math.max(1,Math.ceil(inset+allowed+gap-offset)),includeLiquidBlocks:false,includePassableBlocks:false});
    if(!hit)break;
    const w=hit.block.location,f=hit.faceLocation;
    if(roadMarker(hit.block)||oneBlockTread(car,origin,hit.block,dir)){
     const exit=(v,d,k)=>Math.abs(d)<1e-7?Infinity:((k+(d>0?1:0))-v)/d;
     const next=Math.min(exit(start.x,dir.x,w.x),exit(start.z,dir.z,w.z))+.002;
     if(!Number.isFinite(next)||next<=offset)break;
     offset=next;continue;
    }
    // Preserve actual fractions for non-full blocks.
    const fx=hit.face==="East"&&Math.abs(f.x)<1e-6?1:f.x;
    const fz=hit.face==="South"&&Math.abs(f.z)<1e-6?1:f.z;
    const travel=(w.x+fx-start.x)*dir.x+(w.z+fz-start.z)*dir.z;
    if(Number.isFinite(travel))allowed=Math.max(0,Math.min(allowed,travel-inset-gap));
    break;
   }
  }catch{}
  if(allowed<.004)return 0;
 }
 return sense*allowed;
}
const wheelSupportKey=NS+"wheel_step_support_y";
function setWheelStepSupport(car,s,level){
 const enable=Number.isFinite(level);
 if(s.wheelSupportSet!==enable){
  try{car.triggerEvent(NS+(enable?"wheel_step_support_on":"wheel_step_support_off"));s.wheelSupportSet=enable;}catch{return;}
 }
 if(s.wheelSupportY!==level||!s.wheelSupportLoaded){
  s.wheelSupportY=level;
  try{car.setDynamicProperty(wheelSupportKey,enable?level:undefined);}catch{}
 }
 s.wheelSupportLoaded=true;
}
function updateWheelStepSupport(car,s,axis){
 const WHEEL_ANCHORS=profileFor(car).wheels;
 if(!s.wheelSupportLoaded){
  let stored;try{stored=car.getDynamicProperty(wheelSupportKey);}catch{}
  s.wheelSupportY=Number.isFinite(stored)?stored:undefined;
  s.wheelSupportLoaded=true;
 }
 const level=s.wheelSupportY;
 if(!Number.isFinite(level)){setWheelStepSupport(car,s,undefined);return;}
 const o=car.location;
 if(Math.abs(o.y-level)>.16){setWheelStepSupport(car,s,undefined);return;}
 const dim=car.dimension;
 const support=(f,side)=>{
  try{
   const x=Math.floor(o.x+axis.forward.x*f+axis.right.x*side);
   const z=Math.floor(o.z+axis.forward.z*f+axis.right.z*side);
   const b=dim.getBlock({x,y:level-1,z}), above=dim.getBlock({x,y:level,z});
   return isCubicTread(b)&&!!above&&(above.isAir||roadMarker(above));
  }catch{return false;}
 };
 const contacts=WHEEL_ANCHORS.map(w=>[w.right,w.right-.10,w.right+.10].some(side=>support(w.forward,side)));
 // At least one real tyre must still be over the accepted one-block top.
 // Never keep the car floating after leaving the road or driving off a ledge.
 if(!contacts.some(Boolean)||contacts.every(Boolean)&&support(0,0)){
  setWheelStepSupport(car,s,undefined);return;
 }
 setWheelStepSupport(car,s,level);
 try{
  const vy=car.getVelocity().y;
  if(Math.abs(vy)>.002)car.applyImpulse({x:0,y:-vy,z:0});
 }catch{}
}
function tryFullBlockClimb(car,s,axis,speed,targets=[]){
 const WHEEL_ANCHORS=profileFor(car).wheels;
 const tick=system.currentTick;
 const reject=(k)=>{s.stepTrace.reason=k;return false;};
 if(Math.abs(speed)<.035)return reject("low");
 if(Math.abs(car.getVelocity().y)>.19)return reject("vertical");
 if(tick-(s.lastStep??-99)<7)return reject("cooldown");
 const o=car.location,base=stepBase(o),lift=base+1.008-o.y,sense=Math.sign(speed);
 s.stepTrace.lift=lift;
 if(lift<.105||lift>1.09)return reject("height");
 const dir={x:axis.forward.x*sense,y:0,z:axis.forward.z*sense};
 const lagging=WHEEL_ANCHORS.filter(w=>w.forward*sense<0);
 const axle=lagging.reduce((v,w)=>v+w.forward*sense,0)/lagging.length;
 const dim=car.dimension, clear=b=>clearStepCell(car,b);
 const scan=(f,side,y)=>dim.getBlock({x:Math.floor(o.x+dir.x*f+axis.right.x*side),y,
                                     z:Math.floor(o.z+dir.z*f+axis.right.z*side)});
 try{
  // Ground is a support surface, not a requirement that two exact block cells
  // under the trailing axle both be solid and empty above on the same tick.
  // A tyre at an edge or over a fractional block can miss its centre cell.
  const wheelGround=(f,side)=>{
   const lower=scan(f,side,base-1),above=scan(f,side,base);
   if(lower?.isSolid&&!roadMarker(lower)&&clear(above))return true;
   const p={x:o.x+dir.x*f+axis.right.x*side,y:base+.64,z:o.z+dir.z*f+axis.right.z*side};
   try{
    const hit=dim.getBlockFromRay(p,{x:0,y:-1,z:0},{maxDistance:2,includeLiquidBlocks:false,includePassableBlocks:false});
    if(!hit?.block||hit.face!=="Up"||roadMarker(hit.block))return false;
    const fy=hit.faceLocation?.y;
    if(!Number.isFinite(fy))return false;
    const top=hit.block.location.y+(Math.abs(fy)<1e-6?1:fy);
    return top>=base-.51&&top<=base+.12;
   }catch{return false;}
  };
  // A grounded vehicle at lower road height is also valid. Otherwise require
  // at least one real rear contact, or verified floor at the centre of the hull.
  let supported=car.isOnGround===true&&Math.abs(o.y-base)<=.15;
  if(!supported){
   for(const f of [axle,axle+.28,axle-.22,0]){
    for(const side of f===0?[0,-.40,.40]:[-.80,.80,-.58,.58,0]){
     if(wheelGround(f,side)){supported=true;break;}
    }
    if(supported)break;
   }
  }
  if(!supported)return reject("trailing");
  // Use the complete leading bumper span to find a riser, independent
  // of the shorter collision sweep. A diagonal approach need not hit the centre first.
  const bumper=sense>0?profileFor(car).front:profileFor(car).rear;
  const fwd=(f,side)=>({x:o.x+dir.x*f+axis.right.x*side,y:base+1.18,z:o.z+dir.z*f+axis.right.z*side});
  const fullTop=(f,side)=>stepTopCell(car,scan(f,side,base));
  const findLip=(side,from,to)=>{
   let prev=from;
   if(to<from)return undefined;
   for(let i=0;i<=Math.ceil((to-from)/.10);i++){
    const f=Math.min(to,from+i*.10);
    if(fullTop(f,side)){
     if(f===from)return f;
     let lo=prev,hi=f;
     for(let i=0;i<3;i++){const mid=(hi+lo)*.5;if(fullTop(mid,side))hi=mid;else lo=mid;}
     return hi;
    }
    prev=f;
   }
   return undefined;
  };
  const lanes=[-1.03,-.82,0,.82,1.03];
  // A rasterised diagonal edge can reach one tyre a whole cell earlier than
  // the centre. Preserve the individual lip distances instead of a common threshold.
  const lips=lanes.map(side=>findLip(side,.54,bumper+1.10));
  const found=lips.filter(v=>v!==undefined);
  if(!found.length)return reject("edge");
  const edge=Math.min(...found);
  s.stepTrace.edge=edge;
  // Trigger on either leading tyre's actual contact patch, independently.
  // A diagonal corner or roadside step may never have a raised centre lane.
  const leading=WHEEL_ANCHORS.filter(w=>w.forward*sense>0);
  const leadAxle=Math.max(...leading.map(w=>Math.abs(w.forward)));
  const tireTop=(w,advance)=>{
   const f=Math.abs(w.forward)+advance;
   return [w.right,w.right-.10,w.right+.10].some(side=>
    [f,f-.075].some(q=>fullTop(q,side)&&clear(scan(q,side,base+1))&&clear(scan(q,side,base+2))));
  };
  const wheelReach=Math.min(.48,.24+Math.abs(speed)*.40);
  const near=leading.filter(w=>[w.right,w.right-.10,w.right+.10].some(side=>
   fullTop(leadAxle,side)||findLip(side,Math.max(.54,leadAxle-.38),leadAxle+wheelReach)!==undefined));
  if(!near.length)return reject("approach");
  let forward;
  // Preserve proven straight two-wheel climbs. For one-wheel climbs, the
  // smallest verified nudge is enough; no centre or opposite tyre condition.
  const middle=lips[2];
  if(near.length===2&&middle!==undefined&&middle<=2.15&&edge<=1.95){
   const n=Math.min(1.12,Math.max(.085,middle-.99,edge-.82));
   if(near.some(w=>tireTop(w,n)))forward=n;
  }
  if(forward===undefined){
   for(const n of [.085,.15,.22,.30,.38,.46]){
    if(near.some(w=>tireTop(w,n))){forward=n;break;}
   }
  }
  if(forward===undefined)return reject("landing");
  s.stepTrace.nudge=forward;
  if(!raisedFootprintClear(car,o,dir,axis.right,base,forward,leadAxle)){
   const alternative=[.085,.15,.22,.30,.38,.46].find(n=>Math.abs(n-forward)>.001&&near.some(w=>tireTop(w,n))&&
      raisedFootprintClear(car,o,dir,axis.right,base,n,leadAxle));
   if(alternative===undefined)return reject("headroom");
   forward=alternative;s.stepTrace.nudge=forward;
  }
  // A vehicle is never a step. Check the complete vehicle footprint, including
  // the raised destination, not the inset axle used for solid block risers.
  if(vehicleContact(o,axis,sense,forward,targets)||
     vehicleContact({...o,y:base+1.008},axis,sense,forward,targets))return reject("vehicle");
  if(entityMotionRoom(o,axis,sense,1.6,forward,targets.filter(b=>!b.car))<forward-.002)return reject("entity");
  const to={x:o.x+dir.x*forward,y:base+1.008,z:o.z+dir.z*forward};
  // Do not send optional keepVelocity: unsupported implementations can reject it.
  if(!car.tryTeleport(to,{dimension:dim,rotation:car.getRotation(),checkForBlocks:true})){
   if(tick-(s.stepRejectLog??-999)>100){s.stepRejectLog=tick;console.warn("[Santana step] Engine refused clear one-block landing");}
   return reject("engine");
  }
  s.stepTrace.reason="ok";s.lastStep=tick;s.bumperGuard=undefined;
  // A square native hull can be between the two wheel tracks. Remember
  // the raised support and let either wheel support the root until the hull
  // or remaining wheels catch up.
  setWheelStepSupport(car,s,base+1);
  s.stepArticulation={tick,sign:sense,kind:"up"};s.suspensionAt=tick;
  return true;
 }catch(err){
  if(tick-(s.stepRejectLog??-999)>100){s.stepRejectLog=tick;console.warn("[Santana step] "+err);}
  return reject("error");
 }
}
// One bounded, swept displacement after a real same-model impact. The
// target retains its heading; its skid direction follows the contact normal.
const pendingVehicleHits=new Map(),pendingCrashDamage=new Map(),pendingCrashShakes=new Map();
// Real measured impact speed, not accelerator demand. Use a native damage
// call once per contact episode; spectators/creative invulnerability is
// left to Minecraft. Normal steps and gentle parking contact do no damage.
function crashDamageAmounts(speed){
 if(speed<.18)return undefined;
 const strength=clamp((speed-.18)/.90,0,1);
 return {car:Math.min(2,Math.max(1,Math.floor(1+2*strength))),player:Math.ceil(1+5*strength)};
}
function crashShakeOptions(speed){
 if(speed<.12)return undefined;
 const strength=clamp((speed-.12)/.96,0,1);
 return {type:CameraShakeType.Rotational,intensity:.16+.64*strength,duration:.16+.24*strength};
}
// Both bumpers and vehicle-to-vehicle contact share one positional sound.
 // Latch measured impacts, not gas demand, and mark both cars to prevent
 // a duplicate when the other vehicle's tick resolves the same contact.
function crashSound(car,s,speed,sense,other){
 const now=system.currentTick;
 if(!Number.isFinite(speed)||speed<.045||!sense||s.crashSoundLatched||now-(s.crashSoundAt??-999)<12)return false;
 const otherState=other?cars.get(other.id)?.s:undefined;
 if(otherState&&now-(otherState.crashSoundAt??-999)<12)return false;
 s.crashSoundLatched=true;s.crashSoundAt=now;
 if(otherState){otherState.crashSoundLatched=true;otherState.crashSoundAt=now;}
 const strength=clamp((speed-.045)/.9,0,1);
 try{
  const pos=chassisPoint(car,s,[0,.83,sense>0?profileFor(car).front:-profileFor(car).rear]);
  car.dimension.playSound(NS+"impact",pos,{volume:.34+.64*strength,pitch:1.12-.24*strength});
  return true;
 }catch{return false;}
}
function queueCrashDamage(car,s,speed,cause="flyIntoWall"){
 const amounts=crashDamageAmounts(speed),shake=crashShakeOptions(speed),now=system.currentTick;
 const damageDue=!!amounts&&now-(s.crashDamageAt??-999)>=12;
 const shakeDue=!!shake&&now-(s.crashShakeAt??-999)>=12;
 if(!damageDue&&!shakeDue)return false;
 const riders=new Map();
 try{
  for(const seat of car.getComponent(RIDE).getRiders())if(SEAT_IDS[seat.typeId]){
   for(const p of seat.getComponent(RIDE).getRiders())if(p.typeId==="minecraft:player"&&p.isValid)riders.set(p.id,p);
  }
 }catch{}
 if(shakeDue){
  s.crashShakeAt=now;
  for(const p of riders.values()){
   const old=pendingCrashShakes.get(p.id);
   if(!old||shake.intensity>old.shake.intensity)pendingCrashShakes.set(p.id,{p,shake});
  }
 }
 if(damageDue){
  s.crashDamageAt=now;
  pendingCrashDamage.set(car.id,{car,riders:[...riders.values()],amounts,cause});
 }
 return damageDue;
}
function applyCrashDamage(){
 // Native additive shake preserves the player's current first-person or
 // chase camera and its position. It expires on its own, no global stop.
 for(const {p,shake} of pendingCrashShakes.values())try{if(p.isValid)p.camera.addShake(shake);}catch{}
 pendingCrashShakes.clear();
 for(const row of pendingCrashDamage.values()){
  for(const p of row.riders)try{if(p.isValid)p.applyDamage(row.amounts.player,{cause:row.cause});}catch{}
  try{if(row.car.isValid){const state=cars.get(row.car.id)?.s;if(state)changeDurability(row.car,state,-row.amounts.car*5);}}catch{}
 }
 pendingCrashDamage.clear();
}
const planarDot=(a,b)=>a.x*b.x+a.z*b.z;
function unitXZ(x,z){const n=Math.hypot(x,z);return n>1e-6?{x:x/n,z:z/n}:undefined;}
function vehicleExtent(axis,v){return (axis.profile?.halfLength??2.93)*Math.abs(planarDot(v,axis.forward))+(axis.profile?.halfWidth??1.01)*Math.abs(planarDot(v,axis.right));}
// Full-body swept SAT for vehicle contacts. The axle-inset wall probe must
// never delay car contacts until the bumper is already inside another car.
function vehicleContact(origin,axis,sense,distance,targets,sourceInset=0){
 const dir={x:axis.forward.x*sense,z:axis.forward.z*sense}, skin=.07;
 let best;
 for(const b of targets){
  if(!b.car||!b.axis||b.at.y+b.ey<origin.y+.25||b.at.y-b.ey>origin.y+1.42)continue;
  const delta={x:b.at.x-origin.x,z:b.at.z-origin.z};
  let lo=-Infinity,hi=Infinity,entry,closest,depth=Infinity,valid=true;
  for(const n of [axis.forward,axis.right,b.axis.forward,b.axis.right]){
   const width=vehicleExtent(axis,n)-sourceInset*Math.abs(planarDot(n,axis.forward))+vehicleExtent(b.axis,n)+skin;
   const d=planarDot(n,delta),v=planarDot(n,dir);
   const gap=width-Math.abs(d);
   if(gap<depth){depth=gap;closest={x:n.x*Math.sign(d||1),z:n.z*Math.sign(d||1)};}
   if(Math.abs(v)<1e-7){if(gap<0){valid=false;break;}continue;}
   const t0=(d-width)/v,t1=(d+width)/v;
   const begin=Math.min(t0,t1);
   if(begin>lo){lo=begin;entry={x:n.x*Math.sign(v),z:n.z*Math.sign(v)};}
   hi=Math.min(hi,Math.max(t0,t1));
   if(lo>hi){valid=false;break;}
  }
  if(!valid||hi<0||lo>distance+.002)continue;
  // Allow separation from existing shallow overlap, not continued penetration.
  const normal=lo<=0?closest:entry;
  if(lo<=0&&(!normal||planarDot(normal,dir)<=.001))continue;
  const room=clamp(lo,0,distance);
  if(!best||room<best.room)best={b,room,normal:normal??dir,dir};
 }
 return best;
}
function sweptImpactRoom(car,dir,distance,sourceId){
 const p=car.location, a=aim(car), forward=a.forward,right=a.right;
 let room=distance;
 const test=(center,axes,extent)=>{
  const delta={x:center.x-p.x,z:center.z-p.z};
  let lo=0,hi=distance,overlap=true;
  // Separating-axis interval for a moving oriented rectangle.
  for(const n of axes){
   const width=vehicleExtent(a,n)+extent(n), d=planarDot(n,delta), v=planarDot(n,dir);
   if(Math.abs(d)>=width-.002)overlap=false;
   if(Math.abs(v)<1e-6){if(Math.abs(d)>=width-.002)return;continue;}
   const t0=(d-width)/v,t1=(d+width)/v;
   lo=Math.max(lo,Math.min(t0,t1));hi=Math.min(hi,Math.max(t0,t1));
   if(lo>hi)return;
  }
  // Existing shallow overlap may be exited, never entered further.
  if(overlap&&planarDot(delta,dir)<=0)return;
  room=Math.min(room,Math.max(0,lo-.025));
 };
 const xAxis={x:1,z:0},zAxis={x:0,z:1};
 for(const b of nearbyBumperTargets(car)){
  if(b.car?.id===sourceId&&planarDot({x:b.at.x-p.x,z:b.at.z-p.z},dir)<=0)continue;
  if(b.at.y+b.ey<p.y+.25||b.at.y-b.ey>p.y+1.42)continue;
  const axes=b.axis?[forward,right,b.axis.forward,b.axis.right]:[forward,right,xAxis,zAxis];
  test(b.at,axes,n=>b.axis?vehicleExtent(b.axis,n):Math.abs(n.x)*b.ex+Math.abs(n.z)*b.ez);
 }
 if(room<.004)return 0;
 // Conservative for partial solid blocks too: never slide a car into
 // a fence, wall, difficult slope or another parked car.
 const bx=vehicleExtent(a,xAxis), bz=vehicleExtent(a,zAxis);
 try{
  for(let x=Math.floor(p.x-bx+Math.min(0,dir.x*distance));x<=Math.floor(p.x+bx+Math.max(0,dir.x*distance));x++)
   for(let z=Math.floor(p.z-bz+Math.min(0,dir.z*distance));z<=Math.floor(p.z+bz+Math.max(0,dir.z*distance));z++)
    for(let y=Math.floor(p.y+.65);y<=Math.floor(p.y+1.4);y++){
     const b=car.dimension.getBlock({x,y,z});
     if(!b||b.isAir||roadMarker(b)||(!b.isSolid&&!partialStep.test(b.typeId)))continue;
     test({x:x+.5,z:z+.5},[forward,right,xAxis,zAxis],n=>.5*(Math.abs(n.x)+Math.abs(n.z)));
     if(room<.004)return 0;
    }
 }catch{return 0;}
 return room;
}
function queueVehicleHit(e,s,actual,requested,allowed,contact){
 if(!contact||Math.abs(requested)<.004||
    contact.room>Math.abs(allowed)+.015||contact.room>Math.abs(requested)+.002||
    (s.impactUntil??0)>system.currentTick)return;
 const hit=contact.b,rec=cars.get(hit.car.id);
 if((rec?.s.impactUntil??0)>system.currentTick)return;
 const dir=contact.dir,sense=Math.sign(requested);
 const previous=s.impactApproach;
 const recent=previous&&system.currentTick-previous.tick<=2&&previous.speed*sense>0?Math.abs(previous.speed):0;
 const measured=(s.impactTravel??0)*sense;
 const approach=Math.max(0,actual*sense,recent,measured);
 if(approach<.045)return;
 const n=contact.normal,otherV=hit.car.getVelocity();
 // Measure the closing speed along the actual contact normal, including a
 // moving/approaching target. Parallel cars moving together do not crash.
 const relative={x:dir.x*approach-otherV.x,z:dir.z*approach-otherV.z};
 const toward=planarDot(relative,n);
 if(toward<.045)return;
 const normal=unitXZ(n.x*.80+dir.x*.20,n.z*.80+dir.z*.20)??dir;
 const record={speed:toward,sourceId:hit.car.id,normal};
 if(contact.room<=.12)commitVehicleHit(e,s,sense,record);
 return record;
}
function commitVehicleHit(e,s,sense,record){
 const rec=cars.get(record.sourceId);
 if(!rec?.e.isValid||(s.impactUntil??0)>system.currentTick||(rec.s.impactUntil??0)>system.currentTick)return false;
 const target=rec.e,v=record.speed,response=crashResponse(v);
 crashSound(e,s,v,sense,target);
 if(queueCrashDamage(e,s,v))s.crashDamageLatched=true;
 queueCrashDamage(target,rec.s,v);
 const old=pendingVehicleHits.get(target.id);
 if(!old||response.push>old.mag)pendingVehicleHits.set(target.id,{sourceId:e.id,dir:record.normal,mag:response.push,speed:v,decay:response.decay,duration:response.duration});
 // Lock both ends of this same contact, so the other car cannot replay it
 // in its own update tick. Only one confirmed impact issues an impulse.
 s.impactUntil=system.currentTick+15;rec.s.impactUntil=system.currentTick+15;
 return true;
}
function useMotionOwner(s,owner){
 if(s.motionOwner!==owner){
  s.motionOwner=owner;s.motionEpoch=(s.motionEpoch??0)+1;
  s.bumperGuard=undefined;
 }
}
function writeMotionGuard(e,s,dir,requested,allowed){
 // Correct ONLY motion actually clipped by an obstruction; a free rebound
 // must never be teleported or cleared because of normal native drag.
 if(requested-allowed<=.006){s.bumperGuard=undefined;return;}
 const o=e.location;
 s.bumperGuard={x:o.x,y:o.y,z:o.z,tick:system.currentTick,dimension:e.dimension.id,
                owner:s.motionOwner,epoch:s.motionEpoch,xDir:dir.x,zDir:dir.z,allowed};
}
function applyHorizontalVelocity(e,desiredX,desiredZ){
 const v=e.getVelocity(),x=desiredX-v.x,z=desiredZ-v.z;
 if(Math.abs(x)+Math.abs(z)>.0005)e.applyImpulse({x,y:0,z});
}
function impactMotion(e,s){
 const hit=s.collisionSkid;
 if(!hit)return false;
 const mag=hit.mag;
 if(mag<.009||system.currentTick>hit.until){s.collisionSkid=undefined;return false;}
 useMotionOwner(s,"skid");
 s.collisionRebound=undefined;s.pendingSourceImpact=undefined;
 const allowed=sweptImpactRoom(e,hit.dir,mag,hit.sourceId);
 const speed=allowed<.004?0:allowed;
 writeMotionGuard(e,s,hit.dir,mag,speed);
 applyHorizontalVelocity(e,hit.dir.x*speed,hit.dir.z*speed);
 s.speedCommand=speed*planarDot(hit.dir,aim(e).forward);
 if(!speed)s.collisionSkid=undefined;
 else hit.mag*=hit.decay;
 return true;
}
function applyVehicleHits(){
 for(const [id,hit] of pendingVehicleHits){
  const rec=cars.get(id);
  if(!rec?.s.ready||!rec.e.isValid)continue;
  const {e,s}=rec;
  if(s.rollover)continue;
  try{
   // In the struck car's own axes, a push backward dips the nose, and a
   // forward push dips its tail. A side hit has little longitudinal pitch.
   const projection=-planarDot(hit.dir,aim(e).forward);
   const targetPitch=projection*crashResponse(hit.speed).pitch;
   setCrashPose(s,targetPitch,hit.speed);
   if(startSideRollover(e,s,hit))continue;
   if(sweptImpactRoom(e,hit.dir,hit.mag,hit.sourceId)<.004)continue;
   s.impactUntil=system.currentTick+15;
   s.coasting=!s.driver;s.coastStarted=system.currentTick;s.parkedSince=undefined;
   s.collisionSkid={...hit,until:system.currentTick+hit.duration};
   setParkedCollision(e,s,false);
   impactMotion(e,s);
  }catch{}
 }
 pendingVehicleHits.clear();
}
// Encode the whole-vehicle roll in the existing synchronized roll channel
// (ordinary suspension +/-18; +/-360..720 is an unambiguous rollover).
// Native collision remains upright, so lateral travel is swept and bounded.
function rolloverClearance(e,hit){
 if(sweptImpactRoom(e,hit.dir,.8,hit.sourceId)<.45)return false;
 const p=e.location,a=aim(e);
 try{
  for(const fore of [-2.75,0,2.75])for(const side of [-1.0,0,1.0]){
   const x=p.x+a.forward.x*fore+a.right.x*side,z=p.z+a.forward.z*fore+a.right.z*side;
   for(const y of [2.15,2.85]){
    const b=e.dimension.getBlock({x:Math.floor(x),y:Math.floor(p.y+y),z:Math.floor(z)});
    if(!b||(!b.isAir&&!roadMarker(b)&&(b.isSolid||partialStep.test(b.typeId))))return false;
   }
  }
 }catch{return false;}
 return true;
}
const OVERTURNED_KEY=NS+"overturned_roll_v1";
const isRestAngle=a=>[90,180,270].includes(Math.abs(a));
const modRoll=a=>((a%360)+360)%360;
function rollRest(r){return r.sign*modRoll(r.finalAngle);}
function encodeRoll(degrees,sign=Math.sign(degrees)||1){return sign*(360+modRoll(Math.abs(degrees)));}
function loadOverturned(e,s){
 if(s.overturnedLoaded)return;
 s.overturnedLoaded=true;
 try{const saved=e.getDynamicProperty(OVERTURNED_KEY);if(isRestAngle(saved))s.overturned=saved;}catch{}
}
function saveOverturned(e,angle){
 try{e.setDynamicProperty(OVERTURNED_KEY,isRestAngle(angle)?angle:undefined);}catch{}
}
function rolloverPlan(strength,random=Math.random()){
 // A less energetic final quarter may stop on the roof or the side.
 const pUpright=.60+.15*strength;
 const end=random<pUpright?360:random<pUpright+(1-pUpright)*.5?270:180;
 return {startAngle:0,finalAngle:end,duration:Math.round((end===360?42:end===270?34:26)-8*strength)};
}
function secondaryRollPlan(rest,sign,strength,random=Math.random()){
 // Convert the actual previous rest orientation into the new collision
 // direction; e.g. +270 and -90 are the same visible orientation.
 const startAngle=modRoll(rest*sign);
 const steps=1+Math.min(2,Math.floor(clamp(random,0,.99999)*(1+Math.round(2*strength))));
 return {secondary:true,startAngle,finalAngle:startAngle+steps*90,steps,duration:steps*10+4};
}
function startSideRollover(e,s,hit){
 const lateral=planarDot(hit.dir,aim(e).right);
 if(s.rollover||Math.abs(lateral)<.76||hit.speed*Math.abs(lateral)<.74||
    !rolloverClearance(e,hit))return false;
 const strength=clamp((hit.speed*Math.abs(lateral)-.74)/.60,0,1),sign=Math.sign(lateral);
 const plan=s.overturned?secondaryRollPlan(s.overturned,sign,strength):rolloverPlan(strength);
 s.rollover={...plan,dir:hit.dir,sign,sourceId:hit.sourceId,
   tick:system.currentTick,radius:.95+.12*strength,strength,impactStage:Math.floor(plan.startAngle/90)};
 s.overturned=undefined;
 saveOverturned(e,rollRest(s.rollover));
 s.impactUntil=system.currentTick+s.rollover.duration+12;
 s.impactPose=undefined;s.contactDive=0;s.crashLanding=undefined;
 s.landingBounce=undefined;s.collisionSkid=undefined;s.collisionRebound=undefined;
 s.coasting=!s.driver;s.coastStarted=system.currentTick;s.parkedSince=undefined;
 setParkedCollision(e,s,false);
 playRolloverRiders(e,s.rollover);
 rolloverMotion(e,s);
 return true;
}
function rolloverAngle(r,now){
 const u=clamp((now-r.tick)/r.duration,0,1),start=r.startAngle??0,end=r.finalAngle??360;
 if(r.recovery)return r.sign*(start+(end-start)*u*u*(3-2*u));
 let knots;
 if(r.secondary){
  const steps=r.steps??Math.round((end-start)/90),total=steps+.6;
  knots=[[0,start]];
  for(let i=1;i<=steps;i++)knots.push([i===steps?1:i/total,start+i*90]);
 }else knots=end===360?[[0,0],[.22,90],[.40,180],[.60,270],[1,360]]:
                  end===270?[[0,0],[.31,90],[.61,180],[1,270]]:[[0,0],[.43,90],[1,180]];
 for(let i=1;i<knots.length;i++)if(u<=knots[i][0]){
  const [a,x]=knots[i-1],[b,y]=knots[i],f=(u-a)/(b-a);
  const curve=i===knots.length-1?f*(1.5-.5*f*f):.70*f+.30*f*f*(3-2*f);
  return r.sign*(x+(y-x)*curve);
 }
 return r.sign*end;
}
function rolloverTravel(r,now){
 const delta=Math.abs(rolloverAngle(r,now+1)-rolloverAngle(r,now));
 // Rolling center moves with angular displacement, not repeated exponential
 // skid decay. It keeps travelling until the rotation itself comes to rest.
 return Math.min(r.recovery?.09:.40,delta*Math.PI/180*(r.radius??1));
}
function rolloverLift(degrees){
 const a=degrees*Math.PI/180;
 return Math.max(0,1.15*Math.abs(Math.sin(a))+.95*Math.abs(Math.cos(a))-.95);
}
function playRolloverRiders(e,r){
 const label=r.sign>0?"r":"l";
 const animation="animation.xiyi_santana.rider_roll_"+label+"_"+(r.secondary?
    "again_"+r.startAngle+"_"+r.steps:(r.finalAngle===270?"side":r.finalAngle===180?"roof":"upright")+"_"+r.duration);
 try{
  for(const seat of e.getComponent(RIDE).getRiders())if(SEAT_IDS[seat.typeId]){
   for(const p of seat.getComponent(RIDE).getRiders())if(p.isValid&&p.typeId==="minecraft:player"){
    p.playAnimation(animation,{controller:"controller.animation.xiyi_santana.rider_roll",blendOutTime:.06,
       stopExpression:"!query.is_riding_any_entity_of_type('"+seat.typeId+"')"});
   }
  }
 }catch(err){console.warn("[Santana rider roll] "+err);}
}
function playOverturnedRider(p,seat,angle){
 try{p.playAnimation("animation.xiyi_santana.rider_roll_rest_"+Math.abs(angle)+"_"+(angle>0?"r":"l"),{
  controller:"controller.animation.xiyi_santana.rider_roll",blendOutTime:.06,
  stopExpression:"!query.is_riding_any_entity_of_type('"+seat.typeId+"')"});}catch{}
}
function rolloverThud(e,s,r,stage){
 const strength=r.strength??0;
 // One sound and one shake for each side/roof/wheel contact. Do not
 // deduct health again at every visual contact; collision damage stays
 // on the original confirmed impact path.
 try{e.dimension.playSound(NS+"impact",{x:e.location.x,y:e.location.y+.4,z:e.location.z},
         {volume:.44+.31*strength,pitch:stage%4===2?.73:.84});}catch{}
 try{
  for(const seat of e.getComponent(RIDE).getRiders())if(SEAT_IDS[seat.typeId]){
   for(const p of seat.getComponent(RIDE).getRiders())if(p.isValid&&p.typeId==="minecraft:player"){
    const shake={type:CameraShakeType.Rotational,intensity:.40+.40*strength,duration:.15+.05*strength};
    const old=pendingCrashShakes.get(p.id);
    if(!old||old.shake.intensity<shake.intensity)pendingCrashShakes.set(p.id,{p,shake});
   }
  }
 }catch{}
 // Angular progress carries the forward/lateral motion through each contact.
}
function rolloverOccupantDamage(e,r,now){
 const age=now-r.tick;
 if(r.recovery||age<10||age>=r.duration||now<(r.nextDamage??r.tick+10))return;
 r.nextDamage=now+10;
 const seen=new Set();
 try{
  for(const seat of e.getComponent(RIDE).getRiders())if(SEAT_IDS[seat.typeId]){
   for(const p of seat.getComponent(RIDE).getRiders()){
    if(!p.isValid||p.typeId!=="minecraft:player"||seen.has(p.id))continue;
    seen.add(p.id);
    try{p.applyDamage(.5,{cause:"flyIntoWall"});}catch{}
   }
  }
 }catch{}
}
function rolloverMotion(e,s){
 const r=s.rollover;if(!r)return false;
 const now=system.currentTick;
 if(now-r.tick>r.duration+4){
  s.rollover=undefined;s.suspension=undefined;s.suspensionAt=now;
  s.impactApproach=undefined;s.impactTravel=0;s.speedCommand=0;s.diveNow=0;
  applyHorizontalVelocity(e,0,0);
  const rest=rollRest(r);
  if(isRestAngle(rest)&&!r.recovery){
   s.overturned=rest;saveOverturned(e,rest);
   set(e,s,"body_roll",encodeRoll(rest));
  }else{
   s.overturned=undefined;saveOverturned(e,0);
   set(e,s,"body_roll",0);
   startLandingBounce(s,now,r.recovery?.35:.7);
  }
  return true;
 }
 useMotionOwner(s,"rollover");
 rolloverOccupantDamage(e,r,now);
 const stage=Math.floor((Math.abs(rolloverAngle(r,now))+.001)/90);
 if(stage>r.impactStage){r.impactStage=stage;if(!r.recovery)rolloverThud(e,s,r,stage);}
 s.stepTrace=undefined;s.visualStopAxle=0;s.actualTurn=0;
 const request=rolloverTravel(r,now);
 const room=request>.0005?sweptImpactRoom(e,r.dir,request,r.sourceId):0;
 const travel=room>.0005?room:0;
 if(r.recovery&&request>.01&&travel<request*.2){
  // A new obstruction interrupted the manual lift; keep side rest and the
  // persistent orientation instead of allowing the hull to pass through.
  s.rollover=undefined;s.overturned=r.originalRest;
  saveOverturned(e,s.overturned);applyHorizontalVelocity(e,0,0);
  set(e,s,"body_roll",encodeRoll(s.overturned));return true;
 }
 writeMotionGuard(e,s,r.dir,request,travel);
 applyHorizontalVelocity(e,r.dir.x*travel,r.dir.z*travel);
 s.speedCommand=travel*planarDot(r.dir,aim(e).forward);
 return true;
}
function overturnedMotion(e,s){
 if(!s.overturned)return false;
 useMotionOwner(s,"overturned");
 s.stepTrace=undefined;s.visualStopAxle=0;s.actualTurn=0;s.speedCommand=0;
 s.collisionSkid=undefined;s.collisionRebound=undefined;s.pendingSourceImpact=undefined;
 applyHorizontalVelocity(e,0,0);
 return true;
}
function hasRolloverOccupants(e){
 try{
  for(const seat of e.getComponent(RIDE).getRiders())if(SEAT_IDS[seat.typeId]&&
    seat.getComponent(RIDE).getRiders().some(p=>p.isValid&&p.typeId==="minecraft:player"))return true;
  return false;
 }catch{return true;}
}
function emptyMainHand(p){
 try{const inv=p.getComponent("minecraft:inventory")?.container;
  return !!inv&&!inv.getItem(p.selectedSlotIndex);}catch{return false;}
}
function tryRightOverturned(p,e,s){
 if(!s.overturned||s.rollover||!p.isSneaking||riddenEntity(p)||!emptyMainHand(p))return false;
 if(p.dimension.id!==e.dimension.id||Math.hypot(p.location.x-e.location.x,p.location.y-e.location.y,p.location.z-e.location.z)>7)return false;
 try{if(String(p.getGameMode()).toLowerCase()==="spectator")return false;}catch{return false;}
 if(hasRolloverOccupants(e)){actionHint(p,"righting_empty");return true;}
 const originalRest=s.overturned,a=aim(e),pos=modRoll(originalRest);
 // Lay on either side: use the nearest quarter turn to standing.
 // On the roof: push away from the player, through a half turn.
 const away=(e.location.x-p.location.x)*a.right.x+(e.location.z-p.location.z)*a.right.z;
 const sign=pos===90?-1:pos===270?1:Math.sign(away)||Math.sign(originalRest);
 const startAngle=modRoll(originalRest*sign),dir={x:a.right.x*sign,z:a.right.z*sign};
 if(!rolloverClearance(e,{dir})){actionHint(p,"righting_space");return true;}
 if(Math.hypot(e.getVelocity().x,e.getVelocity().z)>.035){actionHint(p,"righting_wait");return true;}
 const duration=startAngle===180?44:26;
 s.rollover={recovery:true,originalRest,sign,dir,tick:system.currentTick,duration,startAngle,finalAngle:360,
   radius:.45,strength:0,impactStage:Math.floor(startAngle/90)};
 s.collisionSkid=undefined;
 s.impactUntil=system.currentTick+duration+12;s.impactPose=undefined;s.contactDive=0;
 s.coasting=false;s.parkedSince=undefined;
 setParkedCollision(e,s,false);actionHint(p,"righting_started");
 return true;
}
function settleBumperGuard(e,s){
 const row=s.bumperGuard;
 s.bumperGuard=undefined;
 if(!row||row.tick+1!==system.currentTick||row.dimension!==e.dimension.id||
    row.owner!==s.motionOwner||row.epoch!==s.motionEpoch)return;
 const at=e.location,dx=at.x-row.x,dz=at.z-row.z;
 const excess=dx*row.xDir+dz*row.zDir-row.allowed;
 if(excess<=.006||Math.hypot(dx,dz)>1.8||Math.abs(at.y-row.y)>.8)return;
 // Remove only penetration along the obstructed normal. Preserve reverse
 // velocity, tangential velocity and vertical motion. Never clearVelocity().
 try{
  const velocity=e.getVelocity(),into=Math.max(0,velocity.x*row.xDir+velocity.z*row.zDir);
  const desired={x:velocity.x-row.xDir*into,y:velocity.y,z:velocity.z-row.zDir*into};
  e.teleport({x:at.x-row.xDir*excess,y:at.y,z:at.z-row.zDir*excess},
    {dimension:e.dimension,rotation:e.getRotation(),checkForBlocks:false});
  const now=e.getVelocity();
  e.applyImpulse({x:desired.x-now.x,y:desired.y-now.y,z:desired.z-now.z});
  // Preserve the post-contact signed velocity, not a forced zero command.
  s.speedCommand=planarDot(desired,aim(e).forward);
 }catch{}
}
// Low-speed contacts use the ordinary brake-dive magnitude. A high-speed
// frontal impact extends the same pitch channel enough for the rear tyres
// to reach rebound stop and lift visibly, without teleporting the vehicle.
function crashResponse(speed){
 const v=clamp(Number.isFinite(speed)?Math.abs(speed):0,0,2.28);
 const strength=clamp((v-.045)/1.095,0,1);
 return { strength, pitch:20*Math.pow(strength,1.12),
  recoil:Math.min(.34,v*(.13+.15*strength)),
  push:Math.min(.43,v*(.23+.15*strength)),
  decay:.63+.10*strength, duration:4+Math.round(5*strength),
  hold:2+Math.round(5*strength) };
}
function collisionDiveTarget(sense,speed){return Math.sign(sense)*crashResponse(speed).pitch;}
function armCrashLanding(s,pitch){
 if(Math.abs(pitch)>6){
  s.crashLanding={until:system.currentTick+36,axle:pitch>0?1:0,
   strength:clamp(Math.abs(pitch)/20,.30,1)};
  s.suspensionAt=system.currentTick;
 }
}
function setCrashPose(s,pitch,speed){
 s.impactPose={pitch,until:system.currentTick+crashResponse(speed).hold};
 s.suspensionAt=system.currentTick;
}
function crashPoseGoal(s){
 const pose=s.impactPose;
 if(!pose)return 0;
 if(system.currentTick<pose.until){s.suspensionAt=system.currentTick;return pose.pitch;}
 armCrashLanding(s,pose.pitch);
 s.impactPose=undefined;
 return 0;
}
function releaseCrashContact(s){
 const before=s.contactDive??0;
 s.contactDive=0;s.crashDamageLatched=false;s.reboundLatched=false;s.crashSoundLatched=false;s.pumpBlastLatched=false;
 armCrashLanding(s,before);
}
function startCrashRebound(s,sense,speed,sourceId){
 const now=system.currentTick;
 const response=crashResponse(speed);
 if(!sense||response.recoil<.009||s.collisionRebound||s.reboundLatched||(s.reboundCooldown??0)>now)return false;
 // v_out comes from measured pre-contact speed, never a stopped command.
 useMotionOwner(s,"recoil");
 s.collisionRebound={sign:-sense,mag:response.recoil,decay:response.decay,hold:response.hold,started:now,until:now+response.duration,sourceId};
 setCrashPose(s,collisionDiveTarget(sense,speed),speed);
 s.reboundLatched=true;s.reboundCooldown=now+12;
 s.pendingSourceImpact=undefined;s.impactApproach=undefined;
 return true;
}
function crashReboundMotion(e,s){
 const hit=s.collisionRebound;
 if(!hit)return false;
 const t=system.currentTick;
 if(t>hit.until||hit.mag<.009){s.collisionRebound=undefined;return false;}
 useMotionOwner(s,"recoil");
 const axis=aim(e),targets=nearbyBumperTargets(e),dir={x:axis.forward.x*hit.sign,z:axis.forward.z*hit.sign};
 if(s.contactDive&&t>=hit.started+hit.hold&&
    Math.abs(bumperClearance(e,axis,Math.sign(s.contactDive)*.018,targets,true))>=.009)
  releaseCrashContact(s);
 // Exclude only the original struck car while actually moving away from it.
 // Every other car, wall or entity remains a valid obstruction to recoil.
 const o=e.location,obstacles=targets.filter(b=>!(hit.sourceId&&b.car?.id===hit.sourceId&&
  (b.at.x-o.x)*dir.x+(b.at.z-o.z)*dir.z<-.01));
 const speed=bumperClearance(e,axis,hit.sign*hit.mag,obstacles);
 s.stepTrace=undefined;s.visualStopAxle=0;s.actualTurn=0;
 s.speedCommand=speed;s.impactApproach=undefined;
 writeMotionGuard(e,s,dir,hit.mag,Math.abs(speed));
 // One signed velocity assignment: no intervening zero or forward impulse.
 applyHorizontalVelocity(e,axis.forward.x*speed,axis.forward.z*speed);
 if(Math.abs(speed)<.004)s.collisionRebound=undefined;
 else hit.mag*=hit.decay;
 return true;
}
// Game-only fuel-dispenser impact effect, using the same confirmed collision
// paths as the normal crash/rebound. No blast from proximity or refuelling.
const pumpBlasts=new Map();
function pumpImpactExplosion(e,s,axis,sign,speed){
 const now=system.currentTick,m=s.brittleApproach42;
 if(!sign||speed<.65||!m||m.speed<.65||m.sign!==sign||m.tick+2<now||
    m.dim!==e.dimension.id||m.driver!==s.driver||m.epoch!==s.motionEpoch||
    isWreck(s)||s.stepTrace?.reason==="ok"||s.collisionSkid||s.pumpBlastLatched)return false;
 const dir={x:axis.forward.x*sign,y:0,z:axis.forward.z*sign};
 if(dir.x*m.dir.x+dir.z*m.dir.z<.95)return false;
 let driver,grief=false;
 try{
  driver=world.getEntity(s.driver);
  const mode=String(driver?.getGameMode()).toLowerCase();
  if(mode!=="survival"&&mode!=="creative")return false;
  grief=world.gameRules.mobGriefing===true;
 }catch{return false;}
 try{
  const hits=[],o=e.location,length=sign>0?profileFor(e).front:profileFor(e).rear,start=length-.35;
  for(const [side,height] of [[-1,.70],[-.5,.70],[0,.70],[.5,.70],[1,.70],[-.99,1.15],[0,1.15],[.99,1.15]]){
   const p={x:o.x+dir.x*start+axis.right.x*side,y:o.y+height,z:o.z+dir.z*start+axis.right.z*side};
   const hit=e.dimension.getBlockFromRay(p,dir,{maxDistance:1,includeLiquidBlocks:false,includePassableBlocks:false});
   if(!hit?.block||!hit.faceLocation)continue;
   const b=hit.block,L=b.location,F=hit.faceLocation;
   const fx=F.x+(hit.face==="East"&&Math.abs(F.x)<1e-6?1:0),fz=F.z+(hit.face==="South"&&Math.abs(F.z)<1e-6?1:0);
   const d=(L.x+fx-p.x)*dir.x+(L.z+fz-p.z)*dir.z;
   if(Number.isFinite(d)&&d>=.04&&d<=.55)hits.push({b,d});
  }
  // The actual nearest intersecting obstacle must be the dispenser, never
  // a wall or vehicle shielding one further down the ray.
  hits.sort((a,b)=>a.d-b.d);
  const hit=hits[0];if(!hit||hit.b.typeId!==FUEL_PUMP)return false;
  const base=pumpBase(hit.b);
  if(!base||!pumpPair(base)||base.typeId!==FUEL_PUMP)return false;
  const top=pumpPeer(base,false);
  if(!top||[base,top].some(b=>b.hasTag?.("xiyi:protected")||b.hasTag?.("xiyicity:protected")||b.hasTag?.("xiyi_santana:protected")))return false;
  const id=pumpId(base);
  if(now-(pumpBlasts.get(id)??-999)<60)return false;
  const pos={...base.location},upper={...top.location},dim=base.dimension;
  pumpBlasts.set(id,now);s.pumpBlastLatched=true;
  // The native Minecraft explosion supplies its own visual, sound and damage.
  // Never start spreading fire; honor mobGriefing for terrain damage.
  const success=dim.createExplosion({x:pos.x+.5,y:pos.y+.95,z:pos.z+.5},3,{breaksBlocks:grief,causesFire:false,source:e});
  if(success===false)return false;
  finishFuel(id,"fuel_gun_stopped");
  if(grief){
   // Remove surviving matching cells only, and invalidate the pump's nozzle.
   const a=dim.getBlock(pos),b=dim.getBlock(upper);
   if(a?.typeId===FUEL_PUMP&&!pumpUpper(a))a.setType("minecraft:air");
   if(b?.typeId===FUEL_PUMP&&pumpUpper(b))b.setType("minecraft:air");
   writePumpToken(id,undefined);writePumpReturn(id,undefined);
  }
  changeDurability(e,s,-vehicleDurability(e,s));
  stopForCondition(e,s,driver,"durability_empty");
  return true;
 }catch(err){console.warn("[Santana pump contact] "+err);return false;}
}
function moveByInput(e,active,throttle,steer,coast=false,s={},brake=0){
 const preAxis=aim(e).forward,preVelocity=e.getVelocity();
 const preGuardSpeed=planarDot(preAxis,preVelocity);
 settleBumperGuard(e,s);
 observeBrittleDrive(e,s,system.currentTick,active);
 let canCrush=false;
 if((s.fragileTravel42||s.brittleApproach42)&&active&&s.driver)try{
  const mode=String(world.getEntity(s.driver)?.getGameMode()).toLowerCase();
  canCrush=world.gameRules.mobGriefing===true&&(mode==="survival"||mode==="creative");
 }catch{}
 settleFragileTravel(e,s,system.currentTick,canCrush);
 updateWheelStepSupport(e,s,aim(e));
 if(rolloverMotion(e,s))return;
 if(impactMotion(e,s)){s.collisionRebound=undefined;releaseCrashContact(s);return;}
 if(overturnedMotion(e,s))return;
 const pending=s.pendingSourceImpact;
 if(pending){
  s.pendingSourceImpact=undefined;
  if(system.currentTick===pending.tick+1){
   const o=e.location;
   const travelled=(o.x-pending.x)*pending.dir.x+(o.z-pending.z)*pending.dir.z;
   const axis=aim(e);
   // A predicted swept collision is resolved only after the source reaches
   // the contact band; otherwise it would visually bounce before hitting.
   const targets=nearbyBumperTargets(e);
   const reached=travelled>=Math.max(0,pending.room-(pending.sourceId ? .12 : .035))||
      Math.abs(bumperClearance(e,axis,pending.sign*.025,targets,true))<.009;
   const targetContact=pending.sourceId?vehicleContact(o,axis,pending.sign,.12,targets):undefined;
   const validTarget=!pending.sourceId||(reached&&targetContact?.b.car?.id===pending.sourceId&&
      commitVehicleHit(e,s,pending.sign,{sourceId:pending.sourceId,speed:pending.speed,normal:pending.normal??targetContact.normal}));
   if(reached&&validTarget){
    if(!pending.sourceId)pumpImpactExplosion(e,s,axis,pending.sign,pending.speed);
    if(!pending.sourceId)breakBrittleContact(e,s,system.currentTick,axis,pending.sign,canCrush,
      (b,dir)=>roadMarker(b)||oneBlockTread(e,e.location,b,dir));
    s.contactDive=collisionDiveTarget(pending.sign,pending.speed);
    crashSound(e,s,pending.speed,pending.sign,pending.sourceId?cars.get(pending.sourceId)?.e:undefined);
    if(queueCrashDamage(e,s,pending.speed))s.crashDamageLatched=true;
    startCrashRebound(s,pending.sign,pending.speed,pending.sourceId);
   }
  }
 }
 if(crashReboundMotion(e,s))return;
 useMotionOwner(s,"drive");
 const f0=aim(e).forward;let v=e.getVelocity();
 const actual=v.x*f0.x+v.z*f0.z;
 const previousApproach=s.impactApproach;
 const recentApproach=previousApproach&&system.currentTick-previousApproach.tick<=2?previousApproach.speed:0;
 // getVelocity reports the preceding tick after engine drag, not our impulse request.
 // Learn the normal one-tick retention, ignoring impacts and tiny/noisy velocities.
 const prior=s.speedCommand??0;
 if(Math.abs(prior)>.10&&prior*actual>0){
  const ratio=actual/prior;
  if(ratio>.68&&ratio<1.01)s.retention=(s.retention??.885)*.78+clamp(ratio,.73,1)*.22;
 }
 let speed=0;
 if(active && throttle!==0){
  const target=throttle*(throttle<0?.26:1.14);
  const last=s.speedCommand??actual;
  const rate=last*target<0?.071:.055;
  // Ramp request separately from engine drag; do not build launch speed at an obstacle.
  const request=last+clamp(target-last,-rate,rate);
  speed=clamp(request,actual-.29,actual+.29);
 }else if(active||coast){
  // Same wheel-on-road coasting curve whether the driver released input or jumped out.
  const mag=Math.abs(actual), next=Math.max(0,mag-(brake>0?(.065+.044*mag)*brake:(.0058+.0042*mag)));
  const predictedRetention=clamp((s.retention??.885)+.001,.74,1);
  speed=Math.sign(actual)*Math.min(next/predictedRetention,mag+.19);
 }
 const pushing=active&&Math.abs(throttle)>.04&&brake===0;
 s.stepTrace=pushing?{reason:"idle",rootY:e.location.y,actual}:undefined;
 const targets=(pushing||Math.abs(speed)>=.004||s.contactDive||Math.abs(recentApproach)>.02)?nearbyBumperTargets(e):[];
 const axis=aim(e), sense=Math.sign(speed)||Math.sign(throttle);
 // Resolve an approaching car before any terrain probe or step teleport,
 // including the small prediction margin for native contact stopping.
 const reach=Math.max(Math.abs(speed),Math.abs(actual),pushing?.09:0);
 const approaching=sense&&reach>=.004?vehicleContact(e.location,axis,sense,reach,targets):undefined;
 if(pushing&&approaching){
  s.stepTrace.reason="vehicle";
 }else if(pushing&&tryFullBlockClimb(e,s,axis,Math.sign(throttle)*Math.max(.09,Math.abs(speed)),targets)){
  v=e.getVelocity(); // A successful snap may reset native velocity.
  speed=Math.sign(throttle)*Math.max(.12,Math.abs(speed));
 }
 const requested=speed;
 const contact=Math.abs(requested)>=.004?vehicleContact(e.location,axis,Math.sign(requested),Math.abs(requested),targets):undefined;
 speed=bumperClearance(e,axis,speed,targets);
 let collisionRoom=speed;
 if(s.stepTrace?.reason==="headroom"&&Number.isFinite(s.stepTrace.nudge)){
  const lead=Math.max(...profileFor(e).wheels.filter(w=>w.forward*Math.sign(requested)>0).map(w=>Math.abs(w.forward)));
  const room=Math.max(0,(s.stepTrace.edge??lead)-lead-.045);
  speed=Math.sign(speed)*Math.min(Math.abs(speed),room);
 }
 const incoming=preGuardSpeed*Math.sign(requested)>actual*Math.sign(requested)?preGuardSpeed:actual;
 const carHit=queueVehicleHit(e,s,incoming,requested,speed,contact);
 const carClosing=carHit?.speed??0;
 const immediateClosing=carClosing&&contact.room<=.12?carClosing:0;
 if(carHit&&carClosing>=.045&&!immediateClosing){
  const o=e.location;
  s.pendingSourceImpact={tick:system.currentTick,x:o.x,z:o.z,dir:contact.dir,sign:Math.sign(requested),room:contact.room,speed:carClosing,sourceId:contact.b.car.id,normal:carHit.normal};
 }
 if(Math.abs(incoming)>.035)s.impactApproach={tick:system.currentTick,speed:incoming};
 if(s.stepTrace){s.stepTrace.requested=requested;s.stepTrace.allowed=speed;}
 const denied=s.stepTrace?.reason;
 const wallStop=!!s.stepTrace&&denied!=="ok"&&Math.abs(requested)>.037&&Math.abs(speed)<.026&&
     ["vehicle","headroom","landing","engine","entity","edge","approach","trailing"].includes(denied);
 s.visualStopAxle=wallStop?Math.sign(requested):0;
 s.actualTurn=0;
 if(active&&Math.abs(speed)>.02&&Math.abs(steer)>.025){
  const previous=e.getRotation().y;
  const yaw=angle(previous-steer*2.75*clamp(Math.abs(speed)/.30,.24,1)*(speed<0?-1:1));
  const t=yaw*Math.PI/180, axis={forward:{x:-Math.sin(t),z:Math.cos(t)},right:{x:-Math.cos(t),z:-Math.sin(t)}};
  const room=bumperClearance(e,axis,speed,targets);
  if(Math.abs(room)>.015){e.setRotation({x:0,y:yaw});s.actualTurn=angle(yaw-previous)*Math.sign(room);if(Math.abs(room)<Math.abs(speed))collisionRoom=room;speed=room;}
 }
 // The sensor reaches the authored bumper; the physical stop is .10 blocks
 // inset. Hold the signed impact nose/tail dive while touching, even when
 // the driver releases the pedal. Valid low steps never enter this state.
 const beforeContactDive=s.contactDive??0;
 const finalAxis=aim(e), hitSense=Math.sign(requested)||Math.sign(actual)||Math.sign(recentApproach)||Math.sign(s.impactTravel??0);
 const touching=sign=>!!sign&&Math.abs(bumperClearance(e,finalAxis,sign*.018,targets,true))<.009;
 const hitTouch=touching(hitSense);
 const struckNow=hitSense?vehicleContact(e.location,finalAxis,hitSense,.05,targets)?.b.car:undefined;
 const isVehicleImpact=!!struckNow||immediateClosing>.035;
 const impactSpeed=isVehicleImpact?immediateClosing:Math.max(0,actual*hitSense,preGuardSpeed*hitSense,recentApproach*hitSense,(s.impactTravel??0)*hitSense);
 const bumperLimited=hitSense&&Math.abs(requested)-Math.abs(collisionRoom)>.016&&s.stepTrace?.reason!=="ok";
 const atStop=bumperLimited&&Math.abs(collisionRoom)<=.04;
 // If the bumper hit lies farther than this body's current contact point,
 // take the remaining allowed travel, then transfer the saved approach speed
 // directly into negative velocity next tick. A valid step never arms recoil.
 if(bumperLimited&&!atStop&&!hitTouch&&impactSpeed>=.045&&!s.pendingSourceImpact&&!isVehicleImpact){
  const o=e.location,dir={x:finalAxis.forward.x*hitSense,z:finalAxis.forward.z*hitSense};
  s.pendingSourceImpact={tick:system.currentTick,x:o.x,z:o.z,dir,sign:hitSense,room:Math.abs(collisionRoom),speed:impactSpeed};
 }
 if(hitSense&&Math.max(Math.abs(requested),impactSpeed)>.02&&(hitTouch||atStop||immediateClosing>.035)&&s.stepTrace?.reason!=="ok"){
  const targetDive=collisionDiveTarget(hitSense,impactSpeed);
  const struck=struckNow;
  if(hitTouch&&!struck&&!immediateClosing)pumpImpactExplosion(e,s,finalAxis,hitSense,impactSpeed);
  if(hitTouch&&!struck&&!immediateClosing)breakBrittleContact(e,s,system.currentTick,finalAxis,hitSense,canCrush,
    (b,dir)=>roadMarker(b)||oneBlockTread(e,e.location,b,dir));
  crashSound(e,s,impactSpeed,hitSense,struck??(immediateClosing>.035?contact?.b.car:undefined));
  startCrashRebound(s,hitSense,impactSpeed,struck?.id??(immediateClosing>.035?contact?.b.car?.id:undefined));
  s.contactDive=Math.sign(s.contactDive??0)===hitSense?hitSense*Math.max(Math.abs(s.contactDive),Math.abs(targetDive)):targetDive;
  if(!s.crashDamageLatched&&queueCrashDamage(e,s,impactSpeed)){
   s.crashDamageLatched=true;
   const targetRec=struck?cars.get(struck.id):undefined;
   if(targetRec)queueCrashDamage(struck,targetRec.s,impactSpeed);
  }
 }else if(s.contactDive&&!(Math.sign(s.contactDive)===hitSense?hitTouch:touching(Math.sign(s.contactDive))))releaseCrashContact(s);
 // A car that was nudged apart before the next sensor tick also releases
 // the latch; time cooldown still prevents repeated collision damage.
 if(!s.contactDive&&!hitTouch){s.crashDamageLatched=false;s.reboundLatched=false;s.crashSoundLatched=false;s.pumpBlastLatched=false;}
 if(Math.abs(beforeContactDive)>6&&Math.abs(s.contactDive??0)<=6)armCrashLanding(s,beforeContactDive);
 if(crashReboundMotion(e,s))return;
 s.speedCommand=speed;
 const f=finalAxis.forward, sign=Math.sign(requested);
 writeMotionGuard(e,s,{x:f.x*sign,z:f.z*sign},Math.abs(requested),Math.abs(speed));
 captureBrittleDrive(e,s,system.currentTick,active,finalAxis,speed);
 rememberFragileTravel(e,s,system.currentTick,active,finalAxis,speed,requested);
 applyHorizontalVelocity(e,f.x*speed,f.z*speed);
}

// Independent downward raycasts at the four authored hub centers. This only
// articulates client bones; the native seat, cameras, movement and hitboxes stay put.
function suppressWallLift(samples,dir){
 if(!dir)return;
 const start=dir>0?0:2, trail=start^2;
 for(let i=0;i<2;i++){
  const lead=start+i, rear=samples[trail+i]??samples[(trail+i)^1]??0;
  // A leading tire hit against a rejected riser is not a physical contact
  // on the upper surface. Keep downslope travel and the opposite axle intact.
  if(samples[lead]!==undefined&&samples[lead]>rear+.055)samples[lead]=rear;
 }
}
// Finite passenger-car suspension travel measured relative to the
// articulated wheel arch, not to the native root collision box.
const MAX_DROOP=.22, MAX_COMPRESSION=.20, MAX_CHASSIS_ROLL=18;
const wheelDroop=()=>MAX_DROOP;
const HEAVE_MIN=-.71875, HEAVE_MAX=.71875;
function suspensionHub(w,pitch,roll,heave=0){
 const rad=Math.PI/180;
 return heave-w.right*Math.sin(roll*rad)*Math.cos(pitch*rad)+w.forward*Math.sin(pitch*rad);
}
function supportPlane(samples,WHEEL_ANCHORS){
 const contact=samples.filter(x=>x!==undefined).sort((a,b)=>a-b);
 const pose={body_pitch:0,body_roll:0,body_heave:0};
 const grounded=contact.length>0&&contact.at(-1)>-.68;
 if(!grounded)return {pose,contact,grounded};
 const m=contact.length>>1,middle=contact.length%2?contact[m]:(contact[m-1]+contact[m])/2;
 // A missing floor is a suspended corner, not a contact at the
 // median height. Bias the body toward the unloaded corner but keep
 // suspension travel bounded independently.
 const floor=samples.map(x=>x??(contact.length>=2?middle-.46:middle));
 // Three wheels on the upper plane still carry most of the weight.
 // Allow the lone unloaded corner to lower the chassis moderately
 // rather than either leaving the chassis flat or following a full drop.
 if(contact.length===4&&contact[1]-contact[0]>.25&&contact[3]-contact[1]<.13){
  const low=floor.indexOf(contact[0]);
  const upper=(contact[1]+contact[2]+contact[3])/3;
  floor[low]=Math.max(floor[low],upper-.46);
 }
 const [fl,fr,rl,rr]=floor;
 const wheelbase=WHEEL_ANCHORS[0].forward-WHEEL_ANCHORS[2].forward;
 const track=WHEEL_ANCHORS[1].right-WHEEL_ANCHORS[0].right;
 const rad=180/Math.PI;
 pose.body_pitch=clamp(Math.atan2((fl+fr-rl-rr)*.5,wheelbase)*rad,-15,15);
 pose.body_roll=clamp(Math.atan2((fl+rl-fr-rr)*.5,track)*rad,-MAX_CHASSIS_ROLL,MAX_CHASSIS_ROLL);
 pose.body_heave=clamp(floor.reduce((x,y)=>x+y,0)/4,HEAVE_MIN,HEAVE_MAX);
 return {pose,contact,grounded};
}
function loadedHeave(samples,pitch,roll,heave,WHEEL_ANCHORS){
 // Upper supporting tires may compress a little, but should not pass
 // through the wheel wells. Lower tires may instead run out of droop.
 for(const [i,w] of WHEEL_ANCHORS.entries())if(samples[i]!==undefined)
  heave=Math.max(heave,samples[i]-suspensionHub(w,pitch,roll)-MAX_COMPRESSION);
 return clamp(heave,HEAVE_MIN,HEAVE_MAX);
}
function suspensionTravel(sample,hub,grounded,droop){
 if(!grounded)return Math.max(hub-droop,-.035);
 return sample===undefined?hub-droop:Math.max(sample,hub-droop);
}
function landingRebound(s,t){
 const b=s.landingBounce;
 if(!b)return {pitch:0,heave:0};
 const age=t-b.tick;
 if(age>=22){s.landingBounce=undefined;return {pitch:0,heave:0};}
 const wave=Math.sin(age*2*Math.PI/7)*Math.pow(.86,age);
 return {pitch:b.pitch*wave,heave:-b.heave*wave};
}
function startLandingBounce(s,t,strength){
 s.landingBounce={tick:t,pitch:2.1*strength,heave:.075*strength};
 s.suspensionAt=t+1;
}
function suspension(e,s,moving){
 const WHEEL_ANCHORS=profileFor(e).wheels;
 const t=system.currentTick;
 if(s.rollover||s.overturned){
  const angle=s.rollover?rolloverAngle(s.rollover,t):s.overturned;
  const sign=s.rollover?.sign??Math.sign(s.overturned);
  set(e,s,"body_roll",Math.round(encodeRoll(angle,sign)*256)/256);
  for(const k of ["body_pitch","body_heave","brake_dive"])set(e,s,k,0);
  for(const w of WHEEL_ANCHORS){set(e,s,"travel_"+w.key,0);set(e,s,"camber_"+w.key,0);}
  s.suspensionAt=t+1;
  return;
 }
 if(t<(s.suspensionAt??0))return;
 const cadence=s.landingBounce||s.impactPose||t<(s.crashLanding?.until??0)||Math.abs(s.contactDive??0)>.05||s.landingFall?1:moving?2:6;
 s.suspensionAt=t+cadence;
 const a=aim(e),at=e.location,h=[];
 const probeHeight=1.28, maxRise=1.125, maxDrop=1.20;
 for(const w of WHEEL_ANCHORS){
  try{
   const wx=at.x+w.right*a.right.x+w.forward*a.forward.x;
   const wz=at.z+w.right*a.right.z+w.forward*a.forward.z;
   const hit=e.dimension.getBlockFromRay({x:wx,y:at.y+probeHeight,z:wz},
    {x:0,y:-1,z:0},{maxDistance:Math.ceil(probeHeight+maxDrop),includeLiquidBlocks:false,includePassableBlocks:false});
   // BDS returns an Up hit on a full block with faceLocation.y wrapped
   // to zero. Half slabs retain .5; use the actual full-block top for Up.
   const dy=hit?.faceLocation.y;
   const top=hit?.face==="Up"&&Math.abs(dy)<1e-6?1:dy;
   let v=hit?.face==="Up"&&!roadMarker(hit.block)?hit.block.location.y+top-at.y:NaN;
   if(!Number.isFinite(v)||v < -maxDrop||v > maxRise){
    // Whole cubes have an exact integer top, including during a one-cell snap.
    for(let y=Math.floor(at.y+maxRise)-1;y>=Math.floor(at.y-maxDrop)-1;y--){
     const b=e.dimension.getBlock({x:Math.floor(wx),y,z:Math.floor(wz)});
     const upper=e.dimension.getBlock({x:Math.floor(wx),y:y+1,z:Math.floor(wz)});
     if(isCubicTread(b)&&(upper?.isAir||roadMarker(upper))){v=y+1-at.y;break;}
    }
   }
   h.push(Number.isFinite(v)&&v>=-maxDrop&&v<=maxRise?v:undefined);
  }catch{h.push(undefined);}
 }
 const oldAt=s.suspensionOrigin;s.suspensionOrigin={x:at.x,y:at.y,z:at.z};
 const snap=s.stepArticulation?.kind==="up"&&s.stepArticulation.tick===t;
 const rootDelta=oldAt?at.y-oldAt.y:snap?(s.stepTrace?.lift??0):0;
 const travel=oldAt?Math.hypot(at.x-oldAt.x,at.z-oldAt.z):0;
 const deltaY=oldAt?at.y-oldAt.y:0;
 const sense=Math.sign(s.speedCommand??0)||Math.sign((e.getVelocity().x*a.forward.x+e.getVelocity().z*a.forward.z));
 if(moving&&sense&&travel>.035&&deltaY<-.20&&deltaY>=-1.15&&h.filter(x=>x!==undefined).length>=2&&h.some(x=>Math.abs(x)<.30)){
  // The native root already moved down. Preserve axle pitch through the step.
  if(s.stepArticulation?.kind!=="down"||t-s.stepArticulation.tick>12)
   s.stepArticulation={tick:t,sign:-sense,kind:"down"};
 }
 if(!(s.stepArticulation?.kind==="up"&&t-s.stepArticulation.tick<8))suppressWallLift(h,s.visualStopAxle);
 const {pose:blended,contact,grounded}=supportPlane(h,profileFor(e).wheels);
 // Detect actual airborne -> supported transitions, not ordinary wheel
 // articulation on a one-block ramp. The recovery is visual, not a new jump.
 if(!grounded&&e.isOnGround===false){
  const vy=e.getVelocity().y;
  s.landingFall=Math.max(s.landingFall??0,Math.max(0,-vy),Math.max(0,-deltaY)/cadence);
 }else if(grounded&&s.landingFall>.09){
  startLandingBounce(s,t,clamp(s.landingFall/.30,.35,1));
  if(s.landingFall>.45)queueCrashDamage(e,s,s.landingFall*.8,"fall");
  s.landingFall=0;
 }else if(grounded)s.landingFall=0;
 // On a discrete one-cell root transition, contacts can skip an entire
 // frame. A short pitch envelope bridges that gap, never on a failed climb.
 const step=s.stepArticulation;
 if(step){
  const age=t-step.tick;
  if(age>=16)s.stepArticulation=undefined;
  else{
   const pulse=12*Math.min(1,(age+2)/4)*Math.max(0,1-Math.max(0,age-4)/12);
   const physical=blended.body_pitch;
   if(physical*step.sign>=0)blended.body_pitch=step.sign*Math.max(Math.abs(physical),pulse);
   else if(age<5)blended.body_pitch=step.sign*pulse;
  }
 }
 const turn=s.cornerRoll??0;
 const goal=grounded&&contact.length>=2?clamp(-(s.actualTurn??0)*8*Math.min(Math.abs(s.speedCommand??0),.6),-4.5,4.5):0;
 s.cornerRoll=turn+(goal-turn)*(1-Math.pow(.76,cadence));
 blended.body_roll=clamp(blended.body_roll+s.cornerRoll,-MAX_CHASSIS_ROLL,MAX_CHASSIS_ROLL);
 const gain=1-Math.pow(.75,cadence),cache=(s.suspension??={});
 const rebase=moving&&Math.abs(rootDelta)>.14&&Math.abs(rootDelta)<1.21;
 // Solve body first. A wheel's droop must be measured relative to the
 // actual (smoothed) body position to avoid extra extension on a step.
 for(const k of ["body_pitch","body_roll","body_heave"]){
  let last=cache[k]??0;
  if(k==="body_heave"&&rebase)last=clamp(last-rootDelta,HEAVE_MIN,HEAVE_MAX);
  cache[k]=Math.abs(blended[k]-last)<.004?blended[k]:last+(blended[k]-last)*gain;
 }
 const basePitch=cache.body_pitch-(s.brake_dive??0),roll=cache.body_roll;
 if(grounded)cache.body_heave=loadedHeave(h,basePitch,roll,cache.body_heave,profileFor(e).wheels);
 const bounce=landingRebound(s,t);
 const bodyPitch=clamp(cache.body_pitch+bounce.pitch,-15,15),pitch=bodyPitch-(s.brake_dive??0);
 let bodyHeave=clamp(cache.body_heave+bounce.heave,HEAVE_MIN,HEAVE_MAX);
 if(grounded)bodyHeave=loadedHeave(h,pitch,roll,bodyHeave,profileFor(e).wheels);
 for(const [k,value] of [["body_pitch",bodyPitch],["body_roll",roll],["body_heave",bodyHeave]])
  set(e,s,k,Math.round(value*256)/256);
 const axleAir=[false,false];
 for(const [i,w] of WHEEL_ANCHORS.entries()){
  const floor=h[i],hub=suspensionHub(w,pitch,roll,bodyHeave);
  const droop=wheelDroop(w);
  const k="travel_"+w.key, goal=clamp(suspensionTravel(floor,hub,grounded,droop),-1.203125,maxRise);
  const prev=cache[k]??0,last=rebase?clamp(prev-rootDelta,-1.203125,maxRise):prev;
  let next=(snap&&floor!==undefined&&grounded)||Math.abs(goal-last)<.004?goal:last+(goal-last)*gain;
  // A finite rebound stop: even as the root/body moves, the wheel
  // cannot extend beyond the arch by more than MAX_DROOP. A real ground
  // surface that rises into its path takes precedence over smoothing.
  next=Math.max(next,hub-droop,grounded&&floor!==undefined?floor:-Infinity);
  const maxTravel=Math.max(hub+MAX_COMPRESSION,grounded&&floor!==undefined?floor:-Infinity);
  next=clamp(Math.min(next,maxTravel),-1.203125,maxRise);
  cache[k]=next;set(e,s,k,Math.round(next*256)/256);
  if(floor!==undefined&&next-floor>.035)axleAir[i<2?0:1]=true;
  const ck="camber_"+w.key,opposite=h[i^1];
  const camber=grounded&&floor!==undefined&&opposite!==undefined?(floor-opposite)*(i%2?-1:1)*2:0;
  const cg=clamp(camber,-3,3),cp=cache[ck]??0;
  cache[ck]=Math.abs(cg-cp)<.004?cg:cp+(cg-cp)*gain;
  set(e,s,ck,Math.round(cache[ck]*256)/256);
 }
 // The high-impact rear wheels must actually regain contact before the
 // body rebounds. This avoids shaking while the rear is still suspended.
 const land=s.crashLanding;
 if(land){
  const axle=land.axle,k=axle*2;
  if(t>=land.until)s.crashLanding=undefined;
  else if(s.axleAir?.[axle]&&!axleAir[axle]&&h[k]!==undefined&&h[k+1]!==undefined){
   startLandingBounce(s,t,land.strength);s.crashLanding=undefined;
  }
 }
 s.axleAir=axleAir;
}

function smokeWreck(e,s){
 if(!isWreck(s)){s.nextWreckSmoke=undefined;return;}
 const t=system.currentTick;
 if(t<(s.nextWreckSmoke??0))return;
 s.nextWreckSmoke=t+11;
 try{
  const point=chassisPoint(e,s,[0,1.22,2.05]);
  e.dimension.spawnParticle("minecraft:campfire_smoke_particle",point);
 }catch(err){if(!s.wreckSmokeWarned){console.warn("[Santana wreck smoke] "+err);s.wreckSmokeWarned=true;}}
}
function smokeExhaust(e,s,throttle){
 if(s.phase!=="running"){s.nextExhaust=undefined;return;}
 const t=system.currentTick;
 if(s.nextExhaust===undefined){s.nextExhaust=t+15;return;}
 if(t<s.nextExhaust)return;
 s.nextExhaust=t+(throttle>.2?16:23);
 const a=aim(e),at=e.location;
 const {right,up,back}=profileFor(e).exhaust;
 try{
  e.dimension.spawnParticle("minecraft:basic_smoke_particle",{
   x:at.x+right*a.right.x-back*a.forward.x,
   y:at.y+up,
   z:at.z+right*a.right.z-back*a.forward.z
  });
 }catch(err){if(!s.exhaustWarned){console.warn("[Santana exhaust] "+err);s.exhaustWarned=true;}}
}

// Mechanical switch positions survive ignition-off; replicated lamps are
// effective circuit outputs only. 3 is the parking/position light detent.
const carConfigKey=NS+"driver_config_v1";
function ignitionPowered(s){return s.phase==="running"||s.phase==="starting";}
function loadReliefPowered(s){return s.phase==="running";}
const MAIN_LIGHT_MODES=[0,1,2,4,5];
const hasHighBeam=mode=>mode===2||mode===5||mode===6;
const hasRoadBeam=mode=>mode===1||mode===2||mode===4||mode===5||mode===6;
const hasFog=mode=>mode===4||mode===5;
function lightSwitch(car,s){
 const mode=s.lightSwitch??car.getProperty(NS+"headlights")??0;
 return MAIN_LIGHT_MODES.includes(mode)||mode===3?mode:0;
}
function turnSwitch(car,s){return s.turnSwitch??turnSide(car);}
function beamFlash(s,now=system.currentTick){return (s.beamFlashUntil??-1)>now;}
function effectiveHeadlight(s,mode,now=system.currentTick){
 if(beamFlash(s,now)){
  // 6 is a momentary high beam with no position lamps (switch off).
  // In a fog detent, keep the front fog lamps on during a flash.
  return mode===0?6:hasFog(mode)&&loadReliefPowered(s)?5:2;
 }
 return mode===0?0:mode===3||!loadReliefPowered(s)?3:mode;
}
function syncElectrical(car,s){
 const mode=isWreck(s)?0:effectiveHeadlight(s,lightSwitch(car,s));
 set(car,s,"headlights",mode);
 const turn=!isWreck(s)&&ignitionPowered(s)?turnSwitch(car,s):0;
 if(s.electricalTurn!==turn||turnSide(car)!==turn){
  car.triggerEvent(NS+(turn<0?"direction_left":turn>0?"direction_right":"direction_off"));
  if(s.electricalTurn!==turn&&!car.getProperty(NS+"hazard_on"))s.hazardEpoch=undefined;
  s.electricalTurn=turn;
 }
 return turn;
}
function saveDriverConfig(car,s,overrides={}){
 try{
  car.setDynamicProperty(carConfigKey,JSON.stringify({gear:s.selector===-1?-1:1,
      turn:turnSwitch(car,s),hazard:car.getProperty(NS+"hazard_on")===true,
      light:lightSwitch(car,s),...(s.savedDriverConfig??{}),...overrides}));
  s.savedDriverConfig=JSON.parse(car.getDynamicProperty(carConfigKey));
 }catch{}
}
function loadDriverConfig(car,s){
 if(s.configLoaded)return;
 s.configLoaded=true;
 s.selector=1;s.lightSwitch=lightSwitch(car,s);s.turnSwitch=turnSide(car);
 try{
  const raw=car.getDynamicProperty(carConfigKey);
  if(typeof raw!=="string"){saveDriverConfig(car,s);return;}
  const config=JSON.parse(raw);
  s.savedDriverConfig=config;
  if(config.gear===-1)s.selector=-1;
  if(typeof config.hazard==="boolean"&&car.getProperty(NS+"hazard_on")!==config.hazard)set(car,s,"hazard_on",config.hazard);
  if(MAIN_LIGHT_MODES.includes(config.light)||config.light===3)s.lightSwitch=config.light;
  if([-1,0,1].includes(config.turn))s.turnSwitch=config.turn;
 }catch{}
}
function drive(e,s){
 loadOverturned(e,s);
 loadDriverConfig(e,s);
 const rider=findSeat(e,"door_front_l")?.getComponent(RIDE)?.getRiders().find(p=>p.typeId==="minecraft:player");
 const id=rider?.id, now=system.currentTick;
 // Ignition state belongs to the vehicle, not to its current seat occupant.
 if(s.phase===undefined){
  const stored=e.getDynamicProperty(IGNITION_STATE);
  const inserted=insertedIgnitionKey(e);
  const resume=stored==="on"&&!!inserted&&inserted.key===e.getDynamicProperty(VEHICLE_KEY)&&!isWreck(s)&&!s.overturned&&(s.fuel??0)>0;
  s.phase=resume?"running":"off";
  s.startedAt=resume?now-IGNITION_SOUND_TICKS:now;
  e.triggerEvent(NS+(resume?"unlock_drive":"lock_drive"));
  if(stored==="on"&&!resume)saveIgnitionState(e,"off");
 }
 if(id!==s.driver){
  if(!id&&s.driver){s.coasting=true;s.coastStarted=now;s.parkedSince=undefined;}
  if(id)s.coasting=false;
  s.driver=id;s.turnReturn=undefined;
 }
 // Retry only a previously requested manual removal, never dismount.
 if(s.phase==="off"&&now%20===0)returnParkedIgnitionKey(e,s);
 if(s.phase==="starting"&&now-s.startedAt>=START_TICKS){
  // Propulsion unlocks independently of the unmodified ignition clip.
  s.phase="running";e.triggerEvent(NS+"unlock_drive");
 }
 if(s.ignitionVoices&&now-s.startedAt>=IGNITION_SOUND_TICKS)s.ignitionVoices=undefined;
 if(s.overturned&&s.phase!=="off")stopForCondition(e,s,rider,"overturned_hint");
 if(isWreck(s)&&s.phase!=="off")stopForCondition(e,s,rider,"durability_empty");
 const active=s.phase==="running"&&!s.overturned, at=e.location;
 const poweredTurn=syncElectrical(e,s);
 const delta=s.lastLoc?{x:at.x-s.lastLoc.x,z:at.z-s.lastLoc.z}:{x:0,z:0};
 s.lastLoc={x:at.x,z:at.z};
 const f0=aim(e).forward, displacement=Math.hypot(delta.x,delta.z);
 s.impactTravel=displacement<1.5?delta.x*f0.x+delta.z*f0.z:0;
 const kmh=(active||s.coasting)&&displacement<1.5?clamp(displacement*72/1.3195,0,180):0;
 const roll=(active||s.coasting)&&displacement<1.5?clamp(delta.x*f0.x+delta.z*f0.z,-1.5,1.5):0;
 let input;
 try{input=rider?.inputInfo.getMovementVector();}catch(err){
  if(rider&&!s.inputWarned){console.warn("[Santana driver input] "+err);s.inputWarned=true;}
 }
 // Cranking locks propulsion, not the steering rack. Visual wheel
 // rotation remains available to the seated driver before unlock.
 const steeringEnabled=!!id&&(active||s.phase==="starting");
 const full=active&&!s.rollover?clamp(input?.y??0,-1,1):0, rawSteer=steeringEnabled&&!s.rollover?clamp(input?.x??0,-1,1):0;
 if(id&&(input?.y??0)>.15&&!active&&!s.rollover&&now-(s.lastEngineHint??-999)>=40){
  s.lastEngineHint=now;requireRunning(rider,s);
 }
 let keyboard=false;
 try{keyboard=rider?.inputInfo.lastInputModeUsed==="KeyboardAndMouse";}catch{}
 // Keyboard diagonal vectors are normalized by the engine (A -> .707
 // once W is pressed); the digital steering axis must stay independent.
 const steer=keyboard&&Math.abs(rawSteer)>.15?Math.sign(rawSteer):rawSteer;
 const pedalGas=full>.04?full:0, brakePedal=id&&(input?.y??0)<-.04?clamp(-input.y,0,1):0;
 const throttle=pedalGas*(s.selector??1);
 s.filteredSteer=steeringEnabled?(s.filteredSteer??0)+(steer-(s.filteredSteer??0))*.42:0;
 const vel=e.getVelocity(), horizontal=Math.hypot(vel.x,vel.z);
 if(s.coasting&&(horizontal<.008||now-s.coastStarted>=180))s.coasting=false;
 if(id||s.coasting||s.collisionSkid||s.collisionRebound||s.rollover||s.overturned||horizontal>.008)s.parkedSince=undefined;
 else s.parkedSince??=now;
 let exiting=false;
 const guard=s.exitGuard, recent=guard?.p;
 if(recent?.isValid&&recent.dimension.id===e.dimension.id){
  const p=recent.location, right=aim(e).right, dx=p.x-at.x,dz=p.z-at.z;
  const side=dx*right.x+dz*right.z, fore=dx*f0.x+dz*f0.z;
  exiting=now<guard.until||(Math.abs(side)<1.42&&Math.abs(fore)<3.30&&p.y-at.y>-.20&&p.y-at.y<1.43);
 }
 if(guard&&!exiting)s.exitGuard=undefined;
 setParkedCollision(e,s,!exiting&&!id&&!s.coasting&&!s.collisionSkid&&!s.collisionRebound&&!s.rollover&&!s.overturned&&(s.parkedCollision||(s.parkedSince!==undefined&&now-s.parkedSince>=4)));
 const longitudinal=vel.x*f0.x+vel.z*f0.z;
 const braking=!isWreck(s)&&!!id&&brakePedal>.04;
 // Body pitch from terrain stays untouched. Only the rendered chassis
 // noses down under strong forward braking; braking in reverse sinks the tail.
 const diveGoal=active&&brakePedal>.82&&Math.abs(longitudinal)>.022?
     Math.sign(longitudinal)*(longitudinal>0?3.25:2.4)*clamp((brakePedal-.82)/.18,0,1)*clamp(Math.abs(longitudinal)/.13,0,1):0;
 // Applied after movement resolves both wall/vehicle contact and braking. 

 const reversing=ignitionPowered(s)&&s.selector===-1;
 set(e,s,"brake_pedal",Math.round(brakePedal*100)/100);

 // Replicate physical brightness, rather than making the render pass appear
 // or disappear as soon as a Boolean is delivered to the client.
 const roadLamps=!isWreck(s)&&lightSwitch(e,s)!==0;
 const dimRed=7/15; // Texture indices 0-15 correspond to frames 1-16.
 for(const [k,goal] of [["brake_filament",braking?1:(roadLamps?dimRed:0)],
                       ["tail_filament",roadLamps?dimRed:0],["reverse_filament",reversing?1:0]]){
  const prior=s[k]??0;
  const next=prior<goal?Math.min(goal,prior+.25):Math.max(goal,prior-149/1024);
  set(e,s,k,Math.round(next*1024)/1024);
 }
 const hazard=!isWreck(s)&&(e.getProperty(NS+"hazard_on")===true||poweredTurn!==0);
 if(hazard)s.hazardEpoch??=now;
 else s.hazardEpoch=undefined;
 // A constant 14-tick period: 7 visibly lit ticks, 7 at dim idle.
 // Seed the first pulse at the same floor as the following pulses.
 const flashAge=unlockFlashAge(e,s,now);
 const confirmation=flashAge>=0;
 const phase=confirmation?flashAge%14:hazard?(now-s.hazardEpoch)%14:0;
 const supply=(hazard||confirmation)&&phase<4, floor=hazard&&!confirmation?68/1024:0;
 const filament=clamp(Math.max(s.hazard_filament??0,floor)+(supply?352/1024:-.25),floor,1);
 set(e,s,"hazard_filament",Math.round(filament*1024)/1024);
 // Match the telltales and exterior: treat the lowest glowing frame as dim.
 // Click on that shared visible state transition, not on filament decay start.
 const visible=filament>68/1024;
 if(visible!==(s.hazardAudible??false)){
  s.hazardAudible=visible;
  hazardRelay(e,visible);
 }
 const yawBefore=e.getRotation().y;
 moveByInput(e,active&&!!id,throttle,s.filteredSteer,s.coasting,s,brakePedal);
 autoCancelTurn(e,s,rider,active&&!!id,s.filteredSteer,angle(e.getRotation().y-yawBefore));
 if(s.overturned&&s.phase!=="off")stopForCondition(e,s,rider,"overturned_hint");
 const impactPose=crashPoseGoal(s),bodyDiveGoal=s.rollover||s.overturned?0:impactPose||s.contactDive||diveGoal,dive=s.diveNow??0;
 s.diveNow=dive+(bodyDiveGoal-dive)*(Math.abs(bodyDiveGoal)>Math.abs(dive)?.47:.24);
 if(Math.abs(s.diveNow)<.012)s.diveNow=0;
 set(e,s,"brake_dive",Math.round(s.diveNow*256)/256);
 suspension(e,s,active||s.coasting||horizontal>.025);
 // Replace a still-visible terrain diagnostic when the actual obstruction is
 // another vehicle; do not leave the misleading headroom message on screen.
 if(rider&&s.stepTrace?.reason==="vehicle"&&now-(s.stepHudAt??-999)<60){
  try{rider.onScreenDisplay.setActionBar({translate:"xiyi_santana.contact.vehicle"});}catch{}
  s.stepHudAt=undefined;
 }
 if(rider&&s.stepTrace&&Math.abs(s.stepTrace.actual)<.075&&s.stepTrace.reason!=="ok"&&s.stepTrace.reason!=="vehicle"){
  s.stepBlockedTicks=(s.stepBlockedTicks??0)+1;
  if(s.stepBlockedTicks>=9&&now-(s.stepHudAt??-999)>=20){
   s.stepHudAt=now;
   const q=s.stepTrace, f=v=>Number.isFinite(v)?v.toFixed(2):"—";
   try{rider.onScreenDisplay.setActionBar({translate:"xiyi_santana.step."+q.reason,
                with:[f(q.rootY),f(q.edge),f(Math.abs(q.allowed??0))]});}catch{}
  }
 }else s.stepBlockedTicks=0;
 const pedal=active?Math.abs(throttle):0;
 const rpm=active?clamp(700+kmh*38+pedal*1800,0,6350):s.phase==="starting"?220:0;
 const gear=active&&s.selector===-1?-1:kmh<.8?(pedal>.1?(throttle<0?-1:1):0):roll<-.013?-1:kmh<15?1:kmh<28?2:kmh<44?3:kmh<64?4:5;
 s.motion=kmh;
 set(e,s,"speed",Math.round(kmh*10)/10);
 set(e,s,"spin",Math.round(roll*1000)/1000);
 set(e,s,"rpm",Math.round(rpm));
 set(e,s,"throttle",Math.round(pedal*100)/100);
 smokeExhaust(e,s,pedal);
 smokeWreck(e,s);
 set(e,s,"gear",active?gear:0);
 set(e,s,"steer",(Math.round(s.filteredSteer*100)/100)||0);
 tickVehicleCondition(e,s,rider,displacement,pedal);
}

function section(p,e){
 const h=p.getHeadLocation(), v=p.getViewDirection(), o=e.location, a=aim(e);
 const dx=h.x-o.x,dz=h.z-o.z;
 const lx=dx*a.right.x+dz*a.right.z, lz=-(dx*a.forward.x+dz*a.forward.z);
 const vx=v.x*a.right.x+v.z*a.right.z,vz=-(v.x*a.forward.x+v.z*a.forward.z);
 let lo=0,hi=6; const bound=[[-1.13,1.13,lx,vx],[-2.94,2.94,lz,vz],[.19,1.86,h.y-o.y,v.y]];
 for(const [mn,mx,b,d] of bound){
  if(Math.abs(d)<1e-6){if(b<mn||b>mx){lo=hi+1;break;}continue;}
  const s=(mn-b)/d,t=(mx-b)/d;lo=Math.max(lo,Math.min(s,t));hi=Math.min(hi,Math.max(s,t));
 }
 const z=lo<=hi?lz+lo*vz:lz;
 const x=lo<=hi?lx+lo*vx:lx;
 if(z>1.83)return {key:"trunk",seat:false};
 if(z<-1.04)return null;
 const key="door_"+(z<(e.typeId==="xiyi_jetta:gli_2025"?.36:.44)?"front_":"rear_")+(lx<-.35||(lx<=.35&&x<0)?"l":"r");
 // When the door is already open, a ray through the lower doorway can select the visible cushion.
 const seatY=h.y-o.y+lo*v.y;
 return {key,seat:lo<=hi&&seatY>.60&&seatY<1.22&&e.getProperty(NS+key)&&v.y<-.07};
}
// Compare the swept-open door panel with the unobstructed cabin aperture.
function openDoorAim(p,car,k){
 if(k==="trunk"||!car.getProperty(NS+k))return undefined;
 const a=aim(car), head=p.getHeadLocation(), d=p.getViewDirection(), o=car.location;
 const sign=k.endsWith("_l")?-1:1;
 const x=((head.x-o.x)*a.right.x+(head.z-o.z)*a.right.z)*sign;
 const z=-((head.x-o.x)*a.forward.x+(head.z-o.z)*a.forward.z);
 const dx=(d.x*a.right.x+d.z*a.right.z)*sign, dz=-(d.x*a.forward.x+d.z*a.forward.z);
 const y=head.y-o.y, rear=k.includes("_rear_"), a0=(rear?47:52)*Math.PI/180;
 const hx=1.09,hz=rear?.158:-1.222, ex=Math.sin(a0),ez=Math.cos(a0);
 const opening=dx<-.06&&x>1.05?(1.03-x)/dx:Infinity;
 const across=dx*ez-dz*ex;
 if(Math.abs(across)>.00001){
  const t=((hx-x)*ez-(hz-z)*ex)/across;
  const along=((hx-x)*dz-(hz-z)*dx)/across;
  if(t>=0&&t<=5.4&&t<=opening+.08&&along>=-.05&&along<=(rear?1.16:1.31)&&y+t*d.y>.30&&y+t*d.y<1.65)return "door";
 }
 const yy=y+opening*d.y, zz=z+opening*dz;
 if(opening>=0&&opening<=5.4&&yy>.52&&yy<1.64&&zz>(rear?.48:-.99)&&zz<(rear?1.46:.34))return "seat";
}
function syncDoorTarget(car,part){
 const k=DOOR_IDS[sourceType(part)];
 if(!k||k==="trunk"||FOLLOW_TARGETS[part.typeId]?.handle)return;
 part.triggerEvent(NS+(car.getProperty(NS+k)?"latch_opened":"latch_closed"));
}
function toggle(car,k,actor){
 const opened=!car.getProperty(NS+k);
 car.setProperty(NS+k,opened);
 if(actor)actionHint(actor,k+(opened?"_opened":"_closed"));
 if(k!=="trunk"){
  const latch=car.getComponent(RIDE).getRiders().find(p=>DOOR_IDS[p.typeId]===k);
  const key=NS+"latch_"+k;
  const follower=cars.get(car.id)?.s.followers?.[key];
  if(follower?.isValid)syncDoorTarget(car,follower);
  else latch?.triggerEvent(NS+(opened?"latch_opened":"latch_closed"));
 }
 const loc=car.location, a=aim(car), x=k.endsWith("_l")?-0.95:k.endsWith("_r")?0.95:0;
 const z=k==="trunk"?2.42:k.includes("rear") ? .82 :-.5;
 const at={x:loc.x+a.right.x*x-a.forward.x*z,y:loc.y+1,z:loc.z+a.right.z*x-a.forward.z*z};
 const name=NS+(opened?"door_open":"door_close");
 if(opened)car.dimension.playSound(name,at,{volume:.74,pitch:k==="trunk" ? .87 :1});
 else system.runTimeout(()=>{try{if(car.isValid&&!car.getProperty(NS+k))car.dimension.playSound(name,at,{volume:.84,pitch:k==="trunk" ? .87 : 1});}catch{}},6);
}
function findSeat(car,k){
 return car.getComponent(RIDE).getRiders().find(x=>SEAT_IDS[x.typeId]===k);
}
function seatsOccupied(car,k){
 const mount=findSeat(car,k);
 return {mount,taken:mount?.getComponent(RIDE)?.getRiders().some(x=>x.typeId==="minecraft:player")};
}
function actionHint(p,k){
 if(!p)return;
 lastVehicleHint.set(p.id,system.currentTick);
 try{p.onScreenDisplay.setActionBar(controlText(k));}catch{}
}
function gearHint(p,selected,wait=false){
 actionHint(p,wait?"shift_wait":selected<0?"gear_r":"gear_d");
}
function looksAtShifter(p,car){
 const h=p.getHeadLocation(),v=p.getViewDirection(),o=car.location,a=aim(car);
 const dx=h.x-o.x,dz=h.z-o.z;
 const x=dx*a.right.x+dz*a.right.z,z=dx*a.forward.x+dz*a.forward.z;
 const vx=v.x*a.right.x+v.z*a.right.z,vz=v.x*a.forward.x+v.z*a.forward.z;
 let lo=0,hi=1.65;
 for(const [mn,mx,q,d] of [[-.15,.15,x,vx],[.20,.56,z,vz],[.57,1.05,h.y-o.y,v.y]]){
  if(Math.abs(d)<1e-7){if(q<mn||q>mx)return false;continue;}
  lo=Math.max(lo,Math.min((mn-q)/d,(mx-q)/d));hi=Math.min(hi,Math.max((mn-q)/d,(mx-q)/d));
  if(lo>hi)return false;
 }
 return true;
}
function chassisPoint(car,s,pos){
 const [left,up,forward]=pos, origin=car.location, a=aim(car);
 const flipping=!!(s.rollover||s.overturned),pivot=flipping?.95:6.12/16, rad=Math.PI/180;
 const degrees=s.rollover?rolloverAngle(s.rollover,system.currentTick):s.overturned??s.body_roll??0;
 const pitch=flipping?0:((s.body_pitch??0)-(s.brake_dive??0))*rad;
 const roll=degrees*rad;
 const right=-left, y0=up-pivot;
 const afterX=right*Math.cos(roll)+y0*Math.sin(roll);
 const afterY=y0*Math.cos(roll)-right*Math.sin(roll);
 const afterZ=forward*Math.cos(pitch)-afterY*Math.sin(pitch);
 const h=pivot+(flipping?rolloverLift(degrees):s.body_heave??0)+afterY*Math.cos(pitch)+forward*Math.sin(pitch);
 return {x:origin.x+afterX*a.right.x+afterZ*a.forward.x,y:origin.y+h,
         z:origin.z+afterX*a.right.z+afterZ*a.forward.z};
}
// The native camera follows the occupied rideable's real position,
// not a separate scripted camera. Static rideable positions are read-only
// in Script API, so the same seat entity changes its component group.
const SEAT_ARTICULATION={"xiyi_santana:seat_front_l":{"anchor":[0.514,0.554,0.185],"base":[0,-0.29,-0.09375],"limit":16},"xiyi_santana:seat_front_r":{"anchor":[-0.514,0.554,0.185],"base":[0,-0.29,-0.09375],"limit":16},"xiyi_santana:seat_rear_l":{"anchor":[0.493,0.591,-1.05],"base":[0,-0.335,-0.09375],"limit":20},"xiyi_santana:seat_rear_r":{"anchor":[-0.493,0.591,-1.05],"base":[0,-0.335,-0.09375],"limit":20}};
const seatPosePending=new Map(),seatPoseDisabled=new Set(),seatRestoreHold=new Map();
function seatPoseTarget(car,s,def){
 const base=def.base,nominal=[def.anchor[0]+base[0],def.anchor[1]+base[1],def.anchor[2]+base[2]];
 const at=chassisPoint(car,s,nominal),o=car.location,a=aim(car);
 const f=(at.x-o.x)*a.forward.x+(at.z-o.z)*a.forward.z;
 // Same transformed hip position as the visible chassis. The ordinary
 // player stays upright; no forced head rotation or custom camera.
 return {dy:clamp(at.y-o.y-nominal[1],-def.limit/16,def.limit/16),dz:clamp(f-nominal[2],-.125,.125)};
}
function reconcileSeatPose(car,s){
 const now=system.currentTick;
 for(const seat of car.getComponent(RIDE).getRiders()){
  const pending=seatPosePending.get(seat.id);
  if(!pending||pending.tick>=now)continue;
  seatPosePending.delete(seat.id);
  const p=pending.player;
  if(!p?.isValid||riddenEntity(p)?.id===seat.id)continue;
  // If a specific client/server ejects riders when a component is
  // replaced, stop further animated updates for that seat this session.
  // One nearby non-sneaking displaced rider may be recovered; never
  // pull back a player who has moved away, sneaks, or mounted elsewhere.
  seatPoseDisabled.add(seat.id);
  try{
   const q=p.location,dist=Math.hypot(q.x-pending.at.x,q.y-pending.at.y,q.z-pending.at.z);
   if(!p.isSneaking&&!riddenEntity(p)&&dist<.85&&!seat.getComponent(RIDE).getRiders().length){
    if(seat.getComponent(RIDE).addRider(p))playSeatPose(p,SEAT_IDS[seat.typeId]);
   }
  }catch{}
  if(!s.seatPoseWarn){s.seatPoseWarn=true;console.warn("[Santana seat articulation] Native seat changed rider attachment; disabled for this seat");}
 }
}
function articulateSeats(car,s){
 if(system.currentTick%2!==0)return;
 for(const seat of car.getComponent(RIDE).getRiders()){
  const rawDef=SEAT_ARTICULATION[seat.typeId],def=rawDef?{...rawDef,anchor:seatAnchor(car,seat.typeId,rawDef.anchor)}:undefined;
  if(!def||seatPoseDisabled.has(seat.id)||seatPosePending.has(seat.id)||(seatRestoreHold.get(seat.id)??0)>system.currentTick)continue;
  seatRestoreHold.delete(seat.id);
  try{
   const rc=seat.getComponent(RIDE),current=rc?.getSeats()[0]?.position;
   if(!current)continue;
   const target=seatPoseTarget(car,s,def),cy=current.y-def.base[1],cz=current.z-def.base[2];
   const iy=Math.abs(target.dy-cy)<.042?Math.round(cy*16):Math.round(target.dy*16);
   const iz=Math.abs(target.dz-cz)<.084?Math.round(cz*8):Math.round(target.dz*8);
   const y=clamp(iy,-def.limit,def.limit),zz=clamp(iz,-1,1);
   if(Math.abs(y/16-cy)<.005&&Math.abs(zz/8-cz)<.005)continue;
   const rider=rc.getRiders().find(p=>p.typeId==="minecraft:player");
   if(rider)seatPosePending.set(seat.id,{player:rider,tick:system.currentTick,at:{...rider.location}});
   seat.triggerEvent(NS+"seat_pose_"+(y+20)+"_"+(zz+1));
  }catch(err){
   seatPosePending.delete(seat.id);seatPoseDisabled.add(seat.id);
   if(!s.seatPoseWarn){s.seatPoseWarn=true;console.warn("[Santana seat articulation] "+err);}
  }
 }
}
function handlePosition(s,car,def){
 const door=DOOR_IDS[def.source], open=!!car.getProperty(NS+door);
 const states=(s.handlePose??={});
 const prior=states[door];
 const f=prior===undefined?Number(open):prior+(Number(open)-prior)*.55;
 states[door]=Math.abs(f-Number(open))<.012?Number(open):f;
 const p=def.handle.pivot,c=def.handle.center,a=def.handle.angle*states[door]*Math.PI/180;
 const x=c[0]-p[0],z=c[2]-p[2];
 return [p[0]+x*Math.cos(a)+z*Math.sin(a),c[1]-.20,-(p[2]-x*Math.sin(a)+z*Math.cos(a))];
}
function followInteractionTargets(car,s){
 const load=Math.max(Math.abs(s.body_pitch??0),Math.abs(s.body_roll??0),
   Math.abs(s.brake_dive??0),Math.abs(s.body_heave??0)*18);
 const follow=(s.followers??={active:false});
 follow.active=load>=(follow.active?.25:.55);
 const velocity=car.getVelocity(), stopped=Math.hypot(velocity.x,velocity.z)<=.03;
 const hiddenSeats=(s.hiddenSeatTargets??=new Set());
 for(const part of car.getComponent(RIDE).getRiders()){
  const k=part.typeId,type=FOLLOW_BY_SOURCE[k],def=followerDef(car,type);
  if(!def)continue;
  try{
   let target=follow[k];
   const door=SEAT_IDS[k];
   if(door){
    const firstSeatTarget=!hiddenSeats.has(part.id);
    if(firstSeatTarget){
     part.triggerEvent(NS+"fallback_hide");
     hiddenSeats.add(part.id);
    }
    // Never show a boarding proxy to passengers in a moving car, for an
    // occupied seat, or while the corresponding door is closed.
    const eligible=stopped&&!s.rollover&&!s.overturned&&!isWreck(s)&&
       !lockedCar(car)&&car.getProperty(NS+door)===true&&
       !part.getComponent(RIDE)?.getRiders().some(p=>p.typeId==="minecraft:player");
    if(!eligible){
     if(target?.isValid)target.remove();
     if(firstSeatTarget&&!target)for(const orphan of car.dimension.getEntities({type,location:car.location,maxDistance:8}))
      if(orphan.getDynamicProperty(NS+"owner")===car.id)orphan.remove();
     delete follow[k];
     continue;
    }
   }
   if(!door&&!def.handle&&!follow.active){
    if(target?.isValid)target.remove();
    if(target){delete follow[k];part.triggerEvent(NS+"fallback_show");syncDoorTarget(car,part);}
    continue;
   }
   const at=chassisPoint(car,s,def.handle?handlePosition(s,car,def):def.point);
   if(!target?.isValid){
    target=car.dimension.getEntities({type,location:car.location,maxDistance:8}).find(row=>row.getDynamicProperty(NS+"owner")===car.id);
    if(!target){
     target=car.dimension.spawnEntity(type,at);
     target.setDynamicProperty(NS+"owner",car.id);
    }
    hideProxyShadow(target);
    target.setRotation(car.getRotation());
    syncDoorTarget(car,target);
    if(def.handle)part.triggerEvent(NS+"latch_closed");
    part.triggerEvent(NS+"fallback_hide");
    follow[k]=target;
   }
   hideProxyShadow(target);
   const last=target.location;
   if(Math.hypot(at.x-last.x,at.y-last.y,at.z-last.z)>.009||Math.abs(angle(target.getRotation().y-car.getRotation().y))>.3)
    target.teleport(at,{dimension:car.dimension,rotation:car.getRotation(),checkForBlocks:false});
  }catch(err){
   if(!s.followerWarn){s.followerWarn=true;console.warn("[Santana follow pivot] "+err);}
  }
 }
 // No additional native seats: this tiny target follows the steering hub
 // independently, including suspension roll and pitch. The empty car
 // never exposes a steering target that could intercept boarding.
 try{
  for(const [source,type] of [[IGNITION,NS+"follow_ignition_switch"],[IGNITION_LOCK,NS+"follow_ignition_lock"]]){
   let target=follow[source];
   if(!s.driver){
    if(target?.isValid)target.remove();
    if(target)delete follow[source];
   }else{
    const def=followerDef(car,type),at=chassisPoint(car,s,def.point);
    if(!target?.isValid){
     target=car.dimension.getEntities({type,location:car.location,maxDistance:8}).find(row=>row.getDynamicProperty(NS+"owner")===car.id);
     if(!target){target=car.dimension.spawnEntity(type,at);target.setDynamicProperty(NS+"owner",car.id);}
     follow[source]=target;
    }
    hideProxyShadow(target);
    const last=target.location;
    if(Math.hypot(at.x-last.x,at.y-last.y,at.z-last.z)>.006)
     target.teleport(at,{dimension:car.dimension,rotation:car.getRotation(),checkForBlocks:false});
   }
  }
 }catch(err){if(!s.ignitionTargetWarn){s.ignitionTargetWarn=true;console.warn("[Santana ignition target] "+err);}}
}
// Per-vehicle state lives on each existing hit target. The native
// minecraft:interact filters then evaluate the actual interacting player's
// crouch and main hand locally, rather than opening a polling form.
const PAINT_PROMPT=NS+"prompt_paint", RIGHT_PROMPT=NS+"prompt_right";
function syncExteriorPrompts(car,s){
 const v=car.getVelocity(),stopped=Math.hypot(v.x,v.z)<=.03;
 const painting=stopped&&!s.overturned&&!s.rollover&&!lockedCar(car);
 const righting=!!s.overturned&&!s.rollover&&stopped;
 const mask=(painting?1:0)|(righting?2:0), known=s.exteriorPrompts??=new Map(),seen=new Set();
 const targets=[car,...car.getComponent(RIDE).getRiders(),...Object.values(s.followers??{}).filter(e=>e?.isValid)];
 for(const e of targets){
  if(!e?.isValid||seen.has(e.id))continue;seen.add(e.id);
  if(known.get(e.id)===mask)continue;
  try{
   for(const [tag,on] of [[PAINT_PROMPT,painting],[RIGHT_PROMPT,righting]]){
    if(on&&!e.hasTag(tag))e.addTag(tag);
    else if(!on&&e.hasTag(tag))e.removeTag(tag);
   }
   known.set(e.id,mask);
  }catch{}
 }
 for(const id of known.keys())if(!seen.has(id))known.delete(id);
}
function looksAtIgnition(p,car,s,point=profileFor(car).ignition,radius=.105){
 const head=p.getHeadLocation(),dir=p.getViewDirection(),center=chassisPoint(car,s,point);
 const dx=center.x-head.x,dy=center.y-head.y,dz=center.z-head.z;
 const along=dx*dir.x+dy*dir.y+dz*dir.z;
 return along>=0&&along<=2.1&&dx*dx+dy*dy+dz*dz-along*along<=radius*radius;
}
function looksAtCabinTarget(p,car,center){
 const h=p.getHeadLocation(),v=p.getViewDirection(),o=car.location,a=aim(car);
 const dx=h.x-o.x,dz=h.z-o.z;
 const x=dx*a.right.x+dz*a.right.z,z=dx*a.forward.x+dz*a.forward.z;
 const vx=v.x*a.right.x+v.z*a.right.z,vz=v.x*a.forward.x+v.z*a.forward.z;
 const state=cars.get(car.id)?.s;
 let [cx,cy,cz]=center;
 if(state?.followers?.active){
  const w=chassisPoint(car,state,[-cx,cy,cz]), offX=w.x-o.x, offZ=w.z-o.z;
  [cx,cy,cz]=[offX*a.right.x+offZ*a.right.z,w.y-o.y,offX*a.forward.x+offZ*a.forward.z];
 }
 let lo=0,hi=2.1;
 // Keep the hit window around the visible rocker rather than claiming the
 // whole dashboard or the gear lever in front of it.
 for(const [mn,mx,q,d] of [[cx-.052,cx+.052,x,vx],[cz-.09,cz+.07,z,vz],[cy-.009,cy+.106,h.y-o.y,v.y]]){
  if(Math.abs(d)<1e-7){if(q<mn||q>mx)return false;continue;}
  const t=(mn-q)/d,j=(mx-q)/d;
  lo=Math.max(lo,Math.min(t,j));hi=Math.min(hi,Math.max(t,j));
  if(lo>hi)return false;
 }
 return true;
}
const CABIN_SOUND_RANGE=1.75;
function playCabinOneShot(car,clip,volume,cabinPlayer){
 const at=car.location,a=aim(car),[x,y,z]=profileFor(car).hazard;
 const source={x:at.x+x*a.right.x+z*a.forward.x,y:at.y+y+.06,z:at.z+x*a.right.z+z*a.forward.z};
 const voices=[];
 for(const p of world.getAllPlayers()){
  try{
   if(p.dimension.id!==car.dimension.id)continue;
   const listener=p.getHeadLocation();
   const driver=p.id===cabinPlayer;
   if(!driver&&Math.hypot(listener.x-source.x,listener.y-source.y,listener.z-source.z)>CABIN_SOUND_RANGE)continue;
   // The driver hears the complete one-shot locally even while orbiting the
   // camera. Other players still hear the positional sound only in range.
   const handle=p.playSound(clip,driver?{volume,pitch:1}:{location:source,volume,pitch:1});
   if(handle)voices.push(handle);
  }catch{}
 }
 return voices;
}
function startIgnition(car,s,driverId){
 s.ignitionVoices=playCabinOneShot(car,CRANK,.71,driverId);
}
function abortIgnition(s){
 for(const handle of s.ignitionVoices??[])try{handle.stop?.();}catch{}
 s.ignitionVoices=undefined;
}
function insertedIgnitionKey(car){
 try{
  const raw=car.getDynamicProperty(IGNITION_ESCROW);
  if(typeof raw!=="string")return;
  const value=JSON.parse(raw);
  if(value?.v!==1||typeof value.holder!=="string"||typeof value.key!=="string")return;
  return {raw,...value};
 }catch{}
}
function insertIgnitionKey(p,car){
 if(car.getDynamicProperty(IGNITION_ESCROW)!==undefined)return false;
 const held=heldKey(p);
 if(!held||!holdingMatchingKey(p,car))return false;
 const stack=held.item;
 const props={};
 try{for(const id of stack.getDynamicPropertyIds())props[id]=stack.getDynamicProperty(id);}catch{}
 props[KEY_BINDING]=held.binding;
 const record={v:1,holder:p.id,key:held.binding,slot:held.slot,
   nameTag:stack.nameTag,props,lore:stack.getRawLore?.()??stack.getLore?.()};
 const raw=JSON.stringify(record);
 if(raw.length>28000)return false;
 // Persist before removing the item. If the synchronous removal fails, roll
 // back the escrow rather than losing a physical key or creating a second one.
 try{
  car.setDynamicProperty(IGNITION_ESCROW,raw);
  try{held.inv.setItem(held.slot,undefined);}
  catch(err){car.setDynamicProperty(IGNITION_ESCROW,undefined);throw err;}
  return true;
 }catch(err){console.warn("[Santana ignition insert] "+err);return false;}
}
function returnInsertedKey(car,p){
 const rec=insertedIgnitionKey(car);
 if(!rec||!p?.isValid||p.id!==rec.holder||rec.key!==car.getDynamicProperty(VEHICLE_KEY))return false;
 try{
  const health=p.getComponent("minecraft:health");
  if(health&&health.currentValue<=0)return false;
  const inv=p.getComponent("minecraft:inventory")?.container;
  if(!inv)return false;
  const stack=bindKeyStack(new ItemStack(CAR_KEY_ITEM,1),car);
  for(const [key,value] of Object.entries(rec.props??{}))if(key!==KEY_BINDING&&value!==undefined)try{stack.setDynamicProperty(key,value);}catch{}
  if(typeof rec.nameTag==="string")stack.nameTag=rec.nameTag;
  if(Array.isArray(rec.lore))try{stack.setLore(rec.lore);}catch{}
  // Clear the single authority immediately before delivering, restore it
  // only if delivery failed. A full inventory drops the same bearer key.
  car.setDynamicProperty(IGNITION_ESCROW,undefined);
  try{
   if(Number.isInteger(rec.slot)&&rec.slot>=0&&rec.slot<inv.size&&!inv.getItem(rec.slot))inv.setItem(rec.slot,stack);
   else{
    const leftover=inv.addItem(stack);
    if(leftover)p.dimension.spawnItem(leftover,p.location);
   }
  }catch(err){car.setDynamicProperty(IGNITION_ESCROW,rec.raw);throw err;}
  actionHint(p,"ignition_key_returned");return true;
 }catch(err){console.warn("[Santana ignition return] "+err);return false;}
}
function saveIgnitionState(car,state){
 car.setDynamicProperty(IGNITION_STATE,state);
}
function returnParkedIgnitionKey(car,s){
 if(s.phase!=="off"||car.getDynamicProperty(IGNITION_STATE)!=="return")return false;
 const rec=insertedIgnitionKey(car);
 if(!rec){saveIgnitionState(car,"off");return false;}
 const p=world.getAllPlayers().find(p=>p.id===rec.holder);
 const returned=returnInsertedKey(car,p);
 if(returned)saveIgnitionState(car,"off");
 return returned;
}
function honk(p,car,s){
 if(isWreck(s)){actionHint(p,"durability_empty");return false;}
 const seat=riddenEntity(p);
 if(!seat||SEAT_IDS[seat.typeId]!=="door_front_l"||getCar(seat)?.id!==car.id)return false;
 const t=system.currentTick;
 if(t-(s.lastHorn??-999)<10)return false;
 s.lastHorn=t;
 try{
  // The existing attached-audio feature probe is honored; stable versions
  // play from the vehicle nose instead of making a private player sound.
  if(attachedAudio===true)car.dimension.playSound(NS+"horn",car,{volume:.90,pitch:1});
  else car.dimension.playSound(NS+"horn",chassisPoint(car,s,[0,.83,2.65]),{volume:.90,pitch:1});
  return true;
 }catch(err){
  try{car.dimension.playSound(NS+"horn",chassisPoint(car,s,[0,.83,2.65]),{volume:.90,pitch:1});return true;}catch{return false;}
 }
}
function toggleIgnition(p,car,s){
 const seat=riddenEntity(p);
 if(!car?.isValid||!p?.isValid||!seat||SEAT_IDS[seat.typeId]!=="door_front_l"||getCar(seat)?.id!==car.id)return false;
 const now=system.currentTick,v=car.getVelocity();
 if(s.overturned){actionHint(p,"overturned_hint");return false;}
 if(Math.hypot(v.x,v.z)>.035||s.collisionSkid||s.collisionRebound||s.rollover){
  actionHint(p,"ignition_stationary");return false;
 }
 if(now-(s.lastIgnitionClick??-999)<8)return false;
 // Stop is possible without a key; starting is a bearer-key action.
 if(s.phase==="running"||s.phase==="starting"){
  s.lastIgnitionClick=now;
  abortIgnition(s);saveFuel(car,s);s.phase="off";s.speedCommand=0;s.beamFlashUntil=undefined;
  car.triggerEvent(NS+"lock_drive");syncElectrical(car,s);
  saveIgnitionState(car,"return");
  const returned=returnParkedIgnitionKey(car,s);
  if(!returned)actionHint(p,"ignition_stopped");return true;
 }
 const inserted=insertedIgnitionKey(car);
 if(inserted){
  // Forced shutdown (empty fuel, wreck, rollover) leaves the key inserted.
  // An explicit ignition action while stopped removes it, not another start.
  if(inserted.holder===p.id){
   saveIgnitionState(car,"return");return returnParkedIgnitionKey(car,s);
  }
  actionHint(p,"ignition_key_inserted");return false;
 }
 if(s.fuelDoorOpen){actionHint(p,"fuel_door_open");return false;}
 if(fuelLitres(car,s)<=0){actionHint(p,"fuel_empty");return false;}
 if(vehicleDurability(car,s)<=0){actionHint(p,"durability_empty");return false;}
 if(!holdingMatchingKey(p,car)){actionHint(p,"ignition_key_required");return false;}
 if(!insertIgnitionKey(p,car)){actionHint(p,"ignition_key_failed");return false;}
 saveIgnitionState(car,"on");
 s.lastIgnitionClick=now;
 loadDriverConfig(car,s);
 s.driver=p.id;s.coasting=false;s.phase="starting";s.startedAt=now;s.speedCommand=0;
 car.triggerEvent(NS+"lock_drive");syncElectrical(car,s);startIgnition(car,s,p.id);
 actionHint(p,"ignition_starting");return true;
}
function hazardRelay(car,pickup){
 playCabinOneShot(car,NS+(pickup?"hazard_pickup":"hazard_release"),pickup ? .34 : .29);
}
function toggleHazard(car,s,p){
 const now=system.currentTick;
 if(now-(s.lastHazard??-99)<6)return;
 s.lastHazard=now;
 const on=car.getProperty(NS+"hazard_on")!==true;
 set(car,s,"hazard_on",on);
 saveDriverConfig(car,s,{hazard:on});
 s.hazardEpoch=undefined;
 actionHint(p,on?"hazard_enabled":"hazard_disabled");
}
// For drivetrain/ignition-dependent equipment, never silently queue
// a state change while the engine is off. Battery-powered lighting stays
// independent (parking lamps, emergency flashers, momentary high-beam).
function requireRunning(p,s){
 if(s.rollover||s.overturned){actionHint(p,"overturned_hint");return false;}
 if(isWreck(s)){actionHint(p,"durability_empty");return false;}
 if(s.phase!=="running"){actionHint(p,"engine_required");return false;}
 return true;
}
function cycleLightMode(mode,car){
 const modes=profileFor(car).hasFog===false?[0,1,2]:MAIN_LIGHT_MODES;
 const i=modes.indexOf(mode);
 return i<0?1:modes[(i+1)%modes.length];
}
function lightCycleLabel(s,mode,car){
 if(mode!==0&&!loadReliefPowered(s))return "all_lights_off";
 const next=cycleLightMode(mode,car);
 return next===1?"cycle_low":next===2?"cycle_high":next===4?"cycle_low_fog":next===5?"cycle_high_fog":"all_lights_off";
}
function setHeadlightControl(car,s,which,p){
 const now=system.currentTick;
 loadDriverConfig(car,s);
 const mode=lightSwitch(car,s);
 if(isWreck(s)){actionHint(p,"durability_empty");return;}
 // Direction stalk continues to support momentary flash, not the
 // headlight selector. The left dashboard switch and mobile use one cycle.
 if(which==="flash"||which==="beam"){
  if(now-(s.lastFlashControl??-99)<5)return;
  s.lastFlashControl=now;s.beamFlashUntil=now+8;syncElectrical(car,s);
  actionHint(p,"beam_flash");return;
 }
 if(!["power","cycle","headlights"].includes(which))return;
 // Off-engine, a saved on-position may always be turned fully off.
 // Otherwise the next powered detent requires a running engine.
 const next=mode!==0&&!loadReliefPowered(s)?0:cycleLightMode(mode,car);
 if(next!==0&&!requireRunning(p,s))return;
 if(now-(s.lastLightControl??-99)<5)return;
 s.lastLightControl=now;s.lightSwitch=next;s.beamFlashUntil=undefined;
 syncElectrical(car,s);saveDriverConfig(car,s,{light:next});
 actionHint(p,next===0?"all_lights_off_done":next===1?"cycle_low_active":
    next===2?"cycle_high_active":next===4?"cycle_low_fog_active":"cycle_high_fog_active");
}
function shiftDriver(p,car,s){
 const now=system.currentTick;
 if(!requireRunning(p,s))return;
 if(now-(s.lastShift??-999)<6)return;
 s.lastShift=now;
 const v=car.getVelocity();
 let gas=0;
 try{gas=p.inputInfo.getMovementVector().y;}catch{}
 if(Math.hypot(v.x,v.z)>.025||gas>.04){
  gearHint(p,s.selector??1,true);return;
 }
 s.selector=(s.selector??1)===1?-1:1;
 saveDriverConfig(car,s,{gear:s.selector});
 s.speedCommand=0;
 gearHint(p,s.selector);
}
const paintOrder=[3,0,2,4,5,6], sprayPanels=new Map();
const paintCameraKey=NS+"paint_camera_locked";
function unlockPaintCamera(p){
 try{
  if(p.isValid&&p.getDynamicProperty(paintCameraKey)===true){
   p.inputPermissions.setPermissionCategory(InputPermissionCategory.Camera,true);
   p.setDynamicProperty(paintCameraKey,undefined);
  }
 }catch{}
}
function lockPaintCamera(p){
 try{
  if(!eligibleTouchPlayer(p)||!p.inputPermissions.isPermissionCategoryEnabled(InputPermissionCategory.Camera))return;
  p.setDynamicProperty(paintCameraKey,true);
  p.inputPermissions.setPermissionCategory(InputPermissionCategory.Camera,false);
 }catch{unlockPaintCamera(p);}
}
function holdingSpray(p){
 try{
  return p.getComponent("minecraft:inventory")?.container.getItem(p.selectedSlotIndex)?.typeId===SPRAY;
 }catch{return false;}
}
function sprayEligible(p,car){
 if(!p.isValid||!car.isValid||riddenEntity(p)||p.dimension.id!==car.dimension.id)return false;
 const v=car.getVelocity(), a=p.location,b=car.location;
 return Math.hypot(v.x,v.z)<=.03 && Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)<=6;
}
function openSpray(p,car,s){
 if(!sprayEligible(p,car)||sprayPanels.has(p.id))return;
 const token={}; sprayPanels.set(p.id,token);
 const finish=()=>{
  if(sprayPanels.get(p.id)!==token)return;
  sprayPanels.delete(p.id);unlockPaintCamera(p);
 };
 const form=new ActionFormData().title("xiyi_santana:paint_panel");
 for(const index of paintOrder)form.button({translate:"xiyi_santana.paint."+index});
 form.button({translate:"xiyi_santana.paint.cancel"});
 lockPaintCamera(p);
 system.runTimeout(()=>{
  if(sprayPanels.get(p.id)!==token)return;
  finish();
  try{if(p.isValid)uiManager.closeAllForms(p);}catch{}
 },1200);
 try{
  form.show(p).then(r=>{
   if(sprayPanels.get(p.id)!==token||r.canceled||!sprayEligible(p,car)||!holdingSpray(p))return;
   const style=paintOrder[r.selection];
   if(style!==undefined)car.setProperty(NS+"paint_style",style);
  }).catch(err=>console.warn("[Santana paint] "+err)).finally(finish);
 }catch(err){finish();console.warn("[Santana paint] "+err);}
}

// Keep the original filament property and relay clock. Variant chooses the visible side.
function turnSide(car){
 const mode=car.getComponent("minecraft:variant")?.value??0;
 return mode===1?-1:mode===2?1:0;
}
function toggleTurn(car,s,direction,p){
 if(!requireRunning(p,s))return;
 const now=system.currentTick;
 if(now-(s.lastTurnControl??-99)<5)return;
 s.lastTurnControl=now;
 loadDriverConfig(car,s);
 const next=turnSwitch(car,s)===direction?0:direction;
 s.turnSwitch=next;s.turnReturn=undefined;syncElectrical(car,s);
 saveDriverConfig(car,s,{turn:next});
 if(!car.getProperty(NS+"hazard_on"))s.hazardEpoch=undefined;
 actionHint(p,next<0?"turn_left":next>0?"turn_right":"turn_off");
}
// The stalk latches only after actual travel has turned the car in its
// selected direction. Straight driving, stationary steering, opposite
// steering and hazard flashes cannot accidentally cancel a waiting signal.
function autoCancelTurn(car,s,rider,active,steer,yawDelta){
 const dir=turnSwitch(car,s);
 if(!active||!rider||!dir||s.selector===-1||s.rollover||s.overturned||
    s.collisionRebound||s.collisionSkid||car.getProperty(NS+"hazard_on")){
  s.turnReturn=undefined;return;
 }
 const row=s.turnReturn?.dir===dir?s.turnReturn:(s.turnReturn={dir,turned:0,armed:false,center:0});
 const signedSteer=steer*dir, signedYaw=-yawDelta*dir;
 if(signedSteer>.22&&signedYaw>.015){
  row.turned+=signedYaw;
  if(row.turned>=12&&signedSteer>.30)row.armed=true;
 }
 if(!row.armed)return;
 // A 3-tick centered dwell filters joystick noise and brief transitions.
 if(Math.abs(steer)<=.09||signedSteer<-.18)row.center++;
 else row.center=0;
 if(row.center<3)return;
 s.turnSwitch=0;s.turnReturn=undefined;
 syncElectrical(car,s);saveDriverConfig(car,s,{turn:0});
 s.hazardEpoch=undefined;
 actionHint(rider,"turn_off");
}
const mobilePanels=new Map(), touchDash=new Map();
const chaseStates=new Map(), chaseChoice=NS+"chase_view_choice", chaseOwn=NS+"chase_view_active";
const rolloverViews=new Map(),rolloverOwn=NS+"rollover_view_active";
const collapsedChoice=NS+"controls_collapsed";
const cabinChoice=NS+"cabin_view_mode", cabinOwn=NS+"cabin_view_active";
function cabinMode(p){
 try{
  const m=p.getDynamicProperty(cabinChoice);
  // Migrate the retired immersive mode to the unmodified native view.
  if(m==="cockpit"){saveCabinMode(p,"vanilla");return "vanilla";}
  if(m==="vanilla"||m==="chase")return m;
 }catch{}
 return savedBool(p,chaseChoice)?"chase":"vanilla";
}
function saveCabinMode(p,m){
 try{p.setDynamicProperty(cabinChoice,m);}catch{}
 saveBool(p,chaseChoice,m==="chase");
}
// Only clear a camera that was owned by the retired cockpit mode (migration).
function clearCockpit(p){
 if(!savedBool(p,cabinOwn))return;
 try{p.camera.clear();}catch{}
 try{
  p.playAnimation("animation.xiyi_santana.cockpit_restore_head",{
   players:[p],controller:"controller.animation.xiyi_santana.cockpit_local",blendOutTime:0});
 }catch{}
 saveBool(p,cabinOwn,false);
}
// Temporary cockpit camera only during a confirmed rollover. Bedrock's
// absolute camera rotation has yaw/pitch but no roll; orbit the real eye
// position and the gaze vector together instead of claiming a rolled horizon.
function localRollVector(x,y,degrees){
 const a=degrees*Math.PI/180,c=Math.cos(a),sn=Math.sin(a);
 return {x:x*c+y*sn,y:y*c-x*sn};
}
function rollCameraStart(p,car,seat,r){
 const a=aim(car),v=p.getViewDirection(),o=car.location,h=p.getHeadLocation();
 const dx=h.x-o.x,dz=h.z-o.z,start=r.sign*(r.startAngle??0);
 return {car:car.id,seat:seat.id,rollTick:r.tick,start,eye:{
   x:dx*a.right.x+dz*a.right.z,y:clamp(h.y-o.y,.15,2.6)-.95-rolloverLift(start),
   z:dx*a.forward.x+dz*a.forward.z},
   gaze:{x:v.x*a.right.x+v.z*a.right.z,y:v.y,z:v.x*a.forward.x+v.z*a.forward.z}};
}
function rollCameraPose(car,r,view,now){
 const o=car.location,a=aim(car),angle=rolloverAngle(r,now);
 const u=clamp((now-r.tick)/r.duration,0,1);
 const delta=angle-(view.start??0),eye=localRollVector(view.eye.x,view.eye.y,delta);
 const location={x:o.x+eye.x*a.right.x+view.eye.z*a.forward.x,
    y:o.y+.95+rolloverLift(angle)+eye.y,
    z:o.z+eye.x*a.right.z+view.eye.z*a.forward.z};
 // A forward-facing eye would otherwise have zero yaw/pitch deviation
 // during a pure longitudinal roll. Trace a small cone using available
 // yaw/pitch axes, fading to the actual gaze at both endpoints.
 const cross=Math.hypot(view.gaze.x,view.gaze.y);
 const add=.40*Math.sin(Math.PI*u)*clamp(1-cross/.40,0,1);
 const g=localRollVector(view.gaze.x,view.gaze.y+add,delta);
 const horizontal=Math.hypot(g.x,view.gaze.z);
 const y=clamp(g.y,-Math.max(.045,horizontal)*11.43,Math.max(.045,horizontal)*11.43);
 const dx=g.x*a.right.x+view.gaze.z*a.forward.x,
       dz=g.x*a.right.z+view.gaze.z*a.forward.z;
 const norm=Math.hypot(dx,y,dz)||1;
 return {location,dir:{x:dx/norm,y:y/norm,z:dz/norm}};
}
function rolloverCameraSafe(car,location){
 try{
  const b=car.dimension.getBlock({x:Math.floor(location.x),y:Math.floor(location.y),z:Math.floor(location.z)});
  return !!b&&(b.isAir||roadMarker(b)||(!b.isSolid&&!partialStep.test(b.typeId)));
 }catch{return false;}
}
function clearRolloverCamera(p){
 const owned=savedBool(p,rolloverOwn);
 rolloverViews.delete(p.id);
 if(!owned)return;
 try{p.camera.clear();saveBool(p,rolloverOwn,false);queueNativeHandRestore(p);}catch{}
}
function updateRolloverCamera(p,car,seat,r){
 let view=rolloverViews.get(p.id);
 if(view?.rollTick!==r.tick||view?.car!==car.id||view?.seat!==seat.id){
  clearRolloverCamera(p);
  // Only take over occupants present when the impact began. Joining a
  // rolling car halfway through must not capture a bogus reference eye.
  if(system.currentTick-r.tick>3)return;
  clearChase(p);
  view=rollCameraStart(p,car,seat,r);
  rolloverViews.set(p.id,view);
 }
 if(view.failed)return;
 const now=system.currentTick;
 if(view.tick===now)return;
 if(now-r.tick>=r.duration){
  clearRolloverCamera(p);return;
 }
 try{
  const pose=rollCameraPose(car,r,view,now);
  // A blocked or unloaded viewpoint must not look through a wall; drop
  // the temporary effect for this roll and restore the actual game view.
  if(!rolloverCameraSafe(car,pose.location))throw new Error("blocked temporary camera");
  const opts={location:pose.location,facingLocation:{x:pose.location.x+pose.dir.x*6,y:pose.location.y+pose.dir.y*6,z:pose.location.z+pose.dir.z*6}};
  if(view.tick!==undefined)opts.easeOptions={easeTime:.05*clamp(now-view.tick,1,2),easeType:"Linear"};
  p.camera.setCamera(NS+"trailing_camera",opts);
  saveBool(p,rolloverOwn,true);
  view.tick=now;
 }catch(err){
  clearRolloverCamera(p);
  rolloverViews.set(p.id,{...view,failed:true});
  if(String(err).indexOf("blocked temporary camera")<0)console.warn("[Santana rollover camera] "+err);
 }
}
function updateSeatCamera(p,car,seat,door){
 clearCockpit(p);
 const mode=cabinMode(p),r=cars.get(car.id)?.s.rollover;
 if(r&&!r.recovery&&mode!=="chase"){updateRolloverCamera(p,car,seat,r);return;}
 clearRolloverCamera(p);
 if(mode==="chase"&&door==="door_front_l")updateChase(p,car,seat);
 else clearChase(p);
}
function nextCabinMode(p,driver){
 return driver&&cabinMode(p)!=="chase"?"chase":"vanilla";
}
function toggleCabinCamera(p,car,seat){
 const door=SEAT_IDS[seat.typeId];
 if(door!=="door_front_l")return;
 saveCabinMode(p,nextCabinMode(p,true));
 updateSeatCamera(p,car,seat,door);
}
function savedBool(p,key){
 try{return p.getDynamicProperty(key)===true;}catch{return false;}
}
function saveBool(p,key,value){
 try{p.setDynamicProperty(key,value?true:undefined);}catch{}
}
function clearChase(p){
 const owned=chaseStates.delete(p.id)||savedBool(p,chaseOwn);
 if(!owned)return;
 try{
  p.camera.clear();saveBool(p,chaseOwn,false);
  queueNativeHandRestore(p);
 }catch{}
}
function queueNativeHandRestore(p){
 // Rebind locally after the native view has finished being restored.
 // Do not bind on dismount, while still in chase mode, or to a new seat.
 const ride=onboard.get(p.id);
 if(!ride||ride.door!=="door_front_l"||cabinMode(p)!=="vanilla")return;
 const token=(ride.nativeHandsEpoch??0)+1;
 ride.nativeHandsEpoch=token;
 for(const delay of [2,8])system.runTimeout(()=>{
  try{
   if(!p.isValid||onboard.get(p.id)!==ride||ride.nativeHandsEpoch!==token||
      cabinMode(p)!=="vanilla"||savedBool(p,chaseOwn)||savedBool(p,rolloverOwn)||!stillDriver(p,ride.car,ride.seat))return;
   playNativeDriverHands(p);
   ride.handSteerBin=undefined;
   syncSteeringHands(p,ride.car,ride);
  }catch(err){console.warn("[Santana native hands restore] "+err);}
 },delay);
}
function chasePose(car,prev,dt){
 const o=car.location,current=aim(car).forward;
 const velocity=car.getVelocity();
 const speed=Math.hypot(velocity.x,velocity.z);
 // Heading interpolation uses unit vectors so turning through 180°/−180°
 // does not send the camera around the wrong side of the car.
 const turnGain=1-Math.pow(.32,dt), pf=prev?.forward??current;
 let x=pf.x+(current.x-pf.x)*turnGain,z=pf.z+(current.z-pf.z)*turnGain;
 const norm=Math.hypot(x,z);
 const f=norm>.03?{x:x/norm,z:z/norm}:current;
 // Keep the look-ahead small and horizontal. Do not predict dropoffs,
 // step-ups or the very first frame after loading this camera.
 let ahead=prev&&!prev.blocked?Math.min(.58,speed*.64):0;
 let vx=speed>.001?velocity.x/speed:0,vz=speed>.001?velocity.z/speed:0;
 if(ahead>0)try{
  const inFront=car.dimension.getBlockFromRay({x:o.x,y:o.y+1.15,z:o.z},{x:vx,y:0,z:vz},
                       {maxDistance:1,includeLiquidBlocks:false,includePassableBlocks:false});
  if(inFront&&!roadMarker(inFront.block))ahead=0;
 }catch{ahead=0;}
 const target={x:o.x+f.x*.28+vx*ahead,y:o.y+1.15,z:o.z+f.z*.28+vz*ahead};
 // Native physics velocity oscillates slightly even at a constant
 // requested speed. Filter only the zoom input, independently of heading.
 const measured=clamp(speed,0,1.06);
 const oldSpeed=prev?.zoomSpeed??measured;
 const zoomSpeed=oldSpeed+(measured-oldSpeed)*(1-Math.pow(.90,dt));
 const pace=clamp((zoomSpeed-.035)/1.025,0,1);
 const desired=5.2+2.15*pace*pace*(3-2*pace);
 const prior=prev?.boom??desired;
 // A second continuous low-pass suppresses lens pumping, without a
 // hard deadband. Cap the distance change per tick on both acceleration
 // and braking so sudden speed changes do not jerk the view.
 const error=desired-prior;
 const zoomStep=error*(1-Math.pow(.90,dt));
 const boom=prior+clamp(zoomStep,-.075*dt,.075*dt);
 const d={x:-f.x*boom,y:1.72,z:-f.z*boom};
 const dist=Math.hypot(d.x,d.y,d.z), v={x:d.x/dist,y:d.y/dist,z:d.z/dist};
 let want=dist;
 try{
  const hit=car.dimension.getBlockFromRay(target,v,{maxDistance:Math.ceil(dist),includeLiquidBlocks:false,includePassableBlocks:false});
  if(hit&&!roadMarker(hit.block)){
   const b=hit.block.location;
   const along=(b.x+.5-target.x)*v.x+(b.y+.5-target.y)*v.y+(b.z+.5-target.z)*v.z;
   want=clamp(along-.68,.3,dist);
  }
 }catch{}
 const radius=prev?Math.min(want,prev.radius+.34*dt):want;
 return {target,location:{x:target.x+v.x*radius,y:target.y+v.y*radius,z:target.z+v.z*radius},
         blocked:want<dist-.01,radius,boom,zoomSpeed,origin:{x:o.x,y:o.y,z:o.z},forward:f};
}
function updateChase(p,car,seat){
 if(!car||!seat||!savedBool(p,chaseChoice)){clearChase(p);return;}
 let prev=chaseStates.get(p.id);
 if(prev?.car!==car.id||prev?.seat!==seat.id){clearChase(p);prev=undefined;}
 const now=system.currentTick;
 if(prev?.tick===now)return;
 const diff=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
 const moved=prev?diff(car.location,prev.origin):0;
 const dt=prev?clamp(now-prev.tick,1,2):1;
 const jumped=!!prev&&moved>Math.max(3.0,1.65*dt);
 const pose=chasePose(car,jumped?undefined:prev,dt);
 if(prev&&diff(pose.location,prev.location)<.009&&diff(pose.target,prev.target)<.009){
  // Do not freeze the zoom integrator when the movement is subthreshold.
  // Compare subsequent poses to the last submitted location until the
  // cumulative difference is large enough to send.
  chaseStates.set(p.id,{...prev,boom:pose.boom,zoomSpeed:pose.zoomSpeed,tick:now});
  return;
 }
 try{
  const opts={location:pose.location,facingLocation:pose.target};
  // Interpolate every moving tick, including high speed and travel parallel
  // to a wall. Snap only for a teleport or a newly intruding obstruction.
  if(prev&&!jumped&&(!pose.blocked||prev.radius-pose.radius<.48))
   opts.easeOptions={easeTime:.05*dt,easeType:"Linear"};
  p.camera.setCamera(NS+"trailing_camera",opts);
  chaseStates.set(p.id,{...pose,tick:now,car:car.id,seat:seat.id});
  saveBool(p,chaseOwn,true);
 }catch(err){
  saveCabinMode(p,"vanilla");clearChase(p);
  console.warn("[Santana chase camera] "+err);
 }
}
const controlText=(k)=>({translate:"action.interact.xiyi_santana."+k});
function isTouch(p){
 try{return p.inputInfo.lastInputModeUsed==="Touch";}catch{return false;}
}
function stillDriver(p,car,seat){
 if(!p.isValid||!car.isValid)return false;
 const current=riddenEntity(p);
 return current?.id===seat.id&&SEAT_IDS[current.typeId]==="door_front_l"&&getCar(current)?.id===car.id;
}
function dashState(p,seat){
 let dash=touchDash.get(p.id);
 if(!dash||dash.seat!==seat.id){dash={seat:seat.id,collapsed:savedBool(p,collapsedChoice),due:system.currentTick+4,retries:0,quiet:false};touchDash.set(p.id,dash);}
 return dash;
}
function eligibleTouchPlayer(p){
 try{return isTouch(p)||p.clientSystemInfo?.platformType==="Mobile";}catch{return isTouch(p);}
}
function releaseTouchDash(p){
 clearChase(p);touchDash.delete(p.id);
 if(!mobilePanels.delete(p.id))return;
 try{if(typeof uiManager!=="undefined")uiManager.closeAllForms(p);}catch{}
}
function openMobileControls(p,car,seat,s){
 if(mobilePanels.has(p.id)||!stillDriver(p,car,seat))return;
 const dash=dashState(p,seat),token={};
 mobilePanels.set(p.id,token);
 const view=new ActionFormData().title(dash.collapsed?"xiyi_santana:touch_controls_collapsed":"xiyi_santana:touch_controls");
 loadDriverConfig(car,s);
 const mode=lightSwitch(car,s),turn=turnSwitch(car,s);
 const actions=[undefined];
 view.button("", "textures/ui/"+(dash.collapsed?"dropdown_chevron":"dropdown_chevron_up"));
 const add=(label,action)=>{view.button(controlText(label));actions.push(action);};
 if(!dash.collapsed){
  add(car.getProperty(NS+"hazard_on")?"hazard_disable":"hazard_enable",()=>toggleHazard(car,s,p));
  add(s.selector===-1?"panel_gear_d":"panel_gear_r",()=>shiftDriver(p,car,s));
  // The label previews the next detent of the same dashboard control.
  add(lightCycleLabel(s,mode,car),()=>setHeadlightControl(car,s,"cycle",p));
  add("beam_flash",()=>setHeadlightControl(car,s,"flash",p));
  add(turn===-1?"turn_off":"turn_left",()=>toggleTurn(car,s,-1,p));
  add(turn===1?"turn_off":"turn_right",()=>toggleTurn(car,s,1,p));
  add(nextCabinMode(p,true)==="chase"?"camera_chase":"camera_interior",()=>toggleCabinCamera(p,car,seat));
  add(s.phase==="running"||s.phase==="starting"||insertedIgnitionKey(car)?"ignition_stop":"ignition_start",()=>toggleIgnition(p,car,s));
  add("horn",()=>honk(p,car,s));
 }
 view.show(p).then(r=>{
  if(mobilePanels.get(p.id)!==token||!stillDriver(p,car,seat))return;
  if(r.canceled){
   const busy=String(r.cancelationReason??"").toLowerCase().includes("busy");
   if(busy&&dash.retries<4){dash.retries++;dash.due=system.currentTick+18;}
   else dash.quiet=true;
   return;
  }
  dash.retries=0;dash.due=system.currentTick+4;
  if(r.selection===0){dash.collapsed=!dash.collapsed;saveBool(p,collapsedChoice,dash.collapsed);return;}
  if(dash.collapsed)return;
  actions[r.selection]?.();
 }).catch(err=>{dash.quiet=true;if(p.isValid)console.warn("[Santana touch controls] "+err);})
 .finally(()=>{if(mobilePanels.get(p.id)===token)mobilePanels.delete(p.id);});
}
world.afterEvents?.playerButtonInput?.subscribe(ev=>{
 try{
  const p=ev.player;
  if(ev.button!=="Jump"||ev.newButtonState!=="Pressed")return;
  const seat=riddenEntity(p),door=seat&&SEAT_IDS[seat.typeId];
  const car=door&&getCar(seat);
  if(!car||door!=="door_front_l"||eligibleTouchPlayer(p))return;
  toggleCabinCamera(p,car,seat);
 }catch(err){console.warn("[Santana view button] "+err);}
});

// Two-cell Shell pump, with a single inventory item and persisted can fuel.
const FUEL_PUMP=NS+"shell_fuel_pump",FUEL_CAN=NS+"portable_fuel_can";
const FUEL_UPPER=NS+"pump_upper",CAN_LITRES=NS+"can_litres",CAN_CAPACITY=10;
function pumpUpper(b){return b?.typeId===FUEL_PUMP&&b.permutation.getState(FUEL_UPPER)===true;}
function pumpPeer(b,upper=pumpUpper(b)){
 return b.dimension.getBlock({x:b.location.x,y:b.location.y+(upper?-1:1),z:b.location.z});
}
function pumpPair(b,peer=pumpPeer(b)){
 return peer?.typeId===FUEL_PUMP&&pumpUpper(peer)!==pumpUpper(b);
}
function fuelCanHeld(p){
 const inv=p.getComponent("minecraft:inventory")?.container,slot=p.selectedSlotIndex,item=inv?.getItem(slot);
 if(item?.typeId!==FUEL_CAN)return;
 const n=item.getDynamicProperty(CAN_LITRES);
 return {inv,slot,item,litres:typeof n==="number"&&Number.isFinite(n)?clamp(n,0,CAN_CAPACITY):0};
}
function fuelMessage(p,key,litres){
 try{p.onScreenDisplay.setActionBar({translate:"action.interact.xiyi_santana."+key,with:litres===undefined?[]:[litres.toFixed(1)]});}catch{}
}
function setCanFuel(held,litres){
 litres=Math.round(clamp(litres,0,CAN_CAPACITY)*1000)/1000;
 held.item.setDynamicProperty(CAN_LITRES,litres);
 try{held.item.setLore([{translate:"xiyi_santana.fuel_can.lore",with:[litres.toFixed(1)]}]);}catch{}
 held.inv.setItem(held.slot,held.item);
}
function fuelInteractionCooldown(p,where){
 const k="fuel:"+p.id+":"+where,now=system.currentTick;
 if((click.get(k)??-999)+10>now)return false;
 click.set(k,now);return true;
}
function pumpParked(car,s){
 if(!s?.ready||isWreck(s)||s.phase!=="off"||s.rollover||s.overturned)return false;
 const v=car.getVelocity();
 return Math.hypot(v.x,v.z)<.025&&Math.abs(s.speed??0)<.035;
}
function fuelCanToCar(p,car,s,snapshot){
 const held=fuelCanHeld(p);
 if(!held||held.slot!==snapshot.slot||held.litres!==snapshot.litres)return;
 if(!fuelInteractionCooldown(p,car.id))return;
 if(!fuelAllowed(p,car)){fuelMessage(p,"key_vehicle_locked");return;}
 if(!pumpParked(car,s)){fuelMessage(p,"fuel_park_off");return;}
 if(!closeToFuelDoor(p,car,s,true)){fuelMessage(p,"fuel_aim_door");return;}
 if(held.litres<=0){fuelMessage(p,"fuel_can_empty");return;}
 const requested=Math.min(held.litres,Math.max(0,60-fuelLitres(car,s)));
 if(requested<=.001){fuelMessage(p,"fuel_tank_full");return;}
 // Reserve the can contents before mutating the vehicle, refund leftovers.
 setCanFuel(held,held.litres-requested);
 let added=0;
 try{added=clamp(addFuel(car,s,requested)||0,0,requested);}
 finally{if(added<requested)setCanFuel(held,held.litres-added);}
 fuelMessage(p,"fuel_added",added);
}
const FUEL_GUN=NS+"fuel_nozzle",GUN_TOKEN=NS+"nozzle_token",GUN_PUMP=NS+"nozzle_pump";
const fuelSessions=new Map(),PUMP_GUN_OUT=NS+"pump_gun_out",FUEL_DOOR_CENTER=[-1.11,.94,-2.125];
function pumpBase(b){return pumpUpper(b)?pumpPeer(b):b;}
function pumpId(b){const q=pumpBase(b),p=q.location;return q.dimension.id+"|"+p.x+"|"+p.y+"|"+p.z;}
function pumpById(id){
 try{const [dim,x,y,z]=id.split("|"),b=world.getDimension(dim).getBlock({x:+x,y:+y,z:+z});
  if(b?.typeId===FUEL_PUMP&&!pumpUpper(b)&&pumpPair(b))return b;
 }catch{}
}
function makeNozzle(token,id){
 const gun=new ItemStack(FUEL_GUN,1);gun.setDynamicProperty(GUN_TOKEN,token);gun.setDynamicProperty(GUN_PUMP,id);
 try{gun.setLore([{translate:"xiyi_santana.fuel_gun.lore",with:[id.split("|").slice(1).join(", ")]}]);}catch{}
 return gun;
}
function pumpProp(kind,id){return NS+kind+"_"+id.replace(/[^a-zA-Z0-9_.-]/g,"_");}
function pumpReturn(id){try{return JSON.parse(world.getDynamicProperty(pumpProp("pump_return",id))??"null");}catch{return null;}}
function writePumpReturn(id,value){world.setDynamicProperty(pumpProp("pump_return",id),value?JSON.stringify(value):undefined);}
function pumpToken(id){return world.getDynamicProperty(pumpProp("pump",id));}
function writePumpToken(id,value){world.setDynamicProperty(pumpProp("pump",id),value);}
function fuelGunHeld(p){
 const inv=p.getComponent("minecraft:inventory")?.container,slot=p.selectedSlotIndex,item=inv?.getItem(slot);
 if(item?.typeId!==FUEL_GUN)return;
 return {inv,slot,item,token:item.getDynamicProperty(GUN_TOKEN),pump:item.getDynamicProperty(GUN_PUMP)};
}
function validGun(g){return typeof g?.token==="string"&&typeof g.pump==="string"&&pumpToken(g.pump)===g.token&&!!pumpById(g.pump);}
function pumpVisual(b,out){
 for(const q of [pumpBase(b),pumpPeer(pumpBase(b),false)])if(q?.typeId===FUEL_PUMP){
  if(q.permutation.getState(PUMP_GUN_OUT)!==out)q.setPermutation(q.permutation.withState(PUMP_GUN_OUT,out));
 }
}
function fuelAllowed(p,car){
 if(!lockedCar(car))return true;
 const inv=p.getComponent("minecraft:inventory")?.container,expected=car.getDynamicProperty(VEHICLE_KEY);
 if(!expected||!keyIssued(car)||!inv)return false;
 for(let i=0;i<inv.size;i++){const item=inv.getItem(i);if(item?.typeId===CAR_KEY_ITEM&&item.getDynamicProperty(KEY_BINDING)===expected)return true;}
 return false;
}
function setPumpGun(p,b){
 const id=pumpId(b),held=fuelGunHeld(p),old=pumpToken(id);
 if(held){
  if(held.pump!==id||held.token!==old||!old){fuelMessage(p,"fuel_gun_wrong");return;}
  if(fuelSessions.has(id)){fuelMessage(p,"fuel_gun_busy");return;}
  held.inv.setItem(held.slot,undefined);writePumpToken(id,undefined);writePumpReturn(id,undefined);pumpVisual(b,false);fuelMessage(p,"fuel_gun_return");return;
 }
 if(old&&!p.isSneaking&&pumpReturn(id)?.player!==p.id){fuelMessage(p,"fuel_gun_out");return;}
 if(old&&fuelSessions.has(id)){fuelMessage(p,"fuel_gun_busy");return;}
 // Sneaking with empty hand recovers a lost nozzle by invalidating the old
 // bearer token; even if the original item is later found it cannot refuel.
 const inv=p.getComponent("minecraft:inventory")?.container,slot=p.selectedSlotIndex;
 if(!inv||inv.getItem(slot))return;
 const pending=pumpReturn(id);
 const token=old&&pending?.player===p.id&&pending.token===old?old:String(system.currentTick)+":"+p.id+":"+Math.random().toString(36).slice(2)+Math.random().toString(36).slice(2);
 const gun=makeNozzle(token,id);
 writePumpToken(id,token);
 try{inv.setItem(slot,gun);}catch(err){writePumpToken(id,old);throw err;}
 writePumpReturn(id,undefined);pumpVisual(b,true);fuelMessage(p,"fuel_gun_take");
}
function fuelDoorPoint(car,s){return chassisPoint(car,s,profileFor(car).fuelDoor);}
function closeToFuelDoor(p,car,s,ray){
 const h=p.getHeadLocation(),point=fuelDoorPoint(car,s),dx=point.x-h.x,dy=point.y-h.y,dz=point.z-h.z;
 const dist=Math.hypot(dx,dy,dz);
 if(dist>4.5)return false;
 if(!ray)return true;
 const v=p.getViewDirection(),t=dx*v.x+dy*v.y+dz*v.z;
 return t>0&&t<=4.5&&Math.hypot(dx-v.x*t,dy-v.y*t,dz-v.z*t)<.27;
}
function finishFuel(id,reason){
 const session=fuelSessions.get(id);if(!session)return;fuelSessions.delete(id);
 const {car,s,p,token,gun}=session;
 try{if(car.isValid)setFuelDoor(car,s,false);}catch{}
 // The original nozzle stays in escrow while attached to the fuel door.
 // Until delivery succeeds, the pump has a persisted claimant record. A
 // disconnected player can retrieve the same token on returning to this pump.
 if(p.isValid){
  try{
   const inv=p.getComponent("minecraft:inventory")?.container;
   if(!inv)throw new Error("No inventory");
   const item=gun??makeNozzle(token,id),slot=p.selectedSlotIndex;
   if(!inv.getItem(slot))inv.setItem(slot,item);
   else {const remaining=inv.addItem(item);if(remaining)p.dimension.spawnItem(remaining,p.location);}
   writePumpReturn(id,undefined);
  }catch(err){console.warn("[Santana fuel nozzle return] "+err);}
  fuelMessage(p,reason);
 }
}
function cancelNozzleFuelInteraction(p,car,s){
 for(const [id,f] of fuelSessions)if(f.p.id===p.id&&f.car.id===car.id&&closeToFuelDoor(p,car,s,true)){
  finishFuel(id,"fuel_gun_stopped");return true;
 }
 return false;
}
function startNozzleFuel(p,car,s,snapshot){
 const g=fuelGunHeld(p);
 if(!g||g.slot!==snapshot.slot||g.token!==snapshot.token)return;
 if(!fuelInteractionCooldown(p,car.id))return;
 if(!validGun(g)){fuelMessage(p,"fuel_gun_invalid");return;}
 if(fuelSessions.has(g.pump)){
  const f=fuelSessions.get(g.pump);if(f.p.id===p.id&&f.car.id===car.id)finishFuel(g.pump,"fuel_gun_stopped");
  else fuelMessage(p,"fuel_gun_busy");return;
 }
 if([...fuelSessions.values()].some(f=>f.car.id===car.id)){fuelMessage(p,"fuel_gun_busy");return;}
 if(!fuelAllowed(p,car)){fuelMessage(p,"key_vehicle_locked");return;}
 if(!pumpParked(car,s)){fuelMessage(p,"fuel_park_off");return;}
 if(!closeToFuelDoor(p,car,s,true)){fuelMessage(p,"fuel_aim_door");return;}
 const pump=pumpById(g.pump),q=pump.location,w=fuelDoorPoint(car,s);
 if(pump.dimension.id!==car.dimension.id||Math.hypot(w.x-q.x-.5,w.y-q.y,w.z-q.z-.5)>4.5){fuelMessage(p,"fuel_gun_range");return;}
 if(fuelLitres(car,s)>=60-.001){fuelMessage(p,"fuel_tank_full");return;}
 writePumpReturn(g.pump,{player:p.id,token:g.token});
 try{g.inv.setItem(g.slot,undefined);if(!setFuelDoor(car,s,true))throw Error("Fuel flap unavailable");}
 catch(err){try{g.inv.setItem(g.slot,g.item);writePumpReturn(g.pump,undefined);}catch{} throw err;}
 fuelSessions.set(g.pump,{p,car,s,token:g.token,gun:g.item,last:system.currentTick});
 fuelMessage(p,"fuel_gun_started");
}
function fuelSessionTick(){
 for(const [id,f] of fuelSessions){
  try{
   const {p,car,s}=f,pump=pumpById(id);
   // The nozzle is escrowed while connected. Leaving, disconnecting,
   // breaking the pump or moving the car terminates the session safely.
   if(!p.isValid||!car.isValid||!pump||pumpToken(id)!==f.token||
     p.dimension.id!==car.dimension.id||!pumpParked(car,s)||!fuelAllowed(p,car)||
     !closeToFuelDoor(p,car,s,false)){finishFuel(id,"fuel_gun_stopped");continue;}
   const q=pump.location,w=fuelDoorPoint(car,s);
   if(Math.hypot(w.x-q.x-.5,w.y-q.y,w.z-q.z-.5)>4.5){finishFuel(id,"fuel_gun_stopped");continue;}
   const elapsed=system.currentTick-f.last;
   if(elapsed<5)continue;
   f.last=system.currentTick;
   const added=addFuel(car,s,Math.min(elapsed,5)*.08)||0; // 1.6 L per second.
   if(fuelLitres(car,s)>=60-.001||added<=0){finishFuel(id,"fuel_gun_completed");continue;}
   if(system.currentTick%20<5)fuelMessage(p,"fuel_progress",fuelLitres(car,s));
  }catch{finishFuel(id,"fuel_gun_stopped");}
 }
}

function pumpInteract(p,b){
 if(!p?.isValid||b.typeId!==FUEL_PUMP||!pumpPair(b)||!fuelInteractionCooldown(p,"pump"))return;
 const held=fuelCanHeld(p);
 if(held){
  if(held.litres>=CAN_CAPACITY){fuelMessage(p,"fuel_can_full");return;}
  setCanFuel(held,CAN_CAPACITY);fuelMessage(p,"fuel_can_filled",CAN_CAPACITY);return;
 }
 const item=p.getComponent("minecraft:inventory")?.container?.getItem(p.selectedSlotIndex);
 if(item&&item.typeId!==FUEL_GUN)return;
 setPumpGun(p,b);
}
system.beforeEvents?.startup?.subscribe(({blockComponentRegistry})=>{
 blockComponentRegistry.registerCustomComponent(NS+"fuel_pump",{
  beforeOnPlayerPlace(ev){
   try{if(!pumpPeer(ev.block,false)?.isAir)ev.cancel=true;}catch{ev.cancel=true;}
  },
  onPlace({block}){
   try{
    if(block.typeId!==FUEL_PUMP||pumpUpper(block))return;
    const peer=pumpPeer(block,false);
    if(pumpPair(block,peer))return;
    if(!peer?.isAir){block.setType("minecraft:air");return;}
    // A newly placed pump at reused coordinates must not accept the old pump's gun.
    finishFuel(pumpId(block),"fuel_gun_stopped");writePumpToken(pumpId(block),undefined);writePumpReturn(pumpId(block),undefined);
    const direction=block.permutation.getState("minecraft:cardinal_direction");
    peer.setPermutation(BlockPermutation.resolve(FUEL_PUMP,{[FUEL_UPPER]:true,"minecraft:cardinal_direction":direction??"north"}));
   }catch(err){console.warn("[Santana pump placement] "+err);}
  },
  onPlayerBreak({block,brokenBlockPermutation}){
   try{
    const upper=brokenBlockPermutation.getState(FUEL_UPPER)===true,peer=pumpPeer(block,upper);
    if(peer?.typeId===FUEL_PUMP&&pumpUpper(peer)!==upper){
      const base=upper?peer:block,p=base.location,id=base.dimension.id+"|"+p.x+"|"+p.y+"|"+p.z;
      finishFuel(id,"fuel_gun_stopped");writePumpToken(id,undefined);writePumpReturn(id,undefined);peer.setType("minecraft:air");
    }
   }catch{}
  },
  onTick({block}){
   // Heal orphaned halves after commands, explosions or chunk reload. Never
   // remove any non-pump block, and never issue duplicate drops.
   try{const peer=pumpPeer(block);if(peer&&!pumpPair(block,peer)){
     const p=block.location,id=block.dimension.id+"|"+p.x+"|"+(p.y-(pumpUpper(block)?1:0))+"|"+p.z;
     finishFuel(id,"fuel_gun_stopped");writePumpToken(id,undefined);writePumpReturn(id,undefined);block.setType("minecraft:air");
    }else if(peer&&!pumpUpper(block))pumpVisual(block,!!pumpToken(pumpId(block)));}catch{}
  }
 });
});
world.beforeEvents?.playerInteractWithBlock?.subscribe(ev=>{
 try{
  const b=ev.block,p=ev.player;
  if(b.typeId!==FUEL_PUMP)return;
  if(ev.itemStack&&![FUEL_CAN,FUEL_GUN].includes(ev.itemStack.typeId))return;
  ev.cancel=true;
  const at={...b.location},dim=b.dimension;
  system.run(()=>{try{const q=dim.getBlock(at);if(q)pumpInteract(p,q);}catch(err){console.warn("[Santana fuel pump] "+err);}});
 }catch{}
});

world.beforeEvents.playerInteractWithEntity.subscribe(ev=>{
 const target=ev.target, type=sourceType(target), car=getCar(target);
 if(!car)return;
 const p=ev.player;
 let keySnapshot, fuelSnapshot, gunSnapshot, wrenchSnapshot;
 try{keySnapshot=heldKey(p);fuelSnapshot=fuelCanHeld(p);gunSnapshot=fuelGunHeld(p);wrenchSnapshot=wrenchHeld(p);}catch{}
 // Clicking a door never goes through Minecraft's generic first-free-seat action.
 ev.cancel=true;
 system.run(()=>{
  try{
   if(!car.isValid||!p.isValid||!cars.get(car.id)?.s.ready)return;
   const mounted=riddenEntity(p), state=cars.get(car.id).s;
   if(!mounted&&tryRightOverturned(p,car,state))return;
   if(state.rollover){actionHint(p,"righting_wait");return;}
   if(!mounted&&cancelNozzleFuelInteraction(p,car,state))return;
   if(!mounted&&gunSnapshot){startNozzleFuel(p,car,state,gunSnapshot);return;}
   if(!mounted&&fuelGunHeld(p))return;
   if(!mounted&&fuelSnapshot){fuelCanToCar(p,car,state,fuelSnapshot);return;}
   if(!mounted&&fuelCanHeld(p))return;
   // No key return on an ordinary outside interaction or dismount.
   if(!mounted&&keySnapshot){useCarKey(p,car,state,keySnapshot);return;}
   // Even a key selected between ticks must not fall through to door/seat use.
   if(!mounted&&heldKey(p))return;
   if(!mounted&&lockedCar(car)){actionHint(p,"key_vehicle_locked");return;}
   if(!mounted&&tryRepairCar(p,car,state,wrenchSnapshot))return;
   if(!mounted&&state.overturned){actionHint(p,"overturned_hint");return;}
   if(!mounted&&p.isSneaking&&holdingSpray(p)){openSpray(p,car,state);return;}
   if(mounted){
    if(SEAT_IDS[mounted.typeId]==="door_front_l"&&getCar(mounted)?.id===car.id){
     // The engine may report the shifter proxy first along this sightline.
     // Intention is the visible rocker under the crosshair, not that proxy.
     const explicitCabin=[HAZARD,HEADLIGHT,STALK,SHIFTER].includes(type);
     if(type===IGNITION_LOCK||(!explicitCabin&&type!==IGNITION&&looksAtIgnition(p,car,state,profileFor(car).ignitionLock,.072))){
      toggleIgnition(p,car,state);return;
     }
     if(type===IGNITION||(looksAtIgnition(p,car,state)&&(!explicitCabin||holdingMatchingKey(p,car)))){
      if(holdingMatchingKey(p,car))toggleIgnition(p,car,state);
      else honk(p,car,state);
      return;
     }
     const hazardHit=type===HAZARD||looksAtCabinTarget(p,car,profileFor(car).hazard);
     const powerHit=type===HEADLIGHT||looksAtCabinTarget(p,car,profileFor(car).head);
     const beamHit=type===STALK||looksAtCabinTarget(p,car,profileFor(car).stalk);
     const shiftHit=type===SHIFTER||looksAtShifter(p,car);
     if(eligibleTouchPlayer(p)&&(hazardHit||shiftHit||powerHit||beamHit)){
      dashState(p,mounted).quiet=false;openMobileControls(p,car,mounted,state);
     }
     else if(hazardHit)toggleHazard(car,state,p);
     else if(powerHit)setHeadlightControl(car,state,"power",p);
     else if(beamHit){
      const x=p.inputInfo?.getMovementVector()?.x??0;
      if(Math.abs(x)>.25)toggleTurn(car,state,Math.sign(x),p);
      else setHeadlightControl(car,state,"beam",p);
     }
     else if(shiftHit)shiftDriver(p,car,state);
    }
    return;
   }
   if([SHIFTER,HAZARD,HEADLIGHT,STALK,IGNITION,IGNITION_LOCK].includes(type))return;
   const directDoor=DOOR_IDS[type], directSeat=SEAT_IDS[type];
   if(directSeat&&(!car.getProperty(NS+directSeat)||seatsOccupied(car,directSeat).taken))return;
   const hit=(!directDoor&&!directSeat)?section(p,car):undefined;
   const k=directDoor??directSeat??hit?.key;
   if(!k)return;
   const key=p.id+":"+car.id+":"+k, now=system.currentTick;
   if((click.get(key)??-999)+6>now)return;
   const vel=car.getVelocity();
   if(Math.hypot(vel.x,vel.z)>.03)return;
   click.set(key,now);
   const open=car.getProperty(NS+k);
   const aimAt=open?(directSeat?"seat":directDoor&&FOLLOW_TARGETS[target.typeId]?"door":openDoorAim(p,car,k)):undefined;
   const board= open&&!p.isSneaking&&aimAt!=="door"&&
      (directSeat||aimAt==="seat"||(!directDoor&&hit?.seat));
   if(k==="trunk"||!board){toggle(car,k,p);return;}
   const {mount,taken}=seatsOccupied(car,k);
   if(!mount||taken)return;
   if(mount.getComponent(RIDE).addRider(p)){joinGrace.delete(p.id);saveSeat(p,car,k);toggle(car,k);actionHint(p,"board_"+k);}
  }catch(e){console.warn("[Santana interact] "+e);}
 });
});

const onboard=new Map(), seatRestore=new Map(), clearRideLater=new Map(), presentPlayers=new Set();
const LAST_SEAT=NS+"last_seat", VEHICLE_KEY=NS+"vehicle_key", joinGrace=new Map(),leavingPlayers=new Set();
const VEHICLE_IDENTITY=NS+"vehicle_identity_v1";
function vehicleIdentity(car){
 let id=car.getDynamicProperty(VEHICLE_IDENTITY);
 if(typeof id!=="string"||!id){id=car.id;car.setDynamicProperty(VEHICLE_IDENTITY,id);}
 return id;
}
const seatBackupKey=id=>NS+"seat_resume_"+id;

// The item's dynamic property is the bearer credential. Ownership checks
// apply only when replacing it; transferred keys still authorize normal use.
const CAR_KEY_ITEM=NS+"santana_key", CAR_BADGE_ITEM=NS+"santana_badge";
const KEY_ISSUED=NS+"key_issued", KEY_BINDING=NS+"key_binding", KEY_LOCKED=NS+"key_locked";
const CAR_OWNER=NS+"registered_owner_v1", KEY_GENERATION=NS+"vehicle_key_generation";
function ownerId(car){
 const id=car.getDynamicProperty(CAR_OWNER);
 return typeof id==="string"&&id.length>0?id:undefined;
}
function isVehicleAdmin(p){
 try{return p?.isValid===true&&p.playerPermissionLevel===PlayerPermissionLevel.Operator;}catch{return false;}
}
function registerCarOwner(car,p){
 const old=ownerId(car);if(old)return old===p.id;
 vehicleIdentity(car);car.setDynamicProperty(CAR_OWNER,p.id);return true;
}
function recoveryParked(car,state){
 if(state.phase!=="off"||state.driver||state.rollover||state.fuelDoorOpen||state.collisionSkid||state.collisionRebound)return false;
 const v=car.getVelocity();
 if(Math.hypot(v.x,v.y,v.z)>.035)return false;
 const riders=car.getComponent(RIDE)?.getRiders()??[];
 return !riders.some(r=>r.typeId==="minecraft:player"||r.getComponent(RIDE)?.getRiders().some(o=>o.typeId==="minecraft:player"));
}
// Rotate only a credential, never the stable vehicle identity or lock state.
// The currently equipped blank item is replaced in place; old traded/dropped
// keys and any obsolete ignition escrow cease to authorize the car.
function recoverVehicleKey(p,car,state,held,assigned=p,claimFromForm=false){
 const owner=ownerId(car);
 if(!p.isSneaking&&!claimFromForm){actionHint(p,"key_recover_sneak");return false;}
 if(owner?owner!==p.id||assigned.id!==p.id:!isVehicleAdmin(p)){actionHint(p,owner?"key_recover_owner":"key_recover_admin");return false;}
 if(!assigned?.isValid){actionHint(p,"key_claim_offline");return false;}
 if(!recoveryParked(car,state)){actionHint(p,"key_recover_parked");return false;}
 const current=heldKey(p);
 if(!current||current.slot!==held.slot||typeof current.binding==="string")return false;
 const samePlayer=assigned.id===p.id;
 const recipient=samePlayer?current.inv:assigned.getComponent("minecraft:inventory")?.container;
 let destination=current.slot;
 if(!samePlayer){
  destination=-1;if(recipient)for(let i=0;i<recipient.size;i++)if(!recipient.getItem(i)){destination=i;break;}
  if(destination<0){actionHint(p,"key_claim_full");return false;}
 }
 const identity=vehicleIdentity(car),previous=Number(car.getDynamicProperty(KEY_GENERATION)??0);
 const gen=Number.isSafeInteger(previous)&&previous>=0?previous+1:1;
 const token=identity+":k"+gen+":"+system.currentTick+":"+Math.random().toString(36).slice(2,14);
 const fields=[CAR_OWNER,VEHICLE_KEY,KEY_GENERATION,KEY_ISSUED,IGNITION_ESCROW,IGNITION_STATE];
 const undo=fields.map(k=>[k,car.getDynamicProperty(k)]);
 // New item object is built before mutating entity authority. Original blank
 // remains untouched until the final inventory write.
 const replacement=new ItemStack(CAR_KEY_ITEM,1);
 replacement.setDynamicProperty(KEY_BINDING,token);
 try{replacement.setLore([{translate:"xiyi_santana.key.bound_lore",with:[token.slice(-8)]}]);}catch{}
 try{
  if(!owner)car.setDynamicProperty(CAR_OWNER,assigned.id);
  car.setDynamicProperty(VEHICLE_KEY,token);
  car.setDynamicProperty(KEY_GENERATION,gen);
  car.setDynamicProperty(KEY_ISSUED,true);
  car.setDynamicProperty(IGNITION_ESCROW,undefined);
  car.setDynamicProperty(IGNITION_STATE,"off");
  if(samePlayer)current.inv.setItem(current.slot,replacement);
  else{
   // Consume the operator's blank, then deliver to the selected online owner.
   // Full inventory is rejected before changing any authority.
   current.inv.setItem(current.slot,undefined);
   recipient.setItem(destination,replacement);
  }
 }catch(err){
  // Preserve original authorization if replacing the selected item failed.
  for(const [key,value] of undo.reverse())try{car.setDynamicProperty(key,value);}catch{}
  if(!samePlayer)try{if(recipient.getItem(destination)?.getDynamicProperty(KEY_BINDING)===token)recipient.setItem(destination,undefined);}catch{}
  try{current.inv.setItem(current.slot,current.item);}catch{}
  console.warn("[Vehicle key replacement] "+err);actionHint(p,"key_recover_failed");return false;
 }
 if(!samePlayer){
  actionHint(assigned,"key_received");
  try{p.onScreenDisplay.setActionBar({translate:"action.interact.xiyi_santana.key_claim_assigned",with:[assigned.name]});}catch{}
 }else actionHint(p,owner?"key_replaced":"key_registered");
 return true;
}

function vehicleKeyId(car){
 let id=car.getDynamicProperty(VEHICLE_KEY);
 if(typeof id!=="string"||!id){id=car.id;car.setDynamicProperty(VEHICLE_KEY,id);}
 return id;
}
function lockedCar(car){return car.getDynamicProperty(KEY_LOCKED)===true;}
function keyIssued(car){return car.getDynamicProperty(KEY_ISSUED)===true;}
function bindKeyStack(stack,car){
 const id=vehicleKeyId(car);
 stack.setDynamicProperty(KEY_BINDING,id);
 try{stack.setLore([{translate:"xiyi_santana.key.bound_lore",with:[id.slice(-8)]}]);}catch{}
 return stack;
}
function heldKey(p){
 const inv=p.getComponent("minecraft:inventory")?.container;
 const slot=p.selectedSlotIndex, item=inv?.getItem(slot);
 if(item?.typeId!==CAR_KEY_ITEM)return undefined;
 return {inv,slot,item,binding:item.getDynamicProperty(KEY_BINDING)};
}
function holdingMatchingKey(p,car){
 try{const held=heldKey(p); return !!held&&typeof held.binding==="string"&&keyIssued(car)&&held.binding===car.getDynamicProperty(VEHICLE_KEY);}catch{return false;}
}
// Unregistered cars are assigned only by a current operator. No owner/key
// mutation occurs before a player is selected and all conditions rechecked.
const claimForms=new Map();
function openAdminClaimForm(p,car,state,held){
 if(ownerId(car)){actionHint(p,"key_recover_owner");return;}
 if(!p.isSneaking||!isVehicleAdmin(p)){actionHint(p,p.isSneaking?"key_recover_admin":"key_recover_sneak");return;}
 if(!recoveryParked(car,state)){actionHint(p,"key_recover_parked");return;}
 if(claimForms.has(p.id))return;
 const online=world.getAllPlayers().filter(q=>q.isValid).sort((a,b)=>a.id===p.id?-1:b.id===p.id?1:a.name.localeCompare(b.name));
 if(!online.length)return;
 const form=new ActionFormData().title({translate:"action.interact.xiyi_santana.key_claim_title"}).body({translate:"action.interact.xiyi_santana.key_claim_body"});
 for(const q of online)form.button(q.name);
 const ids=online.map(q=>q.id),token={car:car.id,slot:held.slot};
 claimForms.set(p.id,token);
 form.show(p).then(result=>{
  if(claimForms.get(p.id)!==token||result.canceled||!Number.isInteger(result.selection)||!p.isValid||!car.isValid||!isVehicleAdmin(p))return;
  if(ownerId(car)){actionHint(p,"key_claim_changed");return;}
  if(p.dimension.id!==car.dimension.id||Math.hypot(p.location.x-car.location.x,p.location.y-car.location.y,p.location.z-car.location.z)>7||riddenEntity(p))return;
  const target=world.getAllPlayers().find(q=>q.isValid&&q.id===ids[result.selection]);
  if(!target){actionHint(p,"key_claim_offline");return;}
  const nowHeld=heldKey(p),live=cars.get(car.id)?.s;
  if(!nowHeld||nowHeld.slot!==token.slot||typeof nowHeld.binding==="string"||!live?.ready)return;
  recoverVehicleKey(p,car,live,nowHeld,target,true);
 }).catch(err=>console.warn("[Vehicle owner claim form] "+err)).finally(()=>{if(claimForms.get(p.id)===token)claimForms.delete(p.id);});
}
function useCarKey(p,car,state,snapshot){
 if(!p.isValid||!car.isValid||p.dimension.id!==car.dimension.id)return;
 const a=p.location,b=car.location;
 if(Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)>7)return;
 const mounted=riddenEntity(p);
 if(mounted&&getCar(mounted)?.id!==car.id)return;
 const held=heldKey(p);
 // Cancel the attempted door action even if the user changed/dropped their
 // key after the before-event. Only the actual held credential can be used.
 if(!held||held.slot!==snapshot.slot||held.binding!==snapshot.binding)return;
 const now=system.currentTick,k="key:"+p.id+":"+car.id;
 if((click.get(k)??-999)+8>now)return;
 click.set(k,now);
 if(typeof held.binding!=="string"){
  if(ownerId(car))recoverVehicleKey(p,car,state,held);else openAdminClaimForm(p,car,state,held);return;
 }
 if(!keyIssued(car)||held.binding!==vehicleKeyId(car)){
  actionHint(p,"key_wrong_vehicle");return;
 }
 const next=!lockedCar(car);
 car.setDynamicProperty(KEY_LOCKED,next);
 if(!next){state.unlockFlashStart=now;car.triggerEvent(NS+"unlock_flash_on");state.hazard_filament=0;}
 actionHint(p,next?"key_locked":"key_unlocked");
}
// Native badge placement stays native. The confirmed block interaction and
// fresh spawn are correlated only when both are unambiguous (never give the
// closest player's key for a vehicle they did not place). A craftable blank
// key remains an explicit way to initialize older/ambiguous vehicles.
const keyPlacements=[], keySpawns=[];
const placeFaces={Up:[0,1,0],Down:[0,-1,0],North:[0,0,-1],South:[0,0,1],West:[-1,0,0],East:[1,0,0]};
world.afterEvents?.playerInteractWithBlock?.subscribe(ev=>{
 try{
  const expected=CAR_BADGES[ev.beforeItemStack?.typeId];if(!expected)return;
  const q=ev.block.location, d=placeFaces[ev.blockFace];
  if(!d)return;
  const t=system.currentTick,p=ev.player;
  const point={x:q.x+.5+d[0],y:q.y+d[1],z:q.z+.5+d[2]};
  if(!keyPlacements.some(r=>r.tick===t&&r.player.id===p.id&&r.dim===p.dimension.id&&r.point.x===point.x&&r.point.y===point.y&&r.point.z===point.z))
   keyPlacements.push({tick:t,player:p,dim:p.dimension.id,point,expected});
 }catch{}
});
world.afterEvents?.entitySpawn?.subscribe(ev=>{
 try{
  const e=ev.entity;
  if(!isVehicle(e)||String(ev.cause).toLowerCase()==="loaded")return;
  const p=e.location;
  keySpawns.push({tick:system.currentTick,car:e,dim:e.dimension.id,point:{x:p.x,y:p.y,z:p.z}});
 }catch{}
});
function givePlacedKey(p,car){
 if(keyIssued(car)||lockedCar(car)||!registerCarOwner(car,p))return false;
 const inventory=p.getComponent("minecraft:inventory")?.container;
 if(!inventory)return false;
 const stack=bindKeyStack(new ItemStack(CAR_KEY_ITEM,1),car);
 car.setDynamicProperty(KEY_ISSUED,true);
 try{
  const leftover=inventory.addItem(stack);
  if(leftover)p.dimension.spawnItem(leftover,p.location);
 }catch(err){
  // A one-item stack can only be inserted as a whole; if delivering it
  // throws, leave the car claimable using a blank rather than orphaning it.
  car.setDynamicProperty(KEY_ISSUED,undefined);
  throw err;
 }
 actionHint(p,"key_received");return true;
}
function keyPlacementMatches(a,b){
 return a.expected===b.car.typeId&&a.dim===b.dim&&Math.abs(a.tick-b.tick)<=2&&
  Math.hypot(a.point.x-b.point.x,a.point.z-b.point.z)<=1.15&&Math.abs(a.point.y-b.point.y)<=1.25;
}
function processKeyPlacements(){
 const now=system.currentTick;
 if(!keyPlacements.length&&!keySpawns.length)return;
 const ready=keyPlacements.filter(a=>now-a.tick>=3);
 // Match against all observations (including younger rows) before removing
 // old rows. If two players placed at the same cell, issue neither key.
 for(const a of ready){
  const candidates=keySpawns.filter(b=>keyPlacementMatches(a,b));
  if(candidates.length===1){
   const b=candidates[0], peers=keyPlacements.filter(r=>keyPlacementMatches(r,b));
   if(peers.length===1&&a.player.isValid&&b.car.isValid&&a.player.dimension.id===b.dim){
    try{givePlacedKey(a.player,b.car);}catch(err){console.warn("[Santana key delivery] "+err);}
   }
  }
 }
 // Retire a complete matching window together so an initially ambiguous
 // spawn cannot later be claimed merely because one placement expired.
 for(let i=keyPlacements.length-1;i>=0;i--)if(now-keyPlacements[i].tick>=3){
  const a=keyPlacements[i];
  for(let j=keySpawns.length-1;j>=0;j--)if(keyPlacementMatches(a,keySpawns[j]))keySpawns.splice(j,1);
  keyPlacements.splice(i,1);
 }
 for(let i=keySpawns.length-1;i>=0;i--)if(now-keySpawns[i].tick>6)keySpawns.splice(i,1);
}
function unlockFlashAge(car,s,now){
 const age=s.unlockFlashStart===undefined?-1:now-s.unlockFlashStart;
 if(age>=0&&age<28)return age;
 const was=s.unlockFlashStart!==undefined;
 s.unlockFlashStart=undefined;
 // mark_variant is saved by the engine; remove a stale overlay after a reload
 // without touching hazard_on or the original left/right direction variant.
 if(was||car.getComponent("minecraft:mark_variant")?.value===1)
  car.triggerEvent(NS+"unlock_flash_off");
 return -1;
}

function forgetSeat(p){
 try{p.setDynamicProperty(LAST_SEAT,undefined);}catch{}
 try{world.setDynamicProperty(seatBackupKey(p.id),undefined);}catch{}
 clearRideLater.delete(p.id);seatRestore.delete(p.id);joinGrace.delete(p.id);
}
function saveSeat(p,car,door){
 try{
  const key=vehicleKeyId(car),identity=vehicleIdentity(car);
  const record=JSON.stringify({v:3,vehicle:car.id,key,identity,dimension:car.dimension.id,door});
  // Write the owner-scoped world fallback while the rider is still valid.
  // Save & Exit may make the Player handle invalid before the leave signal.
  try{if(world.getDynamicProperty(seatBackupKey(p.id))!==record)world.setDynamicProperty(seatBackupKey(p.id),record);}catch{}
  if(p.getDynamicProperty(LAST_SEAT)!==record)p.setDynamicProperty(LAST_SEAT,record);
 }catch(err){console.warn("[Santana save seat] "+err);}
}
function queueSeatRestore(p){
 if(seatRestore.has(p.id))return true;
 try{
  const raw=world.getDynamicProperty(seatBackupKey(p.id))??p.getDynamicProperty(LAST_SEAT);
  if(typeof raw!=="string")return;
  const rec=JSON.parse(raw);
  if(![1,2,3].includes(rec?.v)||typeof rec.vehicle!=="string"||typeof rec.dimension!=="string"||!Object.values(SEAT_IDS).includes(rec.door)){forgetSeat(p);return;}
  const at=p.location,t=system.currentTick;
  seatRestore.set(p.id,{...rec,next:t+5,deadline:t+400,origin:{x:at.x,y:at.y,z:at.z},stableSince:undefined});
  joinGrace.set(p.id,t+400);
  return true;
 }catch{forgetSeat(p);}
}
world.afterEvents?.entityDie?.subscribe(({deadEntity})=>{
 if(deadEntity?.typeId==="minecraft:player"){onboard.delete(deadEntity.id);joinGrace.delete(deadEntity.id);forgetSeat(deadEntity);}
});
world.afterEvents?.playerSpawn?.subscribe(({player,initialSpawn})=>{
 unlockPaintCamera(player);clearRolloverCamera(player);clearChase(player);clearCockpit(player);
 leavingPlayers.delete(player.id);presentPlayers.add(player.id);
 if(initialSpawn)queueSeatRestore(player);
 else forgetSeat(player);
});
world.beforeEvents?.playerLeave?.subscribe(({player})=>{
 // Read-only before event: mark teardown so the game removing the native
 // attachment is never mistaken for intentional dismount.
 if(player?.id)leavingPlayers.add(player.id);
});
world.afterEvents?.playerLeave?.subscribe(({playerId})=>{
 sprayPanels.delete(playerId);chaseStates.delete(playerId);rolloverViews.delete(playerId);
 claimForms.delete(playerId);leavingPlayers.delete(playerId);presentPlayers.delete(playerId);joinGrace.delete(playerId);seatRestore.delete(playerId);clearRideLater.delete(playerId);onboard.delete(playerId);mobilePanels.delete(playerId);touchDash.delete(playerId);
});
function restoreCarMatches(car,rec){
 if(!car?.isValid||!isVehicle(car)||car.dimension.id!==rec.dimension)return false;
 if(typeof rec.identity==="string")return car.getDynamicProperty(VEHICLE_IDENTITY)===rec.identity||car.id===rec.vehicle;
 return car.id===rec.vehicle||typeof rec.key==="string"&&car.getDynamicProperty(VEHICLE_KEY)===rec.key;
}
function tryResumeSeat(p,rec){
 const t=system.currentTick, at=p.location;
 if(t<rec.next)return;
 if(t>rec.deadline||p.dimension.id!==rec.dimension||p.isSneaking||
    Math.hypot(at.x-rec.origin.x,at.z-rec.origin.z)>3.0||Math.abs(at.y-rec.origin.y)>4.5){forgetSeat(p);return;}
 rec.stableSince=undefined;
 rec.next=t+5;
 let car;
 try{const found=world.getEntity(rec.vehicle);if(restoreCarMatches(found,rec))car=found;}catch{}
 if(!car?.isValid)for(const {e} of cars.values())if(restoreCarMatches(e,rec)){car=e;break;}
 if(!car?.isValid)return;
 const loc=car.location;
 if(Math.hypot(at.x-loc.x,at.z-loc.z)>7||Math.abs(at.y-loc.y)>4.5){forgetSeat(p);return;}
 const state=cars.get(car.id)?.s;
 if(!state?.ready||state.rollover)return;
 const {mount}=seatsOccupied(car,rec.door);
 if(!mount?.isValid||riddenEntity(mount)?.id!==car.id)return;
 const occupants=mount.getComponent(RIDE)?.getRiders()??[];
 if(occupants.some(x=>x.typeId==="minecraft:player"&&x.id!==p.id)){forgetSeat(p);return;}
 const vel=car.getVelocity();
 if(Math.hypot(vel.x,vel.z)>.12)return;
 const current=riddenEntity(p);
 if(current){
  if(current.id===mount.id)return;
  // A stale nested seat can reload before its parent. Never eject from
  // a different vehicle or ordinary mount, and never duplicate a seat.
  if(SEAT_IDS[current.typeId]!==rec.door||current.getDynamicProperty(NS+"owner")!==rec.vehicle||getCar(current))return;
  try{current.getComponent(RIDE)?.ejectRider(p);}catch{}
  return;
 }
 // Prevent a rideable pose component replacement during restoration.
 // addRider's true result is not confirmation; verify subsequent ticks.
 seatRestoreHold.set(mount.id,t+30);
 if(mount.getComponent(RIDE).addRider(p)){
  rec.attempted=true;
  if(car.getProperty(NS+rec.door))toggle(car,rec.door);
 }
}
function confirmSeatRestore(p,car,seat,door,rec){
 if(door!==rec.door||!restoreCarMatches(car,rec)){forgetSeat(p);return false;}
 const now=system.currentTick;
 if(now>rec.deadline){forgetSeat(p);return false;}
 seatRestoreHold.set(seat.id,now+30);
 rec.stableSince??=now;
 if(now-rec.stableSince<12)return true;
 seatRestore.delete(p.id);joinGrace.delete(p.id);saveSeat(p,car,door);
 return false;
}
const angle=(x)=>((x+180)%360+360)%360-180;
function doorExit(p,v){
 const car=v.car;
 if(!car?.isValid||!p.isValid||p.dimension.id!==car.dimension.id)return;
 try{
  const rec=cars.get(car.id);
  if(rec){
   rec.s.exitGuard={p,until:system.currentTick+12};
   rec.s.parkedSince=undefined;
   setParkedCollision(car,rec.s,false);
  }
  if(!car.getProperty(NS+v.door))toggle(car,v.door);
  actionHint(p,"left_vehicle");
  const a=aim(car), from=car.location,se=v.seat.location, side=v.door.endsWith("_l")?-1:1;
  const dx=se.x-from.x,dz=se.z-from.z, fore=dx*a.forward.x+dz*a.forward.z;
  const ox=a.right.x*side,oz=a.right.z*side;
  const exit={x:from.x+a.forward.x*fore+ox*1.69,y:from.y+.10,z:from.z+a.forward.z*fore+oz*1.69};
  const speed=Math.hypot(v.vx,v.vz);
  // Native dismount stays the fallback. Never move the rider into a wall or through a solid midpoint.
  const mid={x:(se.x+exit.x)/2,y:exit.y+.5,z:(se.z+exit.z)/2};
  let placedAtDoor=false;
  if(typeof p.tryTeleport==="function"){
   try{
    const legs=p.dimension.getBlock(exit),head=p.dimension.getBlock({...exit,y:exit.y+1}),between=p.dimension.getBlock(mid);
    // Player teleport rejects keepVelocity; restore motion as a separate step.
    if(legs?.isAir&&head?.isAir&&between?.isAir)
     placedAtDoor=p.tryTeleport(exit,{checkForBlocks:true});
   }catch(e){console.warn("[Santana exit placement] "+e);}
  }
  if(speed>.045){
   const vel=p.getVelocity(),factor=Math.min(1,1.16/speed);
   const boost=placedAtDoor?clamp(speed*.22,.08,.15):0;
   p.applyImpulse({x:v.vx*factor+ox*boost-vel.x,y:Math.max(0,.135-vel.y),z:v.vz*factor+oz*boost-vel.z});
  }
 }catch(e){console.warn("[Santana exit] "+e);}
}
function playNativeDriverHands(p){
 p.playAnimation("animation.xiyi_santana.native_driver_hands",{
  players:[p],controller:"controller.animation.xiyi_santana.native_hands",
  blendOutTime:.10,
  stopExpression:"!query.is_riding_any_entity_of_type('xiyi_santana:seat_front_l')"
 });
}
function playSeatPose(p,door){
 const driver=door==="door_front_l";
 const type=NS+"seat_"+door.slice(5);
 try{
  p.playAnimation(driver?"animation.xiyi_santana.driver_hands":"animation.xiyi_santana.passenger_body",{
   controller:"controller.animation.xiyi_santana.seat_pose",
   blendOutTime:.12,
   // Client evaluation stops the pose immediately when this exact seat
   // type is no longer ridden, including ordinary mounts and other mods.
   stopExpression:"!query.is_riding_any_entity_of_type('"+type+"')"
  });
  if(driver)playNativeDriverHands(p);
 }catch(err){console.warn("[Santana seat pose] "+err);}
}
// Source is the car's actual synchronized steering property, not input.
 // 41 steps over [-1,1] keep max wheel error at 2.8 degrees. The same
 // frame interpolation as the steering wheel is evaluated client-side.
// Ride-body MoLang on the player sees its invisible seat proxy, not the
// actual vehicle. Broadcast real body yaw in three-degree bins to every
// viewer using the same small animation channel as steering-hand sync.
// The invisible nested seat may use a different forward axis from the
// car, so native rideable yaw locking is deliberately NOT used. Compute
// the front hemisphere from the car's actual driving direction and the
// passenger's actual world look vector. No camera override.
function cabinViewYaw(previous,carYaw,viewYaw){
 const turn=previous?angle(carYaw-previous.carYaw):0;
 const observed=previous?angle(viewYaw-previous.viewYaw):0;
 let nativeScore=previous?.nativeScore??0;
 if(Math.abs(turn)>.10){
  if(Math.abs(observed-turn)<.30)nativeScore=Math.min(3,nativeScore+1);
  else if(Math.abs(observed)<.12)nativeScore=Math.max(-3,nativeScore-1);
 }
 const alreadyFollowed=Math.abs(turn)>.10&&Math.abs(observed-turn)<.30;
 const correction=Math.abs(turn)>.10&&!alreadyFollowed&&nativeScore<2?turn:0;
 let relative=angle(viewYaw+correction-carYaw);
 if(previous&&Math.abs(relative)>90){
  const last=angle(previous.viewYaw-previous.carYaw);
  if(Math.abs(last)>=89&&Math.sign(relative)!==Math.sign(last))relative=90*Math.sign(last);
 }
 return {yaw:angle(carYaw+clamp(relative,-90,90)),nativeScore,turnCorrection:correction};
}
function syncSeatViewYaw(p,car,ride){
 try{
  if((ride.door==="door_front_l"&&cabinMode(p)==="chase")||
     savedBool(p,chaseOwn)||savedBool(p,rolloverOwn)||cars.get(car.id)?.s.rollover){
   ride.viewYawState=undefined;return;
  }
  const forward=aim(car).forward, rot=p.getRotation(), view=p.getViewDirection();
  const carYaw=angle(Math.atan2(-forward.x,forward.z)*180/Math.PI);
  const viewYaw=Math.hypot(view.x,view.z)>.0001?
     angle(Math.atan2(-view.x,view.z)*180/Math.PI):angle(rot.y);
  if(!Number.isFinite(carYaw)||!Number.isFinite(viewYaw)||!Number.isFinite(rot.y))return;
  const state=ride.viewYawState;
  const next=cabinViewYaw(state,carYaw,viewYaw);
  // Rotate the live view by the measured world difference. Never use
  // proxy seat yaw or a model-axis angle, and preserve the user's pitch.
  // iOS Preview calibration: while mounted the supplemental turn command
  // has the opposite sign from the vehicle delta. Keep the independently
  // measured limit correction unchanged; do not invert ordinary look input.
  const turn=next.turnCorrection;
  const limitCorrection=angle(next.yaw-viewYaw-turn);
  const command=angle(limitCorrection-turn);
  if(Math.abs(command)>.05)p.setRotation({x:rot.x,y:angle(rot.y+command)});
  ride.viewYawState={carYaw,viewYaw:next.yaw,nativeScore:next.nativeScore};
 }catch(err){
  ride.viewYawState=undefined;
  if(!ride.viewYawWarn){ride.viewYawWarn=true;console.warn("[Santana cabin yaw] "+err);}
 }
}
function syncSeatBodyYaw(p,car,ride){
 try{
  const yaw=car.getRotation().y;
  if(!Number.isFinite(yaw))return;
  const bin=((Math.round(yaw/3)%120)+120)%120;
  if(ride.bodyYawBin===bin)return;
  p.playAnimation("animation.xiyi_santana.body_yaw_"+bin,{
   controller:"controller.animation.xiyi_santana.body_yaw_sync",
   blendOutTime:0,
   stopExpression:"!query.is_riding_any_entity_of_type('"+ride.seat.typeId+"')"
  });
  ride.bodyYawBin=bin;
 }catch(err){
  if(!ride.bodyYawWarn){ride.bodyYawWarn=true;console.warn("[Santana body yaw] "+err);}
 }
}
function syncSteeringHands(p,car,ride){
 try{
  const steer=clamp(Number(car.getProperty(NS+"steer"))||0,-1,1);
  const bin=Math.round(steer*20)+20;
  if(ride.handSteerBin===bin)return;
  p.playAnimation("animation.xiyi_santana.hand_steer_"+bin,{
   controller:"controller.animation.xiyi_santana.hand_steer_sync",
   blendOutTime:0,
   stopExpression:"!query.is_riding_any_entity_of_type('xiyi_santana:seat_front_l')"
  });
  ride.handSteerBin=bin;
 }catch(err){
  if(!ride.handSteerWarn){ride.handSteerWarn=true;console.warn("[Santana steering hands] "+err);}
 }
}
function syncRiders(){
 const online=new Set();
 for(const p of world.getAllPlayers()){
  online.add(p.id);
  if(leavingPlayers.has(p.id))continue;
  if(!presentPlayers.has(p.id)){presentPlayers.add(p.id);queueSeatRestore(p);}
  const seat=riddenEntity(p);
  const door=seat&&SEAT_IDS[seat.typeId], car=door?getCar(seat):undefined;
  let v=onboard.get(p.id);
  if(!car){
   const posePending=v&&seatPosePending.get(v.seat.id);
   if(posePending?.player.id===p.id&&system.currentTick<=posePending.tick+1)continue;
   clearRolloverCamera(p);releaseTouchDash(p);clearCockpit(p);
   if(v){
    onboard.delete(p.id);
    if(seatRestore.has(p.id)&&!p.isSneaking){
     // A failed restore can look like dismount for one tick.
     seatRestore.get(p.id).stableSince=undefined;
    }else{
     // Ordinary dismount: perform existing door/velocity behavior. Keep
     // backup briefly during shutdown, but clear if the player stays online.
     const at={...p.location};
     if(p.isSneaking)forgetSeat(p);
     else clearRideLater.set(p.id,{until:system.currentTick+40,at});
     doorExit(p,v);
    }
   }
   if(seat&&!door&&seatRestore.has(p.id))forgetSeat(p);
   const pending=seatRestore.get(p.id);
   if(pending)tryResumeSeat(p,pending);
   const exit=clearRideLater.get(p.id);
   if(exit&&!pending){
    const a=p.location;
    if(system.currentTick>=exit.until||p.isSneaking||Math.hypot(a.x-exit.at.x,a.z-exit.at.z)>3.5)forgetSeat(p);
   }
   continue;
  }
  clearRideLater.delete(p.id);
  const pending=seatRestore.get(p.id);
  if(pending)confirmSeatRestore(p,car,seat,door,pending);
  else joinGrace.delete(p.id);
  if(!v||v.seat.id!==seat.id){
   v={seat,car,door,vx:0,vz:0};
   onboard.set(p.id,v);
   saveSeat(p,car,door);
   playSeatPose(p,door);
   const side=cars.get(car.id)?.s.overturned;if(side)playOverturnedRider(p,seat,side);
  }
  // Any seat can render the cockpit locally, and only the driver's
  // exterior chase mode is available. Touch UI remains driver-only.
  updateSeatCamera(p,car,seat,door);
  syncSeatViewYaw(p,car,v);
  syncSeatBodyYaw(p,car,v);
  if(door==="door_front_l")syncSteeringHands(p,car,v);
  if(door==="door_front_l"&&eligibleTouchPlayer(p)){
   const dash=dashState(p,seat),s=cars.get(car.id)?.s;
   if(s?.ready&&!dash.quiet&&dash.due<=system.currentTick)openMobileControls(p,car,seat,s);
  }else if(touchDash.has(p.id))releaseTouchDash(p);
  const n=car.getVelocity();v.vx=n.x;v.vz=n.z;
 }
 for(const id of presentPlayers)if(!online.has(id)){
  presentPlayers.delete(id);joinGrace.delete(id);onboard.delete(id);seatRestore.delete(id);clearRideLater.delete(id);rolloverViews.delete(id);
 }
}

function stopEngine(p,voice){
 if(typeof voice.handle?.stop==="function")voice.handle.stop();
 else if(typeof p?.stopSound==="function")p.stopSound(voice.clip);
}
// The entity overload exists on newer Preview API versions, not 2.11 stable.
const attachedVoices=new Map();
let attachedAudio;
function engineLoopReady(s,now){return s.phase==="running"&&now-s.startedAt>=IGNITION_SOUND_TICKS;}
function soundTick(){
 if(attachedAudio!==false){
  for(const [id,row] of attachedVoices){
   const rec=cars.get(id);
   if(!rec||rec.s.startedAt!==row.startedAt||
      rec.s.phase!=="running"||
      rec.e.dimension.id!==row.dimension){
    try{row.handle.stop();}catch{}
    attachedVoices.delete(id);
   }
  }
  for(const [id,{e,s}] of cars){
   if(!engineLoopReady(s,system.currentTick))continue;
   const clip=CLIP;
   const target=clamp(1+s.motion/100+s.throttle*.17,1,1.6);
   try{
    const old=attachedVoices.get(id);
    if(old){
     const pitch=old.pitch+(target-old.pitch)*.19;
     if(Math.abs(old.pitch-pitch)>=.002){old.handle.setPitch(pitch);old.pitch=pitch;}
     continue;
    }
    const pitch=system.currentTick===s.startedAt+IGNITION_SOUND_TICKS?1:target;
    const handle=e.dimension.playSound(clip,e,{pitch,volume:.71,loopCount:-1});
    if(handle?.attachedEntity?.id!==e.id||typeof handle.stop!=="function"){
     handle?.stop?.();
     throw new TypeError("Entity-bound audio unavailable");
    }
    attachedAudio=true;
    attachedVoices.set(id,{handle,clip,pitch,startedAt:s.startedAt,dimension:e.dimension.id});
   }catch(err){
    if(attachedAudio===undefined){attachedAudio=false;break;}
    if(!s.soundErr){console.warn("[Santana attached sound] "+err);s.soundErr=true;}
   }
  }
  if(attachedAudio!==false)return;
 }
 compatibleSoundTick();
}
function compatibleSoundTick(){
 // Exactly one channel for each (listener, vehicle); no polling restart.
 const seen=new Set();
 for(const p of world.getAllPlayers()){
  const riding=getCar(riddenEntity(p)), l=p.location;
  for(const {e,s} of cars.values()){
   if(e.dimension.id!==p.dimension.id||!engineLoopReady(s,system.currentTick))continue;
   const seated=riding?.id===e.id, q=e.location;
   const d=seated?0:Math.hypot(q.x-l.x,q.y-l.y,q.z-l.z);
   if(d>=18)continue;
   const key=p.id+":"+e.id;
   seen.add(key);
   let old=sound.get(key);
   const volume=seated ? .71 : Math.max(.04,.64*(1-d/18)**1.55);
   try{
    if(old&&old.startedAt!==s.startedAt){stopEngine(p,old);sound.delete(key);old=undefined;}
    const target=clamp(1+s.motion/100+s.throttle*.17,1,1.6);
    if(old?.clip===CLIP){
     const pitch=old.pitch+(target-old.pitch)*.19;
     if(Math.abs(old.pitch-pitch)>=.002){old.handle?.setPitch(pitch);old.pitch=pitch;}
     if(Math.abs(old.volume-volume)>=.008){old.handle?.setVolume(volume);old.volume=volume;}
     continue;
    }
    if(old){stopEngine(p,old);sound.delete(key);}
    const pitch=system.currentTick===s.startedAt+IGNITION_SOUND_TICKS?1:target;
    const handle=p.playSound(CLIP,{pitch,volume,loopCount:-1});
    sound.set(key,{p,handle,clip:CLIP,startedAt:s.startedAt,pitch,volume});
   }catch(err){if(!s.soundErr){console.warn("[Santana sound] "+err);s.soundErr=true;}}
  }
 }
 for(const [key,v] of sound)if(!seen.has(key)){
  try{stopEngine(v.p,v)}catch{}
  sound.delete(key);
 }
}

// Temporary light markers are unique to this addon, non-solid and self-expiring.
 // Only create them in existing air; never clear or replace anyone's blocks.
const ROAD_NEAR=NS+"beam_light_near",ROAD_FAR=NS+"beam_light_far";
const roadLights=new Map();
const roadKey=(d,p)=>d.id+":"+p.x+","+p.y+","+p.z;
const roadMarker=b=>b&&(b.typeId===ROAD_NEAR||b.typeId===ROAD_FAR);
system.beforeEvents?.startup?.subscribe(({blockComponentRegistry})=>{
 blockComponentRegistry.registerCustomComponent(NS+"trace_cleanup",{onTick({block}){try{
  if(roadMarker(block)&&!roadLights.has(roadKey(block.dimension,block.location)))block.setType("minecraft:air");
 }catch{}}});
});
function roadLightTick(){
 const desired=new Map();
 for(const {e,s} of cars.values()){
  if(!s.ready||isWreck(s))continue;
  try{
   const mode=effectiveHeadlight(s,lightSwitch(e,s));
   if(!hasRoadBeam(mode))continue;
   const a=aim(e).forward, o=e.location, dim=e.dimension;
   // Both beams share the same cell in the front half of the body.
   const inside={x:o.x+a.x*1.5,y:o.y+.83,z:o.z+a.z*1.5};
   const nose={x:o.x+a.x*2.35,y:inside.y,z:o.z+a.z*2.35};
   const pos={x:Math.floor(inside.x),y:Math.floor(inside.y),z:Math.floor(inside.z)};
   const hit=dim.getBlockFromRay(nose,{x:a.x,y:0,z:a.z},{
    maxDistance:1.5,includeLiquidBlocks:true,includePassableBlocks:false});
   const base=dim.getBlock(pos);
   if(!base)continue;
   if((hit&&!roadMarker(hit.block))||(!base.isAir&&!roadMarker(base)))pos.y+=1;
   const key=roadKey(dim,pos),want=hasHighBeam(mode)?ROAD_FAR:ROAD_NEAR;
   if(desired.get(key)?.want!==ROAD_FAR)desired.set(key,{dim,pos,want});
  }catch{}
 }
 for(const [key,old] of roadLights)if(!desired.has(key)){
  try{
   const b=old.dim.getBlock(old.pos);
   if(roadMarker(b))b.setType("minecraft:air");
  }catch{}
  roadLights.delete(key);
 }
 for(const [key,row] of desired){
  try{
   const b=row.dim.getBlock(row.pos);
   if(!b||(!b.isAir&&!roadMarker(b))){roadLights.delete(key);continue;}
   if(b.typeId!==row.want)b.setType(row.want);
   roadLights.set(key,row);
  }catch{roadLights.delete(key);}
 }
}

function update(){
 if(system.currentTick%100===0)for(const [id,t] of seatRestoreHold)if(t<=system.currentTick)seatRestoreHold.delete(id);
 fuelSessionTick();
 processKeyPlacements();
 const seen=new Set();
 for(const dim of allDims){
  const d=world.getDimension(dim);
  for(const e of d.getEntities({families:["xiyi_vehicle"]}).filter(isVehicle)){
   seen.add(e.id);
   const rec=cars.get(e.id)??{e,s:{}};
   rec.e=e;cars.set(e.id,rec);
   try{if(ensure(e,rec.s)){reconcileSeatPose(e,rec.s);drive(e,rec.s);articulateSeats(e,rec.s);if(system.currentTick%2===0){followInteractionTargets(e,rec.s);syncExteriorPrompts(e,rec.s);}}}catch(err){if(!rec.s.err){console.warn("[Santana runtime] "+err);rec.s.err=true;}}
  }
  if(system.currentTick%40===0)for(const id of [...IDS,...Object.keys(FOLLOW_TARGETS)])for(const part of d.getEntities({type:id})){
   try{
    const attached=getCar(part);
    if(attached){orphans.delete(part.id);continue;}
    const since=orphans.get(part.id)??system.currentTick;
    orphans.set(part.id,since);
    if(system.currentTick-since>=40){part.remove();orphans.delete(part.id);}
   }catch{}
  }
 }
 for(const [id,rec] of cars)if(!seen.has(id)){
  abortIgnition(rec.s);
  try{if(rec.e.isValid&&rec.s.conditionLoaded)saveFuel(rec.e,rec.s);}catch{}
  for(const part of Object.values(rec.s.followers??{}))try{if(part?.isValid)part.remove();}catch{}
  cars.delete(id);
 }
 applyVehicleHits();
 applyCrashDamage();
 if(system.currentTick%5===0)roadLightTick();
 try{syncRiders();soundTick();}catch(e){if(!sound.err){console.warn("[Santana rider] "+e);sound.err=true;}}
 if(system.currentTick%100===0){for(const [k,t] of click)if(system.currentTick-t>100)click.delete(k);for(const [k,t] of pumpBlasts)if(system.currentTick-t>120)pumpBlasts.delete(k);}
}
system.runInterval(update,1);
