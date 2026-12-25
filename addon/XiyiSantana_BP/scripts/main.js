import { HUD_ACTIONS, HUD_SLOTS, HUD_SIZES, HUD_OPACITIES, defaultHudLayout, loadHudLayout, saveHudLayout, changeHudButton, hudButtons } from "./hud-layout.js";
import { createVehicleHud } from "./vehicle-hud.js";
import { cityPoleBoxes } from "./city-pole-boxes.js";
import { isNonCollidingBlock, isNonCollidingEntity, firstPhysicalRay } from "./physical-contact.js";
import { createNativeSeatRouter } from "./native-seats.js";
import { captureBrittleDrive, observeBrittleDrive, breakBrittleContact } from "./fragile-impact.js";
import { rememberFragileTravel, settleFragileTravel } from "./fragile-contact.js";
import { system, world, InputPermissionCategory, ItemStack, CameraShakeType , BlockPermutation, PlayerPermissionLevel, MolangVariableMap, EquipmentSlot } from "@minecraft/server";
import { ActionFormData, CustomForm, ObservableNumber, uiManager } from "@minecraft/server-ui";
import { IDS, DOOR_IDS, SEAT_IDS, START_TICKS, IGNITION_SOUND_TICKS, EXHAUST_TIP, WHEEL_ANCHORS, HAZARD_TARGET, HEAD_TARGETS, FOLLOW_TARGETS, STALK_HITBOX, STALK_SEGMENTS, WHEEL_CONTROLS } from "./pack-data.js";
import { CAR_TYPES, CAR_BADGES, isVehicle, profileFor, followerDef, seatAnchor } from "./vehicle-profiles.js";
const NS="xiyi_santana:", RIDE="minecraft:rideable";
const raceHud=createVehicleHud();
const allDims=["overworld","nether","the_end"], cars=new Map(), sound=new Map(), click=new Map(), orphans=new Map();
const CLIP=NS+"engine", CRANK=NS+"ignition_buzz", START_ENGINE_SOUND=NS+"engine_start", STOP_ENGINE_SOUND=NS+"engine_stop", SHIFTER=NS+"shifter", HAZARD=NS+"hazard_switch";
const SPRAY=NS+"santana_spray_gun";
const HEADLIGHT=NS+"headlight_switch", STALK=NS+"beam_stalk", IGNITION=NS+"ignition_switch", IGNITION_LOCK=NS+"ignition_lock";
const TURN_UPPER=NS+"turn_stalk_upper", TURN_LOWER=NS+"turn_stalk_lower", WIPER_STALK=NS+"wiper_stalk";
const IGNITION_CENTER=[.5125,1.0125,.531875], IGNITION_LOCK_CENTER=[.375,.941,.665];
const IGNITION_ESCROW=NS+"inserted_vehicle_key", IGNITION_STATE=NS+"ignition_state_v2";
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
// City scale calibration: 1 real metre = 1.3195 blocks, 20 TPS.
// Keep the calibration for geometry; cover half the distance per indicated km/h.
const WORLD_SCALE=1.3195, MOTION_SCALE=.5, DRIVE_SCALE=WORLD_SCALE*MOTION_SCALE, KPH_PER_BLOCK_TICK=72/DRIVE_SCALE;
const FORWARD_LIMIT_KPH=170, FORWARD_LIMIT_TRAVEL=FORWARD_LIMIT_KPH/KPH_PER_BLOCK_TICK;
// Single reverse gear estimated speed cap; indicated km/h and actual half-scale travel agree.
const REVERSE_LIMIT_KPH=45, REVERSE_LIMIT_TRAVEL=REVERSE_LIMIT_KPH/KPH_PER_BLOCK_TICK;
const MAX_DRIVE_COMMAND=4.20*MOTION_SCALE, MAX_VALID_TRAVEL=4.60, REVERSE_DRIVE_COMMAND=REVERSE_LIMIT_TRAVEL;
function driveRamp(actual,last,throttle,travelGain,maxSpeed=FORWARD_LIMIT_KPH){
 const forwardLimitTravel=maxSpeed/KPH_PER_BLOCK_TICK, maxDriveCommand=MAX_DRIVE_COMMAND*maxSpeed/FORWARD_LIMIT_KPH;
 const pace=clamp(Math.abs(last)/forwardLimitTravel,0,1);
 const target=throttle<0?throttle*REVERSE_LIMIT_TRAVEL/clamp(travelGain??1,.79,1.08):
  clamp(throttle*forwardLimitTravel/clamp(travelGain??1,.79,1.08),0,maxDriveCommand);
 const rate=(last*target<0?.071:throttle<0?.055:.055*(1-.65*pace))*MOTION_SCALE;
 const ramp=last+clamp(target-last,-rate,rate);
 // Native drag increases the command/velocity gap at high speed. Offset
 // the measured gap without allowing arbitrary instantaneous acceleration.
 const gap=last*actual>0?Math.max(0,Math.abs(last)-Math.abs(actual)):0;
 const budget=clamp(gap+.20*MOTION_SCALE,.29*MOTION_SCALE,1.30*MOTION_SCALE);
 return clamp(clamp(ramp,actual-budget,actual+budget),-REVERSE_LIMIT_TRAVEL/clamp(travelGain??1,.79,1.08),maxDriveCommand);
}
function coastRamp(actual,brake,retention,travelGain,maxSpeed=FORWARD_LIMIT_KPH){
 const keep=clamp(retention??.885,.74,1),gain=clamp(travelGain??1,.79,1.08);
 const travel=Math.abs(actual)/keep*gain;
 if(travel<.003)return 0;
 // Work in SI units calibrated to contemporary Santana 2000-family dry road results.
 const v=travel*20/DRIVE_SCALE;
 const coastDecel=.43+.00065*v*v;
 const pressure=Math.pow(clamp(brake??0,0,1),.88);
 const fullDecel=9.2;
 const decel=(coastDecel+(fullDecel-coastDecel)*pressure)*Math.min(1,Math.sqrt(v/1.3));
 const next=Math.max(0,travel-decel*DRIVE_SCALE/400);
 return next<.003?0:Math.sign(actual)*Math.min(MAX_DRIVE_COMMAND*maxSpeed/FORWARD_LIMIT_KPH,next/gain);
}
// SANTANA .100 measured service-brake path
// Green-light coasting and the drive ramp stay on the old paths. Explicit
// braking has its own measured stop target so near-zero speed can't fade
// the service brake into a crawl.
// W + Space is independently observable on the stable Bedrock input API.
// W/S is one signed movement axis, so zero cannot identify simultaneous W+S.
// Separate the engine-only rev load from wheel propulsion and brake motion.
function heldBrakeRev(previous,enabled,gas,handBrake,naturalRpm,tractionPedal){
 if(!enabled)return {blend:0,rpm:naturalRpm,pedal:tractionPedal};
 const target=handBrake?clamp(gas,0,1):0;
 const old=clamp(Number(previous)||0,0,1),rate=target>old?.125:.085;
 const blend=clamp(old+clamp(target-old,-rate,rate),0,1);
 return {blend,rpm:Math.max(naturalRpm,700+5650*blend),pedal:Math.max(tractionPedal,blend)};
}
function serviceBrakePressure(prior,enabled,input,keyboard){
 if(!enabled)return 0;
 const y=clamp(-(input?.y??0),0,1);
 if(y<=.04)return Math.max(0,(prior??0)-.32);
 const x=clamp(input?.x??0,-1,1);
 // Digital S and a touch stick on its full brake/steer diagonal are full
 // brake requests, not the normalized .707 of a combined movement vector.
 const demand=keyboard||y>=.96||(y>=.67&&Math.abs(x)>.08&&Math.hypot(x,y)>=.985)?1:y;
 if(demand===1)return 1;
 const from=prior??0;
 return clamp(from+clamp(demand-from,-.32,.30),0,1);
}
function serviceBrakeCommand(actual,pressure,retention,travelGain,observedTravel,maxSpeed=FORWARD_LIMIT_KPH){
 const keep=clamp(retention??.885,.74,1),gain=clamp(travelGain??1,.79,1.08);
 const inferred=Math.abs(actual)*gain/keep;
 // Confirmed signed movement comes from the previous tick's safe drive
 // sample. Use it directly; never divide a measured displacement by drag.
 const travel=Number.isFinite(observedTravel)&&actual*observedTravel>0?Math.abs(observedTravel):inferred;
 if(travel<.003)return 0;
 const v=travel*20/DRIVE_SCALE, airAndRolling=.43+.00065*v*v;
 // Quatro Rodas measured 80→0 in 28 m for the period Santana (8.82 m/s²
 // mean). A firmer dry-game maximum gets the full pedal toward ~3 s at 100.
 const full=9.55-.25*clamp((v-32)/18,0,1);
 const p=Math.pow(clamp(pressure,0,1),.88);
 const decel=airAndRolling+(full-airAndRolling)*p;
 const next=Math.max(0,travel-decel*DRIVE_SCALE/400);
 return next<.003?0:Math.sign(actual)*Math.min(MAX_DRIVE_COMMAND*maxSpeed/FORWARD_LIMIT_KPH,next/gain);
}
function steeringRate(speed){
 const mag=Math.abs(speed);
 return 2.75*clamp(mag/.30,.24,1)*Math.min(1,Math.pow(.55/Math.max(mag,.55),1.3));
}
// Braking oversteer is a short-lived drive-only side-slip, not a second
// owner of crash motion. The speed magnitude still uses the same SI coast ramp.
// Positive steering decreases chassis yaw; the trajectory lags that yaw
// (tail slides outward). Reverse and slow manoeuvres retain full grip.
function brakingOversteer(previous,active,speed,steer,brake){
 const kmh=Math.max(0,speed*KPH_PER_BLOCK_TICK);
 if(speed<=.02)return {slip:0,yawBoost:0};
 const load=active&&kmh>30.00001?clamp((kmh-30)/90,0,1)*clamp((brake-.22)/.78,0,1)*clamp((Math.abs(steer)-.16)/.84,0,1):0;
 const target=Math.sign(steer)*23*load;
 const old=Number.isFinite(previous)?previous:0;
 const slip=clamp(old+(target-old)*(load>.005?.24:.19),-23,23);
 return {slip:Math.abs(slip)<.08?0:slip,yawBoost:Math.sign(steer)*1.5*load||0};
}
function slipDirection(yaw,slip){
 const a=(yaw+slip)*Math.PI/180;
 return {x:-Math.sin(a),z:Math.cos(a)};
}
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
  if(isVehicle(v))return v;
  const owner=world.getEntity(e.getDynamicProperty(NS+"owner"));
  if(!nativeSeats.enabled(owner)||owner.dimension.id!==e.dimension.id)return undefined;
  return cars.get(owner.id)?.s.nativeParts?.get(e.typeId)?.id===e.id?owner:undefined;
 }catch{}
}
const NATIVE_FILL=NS+"native_seat_fill";
const shadowProxyIds=new Set([...IDS,...Object.keys(FOLLOW_TARGETS),NATIVE_FILL]);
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
const REGION_WEAR_KEY=NS+"regional_wear_v1";
const uniformWear=[.25,.25,.25,.25];
function regionWeights(car,dir,pointContact=false){
 if(!dir)return uniformWear;
 const axis=aim(car);let f=dir.x*axis.forward.x+dir.z*axis.forward.z,r=dir.x*axis.right.x+dir.z*axis.right.z;
 // The GLI has four mutually exclusive local impact faces. Normalize a melee point by the actual vehicle envelope, not by its long longitudinal radius.
 if(car.typeId==="xiyi_jetta:gli_2025"){
  if(pointContact){const p=profileFor(car);f/=Math.max(.01,f>=0?p.front:p.rear);r/=Math.max(.01,p.halfWidth);}
  if(Math.abs(f)+Math.abs(r)<=1e-5)return uniformWear;
  if(Math.abs(f)>=Math.abs(r))return f>=0?[1,0,0,0]:[0,1,0,0];
  return r>=0?[0,0,0,1]:[0,0,1,0];
 }
 const w=[Math.max(0,f),Math.max(0,-f),Math.max(0,-r),Math.max(0,r)],total=w.reduce((a,b)=>a+b,0);
 return total>1e-5?w.map(v=>v/total):uniformWear;
}
function paintIndex(car){const v=car.getProperty(NS+"paint_style");return Number.isFinite(v)?((Math.floor(v)%7+7)%7):2;}
function regionLevel(w){return w>=25?3:w>=12?2:w>.01?1:0;}
function syncDamageVisual(car,s,paint=paintIndex(car)){
 const mask=(s.regionWear??[0,0,0,0]).reduce((n,v,i)=>n+regionLevel(v)*4**i,0);
 // Legacy expansion entities may still declare the pre-extension range.
 const packed=paint+7*mask+((car.typeId===NS+"santana"||car.typeId==="xiyi_jetta:gli_2025")&&s.durability<=85?1792:0);
 if(car.getProperty(NS+"paint_style")!==packed)car.setProperty(NS+"paint_style",packed);
}
function saveRegionWear(car,s){
 car.setDynamicProperty(REGION_WEAR_KEY,JSON.stringify(s.regionWear));
 car.setDynamicProperty(DURABILITY_KEY,s.durability);
 syncDamageVisual(car,s);
}
function loadRegionWear(car,s){
 let w;
 try{w=JSON.parse(car.getDynamicProperty(REGION_WEAR_KEY)??"null");}catch{}
 const lost=100-s.durability;
 if(!Array.isArray(w)||w.length!==4||w.some(v=>!Number.isFinite(v)||v<0))w=uniformWear.map(v=>lost*v);
 const total=w.reduce((a,b)=>a+b,0);
 s.regionWear=total>0?w.map(v=>v*lost/total):uniformWear.map(v=>v*lost);
 saveRegionWear(car,s);
}

const WRENCH=NS+"maintenance_wrench", WRECK_REPAIR_KEY=NS+"wreck_repair_progress";
const FAILURE_KEY=NS+"vehicle_failure_v1", BURN_BEFORE_BLAST_MS=8000, BURN_AFTER_BLAST_MS=10000;
function isWreck(s){return s.failure?.state==="destroyed";}
function isBurning(s){return s.failure?.state==="burning";}
function persistFailure(car,s,next){
 car.setDynamicProperty(FAILURE_KEY,JSON.stringify(next));
 s.failure=next;
}
function beginFailure(car,s,now=Date.now()){
 if(s.failure)return;
 persistFailure(car,s,{state:"burning",blastAt:now+BURN_BEFORE_BLAST_MS});
}
function loadVehicleFailure(car,s){
 let saved;
 try{saved=JSON.parse(car.getDynamicProperty(FAILURE_KEY)??"null");}catch{}
 if(saved?.state==="destroyed"){
  s.failure={...saved,fireUntil:Number.isFinite(saved.fireUntil)?saved.fireUntil:0};s.durability=0;return;
 }
 if(saved?.state==="burning"&&Number.isFinite(saved.blastAt)){
  s.failure=saved;s.durability=0;return;
 }
 // Legacy zero-durability vehicles were repairable. Migrate to the new
 // irreversible countdown instead of leaving an indefinitely repairable wreck.
 if(s.durability<=0)beginFailure(car,s);
}
function wreckPassengers(car,damage=false){
 const seen=new Set();
 const mounts=typeof nativeSeats!=="undefined"&&nativeSeats.enabled(car)?[...car.getComponent(RIDE).getRiders(),...vehicleParts(car)]:car.getComponent(RIDE)?.getRiders()??[];
 const eject=(r,p)=>{
  if(p?.typeId!=="minecraft:player"||seen.has(p.id))return;
  seen.add(p.id);
  try{forgetSeat(p);seatPosePending.delete(r.id);}catch{}
  try{r.getComponent(RIDE)?.ejectRider(p);}catch{}
  try{if(!riddenEntity(p)){releaseDoorDismount(p);clearDoorExitState(p.id);onboard.delete(p.id);}}catch{}
  if(damage)try{
   p.applyDamage(6,{cause:"entityExplosion"});
   p.camera.addShake({type:CameraShakeType.Rotational,intensity:.85,duration:.5});
  }catch{}
 };
 for(const mount of mounts){
  if(mount.typeId==="minecraft:player"){eject(car,mount);continue;}
  if(SEAT_IDS[mount.typeId])for(const p of mount.getComponent(RIDE)?.getRiders()??[])eject(mount,p);
 }
 return seen.size;
}
function disableDestroyedVehicle(car,s){
 if(s.phase!=="off")try{stopForCondition(car,s,undefined,"durability_empty");}catch{}
 s.phase="off";s.driver=undefined;s.speedCommand=0;s.motion=0;s.coasting=false;
 s.collisionSkid=undefined;s.collisionRebound=undefined;s.rollover=undefined;
 // Wreck hull is the static upright mesh, with only the doors animated.
 if(car.typeId===NS+"santana"){
  s.overturned=undefined;s.crashAirborne=undefined;s.overturnedLoaded=true;saveOverturned(car,0);
  for(const key of ["body_pitch","body_roll","body_heave","brake_dive"])try{set(car,s,key,0);}catch{}
  s.proxyRefreshAt=undefined;s.proxySnapshot=undefined;s.parkedCollision=undefined;s.parkShape=undefined;
 }
 try{car.clearVelocity();}catch{}
 try{car.triggerEvent(NS+"lock_drive");syncElectrical(car,s);syncWreckVisual(car,s);}catch{}
 for(const key of ["speed","spin","rpm","throttle","steer","brake_pedal"])try{set(car,s,key,0);}catch{}
 try{requestWreckKeyReturn(car,s);}catch{}
}
function tickVehicleFailure(car,s,now=Date.now()){
 if(isBurning(s)&&now>=s.failure.blastAt){
  // Write the irreversible state before any effect. No effect can re-trigger
  // on repeated ticks or after a chunk reload, including pending key returns.
  persistFailure(car,s,{state:"destroyed",fireUntil:now+BURN_AFTER_BLAST_MS});
  disableDestroyedVehicle(car,s);s.failureReady=true;
  try{wreckPassengers(car,true);}catch{}
  // Visual blast only: no terrain damage, spread, damage to nearby cars,
  // or uncontrolled chain reaction. Only this car's passengers are affected.
  const at=chassisPoint(car,s,[0,1.22,profileFor(car).front*.75]);
  try{car.dimension.playSound("random.explode",at,{volume:1,pitch:.85});}catch{}
  try{car.dimension.spawnParticle("minecraft:huge_explosion_emitter",at);}catch{}
  return true;
 }
 if(isWreck(s)){
  if(!s.failureReady){disableDestroyedVehicle(car,s);s.failureReady=true;try{wreckPassengers(car,false);}catch{}}
  else if(system.currentTick%10===0)try{wreckPassengers(car,false);}catch{}
  if(system.currentTick%20===0)returnParkedIgnitionKey(car,s);
  return true;
 }
 return false;
}
function syncWreckVisual(car,s){
 const target=isWreck(s)?2:s.fuelDoorOpen?(s.fuelNozzleInserted?1:3):0;
 if(s.visualSkin===target&&(car.getComponent("minecraft:skin_id")?.value??0)===target)return true;
 try{
  car.triggerEvent(NS+(target===2?"wreck_visual":target===1?"fuel_flap_open":target===3?"fuel_flap_only":"fuel_flap_closed"));
  s.visualSkin=target;return true;
 }catch{return false;}
}
function setFuelDoor(car,s,on,inserted=on){
 on=Boolean(on);
 if(on&&s.failure)return false;
 const old=s.fuelDoorOpen,oldNozzle=s.fuelNozzleInserted;
 s.fuelDoorOpen=on;s.fuelNozzleInserted=on&&inserted;
 if(syncWreckVisual(car,s))return true;
 s.fuelDoorOpen=old;s.fuelNozzleInserted=oldNozzle;return false;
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
   loadVehicleFailure(car,s);
   car.setDynamicProperty(FUEL_KEY,s.fuel);
   car.setDynamicProperty(DURABILITY_KEY,s.durability);
   car.setDynamicProperty(HEALTH20_KEY,true);
   s.wreckRepair=0;
   s.conditionLoaded=true;
   loadRegionWear(car,s);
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
 if(!Number.isFinite(litres)||litres<=0||s.failure||s.phase==="running"||s.phase==="starting")return 0;
 const amount=Math.min(FUEL_CAPACITY-current,litres);
 if(amount<=0)return 0;
 s.fuel=current+amount;saveFuel(car,s);showFuelGauge(car,s);return amount;
}
function vehicleDurability(car,s){ensureHealth20(car,s);return s.durability??0;}
function changeDurability(car,s,delta,weights=uniformWear){
 const current=vehicleDurability(car,s);
 if(!Number.isFinite(delta)||s.failure)return 0;
 const next=clamp(current+delta,0,100);
 s.durability=next;
 const loss=current-next;
 const old=s.regionWear??uniformWear.map(v=>(100-current)*v);
 s.regionWear=loss>=0?old.map((v,i)=>v+loss*weights[i]):old.map(v=>v*(100-next)/Math.max(.00001,100-current));
 try{saveRegionWear(car,s);}catch{}
 if(next<=0){
  beginFailure(car,s);
  s.wreckRepair=0;car.setDynamicProperty(WRECK_REPAIR_KEY,0);
  s.fuelDoorOpen=false;s.fuelNozzleInserted=false;syncWreckVisual(car,s);
 }
 return next-current;
}
function fuelUsed(car,blocks,throttle,dt=1/20,starting=false){
 const distance=clamp(blocks,0,MAX_VALID_TRAVEL)/WORLD_SCALE;
 const demand=clamp(throttle,0,1),gli=car.typeId==="xiyi_jetta:gli_2025";
 // Game-balance consumption: actual distance and elapsed ticks, never FPS.
 // GLI has higher full-load demand; parked and switched-off vehicles do not burn fuel.
 const roadBase=gli?7.1:6.9,roadDemand=gli?4.6:3.8;
 const idle=gli?.85:.8,rev=gli?1.35:1.1,crank=gli?1.65:1.5;
 return 5*distance*(roadBase+roadDemand*demand)/100000+4*(starting?crank:idle+rev*demand)*dt/3600;
}
function stopForCondition(car,s,rider,reason){
 const wreck=reason==="durability_empty"||isWreck(s);
 if(s.phase==="off"){if(wreck)requestWreckKeyReturn(car,s);return;}
 beginGliShutdownLamps(car,s,wreck);abortIgnition(s);finishEngineAudio(car,s);s.phase="off";s.beamFlashUntil=undefined;s.coasting=true;
 s.coastStarted=system.currentTick;s.parkedSince=undefined;
 // A wreck must never persist an inserted key with a non-retryable "off".
 // Persist the pending return before running unrelated visual/audio events.
 if(wreck)requestWreckKeyReturn(car,s,false);
 else saveIgnitionState(car,"off");
 try{
  car.triggerEvent(NS+"lock_drive");syncElectrical(car,s);saveFuel(car,s);
  actionHint(rider,reason);
 }finally{
  if(wreck)returnParkedIgnitionKey(car,s);
 }
}
function tickVehicleCondition(car,s,rider,displacement,throttle){
 ensureHealth20(car,s);
 syncWreckVisual(car,s);
 if(s.phase==="running"||s.phase==="starting"){
  s.fuel=Math.max(0,(s.fuel??0)-fuelUsed(car,displacement<MAX_VALID_TRAVEL?displacement:0,throttle,1/20,s.phase==="starting"));
  if(system.currentTick-(s.fuelSavedAt??-999)>=10)saveFuel(car,s);
  if(s.fuel<=.000001){s.fuel=0;stopForCondition(car,s,rider,"fuel_empty");}
  else if(isWreck(s))stopForCondition(car,s,rider,"durability_empty");
 }
 showFuelGauge(car,s);
 // Vehicle status now uses the independent race HUD. Actionbar remains available for hints.
}
// A rider is mounted to a seat entity, which itself rides the car.
function isSameVehicleRider(car,attacker){
 if(attacker?.typeId!=="minecraft:player")return false;
 const mount=riddenEntity(attacker);
 return !!mount&&(getCar(mount)?.id===car.id);
}
const MAX_EXTERNAL_ATTACK_WEAR=2;
function externalVehicleWear(car,attacker,requested=MAX_EXTERNAL_ATTACK_WEAR){
 if(!car?.isValid||!isVehicle(car)||isSameVehicleRider(car,attacker))return;
 const rec=cars.get(car.id)??{e:car,s:{}};
 cars.set(car.id,rec);
 const s=rec.s,now=system.currentTick;
 if(now-(s.lastExternalWear??-999)<12)return;
 const loss=Math.min(MAX_EXTERNAL_ATTACK_WEAR,Math.max(0,Number.isFinite(requested)?requested:MAX_EXTERNAL_ATTACK_WEAR));
 if(loss<=0)return;
 s.lastExternalWear=now;let a;try{a=attacker?.location;}catch{}const b=car.location;changeDurability(car,s,-loss,regionWeights(car,a?{x:a.x-b.x,z:a.z-b.z}:undefined,true));
}
// The damage sensor handles non-melee environmental sources; melee hits
// arrive with the attacker, instead of an anonymous wear event. Also cancel
// direct damage at the source when a mounted player attacks their own car.
world.beforeEvents.entityHurt?.subscribe(ev=>{
 const car=getCar(ev.hurtEntity),attacker=ev.damageSource.damagingEntity;
 if(!car)return;
 if(isSameVehicleRider(car,attacker)){ev.cancel=true;return;}
 // The hit-event and damage-event paths share the existing 12-tick cooldown.
 // Preserve direct externally scripted melee damage as well as normal hits.
 if(ev.damageSource.cause==="entityAttack"){
  const amount=Number.isFinite(ev.damage)&&ev.damage>0?ev.damage:MAX_EXTERNAL_ATTACK_WEAR;
  system.run(()=>externalVehicleWear(car,attacker,amount));
 }
});
world.afterEvents.dataDrivenEntityTrigger.subscribe(ev=>{
 if(ev.eventId===NS+"external_vehicle_wear")externalVehicleWear(ev.entity);
});
world.afterEvents.entityHitEntity.subscribe(ev=>{
 const car=getCar(ev.hitEntity);
 if(car)externalVehicleWear(car,ev.damagingEntity);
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
function continueSalvage(car,s){
 const drop=s.failure?.salvage;
 if(!drop)return false;
 const types=["minecraft:iron_block","minecraft:iron_ingot","minecraft:iron_nugget"];
 while(s.failure.salvage.next<types.length){
  const prior=s.failure, n=prior.salvage.next, count=prior.salvage.counts[n];
  // Reserve each emitted slot before spawning. A synchronous failure rolls
  // back only that slot; reload retries remaining slots without duplication.
  persistFailure(car,s,{...prior,salvage:{...prior.salvage,next:n+1}});
  try{car.dimension.spawnItem(new ItemStack(types[n],count),car.location);}
  catch(err){persistFailure(car,s,prior);return false;}
 }
 try{
  for(const part of typeof vehicleParts==="function"?vehicleParts(car):car.getComponent(RIDE)?.getRiders()??[])if(IDS.includes(part.typeId))part.remove();
  for(const part of Object.values(s.followers??{}))if(part?.isValid)part.remove();
  car.remove();
  return true;
 }catch{return false;}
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
 if(isBurning(s)){actionHint(p,"vehicle_burning");return true;}
 if(isWreck(s)){
  if(Date.now()<s.failure.fireUntil){actionHint(p,"vehicle_burning");return true;}
  // Preserve the original key even if its bearer is offline or inventory is
  // full. Wreck remains available until its persisted key return completes.
  requestWreckKeyReturn(car,s);
  if(insertedIgnitionKey(car)){actionHint(p,"wreck_key_pending");return true;}
  if(wreckPassengers(car,false)){actionHint(p,"repair_stationary");return true;}
  if(!s.failure.salvage){
   if(!wrenchSpend(held))return true;
   persistFailure(car,s,{...s.failure,salvage:{counts:[10,6+Math.floor(Math.random()*7),6+Math.floor(Math.random()*7)],next:0}});
  }
  s.lastWrenchClick=now;
  if(continueSalvage(car,s))actionHint(p,"wreck_dismantled");
  return true;
 }
 if(!wrenchSpend(held))return true;
 s.lastWrenchClick=now;
 changeDurability(car,s,10);actionHint(p,"vehicle_repaired");
 try{car.dimension.playSound("random.anvil_use",car.location,{volume:.25,pitch:1.35});}catch{}
 return true;
}

const PROXY_ANCHORS=[[0,0.23,1.89],[0,0.23,1.23],[0,0.24,-0.34],[0,1.643,-0.36],[0,0.23,-1.35],[0,0.23,-1.77],[1.15,0.72,0.2],[-1.15,0.72,0.2],[1.15,0.72,-1.05],[-1.15,0.72,-1.05],[0,0.72,-2.78],[0.514,0.554,0.185],[-0.514,0.554,0.185],[0.493,0.591,-1.05],[-0.493,0.591,-1.05],[0,0.53,0.39],[0,0.91687,0.74062],[-0.83125,1.07063,0.73875],[-0.65563,0.9375,0.5125]];
function proxyAnchor(car,id,i){if(car.typeId===NS+"santana")return PROXY_ANCHORS[i];const d=followerDef(car,FOLLOW_BY_SOURCE[id]);if(d?.point)return d.point;const pr=profileFor(car);if(i<6){const a=PROXY_ANCHORS[i];return [a[0],a[1],a[2]*pr.halfLength/2.93];}return PROXY_ANCHORS[i];}
function vehicleParts(car){
 if(nativeSeats.enabled(car))
  return [...(cars.get(car.id)?.s.nativeParts?.values()??[])].filter(x=>x?.isValid);
 return car.getComponent(RIDE)?.getRiders()?.filter(x=>IDS.includes(x.typeId))??[];
}
// All targets are spawned at their intended shape bottom, then aligned to the
// actual engine-reported selection centre.  Never move a native rider seat.
function mountCenterY(entity,height){
 try{
  const rows=typeof entity.getHitboxes==="function"?entity.getHitboxes():undefined;
  if(rows?.length&&rows.every(b=>Number.isFinite(b.center?.y)&&Number.isFinite(b.extent?.y))){
   return {y:(Math.min(...rows.map(b=>b.center.y-b.extent.y))+Math.max(...rows.map(b=>b.center.y+b.extent.y)))/2,source:"selection"};
  }
 }catch{}
 try{const a=entity.getAABB?.();if(Number.isFinite(a?.center?.y)&&a.extent?.y>0&&Math.abs(a.extent.y*2-height)<.025)return {y:a.center.y,source:"movement"};}catch{}
 return undefined;
}
function mountRayCenterY(car,target,height){
 // Stable engine ray queries, not an assumed custom_hit_test origin. Only
 // one probe per occupied car every six ticks, at rest, and once per target.
 const dim=car.dimension;if(typeof dim.getEntitiesFromRay!=="function")return undefined;
 const o=target.location,a=aim(car),d=a.forward,range=Math.max(.18,height/2+.13),step=.015;
 const sample=y=>dim.getEntitiesFromRay({x:o.x-d.x*.45,y,z:o.z-d.z*.45},d,{maxDistance:1,ignoreBlockCollision:true,type:target.typeId}).some(v=>v.entity?.id===target.id);
 try{
  const center=o.y+height/2, hits=[];for(let dy=-range;dy<=range+.001;dy+=step){if(sample(center+dy))hits.push(center+dy);}
  if(!hits.length||hits.length*step<height*.45||hits.length*step>height*3||hits[0]<center-range+.008||hits.at(-1)>center+range-.02)return undefined;
  if(hits.some((y,i)=>i&&y-hits[i-1]>step*1.5))return undefined;
  let lo=hits[0]-step,hi=hits[0];for(let i=0;i<4;i++){const m=(lo+hi)/2;if(sample(m))hi=m;else lo=m;}const min=hi;
  lo=hits.at(-1);hi=lo+step;for(let i=0;i<4;i++){const m=(lo+hi)/2;if(sample(m))lo=m;else hi=m;}
  return {y:(min+lo)/2,source:"engine_ray"};
 }catch{return undefined;}
}
function calibratedMount(car,s,target,at,height,custom=false,shape=""){
 if(!target?.isValid||!Number.isFinite(height)||height<=0)return at;
 const now=system.currentTick,cache=s.mountHeightCache??=new WeakMap(),old=cache.get(target),changed=!old||old.shape!==shape;
 let measurement,attempted=false;
 if(changed||now-(old.checked??0)>=(old.source==="unavailable"?(old.retry??2):200)){
   measurement=mountCenterY(target,height);if(custom&&old?.source==="engine_ray"&&measurement?.source!=="selection"&&!changed)measurement=undefined;
   // getHitboxes is optional in stable 2.11. For custom multi-box wheel
   // targets, validate the true native interaction via stable ray at rest.
   if(custom&&measurement?.source!=="selection"&&s.driver&&Math.abs(s.speedCommand??0)<.03&&Math.abs(s.steer??0)<.02&&now>=(s.mountNextProbe??0)&&(!old?.rayChecked||changed)){
     s.mountNextProbe=now+6;attempted=true;const probe=mountRayCenterY(car,target,height);if(probe)measurement=probe;
     if(!probe&&old?.source==="engine_ray")measurement=undefined;
     if(probe)s.mountLastRay=now;
   }
   if(measurement){
    const delta=target.location.y+height/2-measurement.y;
    if(Math.abs(delta)<=.26)cache.set(target,{shape,dy:Math.abs(delta)<.003?0:delta,source:measurement.source,checked:now,rayChecked:measurement.source==="engine_ray"||attempted||(!changed&&!!old?.rayChecked)});
   }
   if(attempted){const saved=cache.get(target);if(saved?.shape===shape)saved.rayChecked=true;else cache.set(target,{shape,dy:0,source:"unavailable",checked:now,rayChecked:true,retry:2});}
   const saved=cache.get(target);
   if(!saved||saved.shape!==shape)cache.set(target,{shape,dy:0,source:"unavailable",checked:now,rayChecked:false,retry:2});
   else if(saved===old&&!changed){saved.checked=now;if(saved.source==="unavailable")saved.retry=Math.min(20,(saved.retry??1)*2);}
 }else if(custom&&old.source!=="selection"&&!old.rayChecked&&s.driver&&Math.abs(s.speedCommand??0)<.03&&Math.abs(s.steer??0)<.02&&now>=(s.mountNextProbe??0)){
   s.mountNextProbe=now+6;const probe=mountRayCenterY(car,target,height);
   if(probe){const delta=target.location.y+height/2-probe.y;if(Math.abs(delta)<=.26)cache.set(target,{shape,dy:Math.abs(delta)<.003?0:delta,source:probe.source,checked:now,rayChecked:true});}
   if(old)old.rayChecked=true;
 }
 const row=cache.get(target);return {...at,y:at.y+(row?.dy??0)};
}
function cabinMountHeight(car,type){const pr=profileFor(car);return type===HAZARD?pr.hazardSize?.height:type===HEADLIGHT?pr.headSize?.height:type===IGNITION?pr.hornSize?.height:type===SHIFTER?pr.gearHitSize?.height:wheelControlRow(car,type)?.height;}
function prepareNativeParts(car,s){
 const now=system.currentTick,dim=car.dimension,rc=car.getComponent(RIDE);
 const parts=(s.nativeParts??=new Map());
 if(now>= (s.nativePartDiscovery??0)&&IDS.some(id=>!parts.get(id)?.isValid)){
  const old=rc.getRiders().filter(p=>IDS.includes(p.typeId));
  const nearby=dim.getEntities({families:["xiyi_santana_support"],location:car.location,maxDistance:8})
   .filter(p=>IDS.includes(p.typeId)&&p.getDynamicProperty(NS+"owner")===car.id);
  const rows=[...old,...nearby];
  for(const p of rows){
   const id=p.typeId, prior=parts.get(id);
   if(prior?.id===p.id)continue;
   // A .103 world may still have a player on a legacy seat. Adopt the
   // entity with the live rider instead of clearing the rider's old link.
   const occupied=x=>SEAT_IDS[x?.typeId]&&x.getComponent(RIDE)?.getRiders().some(a=>a.typeId==="minecraft:player");
   if(!prior?.isValid||(occupied(p)&&!occupied(prior))){
    if(prior?.isValid&&!occupied(prior))try{prior.remove();}catch{}
    parts.set(id,p);
   }else if(!occupied(p))try{p.remove();}catch{}
  }
  s.nativePartDiscovery=now+10;
 }
 let done=true;
 const origin=car.location, a=aim(car), rot=car.getRotation();
 const interiorDoors=new Set(rc.getRiders().filter(p=>p.typeId==="minecraft:player").map(p=>nativeSeats.role(car,p)));
 for(let i=0;i<IDS.length;i++){
  const id=IDS[i], [x,y,z]=proxyAnchor(car,id,i);
  const door=DOOR_IDS[id],inner=nativeSeats.enabled(car)&&door&&door!=="trunk"&&interiorDoors.has(door);
  const innerCenter=inner?innerDoorPoint(car,s,door):undefined;
  const nativeShifter=id===SHIFTER&&(car.typeId===NS+"santana"||profileFor(car).gearPivot);
  const preciseGliCabin=!!profileFor(car).headSize&&(id===HAZARD||id===HEADLIGHT);
  let next=preciseGliCabin?gliCabinBottom(car,s,id):nativeShifter?gearLeverWorldBottom(car,s):innerCenter?{...innerCenter,y:innerCenter.y-.075}:{x:origin.x-x*a.right.x+z*a.forward.x,y:origin.y+y,z:origin.z-x*a.right.z+z*a.forward.z};
  let p=parts.get(id);
  try{
   if(!p?.isValid){
    if(!proxyLocationLoaded(dim,next)){done=false;continue;}
    p=dim.spawnEntity(id,next);p.setDynamicProperty(NS+"owner",car.id);parts.set(id,p);
    p.setRotation(rot);syncDoorTarget(car,p);hideProxyShadow(p);
    s.parkedCollision=undefined;s.yawBox=undefined;s.proxyRefreshAt=undefined;
   }
   if(riddenEntity(p)?.id===car.id){
    if(SEAT_IDS[p.typeId]&&p.getComponent(RIDE)?.getRiders().some(r=>r.typeId==="minecraft:player"&&r.isValid))continue;
    rc.ejectRider(p);
   }
   if(door&&door!=="trunk"&&nativeSeats.enabled(car)){
    const interior=(s.nativeInteriorLatch??=new Set()),seen=(s.nativeInteriorSeen??=new Set());
    if(inner&&!interior.has(p.id)){p.triggerEvent(NS+"fallback_show");p.triggerEvent(NS+"latch_closed");p.triggerEvent(NS+"interior_latch_on");interior.add(p.id);}
    else if(!inner&&(interior.delete(p.id)||!seen.has(p.id))){p.triggerEvent(NS+"interior_latch_off");if(s.followers?.[id]?.isValid)p.triggerEvent(NS+"fallback_hide");else syncDoorTarget(car,p);}
    seen.add(p.id);
   }
   if(nativeShifter){const show=interiorDoors.has("door_front_l");if(s.nativeShifterMode?.id!==p.id||s.nativeShifterMode?.show!==show){p.triggerEvent(NS+(car.typeId==="xiyi_jetta:gli_2025"?(show?"gli_shifter_show":"gli_shifter_hide"):(show?"santana_shifter_show":"santana_shifter_hide")));s.nativeShifterMode={id:p.id,show};}}
   if(preciseGliCabin)syncGliCabinControl(car,s,p,id);
   const height=inner?.15:cabinMountHeight(car,id);
   if(inner||nativeShifter||preciseGliCabin)next=calibratedMount(car,s,p,next,height,false,inner?"inner":id);
   const at=p.location;
   // Moving followers need current world positions. A quiet parked car
   // performs no teleports, and never queries unloaded target terrain.
   if((Math.hypot(at.x-next.x,at.y-next.y,at.z-next.z)>(preciseGliCabin?.002:.012)||
       Math.abs(angle(p.getRotation().y-rot.y))>.5)&&proxyLocationLoaded(dim,next))
    p.teleport(next,{dimension:dim,rotation:rot,checkForBlocks:false});
   hideProxyShadow(p);
  }catch(e){done=false;if(!s.nativeProxyWarn){s.nativeProxyWarn=true;console.warn("[Santana native support] "+e);}}
 }
 return s.ready=done;
}

function ensure(car,s,conditionReady=false){
 if(!conditionReady)ensureHealth20(car,s);
 if(!s.paintMigrationDone){if(car.typeId===NS+"santana"&&paintIndex(car)===1)syncDamageVisual(car,s,2);s.paintMigrationDone=true;}
 if(nativeSeats.enabled(car))return prepareNativeParts(car,s);
 if(s.ready && system.currentTick%20!==0)return true;
 if(system.currentTick<(s.mountRetryAt??0))return false;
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
    s.mountRetryAt=system.currentTick+5;
    if(!s.hazardMountWarn){s.hazardMountWarn=true;console.warn("[Santana target] "+err);}
    return false;
   }
  }
 }
 if(IDS.every(id=>parts.some(x=>x.typeId===id))&&parts.length===IDS.length){
  if(!s.ready&&!s.followers)for(const p of parts)syncDoorTarget(car,p);
  s.mountRetryAt=undefined;
  return s.ready=true;
 }
 s.ready=false;
 if(r.some(x=>x.typeId==="minecraft:player")||parts.some(x=>x.getComponent(RIDE)?.getRiders().some(p=>p.typeId==="minecraft:player")))return false;
 // Native dismount/seat ownership can remain occupied until the next tick.
 // Never remove and remount the same rideable in the same tick.
 for(const f of r)if(f.typeId===NATIVE_FILL)try{f.remove();}catch{}
 if(r.some(x=>!IDS.includes(x.typeId)&&x.typeId!==NATIVE_FILL))return false;
 if(parts.length){
  for(const p of parts)p.remove();
  s.mountRetryAt=system.currentTick+2;s.proxyRefreshAt=undefined;
  return false;
 }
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
  s.parkedCollision=undefined;s.yawBox=undefined;s.proxyRefreshAt=undefined;s.mountRetryAt=undefined;
  return s.ready=true;
 }catch(e){
  for(const p of spawned)try{p.remove()}catch{}
  s.mountRetryAt=system.currentTick+5;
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
  for(const p of vehicleParts(e))if(p.typeId.startsWith(NS+"support_"))p.triggerEvent(NS+"yaw_box_"+n);
  s.yawBox=n;
 }
 if(!parked&&s.rootYawBox!==n){e.triggerEvent(NS+"yaw_box_"+n);s.rootYawBox=n;}
}
function rollCollisionPose(e,s){
 if(!s?.rollover&&!s?.overturned)return undefined;
 const degrees=s.rollover?rolloverAngle(s.rollover,system.currentTick):s.overturned;
 const ar=degrees*Math.PI/180,side=Math.abs(Math.sin(ar)),upright=Math.abs(Math.cos(ar));
 const w=profileFor(e).halfWidth,h=.95,radius=w*side+h*upright,center=h+rolloverLift(degrees);
 return {halfWidth:w*upright+h*side,min:Math.max(0,center-radius),max:center+radius};
}
function posedCollisionAxis(e,s,axis=aim(e)){
 const shape=rollCollisionPose(e,s);
 return shape?{...axis,profile:{...axis.profile,halfWidth:shape.halfWidth},collisionPose:shape}:axis;
}
function setParkedCollision(e,s,on){
 // Native boxes are feet-anchored and always square. During animation use
 // the scripted swept roll hull; switch native size at each settled pose.
 const angle=nativeSeats.enabled(e)&&!s.rollover&&s.overturned?modRoll(s.overturned):0;
 const pose=angle===180?"roof":angle===90||angle===270?"side":undefined;
 if(pose){
  if(s.nativeRollBox!==pose){
   for(const p of vehicleParts(e))if(p.typeId.startsWith(NS+"support_"))p.triggerEvent(NS+"moving_clearance");
   e.triggerEvent(NS+"roll_box_"+pose);
   s.nativeRollBox=pose;s.parkedCollision=false;s.parkShape=false;s.rootYawBox=undefined;
  }
  return;
 }
 if(s.nativeRollBox){
  e.triggerEvent(NS+"roll_box_clear");s.nativeRollBox=undefined;
  s.rootYawBox=undefined;s.parkShape=undefined;
 }
 setBoxForYaw(e,s,on||s.parkShape===true);
 if(!on){
  if(s.parkedCollision!==false){
   for(const p of vehicleParts(e))if(p.typeId.startsWith(NS+"support_"))p.triggerEvent(NS+"moving_clearance");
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
 for(const p of vehicleParts(e))if(p.typeId.startsWith(NS+"support_"))p.triggerEvent(NS+"parked_collision");
 s.parkedCollision=true;
}
const vehicleEntityClasses=new Set(["minecraft:boat","minecraft:chest_boat","minecraft:minecart","minecraft:chest_minecart",
 "minecraft:hopper_minecart","minecraft:tnt_minecart","minecraft:armor_stand"]);
// Fallback for older API or an unavailable movement box. The live AABB,
// when present, already includes variant/baby/scale changes.
const mobSizeFallback={
 player:[.6,1.8],chicken:[.6,.8],rabbit:[.67,.67],bat:[.5,.9],cat:[.6,.7],
 ocelot:[.6,.7],parrot:[.5,.9],bee:[.7,.6],cow:[.9,1.4],mooshroom:[.9,1.4],
 pig:[.9,.9],sheep:[.9,1.3],wolf:[.6,.85],zombie:[.6,1.9],husk:[.6,1.9],
 skeleton:[.6,1.9],villager:[.6,1.95],villager_v2:[.6,1.95],creeper:[.6,1.7],
 spider:[1.4,.9],cave_spider:[.7,.5],iron_golem:[1.4,2.9],ravager:[1.2,1.9],
 horse:[1.4,1.6],donkey:[1.4,1.6],mule:[1.4,1.6],polar_bear:[1.3,1.4],
 camel:[1.7,2.4],warden:[.9,2.9],enderman:[.6,2.9],ghast:[4,4],
 slime:[1,1],magma_cube:[1,1],frog:[.5,.5],tadpole:[.4,.3]
};
function movementBounds(entity,isKnown){
 let actual;
 try{actual=entity.getAABB?.();}catch{}
 const c=actual?.center,x=actual?.extent;
 if(c&&x&&[c.x,c.y,c.z,x.x,x.y,x.z].every(Number.isFinite)&&x.x>.02&&x.y>.02&&x.z>.02)
  return {at:c,ey:x.y,ex:x.x,ez:x.z};
 const at=entity.location,kind=entity.typeId.startsWith("minecraft:")?entity.typeId.slice(10):"";
 let w,h,component;
 try{component=entity.getComponent("minecraft:collision_box");}catch{}
 if(Number.isFinite(component?.width)&&component.width>.04&&Number.isFinite(component?.height)&&component.height>.04){
  w=component.width;h=component.height;
 }else{
  [w,h]=isKnown?[1.44,.76]:(mobSizeFallback[kind]??[.86,1.76]);
  try{if(entity.getComponent("minecraft:is_baby")){w*=.5;h*=.5;}}catch{}
 }
 return {at:{x:at.x,y:at.y+h/2,z:at.z},ey:h/2,ex:w/2,ez:w/2};
}
// Cache candidate references, never cached poses, velocities, health or SAT.
const bumperCells=new Map();let bumperCellTick=-1;
function clearBumperCells(){bumperCells.clear();bumperCellTick=system.currentTick;}
function bumperCandidates(car){
 const now=system.currentTick;if(bumperCellTick!==now)clearBumperCells();
 const p=car.location,d=car.dimension,cell=6,idx=[p.x,p.y,p.z].map(v=>Math.floor(v/cell));
 const key=d.id+":"+idx.join(":"),radius=13;
 let rows=bumperCells.get(key);
 if(!rows){
  const [x,y,z]=idx.map(n=>(n+.5)*cell);
  // Cell half-diagonal + 2 blocks of in-tick scripted movement. The actual
  // search radius below stays 13. Unusually large vehicle teleports flush.
  rows=d.getEntities({location:{x,y,z},maxDistance:radius+Math.sqrt(3)*cell/2+2,excludeFamilies:["xiyi_santana_support","xiyi_santana_interaction"]});
  bumperCells.set(key,rows);
 }
 return rows.filter(e=>{try{
  if(!e.isValid||e.dimension.id!==d.id)return false;
  const q=e.location;return Math.hypot(q.x-p.x,q.y-p.y,q.z-p.z)<=radius;
 }catch{return false;}});
}
function nearbyBumperTargets(car,livingTargets){
 const targets=[];
 try{
  for(const e of bumperCandidates(car)){
   if(e.id===car.id||!e.isValid||IDS.includes(e.typeId)||FOLLOW_TARGETS[e.typeId])continue;
   try{
    const rider=riddenEntity(e);
    if(rider&&(getCar(rider)?.id===car.id||isVehicle(rider)||SEAT_IDS[rider.typeId]||getCar(rider)))continue;
    const isCar=isVehicle(e),isPlayer=e.typeId==="minecraft:player",isKnown=vehicleEntityClasses.has(e.typeId)||/_(?:chest_)?boat$/.test(e.typeId);
    const health=e.getComponent("minecraft:health");
    if(!isCar&&!isPlayer&&!isKnown&&!health)continue;
    if(!isCar&&isNonCollidingEntity(e))continue;
    if(isPlayer&&String(e.getGameMode?.()).toLowerCase()==="spectator")continue;
    const at=e.location;
    if(isCar){
     const axis=posedCollisionAxis(e,cars.get(e.id)?.s),shape=axis.collisionPose;
     const min=shape?.min??.09,max=shape?.max??1.55;
     targets.push({at:{x:at.x,y:at.y+(max+min)/2,z:at.z},ey:(max-min)/2,axis,car:e});continue;
    }
    // Only health-bearing ordinary mobs/players are deflected instead of
    // blocking traffic. Player riders, proxies, boats and other cars aren't.
    const out=!isKnown&&(isPlayer||health)?livingTargets:targets;
    if(!out||health?.currentValue<=0)continue;
    out.push({...movementBounds(e,isKnown),e});
   }catch{}
  }
 }catch{}
 return targets;
}
const livingHitCooldown=new Map();
function livingBumperContact(origin,axis,sense,distance,b,motionForward=axis.forward){
 if(b.at.y+b.ey<origin.y+.08||b.at.y-b.ey>origin.y+1.42)return;
 const delta={x:b.at.x-origin.x,z:b.at.z-origin.z};
 if(sense*planarDot(delta,axis.forward)<0)return;
 const dir={x:motionForward.x*sense,z:motionForward.z*sense};
 const hit=sweptBodyContact(origin,axis,dir,distance,b);
 if(hit)return {side:planarDot(delta,axis.right),gap:hit.room};
}
function livingImpactWear(b,closingSpeed){
 // Approximate relative mass from AABB volume (adult player's .648 m³ is
 // the reference) but compress the ratio so big mobs don't instant-wreck.
 // Durability scales with speed squared, normalised to the forward cap.
 const volume=8*b.ex*b.ey*b.ez;
 if(!Number.isFinite(volume)||volume<=0||!Number.isFinite(closingSpeed)||closingSpeed<.055)return 0;
 const mass=Math.pow(clamp(volume/.648,.07,8),.64);
 return clamp(3.8*mass*Math.pow(clamp(closingSpeed/1.14,0,1.65),2),0,8);
}
function deflectLiving(e,s,axis,travel,list,measured,origin=e.location,motionForward=axis.forward){
 const sense=Math.sign(travel),distance=Math.abs(travel),now=system.currentTick;
 if(distance<.045||!sense)return;
 const o=origin,dir={x:motionForward.x*sense,z:motionForward.z*sense};
 const latches=s.livingContactWear??(s.livingContactWear=new Map()),touching=new Set();
 let budget=12;
 for(const candidate of list){
  const target=candidate.e;
  if(!target?.isValid||riddenEntity(target)||isNonCollidingEntity(target))continue;
  if(target.typeId==="minecraft:player"&&String(target.getGameMode?.()).toLowerCase()==="spectator")continue;
  const b={...movementBounds(target,false),e:target};
  const contact=livingBumperContact(o,axis,sense,distance,b,motionForward);
  if(!contact)continue;
  touching.add(target.id);
  if(latches.has(target.id))latches.set(target.id,0);
  if(now-(livingHitCooldown.get(target.id)??-999)<12)continue;
  try{
   const velocity=target.getVelocity();
   const toward=Math.max(distance,measured*sense)-planarDot(dir,velocity);
   if(toward<.055)continue;
   // Don't launch entities through a wall behind a short allowed bumper sweep.
   const rayStart={x:o.x+dir.x*((sense>0?axis.profile.front:axis.profile.rear)-.20)+axis.right.x*clamp(contact.side,-axis.profile.halfWidth,axis.profile.halfWidth),y:o.y+.65,z:o.z+dir.z*((sense>0?axis.profile.front:axis.profile.rear)-.20)+axis.right.z*clamp(contact.side,-axis.profile.halfWidth,axis.profile.halfWidth)};
   const obstruction=driveRay(e.dimension,rayStart,{...dir,y:0},{maxDistance:Math.max(1,Math.ceil(contact.gap+.25)),includeLiquidBlocks:false,includePassableBlocks:false});
   if(obstruction?.block&&!oneBlockTread(e,o,obstruction.block,{...dir,y:0})&&!drivePassable(obstruction.block)){
    const b0=obstruction.block.location, f=obstruction.faceLocation;
    const gap=(b0.x+f.x-rayStart.x)*dir.x+(b0.z+f.z-rayStart.z)*dir.z;
    if(gap<contact.gap+.22)continue;
   }
   const lateral=clamp(contact.side/(axis.profile.halfWidth+.25),-.85,.85);
   const push=unitXZ(dir.x+axis.right.x*lateral*.54,dir.z+axis.right.z*lateral*.54)??dir;
   const strength=clamp(toward*1.13+.08,.15,1.45),lift=clamp(.13+toward*.43,.15,.68);
   livingHitCooldown.set(target.id,now);
   if(!latches.has(target.id)){
    // A mob holding against the bumper can be pushed again after the
    // existing global cooldown, but the one sustained contact wears once.
    // Require two separate observed clear sweeps before rearming.
    latches.set(target.id,0);
    const wear=Math.min(budget,livingImpactWear(b,toward));
    if(wear>0&&s.conditionLoaded){changeDurability(e,s,-wear,regionWeights(e,dir));budget-=wear;}
   }
   try{target.applyKnockback({x:push.x*strength,z:push.z*strength},lift);}catch{try{target.applyImpulse({x:push.x*strength,y:lift,z:push.z*strength});}catch{}}
  }catch{}
 }
 for(const [id,misses] of latches)if(!touching.has(id)){
  if(misses>=1)latches.delete(id);else latches.set(id,misses+1);
 }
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
  room=Math.min(room,Math.max(0,along-extent(axis.forward)-length-.008));
  if(room<.004)return 0;
 }
 return room;
}
const partialStep=/(?:slab|stairs|wall|fence|pane|door|gate|trapdoor|carpet|snow_layer|bars|farmland|path|bed|chest|anvil|cauldron|hopper|candle|skull|head|pot|chain|rod|button|pressure_plate|coral_fan|sign)$/;
function isCubicTread(b){
 return !!b?.isSolid&&!drivePassable(b)&&!partialStep.test(b.typeId)&&!cityPoleBoxes(b);
}
// Wall and step probes share a single local classification. A full solid
// block with a one-block rise and two clear cells above is terrain, not a wall.
// Do not require both tires to see the same edge: diagonal steps are valid.
const stepBase=o=>Math.floor(o.y+.08);
// Test actual solid collision, not just isAir. Paint, plants and light blocks
// can occupy a cell without obstructing the car. Fences/walls remain obstacles.
function clearStepCell(car,b){
 if(!b)return false;
 if(b.isAir||drivePassable(b))return true;
 if(b.isSolid||b.isLiquid||/(?:wall|fence|pane|door|gate|trapdoor|slab|stairs|snow_layer)$/.test(b.typeId))return false;
 try{
  const {x,y,z}=b.location;
  for(const [dx,dz] of [[.5,.5],[.18,.18],[.82,.82],[.18,.82],[.82,.18]]){
   const hit=driveRay(car.dimension,{x:x+dx,y:y+.999,z:z+dz},{x:0,y:-1,z:0},{maxDistance:1,includeLiquidBlocks:false,includePassableBlocks:false});
   if(hit?.block?.location.y===y&&hit.block.location.x===x&&hit.block.location.z===z)return false;
  }
  return true;
 }catch{return false;}
}
function stepTopCell(car,b){
 if(!b||b.typeId===FUEL_PUMP||b.isAir||drivePassable(b)||b.isLiquid||cityPoleBoxes(b)||/(?:wall|fence|pane|door|gate|trapdoor)$/.test(b.typeId))return false;
 if(isCubicTread(b)&&b.typeId.startsWith("minecraft:"))return true;
 // A custom block with a full-height collision top can report isSolid=false.
 try{
  const {x,y,z}=b.location;
  return [[.5,.5],[.12,.12],[.88,.12],[.12,.88],[.88,.88]].every(([dx,dz])=>{
   const hit=driveRay(car.dimension,{x:x+dx,y:y+1.015,z:z+dz},{x:0,y:-1,z:0},{maxDistance:2,includeLiquidBlocks:false,includePassableBlocks:false});
   const fy=hit?.faceLocation?.y;
   return hit?.face==="Up"&&hit.block.location.y===y&&Number.isFinite(fy)&&(Math.abs(fy)<.001||Math.abs(fy-1)<.025);
  });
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
 if(!b||b.typeId===FUEL_PUMP||b.isAir||drivePassable(b))return false;
 const {x,y,z}=b.location,base=stepBase(origin);
 if(y===base&&treadColumn(car,x,base,z))return true;
 return (y===base||y===base+1)&&nextStepColumn(car,x,z,base,dir);
}
// Continuous OBB/block-cell intersection in the movement direction.
// Shared by bumper walls and raised-car clearance, independent of wheel offsets.
function cellSweep(c,dir,right,extent,width,x,z,distance,bounds){
 const dx=bounds?(bounds.maxX-bounds.minX)*.5:.5,dz=bounds?(bounds.maxZ-bounds.minZ)*.5:.5;
 const delta={x:(bounds?(bounds.minX+bounds.maxX)*.5:x+.5)-c.x,z:(bounds?(bounds.minZ+bounds.maxZ)*.5:z+.5)-c.z};
 const dot=(a,b)=>a.x*b.x+a.z*b.z;
 let lo=0,hi=distance;
 for(const a of [{x:1,z:0},{x:0,z:1},dir,right]){
  const w=Math.abs(dot(a,right))*width+Math.abs(dot(a,dir))*extent+dx*Math.abs(a.x)+dz*Math.abs(a.z);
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

// Block broad phase follows the same measured bevelled silhouette as vehicle SAT.
// Only the leading .96 block band needs new-cell checks for straight travel.
// The actual polygon (not its bounding rectangle) decides contact.
function collisionPolygon(axis,dir,band=Infinity){
 const full=outlineSupports(axis);
 if(!Number.isFinite(band))return full;
 const front=Math.max(...full.map(p=>planarDot(p,dir))),cut=front-band;
 const out=[];
 for(let i=0;i<full.length;i++){
  const a=full[i],b=full[(i+1)%full.length],u=planarDot(a,dir)-cut,v=planarDot(b,dir)-cut;
  if(u>=0)out.push(a);
  if((u>=0)!==(v>=0)){const t=u/(u-v);out.push({x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t});}
 }
 return out;
}
function polygonSweepHull(points){
 const axes=[{x:1,z:0},{x:0,z:1}];
 for(let i=0;i<points.length;i++){
  const a=points[i],b=points[(i+1)%points.length],n=unitXZ(b.z-a.z,a.x-b.x);
  if(n&&!axes.some(q=>Math.abs(planarDot(q,n))>1-1e-9))axes.push(n);
 }
 const spans=axes.map(n=>{
  const values=points.map(p=>planarDot(p,n));return {n,lo:Math.min(...values),hi:Math.max(...values)};
 });
 return {spans,minX:spans[0].lo,maxX:spans[0].hi,minZ:spans[1].lo,maxZ:spans[1].hi};
}
function polygonCellRoom(hull,origin,dir,distance,bounds,staticOverlap=false){
 const center={x:(bounds.minX+bounds.maxX)*.5-origin.x,z:(bounds.minZ+bounds.maxZ)*.5-origin.z};
 const ex=(bounds.maxX-bounds.minX)*.5,ez=(bounds.maxZ-bounds.minZ)*.5;
 let enter=-Infinity,leave=Infinity,shallow=Infinity,closing=0;
 for(const {n,lo,hi} of hull.spans){
  const r=ex*Math.abs(n.x)+ez*Math.abs(n.z),v=planarDot(n,dir),d=planarDot(n,center);
  const lower=lo-r,upper=hi+r;
  const left=d-lower,right=upper-d,penetration=Math.min(left,right);
  if(staticOverlap&&distance===0){if(penetration<=.0005)return;continue;}
  if(penetration<shallow){shallow=penetration;closing=right<left?v:-v;}
  if(Math.abs(v)<1e-8){if(penetration<=.0005)return;continue;}
  const t0=(d-upper)/v,t1=(d-lower)/v;
  enter=Math.max(enter,Math.min(t0,t1));leave=Math.min(leave,Math.max(t0,t1));
  if(enter>leave)return;
 }
 if(staticOverlap&&distance===0)return 0;
 if(leave<0||enter>distance+.0001)return;
 // A grazing side already parallel to a wall must not lock a car in place.
 // Static overlap mode is used for raised landings, where exit is irrelevant.
 if(enter<=0&&!staticOverlap&&closing<=.0001)return;
 return Math.max(0,enter);
}
function polygonCells(hull,origin,dir,distance,visit){
 for(let x=Math.floor(origin.x+hull.minX+Math.min(0,dir.x*distance));x<=Math.floor(origin.x+hull.maxX+Math.max(0,dir.x*distance));x++)
  for(let z=Math.floor(origin.z+hull.minZ+Math.min(0,dir.z*distance));z<=Math.floor(origin.z+hull.maxZ+Math.max(0,dir.z*distance));z++){
   const bounds={minX:x,maxX:x+1,minZ:z,maxZ:z+1};
   if(visit(x,z,bounds)===false)return false;
  }
 return true;
}
// Reject *new* side/corner overlap during yaw, rather than testing only forward bumper.
// Existing overlap may be relieved by steering out; no forced snap or teleport.
function polygonOverlapDepth(hull,origin,bounds){
 const delta={x:(bounds.minX+bounds.maxX)*.5-origin.x,z:(bounds.minZ+bounds.maxZ)*.5-origin.z};
 const ex=(bounds.maxX-bounds.minX)*.5,ez=(bounds.maxZ-bounds.minZ)*.5;
 let depth=Infinity;
 for(const {n,lo,hi} of hull.spans){
  const d=planarDot(n,delta),r=Math.abs(n.x)*ex+Math.abs(n.z)*ez;
  depth=Math.min(depth,d-lo+r,hi+r-d);
  if(depth<=.0005)return 0;
 }
 return depth;
}
function turningBodyClear(car,oldAxis,newAxis,sense){
 const o=car.location,dir={x:newAxis.forward.x*sense,z:newAxis.forward.z*sense};
 const old=polygonSweepHull(collisionPolygon(oldAxis,dir)),next=polygonSweepHull(collisionPolygon(newAxis,dir));
 const minY=o.y+.68,maxY=o.y+1.15;
 const blocks=new Map(),get=(x,y,z)=>{
  const k=x+','+y+','+z;if(!blocks.has(k))blocks.set(k,car.dimension.getBlock({x,y,z}));return blocks.get(k);
 };
 try{
  return polygonCells(next,o,dir,0,(x,z,cell)=>{
   for(let y=Math.floor(minY)-1;y<=Math.floor(maxY);y++){
    const b=get(x,y,z);if(!b||b.isAir||b.isLiquid||drivePassable(b))continue;
    const shapes=cityPoleBoxes(b);
    const boxes=shapes??(y>=Math.floor(minY)&&knownFullBlock(b)&&!oneBlockTread(car,o,b,dir)?[cell]:[]);
    for(const box of boxes){
     if(shapes&&(box.maxY<=minY||box.minY>=maxY))continue;
     if(polygonOverlapDepth(next,o,box)>polygonOverlapDepth(old,o,box)+.002)return false;
    }
   }
  });
 }catch{return false;}
}
function noseRayTip(points,dir,right,side){
 let tip=-Infinity;
 for(let i=0;i<points.length;i++){
  const a=points[i],b=points[(i+1)%points.length],u=planarDot(a,right),v=planarDot(b,right);
  if(side<Math.min(u,v)-1e-8||side>Math.max(u,v)+1e-8)continue;
  const f=planarDot(a,dir),g=planarDot(b,dir);
  if(Math.abs(u-v)<1e-8){tip=Math.max(tip,f,g);continue;}
  tip=Math.max(tip,f+(g-f)*clamp((side-u)/(v-u),0,1));
 }
 return tip;
}
function knownFullBlock(b){return b.typeId.startsWith("minecraft:")&&b.isSolid&&!partialStep.test(b.typeId);}
function blockBumperRoom(car,origin,axis,dir,distance,meta={},skin=.004){
 const points=collisionPolygon(axis,dir,.96),hull=polygonSweepHull(points);
 meta.points=points;
 let limit=distance;
 const minY=origin.y+.68,maxY=origin.y+1.15,y0=Math.floor(minY),y1=Math.floor(maxY);
 polygonCells(hull,origin,dir,distance+skin,(x,z,cell)=>{
  const cellRoom=polygonCellRoom(hull,origin,dir,limit+skin,cell);
  // Authored city boxes may extend beyond their block; still read neighboring
  // candidates but never infer an unknown full voxel from mere selectability.
  for(let y=y0-1;y<=y1;y++)try{
   const b=car.dimension.getBlock({x,y,z});
   if(!b||b.isAir||b.isLiquid||drivePassable(b))continue;
   const shape=cityPoleBoxes(b);
   if(shape){
    for(const bounds of shape){
     if(bounds.maxY<=minY||bounds.minY>=maxY)continue;
     const t=polygonCellRoom(hull,origin,dir,limit+skin,bounds);
     if(t!==undefined){if(t-skin<limit)meta.blockHit={id:b.typeId,x,y,z,source:"box",travel:t};limit=Math.min(limit,Math.max(0,t-skin));}
    }
   }else if(y>=y0&&y+1>minY+.003&&y<maxY-.003&&cellRoom!==undefined){
    if(knownFullBlock(b)){
     if(oneBlockTread(car,origin,b,dir))continue;
     if(cellRoom-skin<limit)meta.blockHit={id:b.typeId,x,y,z,source:"voxel",travel:cellRoom};limit=Math.min(limit,Math.max(0,cellRoom-skin));
    }else meta.unknown=true;
   }
   if(limit<.004){limit=0;return false;}
  }catch{}
 });
 return limit;
}
function raisedFootprintClear(car,origin,dir,right,base,distance,leadAxle){
 try{
  const landing={x:origin.x+dir.x*distance,z:origin.z+dir.z*distance};
  const hull=polygonSweepHull(collisionPolygon(aim(car),dir));
  return polygonCells(hull,origin,dir,distance,(x,z,bounds)=>{
   if(polygonCellRoom(hull,origin,dir,distance,bounds,true)===undefined)return;
   const reach=.5*(Math.abs(dir.x)+Math.abs(dir.z));
   const centerAlong=(x+.5-origin.x)*dir.x+(z+.5-origin.z)*dir.z;
   const along=centerAlong-reach;
   // Reversing away from a tree/wall: the old full raised swept hull
   // includes the obstacle at the *old* bumper, though it is behind the
   // car's motion and not in its actual destination. Only waive that
   // already-overlapping trailing overhang, never a new or cabin obstacle.
   const exiting=centerAlong+reach<-1.40&&
     polygonCellRoom(hull,origin,dir,0,bounds,true)!==undefined&&
     polygonCellRoom(hull,landing,dir,0,bounds,true)===undefined;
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
function highSpeedStepLimit(car,axis,speed){
 if(Math.abs(speed)<=1.05)return speed;
 const sense=Math.sign(speed),distance=Math.abs(speed),origin=car.location;
 const dir={x:axis.forward.x*sense,y:0,z:axis.forward.z*sense};
 const length=sense>0?profileFor(car).front:profileFor(car).rear;
 const center={x:origin.x+dir.x*(length-.40),z:origin.z+dir.z*(length-.40)};
 let step=false;
 sweptCells(center,dir,axis.right,.40,profileFor(car).halfWidth,distance+.18,(x,z)=>{
  try{const b=car.dimension.getBlock({x,y:stepBase(origin),z});
   if(b&&oneBlockTread(car,origin,b,dir)){step=true;return false;}
  }catch{}
 });
 return step?sense*Math.min(distance,1.05):speed;
}
// City3 road collision consists of eighth-block strips, but its selection
// box is the highest enclosing rectangle. Resolve the authored physical
// surface from the permutation (not the ray's enclosing box height).
function authoredRoadShape(b){
 if(!b||!/^crm:(?:asphalt(?:_old|_curb(?:_old)?)?|m_[0-9a-f]{12})$/.test(b.typeId))return;
 try{
  const layers=b.permutation.getState("crm:layers");let slope=b.permutation.getState("crm:slope");
  if(!Number.isInteger(layers)||layers<1||layers>8||!Number.isInteger(slope)||slope<0||slope>4)return;
  if(slope&&b.typeId.includes("_curb")){
   const cardinal=b.permutation.getState("minecraft:cardinal_direction");
   const shift={north:0,west:1,south:2,east:3}[cardinal];
   if(shift===undefined)return;
   slope=1+(slope-1+shift)%4;
  }
  return {layers,slope};
 }catch{}
}
function authoredRoadTop(b,x,z){
 const q=authoredRoadShape(b);if(!q)return;
 const {layers,slope}=q;
 const local=slope===1||slope===3?z-b.location.z:x-b.location.x;
 const i=Math.max(0,Math.min(7,Math.floor(local*8)));
 return b.location.y+layers/8+(slope===0?0:(slope<=2?7-i:i)/64);
}
// A City3 ray returns the selection box; resolve the exact 8 collision
// strips instead of stopping at the selected enclosing rectangle.
function roadRayContact(b,p,dir,maxDistance){
 const shape=authoredRoadShape(b);if(!shape)return undefined;
 const {layers,slope}=shape, l=b.location;let best=Infinity;
 const count=slope?8:1;
 for(let i=0;i<count;i++){
  const x0=l.x+(slope===2||slope===4?i/8:0),x1=l.x+(slope===2||slope===4?(i+1)/8:1);
  const z0=l.z+(slope===1||slope===3?i/8:0),z1=l.z+(slope===1||slope===3?(i+1)/8:1);
  const top=l.y+layers/8+(slope?(slope<=2?7-i:i)/64:0);
  if(p.y<l.y+.001||p.y>=top-.002)continue;
  let enter=0,exit=maxDistance;
  for(const [v,d,lo,hi] of [[p.x,dir.x,x0,x1],[p.z,dir.z,z0,z1]]){
   if(Math.abs(d)<1e-8){if(v<lo-.0001||v>hi+.0001){enter=Infinity;break;}continue;}
   const t0=(lo-v)/d,t1=(hi-v)/d;
   enter=Math.max(enter,Math.min(t0,t1));exit=Math.min(exit,Math.max(t0,t1));
  }
  if(enter<=exit&&exit>=0)best=Math.min(best,enter);
 }
 return best;
}
function isNativeIncline(b){
 return /^minecraft:.*(?:stairs|slab)$/.test(b?.typeId??"");
}
function inclineSurface(dim,x,z,ref){
 // Ray only supplies the candidate physical block; the City3 selection
 // envelope is not an exact top. Also check the block one cell below,
 // since the eighth layer can physically extend across the cell ceiling.
 const hit=driveRay(dim,{x,y:ref+1.015,z},{x:0,y:-1,z:0},
  {maxDistance:3,includeLiquidBlocks:false,includePassableBlocks:false});
 if(!hit?.block||hit.face!=="Up"||hit.block.isLiquid||drivePassable(hit.block))return;
 const b=hit.block, fy=hit.faceLocation?.y;
 let top=authoredRoadTop(b,x,z);
 const isRoad=Number.isFinite(top);
 if(!isRoad){if(!Number.isFinite(fy))return;top=b.location.y+(Math.abs(fy)<1e-6?1:fy);}
 // On a road or its continuation, include the genuine 1+ height from
 // the immediately lower road block. Never substitute road for a wall's
 // own ray hit; only another authored road can correct an authored road.
 if(isRoad){
  try{
   const below=dim.getBlock({x:b.location.x,y:b.location.y-1,z:b.location.z});
   const q=authoredRoadTop(below,x,z);
   if(Number.isFinite(q))top=Math.max(top,q);
  }catch{}
 }
 return {top,road:isRoad,native:isNativeIncline(b),block:b};
}
function followsDriveableIncline(car,origin,dir,axis,side,tip,b,surfaceCache=new Map()){
 // Only vetted road shapes or native stair/slab shapes are candidates.
 // A real wall, panel, fence, pole or other custom object cannot take this
 // exemption. The complete path must be physically supported and bounded.
 const road=Number.isFinite(authoredRoadTop(b,b.location.x+.5,b.location.z+.5));
 if(!road&&!isNativeIncline(b))return false;
 const dim=car.dimension, length=Math.max(.1,tip),n=Math.ceil(length/.20);
 let previous, seen=false;
 try{
  for(let i=0;i<=n;i++){
   const along=length*i/n;
   const x=origin.x+dir.x*along+axis.right.x*side,z=origin.z+dir.z*along+axis.right.z*side;
   const ref=previous===undefined?origin.y:previous.top;
   const key=x.toFixed(5)+","+z.toFixed(5)+","+ref.toFixed(5);
   if(!surfaceCache.has(key))surfaceCache.set(key,inclineSurface(dim,x,z,ref));
   const row=surfaceCache.get(key);
   if(!row)return false;
   if(previous===undefined){if(Math.abs(row.top-origin.y)>.62)return false;}
   else{
    const delta=row.top-previous.top;
    // Fractional road strips and contiguous roads allow modest rise;
    // half-height native steps are only tolerated at a stair/slab seam.
    // A road layer transition can legitimately rise by 3/8 or 1/2 block.
    // A full-block cliff is still rejected, including one formed of asphalt.
    const limit=(row.native||previous.native||row.road||previous.road) ? .52 : .20;
    if(Math.abs(delta)>limit+1e-5)return false;
   }
   if(row.road||row.native)seen=true;
   previous=row;
  }
  // A flat floor beneath a raised wall is not a connected incline.
  // The contacted block itself must end on this sampled support surface.
  const x=origin.x+dir.x*length+axis.right.x*side,z=origin.z+dir.z*length+axis.right.z*side;
  if(Math.floor(x)!==b.location.x||Math.floor(z)!==b.location.z)return false;
  const top=authoredRoadTop(b,x,z);
  if(road){if(Math.abs(previous.top-top)>.13)return false;}
  else if(!previous.native||previous.block.location.x!==b.location.x||previous.block.location.y!==b.location.y||previous.block.location.z!==b.location.z)return false;
  return seen;
 }catch{return false;}
}
function bumperClearance(car,axis,speed,targets=[],sensor=false,trace){
 if(Math.abs(speed)<.004)return speed;
 const sense=Math.sign(speed), distance=Math.abs(speed);
 // Authored bumper tips (front 2.93, rear 2.91 blocks from the root).
 // Keep the native driving hull inset for actual step-up physics.
 const stopInset=sensor?0:.008;
 const gap=sensor?.002:.004,length=(sense>0?profileFor(car).front:profileFor(car).rear)-stopInset,inset=.96,startLong=length-inset;
 const origin=car.location, dir={x:axis.forward.x*sense,y:0,z:axis.forward.z*sense};
 const carHit=vehicleContact(origin,axis,sense,distance,targets,stopInset);
 let allowed=carHit?.room??distance;
 for(const b of targets)if(!b.car&&b.at.y+b.ey>=origin.y+.25&&b.at.y-b.ey<=origin.y+1.42){
  const hit=sweptBodyContact(origin,axis,dir,allowed,b);
  if(hit)allowed=Math.min(allowed,Math.max(0,hit.room-.004));
 }
 if(allowed<.004)return 0;
 const meta={};
 allowed=blockBumperRoom(car,origin,axis,dir,allowed,meta,gap);
 if(trace&&meta.blockHit)trace.blockHit=meta.blockHit;
 if(allowed<.004)return 0;
 const sides=meta.points.map(p=>planarDot(p,axis.right)),min=Math.min(...sides),max=Math.max(...sides);
 const n=meta.unknown?Math.ceil((max-min)/.10):4;
 const inclineSurfaceCache=new Map();
 const lanes=Array.from({length:n+1},(_,i)=>min+(max-min)*i/n).flatMap(x=>[[x,.70],[x,1.15]]);
 // Include every authored contour corner even if it falls between ray lanes.
 if(meta.unknown)for(const side of sides)lanes.push([side,.70],[side,1.15]);
 for(const [side,high] of lanes){
  const tip=noseRayTip(meta.points,dir,axis.right,side)-stopInset;
  if(!Number.isFinite(tip))continue;
  // Do not raycast through almost one full block of already occupied side body.
  // A thin fence alongside a bevel can lie behind the actual advancing nose.
  // The full-voxel and authored collision boxes are handled by the swept polygon.
  const probeInset=.018,rayBase=tip-probeInset;
  const start={x:origin.x+dir.x*rayBase+axis.right.x*side,y:origin.y+high,
               z:origin.z+dir.z*rayBase+axis.right.z*side};
  try{
   let offset=0;
   // An ignorable low tread must not mask a real wall/pane behind it.
   // Advance beyond the tread's exact grid cell and continue the same ray.
   for(let i=0;i<8&&offset<=probeInset+allowed+gap;i++){
    const p={x:start.x+dir.x*offset,y:start.y,z:start.z+dir.z*offset};
    const hit=driveRay(car.dimension,p,dir,{maxDistance:Math.max(1,Math.ceil(probeInset+allowed+gap-offset)),includeLiquidBlocks:false,includePassableBlocks:false});
    if(!hit)break;
    const w=hit.block.location,f=hit.faceLocation;
    const hx=w.x+(hit.face==="East"&&Math.abs(f.x)<1e-6?1:f.x);
    const hz=w.z+(hit.face==="South"&&Math.abs(f.z)<1e-6?1:f.z);
    const nativeTravel=(hx-start.x)*dir.x+(hz-start.z)*dir.z;
    const roadContact=roadRayContact(hit.block,p,dir,Math.max(0,probeInset+allowed+gap-offset));
    // Unknown native blocks remain subject to the raw ray. Only known authored
    // road shapes can replace selectable geometry with exact physical strips.
    const roadMiss=roadContact===Infinity;
    const travel=roadContact===undefined?nativeTravel:offset+roadContact;
    const inclineDistance=rayBase+travel+.025;
    const incline=!roadMiss&&inclineDistance>=0&&inclineDistance<=tip+allowed+gap+.08&&
       followsDriveableIncline(car,origin,dir,axis,side,inclineDistance,hit.block,inclineSurfaceCache);
    if(drivePassable(hit.block)||cityPoleBoxes(hit.block)||knownFullBlock(hit.block)||oneBlockTread(car,origin,hit.block,dir)||roadMiss||incline){
     const exit=(v,d,k)=>Math.abs(d)<1e-7?Infinity:((k+(d>0?1:0))-v)/d;
     const next=Math.min(exit(start.x,dir.x,w.x),exit(start.z,dir.z,w.z))+.002;
     if(!Number.isFinite(next)||next<=offset)break;
     offset=next;continue;
    }
    if(trace&&Number.isFinite(travel)&&travel-probeInset-gap<allowed)
     trace.blockHit={id:hit.block.typeId,x:w.x,y:w.y,z:w.z,source:roadContact===undefined?"ray":"road_strip",travel};
    if(Number.isFinite(travel))allowed=Math.max(0,Math.min(allowed,travel-probeInset-gap));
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
   return isCubicTread(b)&&!!above&&(above.isAir||drivePassable(above));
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
 const blockCache=new Map(),topCache=new Map();
 const scan=(f,side,y)=>{const x=Math.floor(o.x+dir.x*f+axis.right.x*side),z=Math.floor(o.z+dir.z*f+axis.right.z*side),key=x+","+y+","+z;if(!blockCache.has(key))blockCache.set(key,dim.getBlock({x,y,z}));return blockCache.get(key);};
 try{
  // Use the complete leading bumper span to find a riser, independent
  // of the shorter collision sweep. A diagonal approach need not hit the centre first.
  const bumper=sense>0?profileFor(car).front:profileFor(car).rear;
  const fwd=(f,side)=>({x:o.x+dir.x*f+axis.right.x*side,y:base+1.18,z:o.z+dir.z*f+axis.right.z*side});
  const fullTop=(f,side)=>{const b=scan(f,side,base);if(!b)return false;const q=b.location,key=q.x+","+q.y+","+q.z;if(!topCache.has(key))topCache.set(key,stepTopCell(car,b));return topCache.get(key);};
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
  // Measure wheel support at actual root height, not the integer step base.
  // Fractional roads can legitimately support an axle at root y=56.31.
  // A tread must have a physical Up surface close beneath the root; no air,
  // liquid, or noncolliding overlay counts. A real raised riser is still
  // required by near/tireTop and the entire raised footprint is checked.
  const wheelGround=(f,side)=>{
   const p={x:o.x+dir.x*f+axis.right.x*side,y:o.y+.14,z:o.z+dir.z*f+axis.right.z*side};
   try{
    const hit=driveRay(dim,p,{x:0,y:-1,z:0},{maxDistance:1,includeLiquidBlocks:false,includePassableBlocks:false});
    if(!hit?.block||hit.face!=="Up"||hit.block.isLiquid||drivePassable(hit.block))return false;
    const fy=hit.faceLocation?.y;
    if(!Number.isFinite(fy))return false;
    const top=hit.block.location.y+(Math.abs(fy)<1e-6?1:fy);
    // Enforce the real bounded interval even if the native ray rounds up.
    return top>=o.y-.51&&top<=o.y+.12;
   }catch{return false;}
  };
  let supported=false;
  for(const w of lagging){
   for(const f of [w.forward*sense,w.forward*sense+.22,w.forward*sense-.22]){
    for(const side of [w.right,w.right-.10,w.right+.10]){
     if(wheelGround(f,side)){supported=true;break;}
    }
    if(supported)break;
   }
   if(supported)break;
  }
  if(!supported)for(const side of [0,-.40,.40])if(wheelGround(0,side)){supported=true;break;}
  if(!supported)return reject("trailing");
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
 speed/=MOTION_SCALE;
 if(speed<.18)return undefined;
 const strength=clamp((speed-.18)/.90,0,1);
 return {car:Math.min(2,Math.max(1,Math.floor(1+2*strength))),player:Math.ceil(1+5*strength)};
}
function crashShakeOptions(speed){
 speed/=MOTION_SCALE;
 if(speed<.12)return undefined;
 const strength=clamp((speed-.12)/.96,0,1);
 return {type:CameraShakeType.Rotational,intensity:.16+.64*strength,duration:.16+.24*strength};
}
// Both bumpers and vehicle-to-vehicle contact share one positional sound.
 // Latch measured impacts, not gas demand, and mark both cars to prevent
 // a duplicate when the other vehicle's tick resolves the same contact.
function crashSound(car,s,speed,sense,other){
 const now=system.currentTick;
 if(!Number.isFinite(speed)||speed<.045*MOTION_SCALE||!sense||s.crashSoundLatched||now-(s.crashSoundAt??-999)<12)return false;
 const otherState=other?cars.get(other.id)?.s:undefined;
 if(otherState&&now-(otherState.crashSoundAt??-999)<12)return false;
 s.crashSoundLatched=true;s.crashSoundAt=now;
 if(otherState){otherState.crashSoundLatched=true;otherState.crashSoundAt=now;}
 const strength=clamp((speed/MOTION_SCALE-.045)/.9,0,1);
 try{
  const pos=chassisPoint(car,s,[0,.83,sense>0?profileFor(car).front:-profileFor(car).rear]);
  car.dimension.playSound(NS+"impact",pos,{volume:.34+.64*strength,pitch:1.12-.24*strength});
  return true;
 }catch{return false;}
}
function queueCrashDamage(car,s,speed,cause="flyIntoWall",weights=uniformWear){
 const amounts=crashDamageAmounts(speed),shake=crashShakeOptions(speed),now=system.currentTick;
 const damageDue=!!amounts&&now-(s.crashDamageAt??-999)>=12;
 const shakeDue=!!shake&&now-(s.crashShakeAt??-999)>=12;
 if(!damageDue&&!shakeDue)return false;
 const riders=new Map();
 try{
  for(const {p} of seatOccupants(car))riders.set(p.id,p);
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
  pendingCrashDamage.set(car.id,{car,riders:[...riders.values()],amounts,cause,weights});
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
  try{if(row.car.isValid){const state=cars.get(row.car.id)?.s;if(state)changeDurability(row.car,state,-row.amounts.car*5,row.weights);}}catch{}
 }
 pendingCrashDamage.clear();
}
const planarDot=(a,b)=>a.x*b.x+a.z*b.z;
function unitXZ(x,z){const n=Math.hypot(x,z);return n>1e-6?{x:x/n,z:z/n}:undefined;}
function vehicleExtent(axis,v){return (axis.profile?.halfLength??2.93)*Math.abs(planarDot(v,axis.forward))+(axis.profile?.halfWidth??1.01)*Math.abs(planarDot(v,axis.right));}
// Full-body swept SAT for vehicle contacts. The axle-inset wall probe must
// never delay car contacts until the bumper is already inside another car.
// Authored chassis has bevelled corners, not a full square at each bumper.
// Broad proximity chooses candidates only. SAT verifies the actual game hull.
// Measured closed-body opaque geometry top-view corners, BB units / 16.
// Ordered [right,forward], mirrored; exclude mirrors, doors opened and loose debris.
const SANTANA_COLLISION_OUTLINE=[[-1.159,.714],[-1.123,-2.869],[-1.011,-2.998],[1.011,-2.998],[1.123,-2.869],[1.159,.714],[1.123,2.869],[1.011,2.985],[.318,2.998],[-.318,2.998],[-1.011,2.985],[-1.123,2.869]];
const GLI_COLLISION_OUTLINE=[[-1.231,2.27],[-1.188,-1.8],[-1.168,-2.15],[-1.065,-2.626],[-.973,-2.873],[-.896,-3.006],[-.544,-3.109],[0,-3.138],[.544,-3.109],[.896,-3.006],[.973,-2.873],[1.065,-2.626],[1.168,-2.15],[1.188,-1.8],[1.231,2.27],[1.128,2.685],[.819,3.035],[.263,3.143],[-.263,3.143],[-.819,3.035],[-1.128,2.685]];
function outlineSupports(axis){
 const p=axis.profile??{},gli=(p.front??2.93)>3.05;
 const outline=gli?GLI_COLLISION_OUTLINE:SANTANA_COLLISION_OUTLINE;
 const scale=axis.collisionPose?(p.halfWidth??1.01)/(gli?1.231:1.159):1;
 return outline.map(([x,z])=>({x:axis.right.x*x*scale+axis.forward.x*z,z:axis.right.z*x*scale+axis.forward.z*z}));
}
function bodyHull(axis){
 const points=outlineSupports(axis),axes=[axis.forward,axis.right];
 for(let i=0;i<points.length;i++){
  const a=points[i],b=points[(i+1)%points.length],n=unitXZ(b.z-a.z,a.x-b.x);
  if(n)axes.push(n);
 }
 return {axes,range:n=>{
  let min=Infinity,max=-Infinity;
  for(const p of points){const v=planarDot(n,p);min=Math.min(min,v);max=Math.max(max,v);}
  return [min,max];
 }};
}
function sweptBodyContact(origin,axis,dir,distance,b){
 const h=bodyHull(axis),other=b.axis?bodyHull(b.axis):undefined,skin=.001;
 const delta={x:b.at.x-origin.x,z:b.at.z-origin.z};
 const axes=[...h.axes,...(other?other.axes:[{x:1,z:0},{x:0,z:1}])];
 let lo=-Infinity,hi=Infinity,entry,closest,depth=Infinity;
 for(const n of axes){
  const [amin,amax]=h.range(n),extent=other?0:Math.abs(n.x)*b.ex+Math.abs(n.z)*b.ez;
  const [bmin,bmax]=other?other.range(n):[-extent,extent];
  const lower=amin-bmax-skin,upper=amax-bmin+skin;
  const d=planarDot(n,delta),v=planarDot(n,dir),left=d-lower,right=upper-d,gap=Math.min(left,right);
  if(gap<depth){depth=gap;const sign=right<left?1:-1;closest={x:n.x*sign,z:n.z*sign};}
  if(Math.abs(v)<1e-7){if(gap<0)return;continue;}
  const t0=(d-upper)/v,t1=(d-lower)/v,begin=Math.min(t0,t1);
  if(begin>lo){lo=begin;entry={x:n.x*Math.sign(v),z:n.z*Math.sign(v)};}
  hi=Math.min(hi,Math.max(t0,t1));if(lo>hi)return;
 }
 if(hi<0||lo>distance+.001)return;
 const normal=lo<=0?closest:entry;
 if(lo<=0&&(!normal||planarDot(normal,dir)<=.001))return;
 return {b,room:clamp(lo,0,distance),normal:normal??dir,dir};
}
function vehicleContact(origin,axis,sense,distance,targets,sourceInset=0){
 const dir={x:axis.forward.x*sense,z:axis.forward.z*sense};let best;
 for(const b of targets){
  if(!b.car||!b.axis||b.at.y+b.ey<origin.y+.25||b.at.y-b.ey>origin.y+1.42)continue;
  const hit=sweptBodyContact(origin,axis,dir,distance,b);
  if(hit&&(!best||hit.room<best.room))best=hit;
 }
 return best;
}
function sweptImpactRoom(car,dir,distance,sourceId,orientation,ignoreConfirmedPartner=false){
 const p=car.location, a=posedCollisionAxis(car,cars.get(car.id)?.s,orientation??aim(car)), forward=a.forward,right=a.right, pose=a.collisionPose;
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
  if(ignoreConfirmedPartner&&b.car?.id===sourceId)continue;
   if(b.car?.id===sourceId&&planarDot({x:b.at.x-p.x,z:b.at.z-p.z},dir)<=0)continue;
  if(b.at.y+b.ey<p.y+(pose?.min??.25)||b.at.y-b.ey>p.y+(pose?.max??1.42))continue;
  if(b.axis){const contact=sweptBodyContact(p,a,dir,distance,b);if(contact)room=Math.min(room,Math.max(0,contact.room-.001));}
  else test(b.at,[forward,right,xAxis,zAxis],n=>Math.abs(n.x)*b.ex+Math.abs(n.z)*b.ez);
 }
 if(room<.004)return 0;
 // Conservative for partial solid blocks too: never slide a car into
 // a fence, wall, difficult slope or another parked car.
 const hull=polygonSweepHull(collisionPolygon(a,dir));
 const bx=Math.max(-hull.minX,hull.maxX), bz=Math.max(-hull.minZ,hull.maxZ);
 const blockTest=bounds=>{const hit=polygonCellRoom(hull,p,dir,room+.002,bounds);if(hit!==undefined)room=Math.min(room,Math.max(0,hit-.002));};
 try{
  for(let x=Math.floor(p.x-bx+Math.min(0,dir.x*distance));x<=Math.floor(p.x+bx+Math.max(0,dir.x*distance));x++)
   for(let z=Math.floor(p.z-bz+Math.min(0,dir.z*distance));z<=Math.floor(p.z+bz+Math.max(0,dir.z*distance));z++)
    for(let y=Math.floor(p.y+(pose?Math.max(.06,pose.min+.025):.65));y<=Math.floor(p.y+(pose?.max??1.4)-.001);y++){
     const b=car.dimension.getBlock({x,y,z});
     if(!b||b.isAir||drivePassable(b))continue;
     const shapes=cityPoleBoxes(b);
     if(shapes){for(const shape of shapes){
      if(shape.maxY<=p.y+(pose?Math.max(.06,pose.min+.025):.65)||shape.minY>=p.y+(pose?.max??1.4))continue;
      blockTest(shape);
     }}else if(b.isSolid||partialStep.test(b.typeId))blockTest({minX:x,maxX:x+1,minZ:z,maxZ:z+1});
     if(room<.004)return 0;
    }
 }catch{return 0;}
 return room;
}
function vehicleImpactVelocities(v1,v2,normal){
 const closing=Math.max(0,planarDot({x:v1.x-v2.x,z:v1.z-v2.z},normal));
 const restitution=.34;
 const impulse=closing*(1+restitution)*.5;
 const out=(v,sign)=>({x:v.x+normal.x*impulse*sign,z:v.z+normal.z*impulse*sign});
 return {source:out(v1,-1),target:out(v2,1)};
}
function vehicleSkid(v,sourceId,response){
 const mag=Math.hypot(v.x,v.z);
 return mag<.009?undefined:{sourceId,dir:unitXZ(v.x,v.z),mag:Math.min(MAX_DRIVE_COMMAND,mag),decay:Math.max(.84,response.decay),duration:response.duration+6,paired:true};
}
// Contact confirmation stays in the real SAT hull skin, measured in game
// blocks. The extra .002 only avoids native drag converging on a tiny residual.
const VEHICLE_CONTACT_EPS=.006;
function retainVehiclePrediction(pending,nextContact,now){
 return !!pending?.sourceId&&now-pending.tick<=5&&!!nextContact&&
  nextContact.b.car.id===pending.sourceId&&
  nextContact.room<=(pending.lastRoom??pending.room)+.006;
}
function queueVehicleHit(e,s,actual,requested,allowed,contact){
 if(!contact||Math.abs(requested)<.004||
    contact.room>Math.abs(allowed)+.015||contact.room>Math.abs(requested)+.002||
    (s.impactUntil??0)>system.currentTick)return;
 const hit=contact.b,rec=cars.get(hit.car.id);
 if((rec?.s.impactUntil??0)>system.currentTick)return;
 const dir=contact.dir,sense=Math.sign(requested);
 const previous=s.impactApproach;
 const recent=previous&&system.currentTick-previous.tick<=3&&previous.speed*sense>0?Math.abs(previous.speed):0;
 const measured=(s.impactTravel??0)*sense;
 const free=s.freeImpactApproach;
 const lastFree=free&&system.currentTick-free.tick<=3&&free.speed*sense>0?Math.abs(free.speed):0;
 const approach=Math.max(0,actual*sense,recent,measured,lastFree);
 if(approach<.045)return;
 const n=contact.normal,otherV=hit.car.getVelocity();
 // Measure the closing speed along the actual contact normal, including a
 // moving/approaching target. Parallel cars moving together do not crash.
 const relative={x:dir.x*approach-otherV.x,z:dir.z*approach-otherV.z};
 const toward=planarDot(relative,n);
 if(toward<.045)return;
 const normal=unitXZ(n.x,n.z)??dir;
 const record={speed:toward,sourceId:hit.car.id,normal,sourceVelocity:{x:dir.x*approach,z:dir.z*approach},targetVelocity:{x:otherV.x,z:otherV.z},
   offset:planarDot({x:e.location.x-hit.car.location.x,z:e.location.z-hit.car.location.z},aim(hit.car).right)};
 if(contact.room<=VEHICLE_CONTACT_EPS)record.committed=commitVehicleHit(e,s,sense,record);
 return record;
}
function crashHeadroom(e,dir={x:0,z:0},distance=.28,height=3.20){
 const p=e.location,a=aim(e),profile=profileFor(e);
 const fore=profile.halfLength-.25,side=profile.halfWidth-.12;
 try{
  for(const shift of [0,distance])for(const f of [-fore,0,fore])for(const r of [-side,0,side]){
   const x=p.x+a.forward.x*f+a.right.x*r+dir.x*shift,z=p.z+a.forward.z*f+a.right.z*r+dir.z*shift;
   for(let h=2;h<=height+.01;h+=.4){
    const b=e.dimension.getBlock({x:Math.floor(x),y:Math.floor(p.y+h),z:Math.floor(z)});
    if(!b||(!b.isAir&&!drivePassable(b)&&(b.isSolid||partialStep.test(b.typeId))))return false;
   }
  }
 }catch{return false;}
 return true;
}
function vehicleLaunchStrength(closing,lateral,role){
 const dv=Math.abs(closing)*KPH_PER_BLOCK_TICK*.67,side=clamp(Math.abs(lateral),0,1);
 if(role==="roll"){const min=50+38*Math.pow(1-side,1.15);return dv<min?0:clamp(.20+(dv-min)*.0105,.20,.72);}
 if(role==="source")return dv<64?0:clamp(.08+(dv-64)*.004,.08,.26);
 const min=45+27*(1-side);return dv<min?0:clamp(.06+(dv-min)*.004,.06,.23);
}
function launchCrashAirborne(e,s,speed,lateral,role,dir){
 let lift=vehicleLaunchStrength(speed,lateral,role);
 if(lift<=0)return false;
 // Bound flight against the swept overhead footprint at progressively lower launch speeds.
 while(lift>=.12&&!crashHeadroom(e,dir,Math.max(.36,lift*2),3.2+lift*lift*5))lift*=.72;
 if(lift<.12)return false;
 try{
  // Wheel-step support suppresses vertical motion and must never own a
  // collision launch. The native collision box stays intact.
  if(Number.isFinite(s.wheelSupportY)||s.wheelSupportSet===true)setWheelStepSupport(e,s,undefined);
  const v=e.getVelocity();
  if(v.y>=lift)return false;
  e.applyImpulse({x:0,y:lift-v.y,z:0});
  s.crashAirborne={tick:system.currentTick,until:system.currentTick+Math.ceil(26+lift*18),strength:clamp(lift/.38,.25,1)};
  s.suspensionAt=system.currentTick;
  return true;
 }catch{return false;}
}
// Game-only angular response: estimate contact from overlap of the two
// authored hulls along the SAT contact tangent. A centred touch has no yaw;
// an off-centre push rotates the chassis into the original slide momentum.
function impactYawRates(a,b,normal,closing){
 const tangent={x:-normal.z,z:normal.x};
 const qa=planarDot(a.at,tangent),qb=planarDot(b.at,tangent);
 const ha=vehicleExtent(a.axis,tangent),hb=vehicleExtent(b.axis,tangent);
 const lo=Math.max(qa-ha,qb-hb),hi=Math.min(qa+ha,qb+hb);
 const q=lo<=hi?(lo+hi)*.5:clamp(qb,qa-ha,qa+ha);
 const scale=clamp((closing-.035)/.90,0,1);
 const rate=(center,extent,sign)=>clamp(sign*(q-center)/Math.max(.25,extent)*scale*12,-10,10)||0;
 return {source:rate(qa,ha,-1),target:rate(qb,hb,1)};
}
function stepCollisionYaw(e,s,hit,allowed){
 const rate=s.collisionYawRate??0;
 if(Math.abs(rate)<.12){s.collisionYawRate=0;return allowed;}
 if(s.collisionYawTick===system.currentTick)return allowed;
 s.collisionYawTick=system.currentTick;s.collisionYawRate=rate*.86;
 // Check the full rotated chassis envelope before writing entity yaw.
 // Do not force rotation in a narrow contact or override rollover.
 if(allowed<.02||s.rollover||s.overturned)return allowed;
 const yaw=angle(e.getRotation().y+rate),r=yaw*Math.PI/180;
 const orientation={forward:{x:-Math.sin(r),z:Math.cos(r)},right:{x:-Math.cos(r),z:-Math.sin(r)},profile:profileFor(e)};
 const room=sweptImpactRoom(e,hit.dir,hit.mag,hit.sourceId,orientation);
 if(room<Math.max(.02,allowed-.02))return allowed;
 try{e.setRotation({x:0,y:yaw});return Math.min(allowed,room);}catch{return allowed;}
}
// A paired collision has two model-specific local axes but shared game logic.
function frontalPairContact(a,b,normal){
 const delta={x:b.at.x-a.at.x,z:b.at.z-a.at.z};
 const reverse={x:-delta.x,z:-delta.z};
 // Face-to-face nose contacts remain bounce/impact only, including the
 // bevelled front corners (whose SAT normal can have a lateral component).
 return planarDot(a.axis.forward,b.axis.forward)<-.78 &&
  planarDot(delta,a.axis.forward)>a.axis.profile.front*.53 &&
  planarDot(reverse,b.axis.forward)>b.axis.profile.front*.53 &&
  Math.abs(planarDot(delta,a.axis.right))<a.axis.profile.halfWidth+b.axis.profile.halfWidth &&
  Math.abs(planarDot(reverse,b.axis.right))<a.axis.profile.halfWidth+b.axis.profile.halfWidth;
}
function pairedRollStrength(hit,lateral,overturned=false){
 if(hit.frontalPair)return undefined;
 const side=clamp(Math.abs(lateral),0,1);
 const ordinary=rolloverImpactStrength(hit.speed,side,overturned);
 if(ordinary!==undefined||overturned||side<.45)return ordinary;
 // Arcade roll assistant: a confirmed sideways contact may convert some
 // EXISTING chassis slide energy into the authored roll animation. No new
 // momentum, no new damage, no acceleration, and no activation on slow touch.
 const closingKph=Math.abs(hit.speed)*KPH_PER_BLOCK_TICK;
 const slideKph=(hit.pairPlanarSpeed??0)*KPH_PER_BLOCK_TICK;
 if(closingKph<18||slideKph<70||Math.abs(hit.yawRate??0)<.6)return undefined;
 const score=closingKph*.67+clamp((slideKph-60)*.35,0,32)*side*clamp(Math.abs(hit.yawRate)/2,0,1);
 const minimum=50+38*Math.pow(1-side,1.15);
 return score<minimum?undefined:clamp((score-minimum)/Math.max(10,100-minimum),0,1);
}
function commitVehicleHit(e,s,sense,record){
 const rec=cars.get(record.sourceId);
 if(!rec?.e.isValid||(s.impactUntil??0)>system.currentTick||(rec.s.impactUntil??0)>system.currentTick)return false;
 const target=rec.e,v=record.speed,response=crashResponse(v);
 crashSound(e,s,v,sense,target);
 if(queueCrashDamage(e,s,v,"flyIntoWall",regionWeights(e,record.normal)))s.crashDamageLatched=true;
 queueCrashDamage(target,rec.s,v,"flyIntoWall",regionWeights(target,{x:-record.normal.x,z:-record.normal.z}));
 const targetVelocity=record.targetVelocity??target.getVelocity();
 const sourceVelocity=record.sourceVelocity??{x:record.normal.x*v+targetVelocity.x,z:record.normal.z*v+targetVelocity.z};
 const result=vehicleImpactVelocities(sourceVelocity,targetVelocity,record.normal);
 const sourceMotion=vehicleSkid(result.source,target.id,response),targetMotion=vehicleSkid(result.target,e.id,response);
 const sourceAxis={at:e.location,axis:aim(e)},targetAxis={at:target.location,axis:aim(target)};
 const yaw=impactYawRates(sourceAxis,targetAxis,record.normal,v);
 const frontalPair=frontalPairContact(sourceAxis,targetAxis,record.normal);
 const sourcePlanarSpeed=Math.hypot(sourceVelocity.x,sourceVelocity.z);
 const targetPlanarSpeed=Math.hypot(targetVelocity.x,targetVelocity.z);
 s.collisionYawRate=sourceMotion?yaw.source:0;s.collisionYawTick=undefined;
 s.collisionRebound=undefined;s.pendingSourceImpact=undefined;s.freeImpactApproach=undefined;s.impactApproach=undefined;
 s.collisionSkid=sourceMotion?{...sourceMotion,until:system.currentTick+sourceMotion.duration}:undefined;
 s.coasting=!s.driver;s.coastStarted=system.currentTick;s.parkedSince=undefined;
 setCrashPose(s,collisionDiveTarget(sense,v),v);
 setParkedCollision(e,s,false);
 const sourceDir={x:-record.normal.x,z:-record.normal.z};
  const oldSource=pendingVehicleHits.get(e.id);
  if(!oldSource||v>oldSource.speed)pendingVehicleHits.set(e.id,{sourceId:target.id,dir:sourceDir,mag:sourceMotion?.mag??0,speed:v,offset:planarDot({x:target.location.x-e.location.x,z:target.location.z-e.location.z},aim(e).right),motion:sourceMotion,yawRate:yaw.source,role:"source",frontalPair,pairPlanarSpeed:sourcePlanarSpeed,pairedContact:true,decay:response.decay,duration:response.duration});
 // applyVehicleHits owns the single initial paired impulse, including zero-output.
 const old=pendingVehicleHits.get(target.id);
 if(!old||v>old.speed)pendingVehicleHits.set(target.id,{sourceId:e.id,dir:record.normal,mag:targetMotion?.mag??0,speed:v,offset:record.offset??planarDot({x:e.location.x-target.location.x,z:e.location.z-target.location.z},targetAxis.axis.right),motion:targetMotion,yawRate:yaw.target,role:"target",frontalPair,pairPlanarSpeed:Math.max(targetPlanarSpeed,sourcePlanarSpeed),pairedContact:true,decay:response.decay,duration:response.duration});
 // Lock both ends of this same contact, so the other car cannot replay it
 // in its own update tick. Only one confirmed impact issues an impulse.
 s.impactUntil=system.currentTick+15;rec.s.impactUntil=system.currentTick+15;
 return true;
}
function useMotionOwner(s,owner){
 if(s.motionOwner!==owner){
  s.motionOwner=owner;s.motionEpoch=(s.motionEpoch??0)+1;
  s.brakeSlipAngle=0;
  s.bumperGuard=undefined;
 }
}
function writeMotionGuard(e,s,dir,requested,allowed){
 // Correct ONLY motion actually clipped by an obstruction; a free rebound
 // must never be teleported or cleared because of normal native drag.
 if(requested-allowed<=.006){s.bumperGuard=undefined;return;}
 const o=e.location;
 s.bumperGuard={x:o.x,y:o.y,z:o.z,tick:system.currentTick,dimension:e.dimension.id,
                owner:s.motionOwner,epoch:s.motionEpoch,xDir:dir.x,zDir:dir.z,requested,allowed};
}
function applyHorizontalVelocity(e,desiredX,desiredZ){
 const v=e.getVelocity(),x=desiredX-v.x,z=desiredZ-v.z;
 if(Math.abs(x)+Math.abs(z)>.0005)e.applyImpulse({x,y:0,z});
}
function impactMotion(e,s){
 const hit=s.collisionSkid;
 if(!hit){s.collisionYawRate=0;return false;}
 const mag=hit.mag;
 if(mag<.009||system.currentTick>hit.until){s.collisionSkid=undefined;s.collisionYawRate=0;return false;}
 // A source may commit during drive, while paired results are processed after
 // all vehicles. Never decay/apply the same skid more than once per tick.
 if(s.impactMotionTick===system.currentTick)return true;
 s.impactMotionTick=system.currentTick;
 useMotionOwner(s,"skid");
 s.collisionRebound=undefined;s.pendingSourceImpact=undefined;
 const allowed=stepCollisionYaw(e,s,hit,sweptImpactRoom(e,hit.dir,mag,hit.sourceId));
 const speed=allowed<.004?0:allowed;
 writeMotionGuard(e,s,hit.dir,mag,speed);
 applyHorizontalVelocity(e,hit.dir.x*speed,hit.dir.z*speed);
 s.speedCommand=speed*planarDot(hit.dir,aim(e).forward);
 if(!speed&&!hit.paired)s.collisionSkid=undefined;
 else{
  const partner=cars.get(hit.sourceId),p=e.location,q=partner?.e.location;
  const movingPartner=partner&&(partner.s.collisionSkid||partner.s.rollover||pendingVehicleHits.has(hit.sourceId));
  const waitingForPartner=!speed&&hit.paired&&movingPartner&&q&&
   planarDot({x:q.x-p.x,z:q.z-p.z},hit.dir)>0&&(hit.waitTicks??0)<5;
  if(waitingForPartner)hit.waitTicks=(hit.waitTicks??0)+1;
  else {hit.mag*=hit.decay;hit.waitTicks=0;}
 }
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
   if(startSideRollover(e,s,hit)){s.collisionYawRate=0;continue;}
   s.collisionYawRate=hit.motion?hit.yawRate??0:0;s.collisionYawTick=undefined;
   // A non-rolling collision can lift the entire impacted car at high speed.
   // Its inherited horizontal vector is still the only skid momentum.
   // Even if the partner occupies this frame's swept space, retain the
   // decaying momentum until it moves; each frame still checks walls.
   s.impactUntil=system.currentTick+15;
   s.coasting=!s.driver;s.coastStarted=system.currentTick;s.parkedSince=undefined;
   s.collisionSkid=hit.motion?{...hit.motion,until:system.currentTick+hit.motion.duration}:undefined;
   setParkedCollision(e,s,false);
   launchCrashAirborne(e,s,hit.speed,Math.abs(planarDot(hit.dir,aim(e).right)),hit.role??"target",hit.motion?.dir??hit.dir);
   if(s.collisionSkid)impactMotion(e,s);
   else{useMotionOwner(s,"skid");s.speedCommand=0;applyHorizontalVelocity(e,0,0);}
  }catch{}
 }
 pendingVehicleHits.clear();
}
// Encode the whole-vehicle roll in the existing synchronized roll channel
// (ordinary suspension +/-18; +/-360..720 is an unambiguous rollover).
// Native collision remains upright, so lateral travel is swept and bounded.
function rolloverClearance(e,hit){
 return sweptImpactRoom(e,hit.dir,.60,hit.sourceId,undefined,hit.pairedContact===true)>=.16&&crashHeadroom(e,hit.dir,.36);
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
 const pUpright=.60+.15*strength;
 const rest=random<pUpright?360:random<pUpright+(1-pUpright)*.5?270:180;
 // Higher energy guarantees extra turns, not just a lucky random outcome.
 const laps=strength>=.68?1:0;
 const extra=laps*360;
 const finalAngle=rest+extra;
 const duration=Math.round((rest===360?42:rest===270?34:26)-8*strength+(extra?24:0));
 return {startAngle:0,finalAngle,duration,extra};
}
function secondaryRollPlan(rest,sign,strength,random=Math.random()){
 // Convert the actual previous rest orientation into the new collision
 // direction; e.g. +270 and -90 are the same visible orientation.
 const startAngle=modRoll(rest*sign);
 const steps=1+Math.min(2,Math.floor(clamp(random,0,.99999)*(1+Math.round(2*strength))));
 return {secondary:true,startAngle,finalAngle:startAngle+steps*90,steps,duration:steps*10+4};
}
function rolloverImpactStrength(speed,lateral,overturned=false){
  if(!overturned&&Math.abs(lateral)<.30)return undefined; // pure longitudinal impact never side-rolls
 const side=clamp(Math.abs(lateral),0,1);
 // Equal-mass restitution 0.34: normal target delta-v estimate 0.67*closing.
 // These are deliberately conservative gameplay thresholds, not a universal
 // real-world vehicle rollover speed (geometry, grip and tripping matter).
 const deltaKph=Math.abs(speed)*KPH_PER_BLOCK_TICK*.67;
 const minimum=overturned?35+12*(1-side):50+38*Math.pow(1-side,1.15);
 if(deltaKph<minimum)return undefined;
 return clamp((deltaKph-minimum)/Math.max(10,100-minimum),0,1);
}
function startSideRollover(e,s,hit){
 const lateral=planarDot(hit.dir,aim(e).right);
 const strength=hit.pairedContact?pairedRollStrength(hit,lateral,!!s.overturned):rolloverImpactStrength(hit.speed,lateral,!!s.overturned);
 if(s.rollover||strength===undefined||!rolloverClearance(e,hit))return false;
 const sign=Math.abs(lateral)>.08?Math.sign(lateral):Math.sign(hit.offset??0)||((Math.random()<.5)?-1:1);
 const plan=s.overturned?secondaryRollPlan(s.overturned,sign,strength):rolloverPlan(strength);
 // Angular motion uses the contact normal as spin direction; translation
 // blends actual transmitted post-collision velocity with this safe direction.
 const carry=hit.motion?.mag??0;
 const translated=hit.motion?.dir??hit.dir;
 const travelDir=unitXZ(hit.dir.x*.72+translated.x*.28,hit.dir.z*.72+translated.z*.28)??hit.dir;
 s.rollover={...plan,dir:travelDir,sign,sourceId:hit.sourceId,
   tick:system.currentTick,radius:1.00+.25*strength,strength,carry,
   impactStage:Math.floor(plan.startAngle/90),shakePulses:[{tick:system.currentTick,force:.48+.42*strength}]};
 s.overturned=undefined;
 saveOverturned(e,rollRest(s.rollover));
 s.impactUntil=system.currentTick+s.rollover.duration+24;
 s.impactPose=undefined;s.contactDive=0;s.crashLanding=undefined;s.pendingSourceImpact=undefined;
 s.landingBounce=undefined;s.collisionSkid=undefined;s.collisionRebound=undefined;s.freeImpactApproach=undefined;
 s.coasting=!s.driver;s.coastStarted=system.currentTick;s.parkedSince=undefined;
 setParkedCollision(e,s,false);
 launchCrashAirborne(e,s,hit.speed,Math.abs(lateral),"roll",travelDir);
 set(e,s,"body_roll",encodeRoll(plan.startAngle*sign,sign));
 playRolloverRiders(e,s.rollover);
 rolloverMotion(e,s);
 return true;
}
function rolloverPathAngle(r,now){
 const u=clamp((now-r.tick)/r.duration,0,1),start=r.startAngle??0,end=r.finalAngle??360;
 if(r.recovery)return r.sign*(start+(end-start)*u*u*(3-2*u));
 let knots;
 if(r.secondary){
  const steps=r.steps??Math.round((end-start)/90),total=steps+.6;
  knots=[[0,start]];
  for(let i=1;i<=steps;i++)knots.push([i===steps?1:i/total,start+i*90]);
 }else if(r.extra){
  const steps=Math.round(end/90),total=steps+.65;
  knots=[[0,0]];
  for(let i=1;i<=steps;i++)knots.push([i===steps?1:i/total,i*90]);
 }else knots=end===360?[[0,0],[.22,90],[.40,180],[.60,270],[1,360]]:
                  end===270?[[0,0],[.31,90],[.61,180],[1,270]]:[[0,0],[.43,90],[1,180]];
 for(let i=1;i<knots.length;i++)if(u<=knots[i][0]){
  const [a,x]=knots[i-1],[b,y]=knots[i],f=(u-a)/(b-a);
  const curve=i===knots.length-1?f*(1.5-.5*f*f):.70*f+.30*f*f*(3-2*f);
  return r.sign*(x+(y-x)*curve);
 }
 return r.sign*end;
}
function addRolloverShake(r,tick,force){
  const list=r.shakePulses??=[];
  if(list.length&&list.at(-1).tick===tick)list.at(-1).force=Math.max(list.at(-1).force,force);
  else list.push({tick,force:clamp(force,0,1)});
 }
 function rolloverShake(r,now){
  let roll=0,heave=0;
  for(const p of r.shakePulses??[]){
   const age=now-p.tick;
   if(age<=0||age>=14)continue;
   const q=age/14,env=Math.sin(Math.PI*q)*Math.pow(1-q,1.1);
   roll+=p.force*5.8*Math.sin(age*Math.PI/3.2)*env;
   heave+=p.force*.105*Math.abs(Math.sin(age*Math.PI/3.5))*env;
  }
  return {roll:clamp(roll,-6,6),heave:clamp(heave,0,.075)};
 }
 function rolloverAngle(r,now){return rolloverPathAngle(r,now)+r.sign*rolloverShake(r,now).roll;}
 function rolloverTravel(r,now){
 const delta=Math.abs(rolloverPathAngle(r,now+1)-rolloverPathAngle(r,now));
 // Rolling center moves with angular displacement, not repeated exponential
 // skid decay. It keeps travelling until the rotation itself comes to rest.
 const age=Math.max(0,now-r.tick),remaining=clamp(1-age/r.duration,0,1);
 const inherited=(r.carry??0)*(.27+.46*(r.strength??0))*remaining*remaining;
 return Math.min(r.recovery?.09:.53+1.05*(r.strength??0),delta*Math.PI/180*(r.radius??1)+inherited);
}
function rolloverLift(degrees){
 const a=degrees*Math.PI/180;
 return Math.max(0,1.15*Math.abs(Math.sin(a))+.95*Math.abs(Math.cos(a))-.95);
}
function playRolloverRiders(e,r){
 const label=r.sign>0?"r":"l";
 const animation="animation.xiyi_santana.rider_roll_"+label+"_"+(r.secondary?
    "again_"+r.startAngle+"_"+r.steps:(r.extra?"multi_"+r.finalAngle:r.finalAngle===270?"side":r.finalAngle===180?"roof":"upright")+"_"+r.duration);
 try{
  for(const {p,seat} of seatOccupants(e)){
   p.playAnimation(animation,{controller:"controller.animation.xiyi_santana.rider_roll",blendOutTime:.06,
      stopExpression:"!query.is_riding_any_entity_of_type('"+seat.typeId+"')"});
  }
 }catch(err){console.warn("[Santana rider roll] "+err);}
}
function playOverturnedRider(p,seat,angle){
 try{p.playAnimation("animation.xiyi_santana.rider_roll_rest_"+Math.abs(angle)+"_"+(angle>0?"r":"l"),{
  controller:"controller.animation.xiyi_santana.rider_roll",blendOutTime:.06,
  stopExpression:"!query.is_riding_any_entity_of_type('"+seat.typeId+"')"});}catch{}
}
function rolloverThud(e,s,r,stage){
 const strength=clamp((r.strength??0)*.45+(r.groundImpact??0)*.55,0,1);
 // One sound and one shake for each side/roof/wheel contact. Do not
 // deduct health again at every visual contact; collision damage stays
 // on the original confirmed impact path.
 try{e.dimension.playSound(NS+"impact",{x:e.location.x,y:e.location.y+.4,z:e.location.z},
         {volume:.44+.31*strength,pitch:stage%4===2?.73:.84});}catch{}
 try{
  for(const {p} of seatOccupants(e)){
   const shake={type:CameraShakeType.Rotational,intensity:.40+.40*strength,duration:.15+.05*strength};
   const old=pendingCrashShakes.get(p.id);
   if(!old||old.shake.intensity<shake.intensity)pendingCrashShakes.set(p.id,{p,shake});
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
  for(const {p} of seatOccupants(e)){
   if(seen.has(p.id))continue;
   seen.add(p.id);
   try{p.applyDamage(.5,{cause:"flyIntoWall"});}catch{}
  }
 }catch{}
}
function rolloverMotion(e,s){
 const r=s.rollover;if(!r)return false;
 const now=system.currentTick;
 if(now-r.tick>r.duration+14&&now-(r.shakePulses?.at(-1)?.tick??0)>=14){
  s.rollover=undefined;s.suspension=undefined;s.suspensionAt=now;
  s.impactApproach=undefined;s.freeImpactApproach=undefined;s.impactTravel=0;s.speedCommand=0;s.diveNow=0;
  const rest=rollRest(r);
  if(isRestAngle(rest)&&!r.recovery){
   s.overturned=rest;saveOverturned(e,rest);
   set(e,s,"body_roll",encodeRoll(rest));
   applyHorizontalVelocity(e,0,0);
  }else{
   s.overturned=undefined;saveOverturned(e,0);
   set(e,s,"body_roll",0);
   // The final roll contact already owns its complete damped bounce; do not restart it.
   const remaining=r.recovery?0:Math.min(.13,(r.carry??0)*.18);
   if(remaining>.015){
    s.collisionSkid={dir:r.dir,mag:remaining,decay:.78,until:now+5,sourceId:r.sourceId,paired:true};
    impactMotion(e,s);
   }else applyHorizontalVelocity(e,0,0);
  }
  return true;
 }
 useMotionOwner(s,"rollover");
 rolloverOccupantDamage(e,r,now);
 const stage=Math.floor((Math.abs(rolloverPathAngle(r,now))+.001)/90);
 const grounded=e.isOnGround===true,vy=e.getVelocity().y;
 const angular=Math.abs(rolloverPathAngle(r,now)-rolloverPathAngle(r,now-1));
 const landed=grounded&&r.wasGrounded===false;
 const edge=grounded&&stage>r.impactStage;
  if(now-r.tick>=r.duration&&!r.finalShake){r.finalShake=true;addRolloverShake(r,now,r.recovery?.60:.52+.40*(r.strength??0));}
  if((landed||edge)&&now-(r.lastShake??-999)>=3){r.lastShake=now;addRolloverShake(r,now,clamp(.35+angular/45+Math.max(0,-(r.lastVy??vy))/.7,.35,1));}
  r.shakePulses=(r.shakePulses??[]).filter(p=>now-p.tick<14);
 if(!r.recovery&&(landed||edge)&&now-(r.lastThud??-999)>=4){
  r.groundImpact=clamp(Math.max(0,-(r.lastVy??vy))/.65+angular/55,0,1);
  r.lastThud=now;rolloverThud(e,s,r,stage);
 }
 r.wasGrounded=grounded;r.lastVy=vy;r.impactStage=Math.max(r.impactStage,stage);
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
  return seatOccupants(e).length>0;
 }catch{return true;}
}
function emptyMainHand(p){
 try{const inv=p.getComponent("minecraft:inventory")?.container;
  return !!inv&&!inv.getItem(p.selectedSlotIndex);}catch{return false;}
}
function tryRightOverturned(p,e,s){
 if(isWreck(s)||!s.overturned||s.rollover||!p.isSneaking||riddenEntity(p)||!emptyMainHand(p))return false;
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
   radius:.45,strength:0,impactStage:Math.floor(startAngle/90),shakePulses:[{tick:system.currentTick,force:.23}]};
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
 if(excess<=.006||Math.hypot(dx,dz)>Math.max(1.8,(row.requested??1.2)+.45)||Math.abs(at.y-row.y)>.8)return;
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
 const v=clamp(Number.isFinite(speed)?Math.abs(speed):0,0,MAX_DRIVE_COMMAND*2);
 const strength=clamp((v/MOTION_SCALE-.045)/1.095,0,1);
 return { strength, pitch:20*Math.pow(strength,1.12),
  recoil:Math.min(.75,v*(.13+.15*strength)),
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
 const livingTargets=[],axis=aim(e),targets=nearbyBumperTargets(e,livingTargets),dir={x:axis.forward.x*hit.sign,z:axis.forward.z*hit.sign};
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
 deflectLiving(e,s,axis,speed,livingTargets,speed);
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
   const hit=driveRay(e.dimension,p,dir,{maxDistance:1,includeLiquidBlocks:false,includePassableBlocks:false});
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
  return true;
 }catch(err){console.warn("[Santana pump contact] "+err);return false;}
}
function quietParked(e,s,v=e.getVelocity()){
 return s.ready&&s.parkedCollision===true&&!s.driver&&!s.coasting&&!s.rollover&&!s.overturned&&!s.collisionSkid&&!s.collisionRebound&&!s.crashAirborne&&!s.pendingSourceImpact&&!s.bumperGuard&&!s.livingSweep&&!s.contactDive&&!s.fragileTravel42&&!s.brittleApproach42&&s.wheelSupportLoaded&&s.wheelSupportSet!==true&&!Number.isFinite(s.wheelSupportY)&&!pendingVehicleHits.has(e.id)&&Math.hypot(v.x,v.z)<.004&&Math.abs(v.y)<.01;
}
function settleLivingSweep(e,s){
 const q=s.livingSweep;s.livingSweep=undefined;
 if(!q||q.tick+1!==system.currentTick||q.dimension!==e.dimension.id)return;
 const at=e.location,travel=planarDot({x:at.x-q.origin.x,z:at.z-q.origin.z},q.motionForward);
 if(travel*q.speed<=0||Math.abs(travel)>Math.abs(q.speed)+.35)return;
 const observed=Math.sign(q.speed)*Math.min(Math.abs(travel),Math.abs(q.speed));
 if(Math.abs(observed)>=.045)deflectLiving(e,s,q.axis,observed,q.targets,q.incoming,q.origin,q.motionForward);
}
function moveByInput(e,active,throttle,steer,coast=false,s={},brake=0){
 const preAxis=aim(e).forward,preVelocity=e.getVelocity();
 const preGuardSpeed=planarDot(preAxis,preVelocity);
 settleBumperGuard(e,s);
 settleLivingSweep(e,s);
 observeBrittleDrive(e,s,system.currentTick,active);
 let canCrush=false;
 if((s.fragileTravel42||s.brittleApproach42)&&active&&s.driver)try{
  const mode=String(world.getEntity(s.driver)?.getGameMode()).toLowerCase();
  canCrush=world.gameRules.mobGriefing===true&&(mode==="survival"||mode==="creative");
 }catch{}
 settleFragileTravel(e,s,system.currentTick,canCrush);
 updateWheelStepSupport(e,s,aim(e));
 if(rolloverMotion(e,s))return;
 if(pendingVehicleHits.has(e.id))return;
 if(impactMotion(e,s)){s.collisionRebound=undefined;releaseCrashContact(s);return;}
 if(overturnedMotion(e,s))return;
 const pending=s.pendingSourceImpact;
 if(pending){
  s.pendingSourceImpact=undefined;
  if(system.currentTick===pending.tick+1||(pending.sourceId&&system.currentTick-pending.tick<=5)){
   const o=e.location;
   const travelled=(o.x-pending.x)*pending.dir.x+(o.z-pending.z)*pending.dir.z;
   const axis=aim(e);
   // A predicted swept collision is resolved only after the source reaches
   // the contact band; otherwise it would visually bounce before hitting.
   const targets=nearbyBumperTargets(e);
   // Use the original swept distance only to observe the SAME predicted
   // target. No impact is issued before the actual hull reaches the tiny band.
   const targetContact=pending.sourceId?vehicleContact(o,axis,pending.sign,Math.max(.018,(pending.lastRoom??pending.room)+.025),targets):undefined;
   const reached=pending.sourceId?!!targetContact&&targetContact.b.car.id===pending.sourceId&&targetContact.room<=VEHICLE_CONTACT_EPS:Math.abs(bumperClearance(e,axis,pending.sign*.035,targets,true))<.012;
   if(!reached&&retainVehiclePrediction(pending,targetContact,system.currentTick)){
    pending.lastRoom=targetContact.room;s.pendingSourceImpact=pending;
   }
   const validTarget=!pending.sourceId||(reached&&targetContact?.b.car?.id===pending.sourceId&&
      commitVehicleHit(e,s,pending.sign,{sourceId:pending.sourceId,speed:pending.speed,normal:pending.normal??targetContact.normal,sourceVelocity:pending.sourceVelocity,targetVelocity:pending.targetVelocity,offset:pending.offset}));
   if(reached&&validTarget){
    if(pending.sourceId)return; // paired queue owns both initial impulses
    if(!pending.sourceId)pumpImpactExplosion(e,s,axis,pending.sign,pending.speed);
    if(!pending.sourceId)breakBrittleContact(e,s,system.currentTick,axis,pending.sign,canCrush,
      (b,dir)=>drivePassable(b)||oneBlockTread(e,e.location,b,dir));
    s.contactDive=collisionDiveTarget(pending.sign,pending.speed);
    crashSound(e,s,pending.speed,pending.sign,pending.sourceId?cars.get(pending.sourceId)?.e:undefined);
    if(queueCrashDamage(e,s,pending.speed,"flyIntoWall",regionWeights(e,pending.dir)))s.crashDamageLatched=true;
    startCrashRebound(s,pending.sign,pending.speed,pending.sourceId);
   }
  }
 }
 if(crashReboundMotion(e,s))return;
 useMotionOwner(s,"drive");
 const f0=aim(e).forward;let v=e.getVelocity();
 const longitudinalActual=v.x*f0.x+v.z*f0.z;
 const slipping=Math.abs(s.brakeSlipAngle??0)>.08&&longitudinalActual>0;
 // While sliding, brake the full planar speed rather than artificially losing
 // the forward component every time the chassis rotates.
 const actual=slipping?Math.hypot(v.x,v.z):longitudinalActual;
 const previousApproach=s.impactApproach;
 const recentApproach=previousApproach&&system.currentTick-previousApproach.tick<=2?previousApproach.speed:0;
 // getVelocity reports the preceding tick after engine drag, not our impulse request.
 // Learn the normal one-tick retention, ignoring impacts and tiny/noisy velocities.
 const prior=s.speedCommand??0;
 if(!slipping&&Math.abs(prior)>.10&&prior*actual>0){
  const ratio=actual/prior;
  if(ratio>.68&&ratio<1.01)s.retention=(s.retention??.885)*.78+clamp(ratio,.73,1)*.22;
 }
 // Learn observed actual travel per previous unobstructed issued command.
 // This governs the *physics* cap, not just the HUD. Native simulation
 // can vary by version; never use teleporting to fabricate high speed.
 const measuredTravel=s.impactTravel??0;
 if(!slipping&&s.motionOwner==="drive"&&s.freeTravelSample?.tick===system.currentTick-1&&
    s.freeTravelSample.command*measuredTravel>0&&Math.abs(s.freeTravelSample.command)>.22){
  const ratio=Math.abs(measuredTravel/s.freeTravelSample.command);
  if(ratio>.72&&ratio<1.12)s.travelGain=(s.travelGain??1)*.90+clamp(ratio,.79,1.08)*.10;
 }
 let speed=0;
 if(active&&throttle!==0&&brake<=.04)speed=driveRamp(actual,s.speedCommand??actual,throttle,s.travelGain,profileFor(e).maxSpeedKph);
 else if((active||s.handBrake)&&brake>.04){
  const step=s.freeTravelSample;
  const ratio=step?.tick===system.currentTick-1&&Math.abs(step.command)>.003?measuredTravel/step.command:0;
  const reliable=!slipping&&s.motionOwner==="drive"&&ratio>=.64&&ratio<=1.20&&measuredTravel*actual>0;
  speed=serviceBrakeCommand(actual,brake,s.retention,s.travelGain,reliable?measuredTravel:undefined,profileFor(e).maxSpeedKph);
 }else if(active||coast)speed=coastRamp(actual,0,s.retention,s.travelGain,profileFor(e).maxSpeedKph);
 s.freeTravelSample=undefined;
 const pushing=active&&Math.abs(throttle)>.04&&brake===0;
 s.stepTrace=pushing?{reason:"idle",rootY:e.location.y,actual}:undefined;
 const livingTargets=[];
 const targets=(pushing||Math.abs(speed)>=.004||s.contactDive||Math.abs(recentApproach)>.02)?nearbyBumperTargets(e,livingTargets):[];
 const axis=aim(e), sense=Math.sign(speed)||Math.sign(throttle);
 // Resolve an approaching car before any terrain probe or step teleport,
 // including the small prediction margin for native contact stopping.
 const reach=Math.max(Math.abs(speed),Math.abs(actual),pushing?.09:0);
 const approaching=sense&&reach>=.004?vehicleContact(e.location,axis,sense,reach,targets):undefined;
 if(pushing&&approaching){
  s.stepTrace.reason="vehicle";
 }else{
  speed=highSpeedStepLimit(e,axis,speed);
 }
 if(pushing&&!approaching&&tryFullBlockClimb(e,s,axis,Math.sign(throttle)*Math.max(.09,Math.abs(speed)),targets)){
  v=e.getVelocity(); // A successful snap may reset native velocity.
  speed=Math.sign(throttle)*Math.max(.12,Math.abs(speed));
 }
 const requested=speed;
 const contact=Math.abs(requested)>=.004?vehicleContact(e.location,axis,Math.sign(requested),Math.abs(requested),targets):undefined;
 speed=bumperClearance(e,axis,speed,targets,false,s.stepTrace);
 let collisionRoom=speed;
 if(s.stepTrace?.reason==="headroom"&&Number.isFinite(s.stepTrace.nudge)){
  const lead=Math.max(...profileFor(e).wheels.filter(w=>w.forward*Math.sign(requested)>0).map(w=>Math.abs(w.forward)));
  const room=Math.max(0,(s.stepTrace.edge??lead)-lead-.045);
  speed=Math.sign(speed)*Math.min(Math.abs(speed),room);
 }
 const incoming=preGuardSpeed*Math.sign(requested)>actual*Math.sign(requested)?preGuardSpeed:actual;
 const carHit=queueVehicleHit(e,s,incoming,requested,speed,contact);
 if(carHit?.committed)return; // paired queue owns both initial impulses
 const carClosing=carHit?.speed??0;
 const immediateClosing=carClosing&&contact.room<=VEHICLE_CONTACT_EPS?carClosing:0;
 if(carHit&&carClosing>=.045&&!immediateClosing){
  const o=e.location;
  // Retain measured pre-contact approach, rather than overwrite it with the
  // smaller command resulting from each successive bumper-limited step.
  const saved=s.pendingSourceImpact;
  if(!saved||saved.sourceId!==contact.b.car.id||carClosing>saved.speed)
   s.pendingSourceImpact={tick:system.currentTick,x:o.x,z:o.z,dir:contact.dir,sign:Math.sign(requested),room:contact.room,speed:carClosing,sourceId:contact.b.car.id,normal:carHit.normal,sourceVelocity:carHit.sourceVelocity,targetVelocity:carHit.targetVelocity,offset:carHit.offset};
 }
 if(Math.abs(incoming)>.035)s.impactApproach={tick:system.currentTick,speed:incoming};
 if(!contact&&Math.abs(speed)>=Math.abs(requested)-.04&&Math.abs(incoming)>.06)
  s.freeImpactApproach={tick:system.currentTick,speed:incoming};
 if(s.stepTrace){s.stepTrace.requested=requested;s.stepTrace.allowed=speed;}
 const denied=s.stepTrace?.reason;
 const wallStop=!!s.stepTrace&&denied!=="ok"&&Math.abs(requested)>.037&&Math.abs(speed)<.026&&
     ["vehicle","headroom","landing","engine","entity","edge","approach","trailing"].includes(denied);
 s.visualStopAxle=wallStop?Math.sign(requested):0;
 s.actualTurn=0;
 const driftClear=!contact&&Math.abs(requested-speed)<.016&&!s.contactDive&&!s.pendingSourceImpact&&s.stepTrace?.reason!=="ok";
 const drift=brakingOversteer(driftClear?s.brakeSlipAngle:0,(active||s.handBrake)&&driftClear,speed,steer,s.handBrake?1:brake);
 s.brakeSlipAngle=drift.slip;
 if(active&&Math.abs(speed)>.02&&Math.abs(steer)>.025){
  const previous=e.getRotation().y;
  const yaw=angle(previous-steer*steeringRate(speed)*(speed<0?-1:1)-drift.yawBoost);
  const t=yaw*Math.PI/180, axis={forward:{x:-Math.sin(t),z:Math.cos(t)},right:{x:-Math.cos(t),z:-Math.sin(t)},profile:profileFor(e)};
  const room=turningBodyClear(e,aim(e),axis,Math.sign(speed))?bumperClearance(e,axis,speed,targets):0;
  if(Math.abs(room)>.015){e.setRotation({x:0,y:yaw});s.actualTurn=angle(yaw-previous)*Math.sign(room);s.turnSteeredYaw=s.actualTurn;if(Math.abs(room)<Math.abs(speed)){collisionRoom=room;s.brakeSlipAngle=0;}speed=room;}else s.brakeSlipAngle=0;
 }
 // The sensor reaches the authored bumper; the physical stop is .04 blocks
 // inset. Hold the signed impact nose/tail dive while touching, even when
 // the driver releases the pedal. Valid low steps never enter this state.
 const beforeContactDive=s.contactDive??0;
 const finalAxis=aim(e), hitSense=Math.sign(requested)||Math.sign(actual)||Math.sign(recentApproach)||Math.sign(s.impactTravel??0);
 const touching=sign=>!!sign&&Math.abs(bumperClearance(e,finalAxis,sign*.018,targets,true))<.009;
 const hitTouch=touching(hitSense);
 const struckContact=hitSense?vehicleContact(e.location,finalAxis,hitSense,.018,targets):undefined;
 const struckNow=struckContact&&struckContact.room<=VEHICLE_CONTACT_EPS?struckContact.b.car:undefined;
 // Steering may bring a different corner into the confirmed SAT band
 // AFTER the first sweep. Previously this path saw struckNow but assigned
 // impactSpeed=0 because immediateClosing was computed before steering.
 if(struckNow&&(!carHit||!carHit.committed)&&!pendingVehicleHits.has(e.id)){
  const post=queueVehicleHit(e,s,incoming,requested,speed,struckContact);
  if(post?.committed)return; // paired queue owns both initial impulses
 }
 const isVehicleImpact=!!struckNow||immediateClosing>.035;
 const impactSpeed=isVehicleImpact?immediateClosing:Math.max(0,actual*hitSense,preGuardSpeed*hitSense,recentApproach*hitSense,(s.impactTravel??0)*hitSense);
 const bumperLimited=hitSense&&Math.abs(requested)-Math.abs(collisionRoom)>.016&&s.stepTrace?.reason!=="ok";
 const atStop=bumperLimited&&Math.abs(collisionRoom)<=.004&&hitTouch;
 // If the bumper hit lies farther than this body's current contact point,
 // take the remaining allowed travel, then transfer the saved approach speed
 // directly into negative velocity next tick. A valid step never arms recoil.
 if(bumperLimited&&!atStop&&!hitTouch&&impactSpeed>=.045*MOTION_SCALE&&!s.pendingSourceImpact&&!isVehicleImpact){
  const o=e.location,dir={x:finalAxis.forward.x*hitSense,z:finalAxis.forward.z*hitSense};
  s.pendingSourceImpact={tick:system.currentTick,x:o.x,z:o.z,dir,sign:hitSense,room:Math.abs(collisionRoom),speed:impactSpeed};
 }
 if(hitSense&&Math.max(Math.abs(requested),impactSpeed)>.02&&(hitTouch||atStop||immediateClosing>.035)&&s.stepTrace?.reason!=="ok"){
  const targetDive=collisionDiveTarget(hitSense,impactSpeed);
  const struck=struckNow;
  if(hitTouch&&!struck&&!immediateClosing)pumpImpactExplosion(e,s,finalAxis,hitSense,impactSpeed);
  if(hitTouch&&!struck&&!immediateClosing)breakBrittleContact(e,s,system.currentTick,finalAxis,hitSense,canCrush,
    (b,dir)=>drivePassable(b)||oneBlockTread(e,e.location,b,dir));
  crashSound(e,s,impactSpeed,hitSense,struck??(immediateClosing>.035?contact?.b.car:undefined));
  startCrashRebound(s,hitSense,impactSpeed,struck?.id??(immediateClosing>.035?contact?.b.car?.id:undefined));
  s.contactDive=Math.sign(s.contactDive??0)===hitSense?hitSense*Math.max(Math.abs(s.contactDive),Math.abs(targetDive)):targetDive;
  if(!s.crashDamageLatched&&queueCrashDamage(e,s,impactSpeed,"flyIntoWall",regionWeights(e,{x:finalAxis.forward.x*hitSense,z:finalAxis.forward.z*hitSense}))){
   s.crashDamageLatched=true;
   const targetRec=struck?cars.get(struck.id):undefined;
   if(targetRec)queueCrashDamage(struck,targetRec.s,impactSpeed,"flyIntoWall",regionWeights(struck,{x:-finalAxis.forward.x*hitSense,z:-finalAxis.forward.z*hitSense}));
  }
 }else if(s.contactDive&&!(Math.sign(s.contactDive)===hitSense?hitTouch:touching(Math.sign(s.contactDive))))releaseCrashContact(s);
 // A car that was nudged apart before the next sensor tick also releases
 // the latch; time cooldown still prevents repeated collision damage.
 if(!s.contactDive&&!hitTouch){s.crashDamageLatched=false;s.reboundLatched=false;s.crashSoundLatched=false;s.pumpBlastLatched=false;}
 if(Math.abs(beforeContactDive)>6&&Math.abs(s.contactDive??0)<=6)armCrashLanding(s,beforeContactDive);
 if(crashReboundMotion(e,s))return;
 s.speedCommand=speed;
 const sign=Math.sign(requested);
 let f=finalAxis.forward;
 // Chassis and direction differ in a slide. SAT sweeps the real rectangle
 // along the proposed trajectory, so side-slip cannot bypass the bumpers.
 if(speed>.02&&Math.abs(s.brakeSlipAngle??0)>.08&&!hitTouch&&!bumperLimited){
  const candidate=slipDirection(e.getRotation().y,s.brakeSlipAngle);
  if(sweptImpactRoom(e,candidate,Math.abs(speed),undefined)>=Math.abs(speed)-.006)f=candidate;
  else s.brakeSlipAngle=0; // Return to ordinary bumper-checked trajectory.
 }else s.brakeSlipAngle=0;
 if(!s.brakeSlipAngle&&Math.abs(requested-speed)<.025&&!contact&&s.stepTrace?.reason!=="ok")
  s.freeTravelSample={tick:system.currentTick,command:speed};
 writeMotionGuard(e,s,{x:f.x*sign,z:f.z*sign},Math.abs(requested),Math.abs(speed));
 captureBrittleDrive(e,s,system.currentTick,active,finalAxis,speed);
 rememberFragileTravel(e,s,system.currentTick,active,finalAxis,speed,requested);
 if((livingTargets.length||s.livingContactWear?.size)&&Math.abs(speed)>=.045){
  // Vehicle motion must actually reach the target this tick. Re-query
  // the target movement AABB next tick rather than striking in advance.
  s.livingSweep={tick:system.currentTick,dimension:e.dimension.id,origin:{...e.location},axis:finalAxis,motionForward:f,speed,targets:livingTargets,incoming};
 }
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
const MAX_DROOP=.22, MAX_CHASSIS_ROLL=18;
// Model-space compression stops measured from actual tire and exterior arch.
// Match the client local suspension stroke; ground can raise the chassis,
// but may not force a visible wheel through its wheel opening.
function wheelCompression(vehicle,w){
 const front=w.key.startsWith("front");
 return vehicle.typeId==="xiyi_jetta:gli_2025"?(front?.030:.040):(front?.0175:.025);
}
// The grounded service-brake pose is limited by available bump travel on
// the loaded axle and a modest rebound of the unloaded axle. This is
// independent of the large terrain/airborne articulation envelope.
function serviceBrakeDive(vehicle,pressure,longitudinal){
 if(pressure<=.08||Math.abs(longitudinal)<=.022)return 0;
 const wheels=profileFor(vehicle).wheels,forward=longitudinal>0;
 const compress=wheelCompression(vehicle,wheels[forward?0:2]);
 const unloaded=vehicle.typeId==="xiyi_jetta:gli_2025"?.030:.025;
 const wheelbase=Math.abs(wheels[0].forward-wheels[2].forward);
 // For flat ground the difference in loaded/unloaded hub heights is
 // wheelbase*sin(pitch). loadedHeave may raise the chassis only enough
 // to keep the compressed wheel within its arch. Budget 2mm for quantization.
 const pitchLimit=Math.asin(clamp((compress*.60+unloaded-.002)/wheelbase,0,.15))*180/Math.PI;
 const load=Math.pow(clamp((pressure-.08)/.92,0,1),1.5);
 return Math.sign(longitudinal)*pitchLimit*load*clamp(Math.abs(longitudinal)/.13,0,1);
}
function suspensionUpAxis(pitch,roll){
 const rad=Math.PI/180;
 return Math.max(.7,Math.cos(pitch*rad)*Math.cos(roll*rad));
}
const wheelDroop=()=>MAX_DROOP;
const HEAVE_MIN=-.71875, HEAVE_MAX=.71875;
function suspensionHub(w,pitch,roll,heave=0){
 const rad=Math.PI/180;
 return heave-w.right*Math.sin(roll*rad)+w.forward*Math.sin(pitch*rad)*Math.cos(roll*rad);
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
function loadedHeave(samples,pitch,roll,heave,WHEEL_ANCHORS,vehicle){
 // Upper supporting tires may compress a little, but should not pass
 // through the wheel wells. Lower tires may instead run out of droop.
 for(const [i,w] of WHEEL_ANCHORS.entries())if(samples[i]!==undefined)
  heave=Math.max(heave,samples[i]-suspensionHub(w,pitch,roll)-wheelCompression(vehicle,w)*suspensionUpAxis(pitch,roll));
 return clamp(heave,HEAVE_MIN,HEAVE_MAX);
}
function suspensionTravel(sample,hub,grounded,droop){
 if(!grounded)return Math.max(hub-droop,-.035);
 return sample===undefined?hub-droop:Math.max(sample,hub-droop);
}
// Visual damping only. Keep ride height, compression/rebound stops, crash
// hold/impulse, and rollover path unchanged. GLI responds more firmly.
function chassisDamping(e){
 return e.typeId==="xiyi_jetta:gli_2025"?
  {body:.61,corner:.58,brakeAttack:.43,brakeRelease:.48,impactRelease:.37,landingDecay:.59,landingTicks:11,stepTicks:11}:
  {body:.67,corner:.66,brakeAttack:.37,brakeRelease:.41,impactRelease:.32,landingDecay:.68,landingTicks:14,stepTicks:13};
}
function chassisDiveStep(e,dive,goal,impact){
 const d=chassisDamping(e);
 // Preserve initial heavy-impact attack; only shorten its recovery.
 const gain=Math.abs(goal)>Math.abs(dive)?(impact?.47:d.brakeAttack):(Math.abs(dive)>2||impact?d.impactRelease:d.brakeRelease);
 const value=dive+(goal-dive)*gain;
 return Math.abs(value)<.012?0:value;
}
function landingRebound(e,s,t){
 const b=s.landingBounce;
 if(!b)return {pitch:0,heave:0};
 const age=t-b.tick;
 const d=chassisDamping(e),end=d.landingTicks;
 if(age>=end){s.landingBounce=undefined;return {pitch:0,heave:0};}
 // Identical first compression peak to the old response. Dampen the
 // secondary oscillations and blend the small residual to zero smoothly.
 const damping=Math.pow(.86,Math.min(age,2))*Math.pow(d.landingDecay,Math.max(0,age-2));
 const u=Math.min(1,Math.max(0,(end-age)/3)),fade=u*u*(3-2*u);
 const wave=Math.sin(age*2*Math.PI/7)*damping*fade;
 return {pitch:b.pitch*wave,heave:-b.heave*wave};
}
function startLandingBounce(s,t,strength){
 s.landingBounce={tick:t,pitch:2.1*strength,heave:.075*strength};
 s.suspensionAt=t+1;
}
// Independent physical touchdown sound, not suspension pitch or wheel travel.
function landingContactAudio(e,s,t){
 if(s.rollover||s.overturned||isWreck(s)){s.landingAudioFlight=undefined;return;}
 const ground=e.isOnGround;
 if(ground!==true&&ground!==false){s.landingAudioFlight=undefined;return;}
 const old=s.landingAudioFlight,flight=old&&t-old.last<=2?old:undefined;
 if(!ground){
  const y=e.location.y,vy=e.getVelocity().y;
  if(!Number.isFinite(y)||!Number.isFinite(vy)){s.landingAudioFlight=undefined;return;}
  const f=flight??{start:t,last:t,highest:y,fall:0,down:0};
  f.highest=Math.max(f.highest,y);f.fall=Math.max(f.fall,f.highest-y);
  f.down=Math.max(f.down,-vy);f.last=t;s.landingAudioFlight=f;return;
 }
 s.landingAudioFlight=undefined;
 if(!flight)return;
 const duration=t-flight.start,drop=Math.max(flight.fall,flight.highest-e.location.y),speed=flight.down;
 if(duration<3||speed<.10||drop<.12)return;
 const step=s.stepArticulation;
 if(step&&t-step.tick<=5&&duration<6&&drop<=1.15&&!s.crashAirborne)return;
 if(t-(s.crashSoundAt??-999)<5||t-(s.landingAudioAt??-999)<9)return;
 const strength=clamp((speed-.10)/.44*.78+(duration-3)/12*.22,0,1);
 s.landingAudioAt=t;
 const at=e.location;
 try{e.dimension.playSound(NS+"impact",{x:at.x,y:at.y+.35,z:at.z},
  {volume:.24+.64*strength,pitch:.86-.18*strength});}catch{}
}

function suspension(e,s,moving,parkQuiet=false){
 const WHEEL_ANCHORS=profileFor(e).wheels;
 const t=system.currentTick;
 if(s.rollover||s.overturned){
  if(s.crashAirborne&&(t>=s.crashAirborne.until||t-s.crashAirborne.tick>2&&e.isOnGround===true))s.crashAirborne=undefined;
  const angle=s.rollover?rolloverAngle(s.rollover,t):s.overturned;
  const sign=s.rollover?.sign??Math.sign(s.overturned);
  set(e,s,"body_roll",Math.round(encodeRoll(angle,sign)*256)/256);
  for(const k of ["body_pitch","brake_dive"])set(e,s,k,0);
   set(e,s,"body_heave",Math.round((s.rollover?rolloverShake(s.rollover,t).heave:0)*256)/256);
  for(const w of WHEEL_ANCHORS){set(e,s,"travel_"+w.key,0);set(e,s,"camber_"+w.key,0);}
  s.suspensionAt=t+1;
  return;
 }
 if(!parkQuiet&&s.suspensionQuiet)s.suspensionAt=t;
 if(s.suspensionSettling&&s.suspensionAt>t+2)s.suspensionAt=t+2;
 if(t<(s.suspensionAt??0))return;
 const damping=chassisDamping(e);
 const cadence=s.landingBounce||s.impactPose||t<(s.crashLanding?.until??0)||Math.abs(s.contactDive??0)>.05||s.landingFall?1:(moving||s.suspensionSettling||Math.abs(s.diveNow??0)>.012||s.stepArticulation)?2:parkQuiet?20:6;
 s.suspensionQuiet=parkQuiet;
 s.suspensionAt=t+cadence;
 const a=aim(e),at=e.location,h=[];
 const probeHeight=1.28, maxRise=1.125, maxDrop=1.20;
 for(const w of WHEEL_ANCHORS){
  try{
   const wx=at.x+w.right*a.right.x+w.forward*a.forward.x;
   const wz=at.z+w.right*a.right.z+w.forward*a.forward.z;
   const hit=driveRay(e.dimension,{x:wx,y:at.y+probeHeight,z:wz},
    {x:0,y:-1,z:0},{maxDistance:Math.ceil(probeHeight+maxDrop),includeLiquidBlocks:false,includePassableBlocks:false});
   // BDS returns an Up hit on a full block with faceLocation.y wrapped
   // to zero. Half slabs retain .5; use the actual full-block top for Up.
   const dy=hit?.faceLocation.y;
   const top=hit?.face==="Up"&&Math.abs(dy)<1e-6?1:dy;
   let v=hit?.face==="Up"&&!drivePassable(hit.block)?hit.block.location.y+top-at.y:NaN;
   if(!Number.isFinite(v)||v < -maxDrop||v > maxRise){
    // Whole cubes have an exact integer top, including during a one-cell snap.
    for(let y=Math.floor(at.y+maxRise)-1;y>=Math.floor(at.y-maxDrop)-1;y--){
     const b=e.dimension.getBlock({x:Math.floor(wx),y,z:Math.floor(wz)});
     const upper=e.dimension.getBlock({x:Math.floor(wx),y:y+1,z:Math.floor(wz)});
     if(isCubicTread(b)&&(upper?.isAir||drivePassable(upper))){v=y+1-at.y;break;}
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
 const {pose:blended,contact,grounded:roadSupported}=supportPlane(h,profileFor(e).wheels);
 const airborne=s.crashAirborne;
 let grounded=roadSupported;
 if(airborne){
  if(t>=airborne.until||t-airborne.tick>2&&e.isOnGround===true){
   s.crashAirborne=undefined;
   if(e.isOnGround===true)startLandingBounce(s,t,airborne.strength);
  }else if(e.isOnGround===false){
   grounded=false;blended.body_heave=0;
  }
 }
 // Detect actual airborne -> supported transitions, not ordinary wheel
 // articulation on a one-block ramp. The recovery is visual, not a new jump.
 if(!grounded&&e.isOnGround===false){
  const vy=e.getVelocity().y;
  s.landingFall=Math.max(s.landingFall??0,Math.max(0,-vy),Math.max(0,-deltaY)/cadence);
 }else if(grounded&&s.landingFall>.09){
  startLandingBounce(s,t,clamp(s.landingFall/.30,.35,1));
  if(s.landingFall>.45)queueCrashDamage(e,s,s.landingFall*.8,"fall",uniformWear);
  s.landingFall=0;
 }else if(grounded)s.landingFall=0;
 // On a discrete one-cell root transition, contacts can skip an entire
 // frame. A short pitch envelope bridges that gap, never on a failed climb.
 const step=s.stepArticulation;
 if(step){
  const age=t-step.tick;
  if(age>=damping.stepTicks)s.stepArticulation=undefined;
  else{
   const pulse=12*Math.min(1,(age+2)/4)*Math.max(0,1-Math.max(0,age-4)/(damping.stepTicks-4));
   const physical=blended.body_pitch;
   if(physical*step.sign>=0)blended.body_pitch=step.sign*Math.max(Math.abs(physical),pulse);
   else if(age<5)blended.body_pitch=step.sign*pulse;
  }
 }
 const turn=s.cornerRoll??0;
 const isGli=e.typeId==="xiyi_jetta:gli_2025";
 // Stiffer anti-roll response only: do not change support-plane, braking, crash or rollover.
 const turnGain=isGli?3.6:4.7,turnLimit=isGli?2.0:2.7,turnMemory=isGli?.43:.51;
 const goal=grounded&&contact.length>=2?clamp(-(s.actualTurn??0)*turnGain*Math.min(Math.abs(s.speedCommand??0),1.9),-turnLimit,turnLimit):0;
 s.cornerRoll=turn+(goal-turn)*(1-Math.pow(turnMemory,Math.min(cadence,2)));
 blended.body_roll=clamp(blended.body_roll+s.cornerRoll,-MAX_CHASSIS_ROLL,MAX_CHASSIS_ROLL);
 const gain=1-Math.pow(damping.body,Math.min(cadence,2)),cache=(s.suspension??={});
 const rebase=moving&&Math.abs(rootDelta)>.14&&Math.abs(rootDelta)<1.21;
 // Solve body first. A wheel's droop must be measured relative to the
 // actual (smoothed) body position to avoid extra extension on a step.
 for(const k of ["body_pitch","body_roll","body_heave"]){
  let last=cache[k]??0;
  if(k==="body_heave"&&rebase)last=clamp(last-rootDelta,HEAVE_MIN,HEAVE_MAX);
  cache[k]=Math.abs(blended[k]-last)<.004?blended[k]:last+(blended[k]-last)*gain;
 }
 s.suspensionSettling=Math.abs(goal-s.cornerRoll)>.004||["body_pitch","body_roll","body_heave"].some(k=>Math.abs(blended[k]-cache[k])>.004);
 // Keep the terrain support cache separate from temporary braking/landing
 // compression. The final pose below already solves loaded heave once.
 const roll=cache.body_roll;
 const bounce=landingRebound(e,s,t);
 const bodyPitch=clamp(cache.body_pitch+bounce.pitch,-15,15),pitch=bodyPitch-(s.brake_dive??0);
 let bodyHeave=clamp(cache.body_heave+bounce.heave,HEAVE_MIN,HEAVE_MAX);
 if(grounded)bodyHeave=loadedHeave(h,pitch,roll,bodyHeave,profileFor(e).wheels,e);
 for(const [k,value] of [["body_pitch",bodyPitch],["body_roll",roll],["body_heave",bodyHeave]])
  set(e,s,k,Math.round(value*256)/256);
 const axleAir=[false,false];
 for(const [i,w] of WHEEL_ANCHORS.entries()){
  const floor=h[i],hub=suspensionHub(w,pitch,roll,bodyHeave);
  const upAxis=suspensionUpAxis(pitch,roll),droop=wheelDroop(w)*upAxis;
  const k="travel_"+w.key, goal=clamp(suspensionTravel(floor,hub,grounded,droop),-1.203125,maxRise);
  const prev=cache[k]??0,last=rebase?clamp(prev-rootDelta,-1.203125,maxRise):prev;
  let next=(snap&&floor!==undefined&&grounded)||Math.abs(goal-last)<.004?goal:last+(goal-last)*gain;
  // A finite rebound stop: even as the root/body moves, the wheel
  // cannot extend beyond the arch by more than MAX_DROOP. A real ground
  // surface that rises into its path takes precedence over smoothing.
  next=Math.max(next,hub-droop,grounded&&floor!==undefined?floor:-Infinity);
  const maxTravel=hub+wheelCompression(e,w)*upAxis;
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

function smokeWreck(e,s,now=Date.now()){
 const fire=isBurning(s)||(isWreck(s)&&now<s.failure.fireUntil);
 const smoke=s.durability<=20&&(!isWreck(s)||fire);
 if(!smoke){s.nextWreckSmoke=undefined;return;}
 const t=system.currentTick;
 if(t<(s.nextWreckSmoke??0))return;
 s.nextWreckSmoke=t+(fire?4:11);
 try{
  const front=profileFor(e).front*.75;
  const point=chassisPoint(e,s,[0,1.22,front]);
  if(!proxyLocationLoaded(e.dimension,point))return;
  e.dimension.spawnParticle("minecraft:campfire_smoke_particle",point);
  if(fire)for(const x of [-.35,0,.35]){
   const flame=chassisPoint(e,s,[x,1.28,front]);
   if(proxyLocationLoaded(e.dimension,flame))e.dimension.spawnParticle("minecraft:basic_flame_particle",flame);
  }
 }catch(err){if(!s.wreckSmokeWarned){console.warn("[Santana wreck smoke] "+err);s.wreckSmokeWarned=true;}}
}
// Transform both end points of the actual pipe axis through the same
// chassis pose used by the model (yaw, suspension roll/pitch/heave).
// The old steam effect always emitted straight up, irrespective of yaw.
function exhaustPose(e,s,outlet=profileFor(e).exhaust){
 const {right,up,back,direction=[0,0,1]}=outlet;
 const tip=chassisPoint(e,s,[-right,up,-back]);
 const behind=chassisPoint(e,s,[-right-direction[0]*.30,up+direction[1]*.30,-back-direction[2]*.30]);
 const dx=behind.x-tip.x,dy=behind.y-tip.y,dz=behind.z-tip.z,n=Math.hypot(dx,dy,dz);
 if(!Number.isFinite(n)||n<.001)return undefined;
 return {tip,direction:{x:dx/n,y:dy/n,z:dz/n}};
}
function exhaustParameters(throttle,kmh,maxSpeed=FORWARD_LIMIT_KPH){
 const load=clamp(Number(throttle)||0,0,1),speed=clamp(Math.abs(Number(kmh)||0)/maxSpeed,0,1);
 // Measured travel and throttle affect puff density and initial speed,
 // but never convert normal running exhaust into wreck/fire smoke.
 return {interval:Math.round(clamp(19-11*load-4*speed,5,19)),
  jet:.72+load*.65+speed*.22,alpha:.19+load*.12,size:.060+load*.022};
}
function smokeExhaust(e,s,throttle){
 if(s.phase!=="running"||isWreck(s)||s.rollover||s.overturned){s.nextExhaust=undefined;return;}
 const t=system.currentTick,params=exhaustParameters(throttle,s.motion,profileFor(e).maxSpeedKph);
 if(s.nextExhaust===undefined){s.nextExhaust=t+10;return;}
 if(t<s.nextExhaust)return;
 s.nextExhaust=t+params.interval;
 try{
  const profile=profileFor(e);
  for(const outlet of profile.exhaustTips??[profile.exhaust]){
  const p=exhaustPose(e,s,outlet);if(!p)continue;
  const variables=new MolangVariableMap();
  variables.setFloat("variable.exhaust_x",p.direction.x);
  variables.setFloat("variable.exhaust_y",p.direction.y);
  variables.setFloat("variable.exhaust_z",p.direction.z);
  variables.setFloat("variable.exhaust_speed",params.jet);
  variables.setFloat("variable.exhaust_alpha",params.alpha);
  variables.setFloat("variable.exhaust_size",params.size);
  if(proxyLocationLoaded(e.dimension,p.tip))e.dimension.spawnParticle(NS+"exhaust_puff",p.tip,variables);
  }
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
function wiperSwitch(s){return s.wiperSwitch===true;}
function beamFlash(s,now=system.currentTick){return (s.beamFlashUntil??-1)>now;}
function effectiveHeadlight(s,mode,now=system.currentTick){
 if(beamFlash(s,now)){
  // 6 is a momentary high beam with no position lamps (switch off).
  // In a fog detent, keep the front fog lamps on during a flash.
  return mode===0?6:hasFog(mode)&&loadReliefPowered(s)?5:2;
 }
 return mode===0?0:mode===3||!loadReliefPowered(s)?3:mode;
}
const GLI_SHUTDOWN_LIGHT_MS=10000, GLI_SHUTDOWN_LIGHT_KEY=NS+"gli_shutdown_lamps_until_ms";
function gliShutdownDeadline(car,s){
 if(s.shutdownLampUntil===undefined){
  let value=0;try{value=Number(car.getDynamicProperty(GLI_SHUTDOWN_LIGHT_KEY))||0;}catch{}
  s.shutdownLampUntil=value;
 }
 return s.shutdownLampUntil;
}
function setGliShutdownDeadline(car,s,until){
 if(car.typeId!=="xiyi_jetta:gli_2025")return;
 if(s.shutdownLampUntil===until)return;
 s.shutdownLampUntil=until;
 try{car.setDynamicProperty(GLI_SHUTDOWN_LIGHT_KEY,until||undefined);}catch{}
}
function beginGliShutdownLamps(car,s,wreck=false,now=Date.now()){
 if(car.typeId!=="xiyi_jetta:gli_2025")return;
 const mode=lightSwitch(car,s);
 setGliShutdownDeadline(car,s,!wreck&&mode!==0?now+GLI_SHUTDOWN_LIGHT_MS:0);
}
function vehicleHeadlight(car,s,mode,tick=system.currentTick,now=Date.now()){
 if(isWreck(s))return 0;
 if(car.typeId!=="xiyi_jetta:gli_2025")return effectiveHeadlight(s,mode,tick);
 if(ignitionPowered(s)){
  if(gliShutdownDeadline(car,s))setGliShutdownDeadline(car,s,0);
  return effectiveHeadlight(s,mode,tick);
 }
 if(beamFlash(s,tick))return mode===0||now>=gliShutdownDeadline(car,s)?6:2;
 const until=gliShutdownDeadline(car,s);
 if(mode!==0&&now<until)return 3;
 if(until)setGliShutdownDeadline(car,s,0);
 return 0;
}
function wiperSweepState(s,now){
 const requested=!isWreck(s)&&s.phase==="running"&&wiperSwitch(s);
 if(s.wiperSweepStart===undefined){if(!requested)return {moving:false,back:false};s.wiperSweepStart=now;}
 const age=now-s.wiperSweepStart;
 if(requested)s.wiperStopAt=undefined;
 else{s.wiperStopAt??=s.wiperSweepStart+Math.ceil(age/24)*24;if(now>=s.wiperStopAt){s.wiperSweepStart=undefined;s.wiperStopAt=undefined;return {moving:false,back:false};}}
 const half=Math.floor(age/12);
 return {moving:true,back:half%2===1,key:s.wiperSweepStart+":"+half};
}
function wiperAudioTick(car,s){
 const phase=wiperSweepState(s,system.currentTick);
 if(!phase.moving){s.wiperSoundKey=undefined;return;}
 if(s.wiperSoundKey===phase.key)return;
 s.wiperSoundKey=phase.key;
 const clip=NS+(phase.back?"wiper_back_local":"wiper_out_local");
 const source=chassisPoint(car,s,[0,1.28,profileFor(car).front*.38]);
 for(const p of world.getAllPlayers())try{
  if(!p.isValid||p.dimension.id!==car.dimension.id)continue;
  const own=getCar(riddenEntity(p))?.id===car.id;
  const a=p.location,dist=Math.hypot(a.x-source.x,a.y-source.y,a.z-source.z);
  if(!own&&dist>=1.75)continue;
  const gain=own?1:clamp((1.75-dist)/1.5,0,1);
  p.playSound(clip,{pitch:1,volume:(own?2.05:1.7)*gain});
 }catch{}
}
function vehicleVisualBits(s,now,car){
 const unlock=s.unlockFlashPending===true||
  (s.unlockFlashStart!==undefined&&now-s.unlockFlashStart>=0&&now-s.unlockFlashStart<HAZARD_PERIOD*(s.unlockFlashPulses??2));
 // Both Santana and GLI use the same outbound/return bits (2 and 4).
 const phase=wiperSweepState(s,now);
 // GLI daytime running strip follows engine run state, independent of the headlight switch.
 const drl=car.typeId==="xiyi_jetta:gli_2025"&&s.phase==="running"&&!isWreck(s)&&!s.overturned;
 return (unlock?1:0)+(phase.moving?2:0)+(phase.back?4:0)+(drl?8:0);
}
function syncVehicleVisualFlags(car,s){
 // mark_variant is the existing, client-visible unlock indication. Reuse
 // it as two independent bits instead of an is_charged flag that has
 // not animated the player's vehicle in Preview.
 const flags=vehicleVisualBits(s,system.currentTick,car);
 try{
  const actual=car.getComponent("minecraft:mark_variant")?.value??0;
  // A .70 car may have the old charged group persisted in its save.
  if(actual!==flags||car.getComponent("minecraft:is_charged"))
   car.triggerEvent(NS+"vehicle_visual_"+flags);
 }catch(err){if(!s.visualFlagWarning){s.visualFlagWarning=true;console.warn("[Santana visual flags] "+err);}}
}
function syncElectrical(car,s){
 syncVehicleVisualFlags(car,s);
 const mode=vehicleHeadlight(car,s,lightSwitch(car,s));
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
      turn:turnSwitch(car,s),wiper:wiperSwitch(s),hazard:car.getProperty(NS+"hazard_on")===true,
      light:lightSwitch(car,s),...(s.savedDriverConfig??{}),...overrides}));
  s.savedDriverConfig=JSON.parse(car.getDynamicProperty(carConfigKey));
 }catch{}
}
function loadDriverConfig(car,s){
 if(s.configLoaded)return;
 s.configLoaded=true;
 s.selector=1;s.lightSwitch=lightSwitch(car,s);s.turnSwitch=turnSide(car);s.wiperSwitch=false;
 try{
  const raw=car.getDynamicProperty(carConfigKey);
  if(typeof raw!=="string"){saveDriverConfig(car,s);return;}
  const config=JSON.parse(raw);
  s.savedDriverConfig=config;
  if(config.gear===-1)s.selector=-1;
  if(typeof config.hazard==="boolean"&&car.getProperty(NS+"hazard_on")!==config.hazard)set(car,s,"hazard_on",config.hazard);
  if(MAIN_LIGHT_MODES.includes(config.light)||config.light===3)s.lightSwitch=config.light;
  if([-1,0,1].includes(config.turn))s.turnSwitch=config.turn;
  if(typeof config.wiper==="boolean")s.wiperSwitch=config.wiper;
 }catch{}
}
function actualBrakeClip(previous,current){
 if(!previous||current.tick!==previous.tick+1||!current.active||!previous.active||
    !current.driving||!previous.driving||current.gear!==previous.gear||
    previous.pedal<=.04||current.pedal<=.04||previous.speed<.035||
    previous.speed-current.speed<.004||previous.signed*current.signed<-.0001)return undefined;
 const heavy=previous.speed>=.60&&Math.min(previous.pedal,current.pedal)>=.78&&previous.speed-current.speed>=.012;
 return heavy?"brake_hard":"brake_normal";
}
function brakeSoundTick(e,s,rider,active,pedal,speed,signed){
 const now=system.currentTick;
 const sample={tick:now,active:active&&s.phase==="running"&&!!rider&&!isWreck(s),
  driving:s.motionOwner==="drive"&&!s.collisionSkid&&!s.collisionRebound&&!s.rollover,
  gear:s.selector??1,pedal,speed,signed};
 const choice=actualBrakeClip(s.brakeSample,sample);
 s.brakeSample=sample;
 if(!sample.active||pedal<=.04)s.brakeAudioLatched=false;
 if(!choice||s.brakeAudioLatched||now<(s.brakeVoice?.next??0))return;
 s.brakeAudioLatched=true;
 // One unbroken recording per pedal application. Do not cut into repeated
 // sub-second segments or retrigger on transient frame-to-frame speed noise.
 const duration=choice==="brake_hard"?44:64;
 try{
  const at=chassisPoint(e,s,[0,.37,signed<0?-profileFor(e).rear*.60:profileFor(e).front*.60]);
  const volume=choice==="brake_hard"?.90:.49+.23*pedal;
  const handle=e.dimension.playSound(NS+choice,at,{pitch:1,volume});
  s.brakeVoice={next:now+duration,handle};
 }catch{s.brakeVoice={next:now+duration};}
}
function drive(e,s){
 loadOverturned(e,s);
 loadDriverConfig(e,s);
 const rider=seatOccupants(e).find(x=>x.door==="door_front_l")?.p;
 const id=rider?.id, now=system.currentTick;
 // Ignition state belongs to the vehicle, not to its current seat occupant.
 if(s.phase===undefined){
  const stored=e.getDynamicProperty(IGNITION_STATE);
  const inserted=insertedIgnitionKey(e);
  const resume=stored==="on"&&!!inserted&&inserted.key===e.getDynamicProperty(VEHICLE_KEY)&&!isWreck(s)&&!s.overturned&&(s.fuel??0)>0;
  s.phase=resume?"running":"off";
  s.startedAt=resume?now-IGNITION_SOUND_TICKS:now;
  s.resumedEngineAudio=resume; // Persisted running state must recreate audio, not replay ignition.
  e.triggerEvent(NS+(resume?"unlock_drive":"lock_drive"));
  // Old worlds may already contain a wreck with an escrow but "off".
  // Resume its pending return without reviving the engine.
  if(isWreck(s)&&inserted)requestWreckKeyReturn(e,s);
  else if(stored==="on"&&!resume)saveIgnitionState(e,"off");
 }
 if(id!==s.driver){
  if(!id&&s.driver){s.coasting=true;s.coastStarted=now;s.parkedSince=undefined;}
  if(id)s.coasting=false;
  s.driver=id;s.turnReturn=undefined;s.brakeRevBlend=0;
 }
 // Retry manual removal and wreck/repair returns; dismount never requests one.
 if(s.phase==="off"&&now%20===0)returnParkedIgnitionKey(e,s);
 if(s.phase==="starting"&&now-s.startedAt>=START_TICKS){
  // Propulsion unlocks independently of the split ignition audio.
  s.phase="running";e.triggerEvent(NS+"unlock_drive");
 }
 if(s.ignitionVoices&&now-s.startedAt>=IGNITION_SOUND_TICKS)s.ignitionVoices=undefined;
 if(s.engineStopSoundAt!==undefined&&now-s.engineStopSoundAt>=30){s.engineStopSoundAt=undefined;s.engineStopVoices=undefined;}
 if(s.overturned&&s.phase!=="off")stopForCondition(e,s,rider,"overturned_hint");
 if(isWreck(s)&&s.phase!=="off")stopForCondition(e,s,rider,"durability_empty");
 deliverEngineStart(e,s,now);
 const active=s.phase==="running"&&!s.overturned, at=e.location;
 const poweredTurn=syncElectrical(e,s);
 wiperAudioTick(e,s);
 const delta=s.lastLoc?{x:at.x-s.lastLoc.x,z:at.z-s.lastLoc.z}:{x:0,z:0};
 s.lastLoc={x:at.x,z:at.z};
 const f0=aim(e).forward, displacement=Math.hypot(delta.x,delta.z);
 s.impactTravel=displacement<MAX_VALID_TRAVEL?delta.x*f0.x+delta.z*f0.z:0;
 const reversingDrive=active&&s.selector===-1&&!s.collisionSkid&&!s.collisionRebound&&!s.rollover;
 const kmh=(active||s.coasting||s.collisionSkid||s.collisionRebound||s.rollover)&&displacement<MAX_VALID_TRAVEL?clamp(displacement*KPH_PER_BLOCK_TICK,0,reversingDrive?REVERSE_LIMIT_KPH:profileFor(e).maxSpeedKph):0;
 const roll=(active||s.coasting||s.collisionSkid||s.collisionRebound)&&displacement<MAX_VALID_TRAVEL?clamp(delta.x*f0.x+delta.z*f0.z,-MAX_VALID_TRAVEL,MAX_VALID_TRAVEL):0;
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
 const handBrakeWas=s.handBrake===true;
 s.handBrake=!!id&&!s.rollover&&!isWreck(s)&&handBrakeHeld(rider,e);
 if(s.handBrake&&!handBrakeWas)try{playHandbrakePull(e,s,rider);}catch{}
 const gasRequest=full>.04?(keyboard?1:full):0;
 // The brake/oversteer path keeps the same brake force and zero driving
 // torque with the handbrake held, including reverse and parked wheels.
 const pedalGas=!s.handBrake?gasRequest:0;
 s.brakePressure=serviceBrakePressure(s.brakePressure,active&&!!id&&!s.rollover&&!isWreck(s)&&pedalGas<=.04,input,keyboard);
 const brakePedal=s.brakePressure, motionBrake=Math.max(brakePedal,s.handBrake?.78:0);
 const throttle=pedalGas*(s.selector??1);
 s.filteredSteer=steeringEnabled?(s.filteredSteer??0)+(steer-(s.filteredSteer??0))*.42:0;
 const vel=e.getVelocity(), horizontal=Math.hypot(vel.x,vel.z);
 if(s.coasting&&(horizontal<.004||now-s.coastStarted>=2400))s.coasting=false;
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
 setParkedCollision(e,s,!exiting&&!id&&!s.coasting&&!s.collisionSkid&&!s.collisionRebound&&!s.rollover&&!s.overturned&&!s.crashAirborne&&(s.parkedCollision||(s.parkedSince!==undefined&&now-s.parkedSince>=4)));
 const longitudinal=vel.x*f0.x+vel.z*f0.z;
 const braking=!isWreck(s)&&!!id&&brakePedal>.04;
 // Body pitch from terrain stays untouched. Only the rendered chassis
 // noses down under strong forward braking; braking in reverse sinks the tail.
 const diveGoal=active&&e.isOnGround!==false?serviceBrakeDive(e,brakePedal,longitudinal):0;
 // Applied after movement resolves both wall/vehicle contact and braking. 

 const reversing=ignitionPowered(s)&&s.selector===-1;
 set(e,s,"brake_pedal",Math.round(brakePedal*100)/100);

 // Replicate physical brightness, rather than making the render pass appear
 // or disappear as soon as a Boolean is delivered to the client.
 const roadLamps=!isWreck(s)&&(e.typeId==="xiyi_jetta:gli_2025"?([1,2,3,4,5].includes(vehicleHeadlight(e,s,lightSwitch(e,s)))):lightSwitch(e,s)!==0);
 const dimRed=7/15; // Texture indices 0-15 correspond to frames 1-16.
 const gliLed=e.typeId==="xiyi_jetta:gli_2025";
 for(const [k,goal] of [["brake_filament",braking?1:(roadLamps?dimRed:0)],
                       ["tail_filament",roadLamps?dimRed:0],["reverse_filament",reversing?1:0]]){
  const prior=s[k]??0;
  const next=gliLed?goal:prior<goal?Math.min(goal,prior+.25):Math.max(goal,prior-149/1024);
  set(e,s,k,Math.round(next*1024)/1024);
 }
 const hazard=!isWreck(s)&&(e.getProperty(NS+"hazard_on")===true||poweredTurn!==0);
 const flashAge=unlockFlashAge(e,s,now),confirmation=flashAge>=0;
 if(hazard)s.hazardEpoch??=now;
 else s.hazardEpoch=undefined;
 // Every complete pulse is an identical explicit cycle. No previous-frame
 // accumulator can leak the last pulse or change the next ramp time.
 const filament=confirmation?hazardCycleFrame(flashAge,gliLed):hazard?
  hazardCycleFrame(now-s.hazardEpoch,gliLed):gliLed?0:Math.max(0,(s.hazard_filament??0)-.25);
 set(e,s,"hazard_filament",Math.round(filament*1024)/1024);
 const visible=filament>HAZARD_DIM;
 if(visible!==(s.hazardAudible??false)){
  s.hazardAudible=visible;
  hazardRelay(e,visible);
 }
 s.turnSteeredYaw=0; // don't reuse a prior tick after a blocked or early-return motion step
 const parkQuiet=!id&&quietParked(e,s,vel);
 if(parkQuiet){s.speedCommand=0;s.brakeSlipAngle=0;s.actualTurn=0;s.stepTrace=undefined;s.visualStopAxle=0;s.freeTravelSample=undefined;if(horizontal>.0005)applyHorizontalVelocity(e,0,0);}else moveByInput(e,active&&!!id,throttle,s.filteredSteer,s.coasting,s,motionBrake);
 brakeSoundTick(e,s,rider,active||s.handBrake,motionBrake,horizontal,longitudinal);
 autoCancelTurn(e,s,rider,active&&!!id,s.filteredSteer,s.turnSteeredYaw);
 if(s.overturned&&s.phase!=="off")stopForCondition(e,s,rider,"overturned_hint");
 if(s.overturned||s.nativeRollBox)setParkedCollision(e,s,false);
 const impactPose=crashPoseGoal(s),bodyDiveGoal=s.rollover||s.overturned?0:impactPose||s.contactDive||diveGoal,dive=s.diveNow??0;
 const impactDive=!!(impactPose||s.contactDive);
 s.diveNow=chassisDiveStep(e,dive,bodyDiveGoal,impactDive);
 set(e,s,"brake_dive",Math.round(s.diveNow*256)/256);
 suspension(e,s,!parkQuiet&&(active&&!!id||s.coasting||horizontal>.025||Math.abs(vel.y)>.01),parkQuiet);
 landingContactAudio(e,s,now);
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
   const q=s.stepTrace; if(q.reason==="approach"&&Math.abs(q.allowed??0)<.004&&q.blockHit&&now-(s.lastTerrainBlockLog??-999)>100){s.lastTerrainBlockLog=now;console.warn("[Vehicle slope contact] "+JSON.stringify({y:q.rootY,edge:q.edge,block:q.blockHit}));}
   const f=v=>Number.isFinite(v)?v.toFixed(2):"—";
   try{rider.onScreenDisplay.setActionBar({translate:"xiyi_santana.step."+q.reason,
                with:[f(q.rootY),f(q.edge),f(Math.abs(q.allowed??0))]});}catch{}
  }
 }else s.stepBlockedTicks=0;
 const pedal=active?Math.abs(throttle):0;
 const gear=active&&s.selector===-1?-1:kmh<.8?(pedal>.1?(throttle<0?-1:1):0):roll<-.013?-1:kmh<28?1:kmh<52?2:kmh<83?3:kmh<119?4:5;
 const rpmFactor=gear<0?100:([0,105,64,43,31,24][gear]??24);
 const naturalRpm=active?clamp(700+kmh*rpmFactor+pedal*850,0,6350):s.phase==="starting"?220:0;
 const rev=heldBrakeRev(s.brakeRevBlend,active&&!!id&&s.phase==="running"&&!s.rollover&&!s.overturned&&!isWreck(s),gasRequest,s.handBrake,naturalRpm,pedal);
 s.brakeRevBlend=rev.blend;
 s.motion=kmh;
 set(e,s,"speed",Math.round(kmh*10)/10);
 set(e,s,"spin",Math.round(roll*1000)/1000);
 set(e,s,"rpm",Math.round(rev.rpm));
 set(e,s,"throttle",Math.round(rev.pedal*100)/100);
 smokeExhaust(e,s,rev.pedal);
 set(e,s,"gear",active?gear:0);
 set(e,s,"steer",(Math.round(s.filteredSteer*100)/100)||0);
 tickVehicleCondition(e,s,rider,displacement,rev.pedal);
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
 if(lo>hi)return null; // A ray that missed the body cannot guess a second door.
 const z=lz+lo*vz;
 const x=lx+lo*vx;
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
 if(!k||k==="trunk"||FOLLOW_TARGETS[part.typeId]?.handle||cars.get(car.id)?.s.nativeInteriorLatch?.has(part.id))return;
 part.triggerEvent(NS+(car.getProperty(NS+k)?"latch_opened":"latch_closed"));
}
function toggle(car,k,actor){
 const opened=!car.getProperty(NS+k);
 car.setProperty(NS+k,opened);
 const closeState=cars.get(car.id)?.s;if(closeState){closeState.doorCloseUntil??={};if(opened)delete closeState.doorCloseUntil[k];else closeState.doorCloseUntil[k]=system.currentTick+(k==="trunk"?10:6);}
 if(actor)actionHint(actor,k+(opened?"_opened":"_closed"));
 if(k!=="trunk"){
  const latch=vehicleParts(car).find(p=>DOOR_IDS[p.typeId]===k);
  const key=NS+"latch_"+k;
  const follower=cars.get(car.id)?.s.followers?.[key];
  if(follower?.isValid)syncDoorTarget(car,follower);
  else if(latch&&!cars.get(car.id)?.s.nativeInteriorLatch?.has(latch.id))latch.triggerEvent(NS+(opened?"latch_opened":"latch_closed"));
 }
 const loc=car.location, a=aim(car), x=k.endsWith("_l")?-0.95:k.endsWith("_r")?0.95:0;
 const z=k==="trunk"?2.42:k.includes("rear") ? .82 :-.5;
 const at={x:loc.x+a.right.x*x-a.forward.x*z,y:loc.y+1,z:loc.z+a.right.z*x-a.forward.z*z};
 const name=NS+(opened?"door_open":"door_close");
 if(opened)car.dimension.playSound(name,at,{volume:.74,pitch:k==="trunk" ? .87 :1});
 else system.runTimeout(()=>{try{if(car.isValid&&!car.getProperty(NS+k))car.dimension.playSound(name,at,{volume:.84,pitch:k==="trunk" ? .87 : 1});}catch{}},6);
}
function findSeat(car,k){
 return vehicleParts(car).find(x=>SEAT_IDS[x.typeId]===k);
}
function seatsOccupied(car,k){
 if(nativeSeats.enabled(car))return {mount:car,taken:nativeSeats.taken(car,k)};
 const mount=findSeat(car,k);
 return {mount,taken:mount?.getComponent(RIDE)?.getRiders().some(x=>x.typeId==="minecraft:player")};
}

const nativeSeats=createNativeSeatRouter({
 system,proxyIds:IDS,fillerType:NATIVE_FILL,ride:RIDE,seatOffsets:car=>profileFor(car).nativeSeats,
 mountedOn:riddenEntity,
 sameMount:(player,car)=>riddenEntity(player)?.id===car.id,
 // TODO: native rideable API has no exposed player-to-seat index. Boarding
 // is now logical first-free (driver first), not a physical position guess.
 unrequestedDoor:(car,p,logicalSlot,slots)=>{
  try{
   const state=cars.get(car.id)?.s;
   if(!state?.ready||isWreck(state)||state.rollover||state.overturned||lockedCar(car))return;
   return slots[logicalSlot];
  }catch{return undefined;}
 },
 preventTransition:car=>{
  const st=cars.get(car.id)?.s,v=car.getVelocity();
  return !st?.ready||isWreck(st)||!!(st.rollover||st.overturned)||
   Math.hypot(v.x,v.z)>.035||
   vehicleParts(car).some(seat=>SEAT_IDS[seat.typeId]&&
      seat.getComponent(RIDE)?.getRiders().some(p=>p.typeId==="minecraft:player"));
 }
});
function playerSeat(p){
 const seat=riddenEntity(p);
 if(!seat)return {};
 if(nativeSeats.enabled(seat))return {seat,car:seat,door:nativeSeats.role(seat,p)};
 const door=SEAT_IDS[seat.typeId];
 return {seat,door,car:door?getCar(seat):undefined};
}
function seatOccupants(car){
 const rows=[];
 try{for(const seat of nativeSeats.enabled(car)?[...car.getComponent(RIDE).getRiders(),...vehicleParts(car)]:car.getComponent(RIDE).getRiders()){
  if(seat.typeId==="minecraft:player"&&seat.isValid){rows.push({p:seat,seat:car,door:nativeSeats.role(car,seat)});continue;}
  const door=SEAT_IDS[seat.typeId];if(!door)continue;
  for(const p of seat.getComponent(RIDE)?.getRiders()??[])if(p.typeId==="minecraft:player"&&p.isValid)rows.push({p,seat,door});
 }}catch{}
 return rows;
}
function boardSeat(p,car,door,success){
 if(nativeSeats.enabled(car))return nativeSeats.board(car,p,door,success);
 const {mount,taken}=seatsOccupied(car,door);
 if(!mount||taken||!mount.getComponent(RIDE)?.addRider(p))return false;
 success?.(door);return true;
}
function actionHint(p,k){
 if(!p)return;
 lastVehicleHint.set(p.id,system.currentTick);
 try{p.onScreenDisplay.setActionBar(controlText(k));}catch{}
}
function gearHint(p,selected,wait=false){
 actionHint(p,wait?"shift_wait":selected<0?"gear_r":"gear_d");
}
// The GLI knob is assembled from four visible cuboids. Transform their
// actual authored corners through the lever pivot and chassis, then place
// the native collision box by its bottom instead of by the top cap.
function gliGearBounds(car,s,pose=interactionPose(car,s)){
 const pr=profileFor(car),[px,py,pz]=pr.gearPivot,g=Number(car.getProperty(NS+"gear"))||0;
 const rx=(g<0?-12:g>0?12:0)*Math.PI/180,cos=Math.cos(rx),sin=Math.sin(rx);
 const vertices=pr.gearKnobCorners.map(([x,y,z])=>{
  const dy=y-py,dz=z-pz;return chassisPoint(car,s,[x,py+dy*cos+dz*sin,pz-dy*sin+dz*cos],pose);
 });
 const min={},max={},center={};for(const k of ["x","y","z"]){min[k]=Math.min(...vertices.map(v=>v[k]));max[k]=Math.max(...vertices.map(v=>v[k]));center[k]=(min[k]+max[k])/2;}
 return {min,max,center,bottom:{...center,y:center.y-pr.gearHitSize.height/2}};
}
function santanaGearBounds(car,s,pose=interactionPose(car,s)){
 const pr=profileFor(car),[px,py,pz]=pr.santanaGearPivot,g=Number(car.getProperty(NS+"gear"))||0;
 const rx=(g<0?12:g===0?0:g%2>0?-12:12)*Math.PI/180,rz=(g<0?-13:g===0?0:g<3?9:g>4?-9:0)*Math.PI/180;
 const vertices=pr.santanaGearKnobCorners.map(([x,y,z])=>{
  const dx=x-px,dy=y-py,dz=z-pz,Y=dy*Math.cos(rx)+dz*Math.sin(rx),Z=dz*Math.cos(rx)-dy*Math.sin(rx);
  return chassisPoint(car,s,[px+dx*Math.cos(rz)-Y*Math.sin(rz),py+dx*Math.sin(rz)+Y*Math.cos(rz),pz+Z],pose);
 });
 const min={},max={},center={};for(const k of ["x","y","z"]){min[k]=Math.min(...vertices.map(v=>v[k]));max[k]=Math.max(...vertices.map(v=>v[k]));center[k]=(min[k]+max[k])/2;}
 return {min,max,center,bottom:{...center,y:center.y-pr.gearHitSize.height/2}};
}
function gearLeverWorldBottom(car,s,pose){
 const pr=profileFor(car);if(pr.santanaGearKnobCorners)return santanaGearBounds(car,s,pose).bottom;if(pr.gearKnobCorners)return gliGearBounds(car,s,pose).bottom;
 // Follow the actual knob cuboid and the exact gear_lever rotation curve.
 const gear=Number(car.getProperty(NS+"gear"))||0, rx=(gear<0?-12:gear===0?0:gear%2>0?12:-12)*Math.PI/180, rz=(gear<0?13:gear===0?0:gear<3?-9:gear>4?9:0)*Math.PI/180;
 const py=10.12,pz=-5.74,dy=13.965-py,dz=-6.18-pz;
 const y1=dy*Math.cos(rx)-dz*Math.sin(rx),z1=dy*Math.sin(rx)+dz*Math.cos(rx);
 const x=-y1*Math.sin(rz),y=py+y1*Math.cos(rz),z=pz+z1;
 const at=chassisPoint(car,s,[x/16,y/16-.065,-z/16],pose);return {...at,y:at.y-.0425};
}
function looksAtShifter(p,car){
 const h=p.getHeadLocation(),v=p.getViewDirection(),o=car.location,a=aim(car);
 if(car.typeId===NS+"santana"||profileFor(car).gearPivot){const row=cars.get(car.id)?.s;if(!row)return false;const pose=interactionPose(car,row),pr=profileFor(car);
  if(pr.gearKnobCorners||pr.santanaGearKnobCorners){const shape=pr.santanaGearKnobCorners?santanaGearBounds(car,row,pose):gliGearBounds(car,row,pose),pad=.012;let lo=0,hi=1.65;for(const k of ["x","y","z"]){const a=shape.min[k]-pad,c=shape.max[k]+pad,q=h[k],d=v[k];if(Math.abs(d)<1e-7){if(q<a||q>c)return false;continue;}const t1=(a-q)/d,t2=(c-q)/d;lo=Math.max(lo,Math.min(t1,t2));hi=Math.min(hi,Math.max(t1,t2));if(lo>hi)return false;}return true;}
  return rayCabinBox(h,v,gearLeverWorldBottom(car,row,pose),.092,.085,1.65)!==undefined;}
 const dx=h.x-o.x,dz=h.z-o.z;
 const x=dx*a.right.x+dz*a.right.z,z=dx*a.forward.x+dz*a.forward.z;
 const vx=v.x*a.right.x+v.z*a.right.z,vz=v.x*a.forward.x+v.z*a.forward.z;
 let lo=0,hi=1.65;
 for(const [mn,mx,q,d] of [[-.15,.15,x,vx],[.20,.56,z,vz],[.57-(car.typeId===NS+"santana"?.065:0),1.05-(car.typeId===NS+"santana"?.065:0),h.y-o.y,v.y]]){
  if(Math.abs(d)<1e-7){if(q<mn||q>mx)return false;continue;}
  lo=Math.max(lo,Math.min((mn-q)/d,(mx-q)/d));hi=Math.min(hi,Math.max((mn-q)/d,(mx-q)/d));
  if(lo>hi)return false;
 }
 return true;
}
function interactionPose(car,s){
 const origin=car.location,rotation=car.getRotation(), t=rotation.y*Math.PI/180;
 const a={forward:{x:-Math.sin(t),z:Math.cos(t)},right:{x:-Math.cos(t),z:-Math.sin(t)}};
 const flipping=!!(s.rollover||s.overturned),pivot=flipping?.95:(profileFor(car).bodyPivot??6.12/16), rad=Math.PI/180;
 const degrees=s.rollover?rolloverAngle(s.rollover,system.currentTick):s.overturned??s.body_roll??0;
 const pitch=flipping?0:((s.body_pitch??0)-(s.brake_dive??0))*rad;
 const roll=degrees*rad;
 const lift=flipping?rolloverLift(degrees)+(s.rollover?rolloverShake(s.rollover,system.currentTick).heave:0):s.body_heave??0;
 return {origin,rotation,a,pivot,lift,rollCos:Math.cos(roll),rollSin:Math.sin(roll),pitchCos:Math.cos(pitch),pitchSin:Math.sin(pitch)};
}
function chassisPoint(car,s,pos,pose=interactionPose(car,s)){
 const [left,up,forward]=pos,{origin,a,pivot,lift,rollCos,rollSin,pitchCos,pitchSin}=pose;
 const right=-left,y0=up-pivot;
 const afterX=right*rollCos+y0*rollSin;
 const afterY=y0*rollCos-right*rollSin;
 const afterZ=forward*pitchCos-afterY*pitchSin;
 const h=pivot+lift+afterY*pitchCos+forward*pitchSin;
 return {x:origin.x+afterX*a.right.x+afterZ*a.forward.x,y:origin.y+h,
         z:origin.z+afterX*a.right.z+afterZ*a.forward.z};
}
// The native camera follows the occupied rideable's real position,
// not a separate scripted camera. Static rideable positions are read-only
// in Script API, so the same seat entity changes its component group.
const SEAT_ARTICULATION={"xiyi_santana:seat_front_l":{"anchor":[0.514,0.554,0.185],"base":[0,-0.29,-0.09375],"limit":16},"xiyi_santana:seat_front_r":{"anchor":[-0.514,0.554,0.185],"base":[0,-0.29,-0.09375],"limit":16},"xiyi_santana:seat_rear_l":{"anchor":[0.493,0.591,-1.05],"base":[0,-0.335,-0.09375],"limit":20},"xiyi_santana:seat_rear_r":{"anchor":[-0.493,0.591,-1.05],"base":[0,-0.335,-0.09375],"limit":20}};
const seatPosePending=new Map(),seatPoseDisabled=new Set(),seatRestoreHold=new Map();
function hasPendingSeatPose(car){for(const p of seatPosePending.values())if(p.owner===car.id)return true;return false;}
function seatPoseTarget(car,s,def,pose=interactionPose(car,s)){
 const base=def.base,nominal=[def.anchor[0]+base[0],def.anchor[1]+base[1],def.anchor[2]+base[2]];
 const at=chassisPoint(car,s,nominal,pose),o=pose.origin,a=pose.a;
 const f=(at.x-o.x)*a.forward.x+(at.z-o.z)*a.forward.z;
 // Same transformed hip position as the visible chassis. The ordinary
 // player stays upright; no forced head rotation or custom camera.
 return {dy:clamp(at.y-o.y-nominal[1],-def.limit/16,def.limit/16),dz:clamp(f-nominal[2],-.125,.125)};
}
function reconcileSeatPose(car,s){
 if(!hasPendingSeatPose(car)||isWreck(s))return;
 const now=system.currentTick;
 for(const seat of vehicleParts(car)){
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
function articulateSeats(car,s,parts){
 if(system.currentTick%2!==0)return;
 const native=nativeSeats.enabled(car);let pose;
 for(const seat of parts??vehicleParts(car)){
  const rawDef=SEAT_ARTICULATION[seat.typeId],def=rawDef?{...rawDef,anchor:seatAnchor(car,seat.typeId,rawDef.anchor)}:undefined;
  if(!def||seatPoseDisabled.has(seat.id)||seatPosePending.has(seat.id)||(seatRestoreHold.get(seat.id)??0)>system.currentTick)continue;
  seatRestoreHold.delete(seat.id);
  try{
   const rc=seat.getComponent(RIDE);
   // On native four-seat cars the support entities are not the actual rider mounts. Preserve old live proxy occupants, but never articulate an empty support.
   const legacyRider=native?rc?.getRiders().find(p=>p.typeId==="minecraft:player"):undefined;
   if(native&&!legacyRider)continue;
   const current=rc?.getSeats()[0]?.position;
   if(!current)continue;
   const target=seatPoseTarget(car,s,def,pose??=interactionPose(car,s)),cy=current.y-def.base[1],cz=current.z-def.base[2];
   const iy=Math.abs(target.dy-cy)<.042?Math.round(cy*16):Math.round(target.dy*16);
   const iz=Math.abs(target.dz-cz)<.084?Math.round(cz*8):Math.round(target.dz*8);
   const y=clamp(iy,-def.limit,def.limit),zz=clamp(iz,-1,1);
   if(Math.abs(y/16-cy)<.005&&Math.abs(zz/8-cz)<.005)continue;
   const rider=native?legacyRider:rc.getRiders().find(p=>p.typeId==="minecraft:player");
   if(rider)seatPosePending.set(seat.id,{owner:car.id,player:rider,tick:system.currentTick,at:{...rider.location}});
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
// The source BB arm rests are X=±14.93, Y=13.16, Z=-7.975/12.025.
// Model coordinates are 1/16 block; the animation uses the same door pivot.
function innerDoorPoint(car,s,door,longitudinal=0,pose){
 const side=door.endsWith("_l")?1:-1, rear=door.includes("_rear_");
 const slot=["door_front_l","door_front_r","door_rear_l","door_rear_r"].indexOf(door),a0=profileFor(car).innerDoorPoints?.[slot]??[side*14.93/16,13.16/16,(rear?12.025:-6.475)/16], [cx,cy,z0]=a0,cz=z0+longitudinal; // front grip rearward 1.50 model units
 const def=followerDef(car,NS+"follow_latch_"+door)?.handle;
 if(!def)return chassisPoint(car,s,[cx,cy,-cz],pose);
 const f=s.handlePose?.[door]??Number(!!car.getProperty(NS+door));
 const [px,,pz]=def.pivot,a=def.angle*f*Math.PI/180;
 const x=cx-px,z=cz-pz;
 return chassisPoint(car,s,[px+x*Math.cos(a)+z*Math.sin(a),cy,-(pz-x*Math.sin(a)+z*Math.cos(a))],pose);
}
function looksAtInnerDoor(p,car,s,door){
 if(!nativeSeats.enabled(car)||!door||door==="trunk")return false;
 const h=p.getHeadLocation(),v=p.getViewDirection(),pose=interactionPose(car,s);
 // Sample along the visible inner pull/armrest, not the whole door.
 for(const offset of car.typeId===NS+"santana"?[-.19,-.095,0,.095,.19]:[-.10,0,.10]){
  const q=innerDoorPoint(car,s,door,offset,pose),dx=q.x-h.x,dy=q.y-h.y,dz=q.z-h.z;
  const t=dx*v.x+dy*v.y+dz*v.z;
  if(t>=.08&&t<=2.1&&Math.hypot(dx-v.x*t,dy-v.y*t,dz-v.z*t)<=.095)return true;
 }
 return false;
}
function proxyLocationLoaded(dim,at){
 // isChunkLoaded is in the current stable Script API. Keep compatibility
 // with older extension servers and allow unexpected errors to be logged.
 return typeof dim.isChunkLoaded!=="function"||dim.isChunkLoaded(at);
}
function parkedProxyRefresh(car,s,now=system.currentTick){
 if(now%2!==0)return false;
 // Current moving/occupied behavior remains 10 Hz, including tilt, rollover,
 // boarding, door animation, and collisions. No distance/player polling.
 if(!quietParked(car,s)){s.proxySnapshot=undefined;s.proxyRefreshAt=undefined;return true;}
 const o=car.location,r=car.getRotation(),doorKeys=Object.values(SEAT_IDS);
 const doors=doorKeys.map(k=>car.getProperty(NS+k)===true);
 const open=doors.some(Boolean);
 const animating=doorKeys.some((k,i)=>Math.abs((s.handlePose?.[k]??Number(doors[i]))-Number(doors[i]))>.001);
 const sig=[o.x,o.y,o.z,r.y,s.body_pitch??0,s.body_roll??0,s.brake_dive??0,s.body_heave??0,+lockedCar(car),+isWreck(s),...doors.map(Number)];
 const prev=s.proxySnapshot, changed=!prev||sig.some((v,i)=>Math.abs(v-prev[i])>(i<3?.001:i<8?.015:0));
 const invalid=Object.values(s.followers??{}).some(p=>typeof p==="object"&&!p?.isValid);
 if(open||animating||changed||invalid||hasPendingSeatPose(car)||s.proxyRefreshAt===undefined||now>=s.proxyRefreshAt){
  s.proxySnapshot=sig;s.proxyRefreshAt=now+10;return true;
 }
 return false;
}
function syncGliCabinControl(car,s,target,type,force=false){
 if(!profileFor(car).headSize||!(type===HAZARD||type===IGNITION||type===HEADLIGHT)||!target?.isValid)return;
 const ids=(s.gliPreciseCabinIds??=new Set());
 if(!force&&ids.has(target.id))return;
 try{target.triggerEvent(NS+(car.typeId===NS+"santana"?"santana_precise_control":"gli_precise_control"));ids.add(target.id);}catch(err){if(!s.gliCabinShapeWarn){s.gliCabinShapeWarn=true;console.warn("[GLI cabin target] "+err);}}
}
function gliCabinPoint(car,type){
 const profile=profileFor(car);
 if(type===HEADLIGHT)return profile.headPoint;
 if(type===IGNITION)return profile.ignition;
 const p=profile.hazard,shift=car.getProperty(NS+"hazard_on")?profile.hazardPress:undefined;
 return shift?p.map((v,i)=>v+shift[i]):p;
}
function gliCabinBottom(car,s,type,pose){
 const point=gliCabinPoint(car,type);
 if(type!==HAZARD&&type!==IGNITION&&type!==HEADLIGHT)return chassisPoint(car,s,point,pose);
 const profile=profileFor(car),half=(type===IGNITION?profile.hornSize:type===HEADLIGHT?profile.headSize:profile.hazardSize).height/2;
 const center=chassisPoint(car,s,[point[0],point[1]+half,point[2]],pose);
 return {...center,y:center.y-half};
}
function gliHeadlightAim(p,car,s){
 const h=p.getHeadLocation(),d=p.getViewDirection(),faces=profileFor(car).headFaces,pose=interactionPose(car,s);
 let nearest;const dot=(a,b)=>a.x*b.x+a.y*b.y+a.z*b.z,sub=(a,b)=>({x:a.x-b.x,y:a.y-b.y,z:a.z-b.z});
 for(const face of faces){
  const [x,y,z]=face.point,o=chassisPoint(car,s,face.point,pose),a=sub(chassisPoint(car,s,[x+1,y,z],pose),o),b=sub(chassisPoint(car,s,[x,y+1,z],pose),o),n=sub(chassisPoint(car,s,[x,y,z+1],pose),o);
  const den=dot(d,n);if(Math.abs(den)<1e-7)continue;const dist=dot(sub(o,h),n)/den;if(dist<0||dist>2.1)continue;
  const q=sub({x:h.x+d.x*dist,y:h.y+d.y*dist,z:h.z+d.z*dist},o);
  if(Math.abs(dot(q,a))>face.width/2+.003||Math.abs(dot(q,b))>face.height/2+.003)continue;
  if(nearest===undefined||dist<nearest)nearest=dist;
 }
 return nearest!==undefined;
}
function hazardFaceDistance(p,car,s){
 const h=p.getHeadLocation(),d=p.getViewDirection(),pr=profileFor(car),f=pr.hazardFace;
 if(!f)return undefined;
 const shift=car.getProperty(NS+"hazard_on")?pr.hazardPress:undefined;
 const [x,y,z]=shift?f.point.map((v,i)=>v+shift[i]):f.point,tilt=f.tilt*Math.PI/180;
 const pose=interactionPose(car,s),o=chassisPoint(car,s,[x,y,z],pose),dot=(a,b)=>a.x*b.x+a.y*b.y+a.z*b.z,sub=(a,b)=>({x:a.x-b.x,y:a.y-b.y,z:a.z-b.z});
 const yaw=(f.yaw||0)*Math.PI/180, c=Math.cos(yaw), sn=Math.sin(yaw), local=(a,b,c0)=>chassisPoint(car,s,[x+a*c-c0*sn,y+b,z+a*sn+c0*c],pose);
 const ax=sub(local(1,0,0),o),ay=sub(local(0,Math.cos(tilt),-Math.sin(tilt)),o),n=sub(local(0,Math.sin(tilt),Math.cos(tilt)),o);
 const den=dot(d,n);if(Math.abs(den)<1e-7)return undefined;
 const distance=dot(sub(o,h),n)/den;if(distance<0||distance>2.1)return undefined;
 const q=sub({x:h.x+d.x*distance,y:h.y+d.y*distance,z:h.z+d.z*distance},o);
 return Math.abs(dot(q,ax))<=f.width/2+.006&&Math.abs(dot(q,ay))<=f.height/2+.006?distance:undefined;
}
function looksAtGliCabinControl(p,car,s,type){
 if(type===HAZARD&&profileFor(car).hazardFace)return hazardFaceDistance(p,car,s)!==undefined;
 if(type===HEADLIGHT&&profileFor(car).headFaces)return gliHeadlightAim(p,car,s);
 const profile=profileFor(car),size=type===IGNITION?profile.hornSize:type===HEADLIGHT?profile.headSize:profile.hazardSize;
 if(!size)return false;
 const at=gliCabinBottom(car,s,type);
 return rayCabinBox(p.getHeadLocation(),p.getViewDirection(),at,size.width,size.height)!==undefined;
}
function followInteractionTargets(car,s,parts){
 const load=Math.max(Math.abs(s.body_pitch??0),Math.abs(s.body_roll??0),
   Math.abs(s.brake_dive??0),Math.abs(s.body_heave??0)*18);
 const follow=(s.followers??={active:false});
 follow.active=load>=(follow.active?.25:.55);
 const velocity=car.getVelocity(), stopped=Math.hypot(velocity.x,velocity.z)<=.03;
 const pose=interactionPose(car,s),dim=car.dimension,origin=pose.origin,rotation=pose.rotation;let lockState;
 const hiddenSeats=(s.hiddenSeatTargets??=new Set());
 for(const part of parts??vehicleParts(car)){
  if(part.typeId===STALK){if(s.oldStaticStalk!==part.id)try{part.triggerEvent(NS+"fallback_hide");s.oldStaticStalk=part.id;}catch{}continue;}
  if(part.typeId===SHIFTER&&nativeSeats.enabled(car)){
   if(!s.nativeShifterFollowersCleared){for(const old of dim.getEntities({type:NS+"follow_shifter",location:origin,maxDistance:8}))if(old.getDynamicProperty(NS+"owner")===car.id)old.remove();delete follow[SHIFTER];s.nativeShifterFollowersCleared=true;}
   continue;
  }
  const k=part.typeId,type=FOLLOW_BY_SOURCE[k],def=followerDef(car,type);
  if(!def)continue;
  if((k===HAZARD||k===HEADLIGHT)&&!follow[k]?.isValid)syncGliCabinControl(car,s,part,k);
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
       car.getProperty(NS+door)===true&&!(lockState??=lockedCar(car))&&
       !seatsOccupied(car,door).taken;
    if(!eligible){
     if(target?.isValid)target.remove();
     if(firstSeatTarget&&!target)for(const orphan of dim.getEntities({type,location:origin,maxDistance:8}))
      if(orphan.getDynamicProperty(NS+"owner")===car.id)orphan.remove();
     delete follow[k];
     continue;
    }
   }
   if(!door&&!def.handle&&!follow.active){
    if(target?.isValid)target.remove();
    if(target){delete follow[k];part.triggerEvent(NS+"fallback_show");syncDoorTarget(car,part);syncGliCabinControl(car,s,part,k,true);}
    continue;
   }
   let at=profileFor(car).headSize&&(k===HAZARD||k===HEADLIGHT)?gliCabinBottom(car,s,k,pose):chassisPoint(car,s,def.handle?handlePosition(s,car,def):def.point,pose);
   if(!target?.isValid){
    if(!proxyLocationLoaded(dim,at))continue;
    target=dim.getEntities({type,location:origin,maxDistance:8}).find(row=>row.getDynamicProperty(NS+"owner")===car.id);
    if(!target){
     target=dim.spawnEntity(type,at);
     target.setDynamicProperty(NS+"owner",car.id);
    }
    target.setRotation(rotation);
    syncDoorTarget(car,target);
    if(!s.nativeInteriorLatch?.has(part.id)){
      if(def.handle)part.triggerEvent(NS+"latch_closed");
      part.triggerEvent(NS+"fallback_hide");
     }
    follow[k]=target;
   }
   syncGliCabinControl(car,s,target,k);
   if(k===HAZARD||k===HEADLIGHT||def.handle)at=calibratedMount(car,s,target,at,def.handle?.4:cabinMountHeight(car,k),false,k);
   hideProxyShadow(target);
   const last=target.location;
   if((Math.hypot(at.x-last.x,at.y-last.y,at.z-last.z)>((k===HAZARD||k===HEADLIGHT)&&car.typeId==="xiyi_jetta:gli_2025"?.002:.009)||Math.abs(angle(target.getRotation().y-rotation.y))>.3)&&proxyLocationLoaded(dim,at))
    target.teleport(at,{dimension:dim,rotation:rotation,checkForBlocks:false});
  }catch(err){
   if(!s.followerWarn){s.followerWarn=true;console.warn("[Santana follow pivot] "+err);}
  }
 }
 // No additional native seats: this tiny target follows the steering hub
 // independently, including suspension roll and pitch. The empty car
 // never exposes a steering target that could intercept boarding.
 try{
  if(!s.oldStalkRemoved){
   for(const old of dim.getEntities({type:NS+"follow_beam_stalk",location:origin,maxDistance:8}))try{
    if(old.getDynamicProperty(NS+"owner")===car.id)old.remove();
   }catch{}
   delete follow[STALK];s.oldStalkRemoved=true;
  }
  for(const [source,type] of [[IGNITION,NS+"follow_ignition_switch"],[IGNITION_LOCK,NS+"follow_ignition_lock"],
   [TURN_UPPER,NS+"follow_turn_stalk_upper"],[TURN_LOWER,NS+"follow_turn_stalk_lower"],[WIPER_STALK,NS+"follow_wiper_stalk"]]){
   let target=follow[source];
   if(!s.driver){
    if(target?.isValid)target.remove();
    if(target){s.wheelTargetBins?.delete(target.id);delete follow[source];}
   }else{
    const def=followerDef(car,type),wheel=wheelControlRow(car,source);let at=wheel||stalkAction(source)!==undefined?stalkWorldBottom(car,s,def.point,source,0,pose):profileFor(car).hornSize&&source===IGNITION?gliCabinBottom(car,s,source,pose):chassisPoint(car,s,def.point,pose);
    if(!target?.isValid){
     if(!proxyLocationLoaded(dim,at))continue;
     target=dim.getEntities({type,location:origin,maxDistance:8}).find(row=>row.getDynamicProperty(NS+"owner")===car.id);
     if(!target){target=dim.spawnEntity(type,at);target.setDynamicProperty(NS+"owner",car.id);}
     follow[source]=target;
    }
    if(wheel)syncWheelTargetShape(car,s,target,source);
    syncGliCabinControl(car,s,target,source);
    at=calibratedMount(car,s,target,at,cabinMountHeight(car,source),!!wheel&&!wheel.fixed,source);
    hideProxyShadow(target);
    const last=target.location;
    if((Math.hypot(at.x-last.x,at.y-last.y,at.z-last.z)>.006||Math.abs(angle(target.getRotation().y-rotation.y))>.3)&&proxyLocationLoaded(dim,at))
     target.teleport(at,{dimension:dim,rotation:rotation,checkForBlocks:false});
   }
  }
 }catch(err){if(!s.ignitionTargetWarn){s.ignitionTargetWarn=true;console.warn("[Santana ignition target] "+err);}}
}
// Per-vehicle state lives on each existing hit target. The native
// minecraft:interact filters then evaluate the actual interacting player's
// crouch and main hand locally, rather than opening a polling form.
const PAINT_PROMPT=NS+"prompt_paint", RIGHT_PROMPT=NS+"prompt_right";
function syncExteriorPrompts(car,s,parts){
 const v=car.getVelocity(),stopped=Math.hypot(v.x,v.z)<=.03;
 const painting=stopped&&!s.overturned&&!s.rollover&&!lockedCar(car);
 const righting=!!s.overturned&&!s.rollover&&stopped;
 const mask=(painting?1:0)|(righting?2:0), known=s.exteriorPrompts??=new Map(),seen=new Set();
 const targets=[car,...(parts??vehicleParts(car)),...Object.values(s.followers??{})];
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
function stalkAction(type){
 return type===TURN_UPPER?-1:type===TURN_LOWER?1:type===WIPER_STALK?"wiper":undefined;
}
function steeringWheelAngle(car,s){
 const now=system.currentTick,go=clamp(Number(s.steer??car.getProperty(NS+"steer"))||0,-1,1)*(profileFor(car).wheelMaxAngle??112)*(profileFor(car).wheelInputSign??1),old=s.wheelTargetAngle;
 if(old?.tick===now)return old.value;
 const value=profileFor(car).wheelPlaques?go:old?old.value+(go-old.value)*(1-Math.pow(.4,Math.max(1,now-old.tick))):go;
 s.wheelTargetAngle={tick:now,value};return value;
}
function wheelControlRow(car,type){if(type===STALK)return undefined;return profileFor(car).wheelControls?.[type]??(car.typeId===NS+"santana"?WHEEL_CONTROLS[type]:undefined);}
function wheelWorldPoint(car,s,point,type,pose){
 if(type&&wheelControlRow(car,type)?.fixed)return chassisPoint(car,s,point,pose);
 const [x0,y0,z0]=point,[px,py,pz]=profileFor(car).wheelPivot??[8.2/16,17.24/16,8.51/16],t=steeringWheelAngle(car,s)*Math.PI/180,tilt=(profileFor(car).wheelTilt??24)*Math.PI/180;
 const dx=x0-px,dy=y0-py,dz=z0-pz,x=dx*Math.cos(t)-dy*Math.sin(t),y=dx*Math.sin(t)+dy*Math.cos(t);
 return chassisPoint(car,s,[px+x,py+y*Math.cos(tilt)+dz*Math.sin(tilt),pz+dz*Math.cos(tilt)-y*Math.sin(tilt)],pose);
}
function wheelControlBottom(car,s,type,offset=0,pose){
 const row=wheelControlRow(car,type),h=row.height,[x,y,z]=row.point;
 const t=(row.localTilt??0)*Math.PI/180;const at=wheelWorldPoint(car,s,[x+offset*Math.cos(t),y+h/2+offset*Math.sin(t),z],type,pose);return {...at,y:at.y-h/2};
}
function wheelRayDistance(car,s,type,head,dir){
 const row=wheelControlRow(car,type),pose=interactionPose(car,s);if(!row)return undefined;const c=[row.point[0],row.point[1]+row.height/2,row.point[2]],o=wheelWorldPoint(car,s,c,type,pose);
 const rel={x:head.x-o.x,y:head.y-o.y,z:head.z-o.z},ext=[Math.max(...row.offsets.map(Math.abs))+row.width/2,row.height/2,row.width/2];
 let lo=0,hi=2.1;
 for(let i=0;i<3;i++){
  const q=[...c],t=(row.localTilt??0)*Math.PI/180;if(i===0){q[0]+=Math.cos(t);q[1]+=Math.sin(t);}else if(i===1){q[0]-=Math.sin(t);q[1]+=Math.cos(t);}else q[2]++;const p=wheelWorldPoint(car,s,q,type,pose),axis={x:p.x-o.x,y:p.y-o.y,z:p.z-o.z};
  const u=rel.x*axis.x+rel.y*axis.y+rel.z*axis.z,v=dir.x*axis.x+dir.y*axis.y+dir.z*axis.z,e=ext[i];
  if(Math.abs(v)<1e-7){if(Math.abs(u)>e)return undefined;continue;}
  const a=(-e-u)/v,b=(e-u)/v;lo=Math.max(lo,Math.min(a,b));hi=Math.min(hi,Math.max(a,b));if(lo>hi)return undefined;
 }
 return lo;
}
function syncWheelTargetShape(car,s,entity,type){
 const angle=wheelControlRow(car,type)?.fixed?0:steeringWheelAngle(car,s),bin=((Math.round(angle/15)%24)+24)%24,ids=(s.wheelTargetBins??=new Map());
 if(ids.get(entity.id)===bin)return;
 try{entity.triggerEvent(NS+(car.typeId==="xiyi_jetta:gli_2025"?"gli_wheel_target_":"wheel_target_")+bin);ids.set(entity.id,bin);}catch(err){if(!s.wheelTargetWarn){s.wheelTargetWarn=true;console.warn("[Santana wheel hitbox] "+err);}}
}
function stalkWorldBottom(car,state,point,type,offset=0,pose){
 if(wheelControlRow(car,type))return wheelControlBottom(car,state,type,offset,pose);
 const height=STALK_HITBOX[type]?.height??.08;
 const at=chassisPoint(car,state,[point[0]+offset,point[1]+height/2,point[2]],pose);
 return {...at,y:at.y-height/2};
}
function stalkDetents(s){
 const t=system.currentTick,turn=-(s.electricalTurn??0),wiper=wiperSweepState(s,t).moving?1:0,old=s.stalkDetents;
 if(old?.tick===t)return old;
 const alpha=old?1-Math.pow(.25,Math.max(1,t-old.tick)):1;
 return s.stalkDetents={tick:t,turn:(old?.turn??turn)+(turn-(old?.turn??turn))*alpha,wiper:(old?.wiper??wiper)+(wiper-(old?.wiper??wiper))*alpha};
}
function rayCabinBox(head,dir,b,width,height,max=2.1){
 const half=width/2;let lo=0,hi=max;
 for(const [mn,mx,q,d] of [[b.x-half,b.x+half,head.x,dir.x],[b.y,b.y+height,head.y,dir.y],[b.z-half,b.z+half,head.z,dir.z]]){
  if(Math.abs(d)<1e-7){if(q<mn||q>mx)return undefined;continue;}
  const a=(mn-q)/d,c=(mx-q)/d;lo=Math.max(lo,Math.min(a,c));hi=Math.min(hi,Math.max(a,c));if(lo>hi)return undefined;
 }return lo;
}
function syncMovingStalkTargets(car,s){
 if(!s.driver||!wheelControlRow(car,TURN_UPPER))return;
 // Even ticks already run the normal follower update; odd ticks only move
 // existing small cockpit hit targets, not all 19 exterior/seat proxies.
 if(!profileFor(car).wheelPlaques&&system.currentTick%2===0)return;
 const pose=interactionPose(car,s),dim=car.dimension,rotation=pose.rotation;
 for(const type of [TURN_UPPER,TURN_LOWER,WIPER_STALK,IGNITION_LOCK]){const target=s.followers?.[type],def=followerDef(car,FOLLOW_BY_SOURCE[type]);if(!target?.isValid||!def)continue;
  let at=stalkWorldBottom(car,s,def.point,type,0,pose);const old=target.location;syncWheelTargetShape(car,s,target,type);at=calibratedMount(car,s,target,at,cabinMountHeight(car,type),!wheelControlRow(car,type)?.fixed,type);if(Math.hypot(at.x-old.x,at.y-old.y,at.z-old.z)>.003&&proxyLocationLoaded(dim,at))try{target.teleport(at,{dimension:dim,rotation,checkForBlocks:false});}catch{}
 }
}
function syncGliGearLever(car,s){
 if(!profileFor(car).gearHitSize||!s.driver)return;
 const p=s.nativeParts?.get(SHIFTER);if(!p?.isValid)return;
 const pose=interactionPose(car,s),dim=car.dimension,rotation=pose.rotation;
 const at=calibratedMount(car,s,p,gearLeverWorldBottom(car,s,pose),cabinMountHeight(car,SHIFTER),false,SHIFTER),o=p.location;
 if(Math.hypot(at.x-o.x,at.y-o.y,at.z-o.z)>.002&&proxyLocationLoaded(dim,at))try{p.teleport(at,{dimension:dim,rotation,checkForBlocks:false});}catch{}
}
function debugGliWheelTargets(car,s){
 if(!s.driver||system.currentTick%10!==0)return;
 try{const driver=world.getEntity(s.driver);if(!driver?.hasTag("xiyi_gli_control_debug")&&!driver?.hasTag("xiyi_cabin_control_debug"))return;
 const rows=[],pr=profileFor(car),parts=s.nativeParts;
 for(const type of [TURN_UPPER,TURN_LOWER,WIPER_STALK,STALK,IGNITION_LOCK,IGNITION,HAZARD,HEADLIGHT,SHIFTER]){
  const wheel=wheelControlRow(car,type),height=cabinMountHeight(car,type),target=s.followers?.[type]??parts?.get(type);
  if(!target?.isValid||!height)continue;
  const bottom=wheel?wheelControlBottom(car,s,type):type===SHIFTER?gearLeverWorldBottom(car,s):gliCabinBottom(car,s,type),desired={...bottom,y:bottom.y+height/2};
  const measured=mountCenterY(target,height),offset=s.mountHeightCache?.get(target),actual={...target.location,y:measured?.y??target.location.y+height/2-(offset?.dy??0)};
  car.dimension.spawnParticle("minecraft:basic_flame_particle",desired);car.dimension.spawnParticle("minecraft:basic_smoke_particle",actual);
  const h=driver.getHeadLocation(),v={x:desired.x-h.x,y:desired.y-h.y,z:desired.z-h.z},l=Math.hypot(v.x,v.y,v.z),d={x:v.x/l,y:v.y/l,z:v.z/l};
  let nativeHit=false;try{nativeHit=car.dimension.getEntitiesFromRay(h,d,{maxDistance:3,ignoreBlockCollision:true}).some(x=>x.entity?.id===target.id);}catch{}
  rows.push([type.split(":")[1],Number((actual.y-desired.y).toFixed(4)),offset?.source??measured?.source??"unavailable",nativeHit]);
 }
 for(const door of Object.values(DOOR_IDS).filter(x=>x!=="trunk")){
  const key=Object.keys(DOOR_IDS).find(k=>DOOR_IDS[k]===door),part=parts?.get(key);if(!part?.isValid||!s.nativeInteriorLatch?.has(part.id))continue;
  const at=innerDoorPoint(car,s,door);car.dimension.spawnParticle("minecraft:basic_flame_particle",at);const m=mountCenterY(part,.15);if(m)car.dimension.spawnParticle("minecraft:basic_smoke_particle",{...part.location,y:m.y});rows.push([door,m?Number((m.y-at.y).toFixed(4)):null,"inner_handle"]);
 }
 if(system.currentTick%40===0)console.warn("[Cabin target runtime] "+car.typeId+" "+JSON.stringify(rows));
 }catch{}
}
// Use the full textured plaque face (model-space width, height and local
// tilt). Native segment boxes only collect an event; the actual visible
// region decides which action runs, even when adjacent boxes overlap.
function gliPlaqueHit(p,car,state){
 const h=p.getHeadLocation(),d=p.getViewDirection(),plates=profileFor(car).wheelPlaques;
 let best;
 const dot=(a,b)=>a.x*b.x+a.y*b.y+a.z*b.z,sub=(a,b)=>({x:a.x-b.x,y:a.y-b.y,z:a.z-b.z});
 for(const [side,plate] of Object.entries(plates)){
  const [x,y,z]=plate.face,t=plate.tilt*Math.PI/180,o=wheelWorldPoint(car,state,plate.face);
  const a=sub(wheelWorldPoint(car,state,[x+Math.cos(t),y+Math.sin(t),z]),o);
  const b=sub(wheelWorldPoint(car,state,[x-Math.sin(t),y+Math.cos(t),z]),o);
  const n=sub(wheelWorldPoint(car,state,[x,y,z+1]),o),den=dot(d,n);
  if(Math.abs(den)<1e-6)continue;const distance=dot(sub(o,h),n)/den;
  if(distance<0||distance>2.1)continue;
  const q={x:h.x+d.x*distance,y:h.y+d.y*distance,z:h.z+d.z*distance},v=sub(q,o),u=dot(v,a),w=dot(v,b);
  const pad=.003;if(Math.abs(u)>plate.width/2+pad||Math.abs(w)>plate.height/2+pad)continue;
  // Two contiguous bands across the entire spoke: the centre line belongs
  // to the upper physical band; re-clicking that band cancels its direction.
  const type=side==="right"?WIPER_STALK:w>=-1e-7?TURN_LOWER:TURN_UPPER;
  if(!best||distance<best.distance)best={type,distance};
 }
 return best;
}
function preciseStalkTarget(p,car,state){
 if(profileFor(car).wheelPlaques)return gliPlaqueHit(p,car,state)?.type;
 const profile=profileFor(car),head=p.getHeadLocation(),dir=p.getViewDirection();
 let best;
 for(const [type,point] of [[TURN_UPPER,profile.turnUpper],[TURN_LOWER,profile.turnLower],[WIPER_STALK,profile.wiper]]){
  if(!point)continue;
  const wheel=wheelControlRow(car,type);
  if(wheel){const distance=wheelRayDistance(car,state,type,head,dir);if(distance!==undefined&&(!best||distance<best.distance))best={type,distance};continue;}
  const {width,height}=STALK_HITBOX[type];
  // Long narrow strip: sample all three cap segments through the actual
  // chassis and detent transform. The mock-free native hitbox uses the
  // same three adjacent pivots, rather than widening a square over the door.
  const offsets=wheel?.offsets??STALK_SEGMENTS[type]??[0];
  for(const dx of offsets){
   const b=stalkWorldBottom(car,state,point,type,dx);
   const distance=rayCabinBox(head,dir,b,width,height,2.1);
   if(distance!==undefined&&(!best||distance<best.distance))best={type,distance};
  }
 }
 return best?.type;
}
function santanaCabinAim(p,car,s){
 const h=p.getHeadLocation(),v=p.getViewDirection(),pr=profileFor(car),row=gliPlaqueHit(p,car,s);
 let best=row;
 const test=(type,dist)=>{if(dist!==undefined&&(!best||dist<best.distance))best={type,distance:dist};};
 test(IGNITION_LOCK,wheelRayDistance(car,s,IGNITION_LOCK,h,v));
 for(const [type,size] of [[IGNITION,pr.hornSize],[HAZARD,pr.hazardSize],[HEADLIGHT,pr.headSize]])
  test(type,type===HAZARD&&pr.hazardFace?hazardFaceDistance(p,car,s):rayCabinBox(h,v,gliCabinBottom(car,s,type),size.width,size.height));
 const b=santanaGearBounds(car,s),pad=.01;let lo=0,hi=1.65,ok=true;
 for(const k of ["x","y","z"]){const a=b.min[k]-pad,c=b.max[k]+pad,q=h[k],d=v[k];if(Math.abs(d)<1e-7){if(q<a||q>c){ok=false;break;}continue;}const t1=(a-q)/d,t2=(c-q)/d;lo=Math.max(lo,Math.min(t1,t2));hi=Math.min(hi,Math.max(t1,t2));if(lo>hi){ok=false;break;}}
 if(ok)test(SHIFTER,lo);
 return best?.type;
}
function physicalWheelControl(p,car,s,keyAtClick,emptyAtClick,now=system.currentTick){
 if(holdingMatchingKey(p,car)||(s.phase==="off"&&insertedIgnitionKey(car)?.holder===p.id)){toggleIgnition(p,car,s);return "ignition";}
 if(keyAtClick||heldKey(p)){actionHint(p,"ignition_key_required");return "key";}
 if(emptyAtClick&&emptyMainHand(p)&&now-(s.lastIgnitionClick??-999)>=8){honk(p,car,s);return "horn";}
 return "ignored";
}
function runSantanaCabinControl(type,p,car,s,keyAtClick,emptyAtClick){
 if(stalkAction(type)!==undefined){runStalkAction(type,p,car,s);return;}
 if(type===IGNITION_LOCK){toggleIgnition(p,car,s);return;}
 if(type===IGNITION){physicalWheelControl(p,car,s,keyAtClick,emptyAtClick);return;}
 if(type===HAZARD){toggleHazard(car,s,p);return;}
 if(type===HEADLIGHT){setHeadlightControl(car,s,"power",p);return;}
 if(type===SHIFTER){shiftDriver(p,car,s);return;}
}
function looksAtWheelKey(p,car,state){
 if(!wheelControlRow(car,IGNITION_LOCK))return false;
 return wheelRayDistance(car,state,IGNITION_LOCK,p.getHeadLocation(),p.getViewDirection())!==undefined;
}
function runStalkAction(type,p,car,state){
 const action=stalkAction(type);
 if(action==="wiper")toggleWiper(car,state,p);
 else if(action!==undefined)toggleTurn(car,state,action,p);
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
function playCabinOneShot(car,clip,volume,cabinPlayer,sourceOverride){
 const at=car.location,a=aim(car),[x,y,z]=profileFor(car).hazard;
 const source=sourceOverride??{x:at.x+x*a.right.x+z*a.forward.x,y:at.y+y+.06,z:at.z+x*a.right.z+z*a.forward.z};
 const voices=[];
 for(const p of world.getAllPlayers()){
  try{
   if(p.dimension.id!==car.dimension.id)continue;
   const listener=p.getHeadLocation();
   const driver=p.id===cabinPlayer;
   if(!driver&&Math.hypot(listener.x-source.x,listener.y-source.y,listener.z-source.z)>CABIN_SOUND_RANGE)continue;
   // The driver hears the complete one-shot locally even while orbiting the
   // camera. Other players still hear the positional sound only in range.
   const handle=p.playSound(clip,{location:source,volume,pitch:1});
   if(handle)voices.push(handle);
  }catch{}
 }
 return voices;
}
function engineOccupants(car){return new Map(seatOccupants(car).map(({p})=>[p.id,p]));}
function playGearShift(car,s,driver){playCabinMechanical(car,s,driver,"gear_shift",profileFor(car).shifter,.85);}
function playHandbrakePull(car,s,driver){playCabinMechanical(car,s,driver,"handbrake_pull",[0,.58,-.24],.78);}
function playCabinMechanical(car,s,driver,clip,point,volume){
 const source=chassisPoint(car,s,point),occupants=engineOccupants(car),heard=new Set();
 const play=(p,inside)=>{if(heard.has(p.id)||p.dimension.id!==car.dimension.id)return;try{
  const loc=p.getHeadLocation(),dist=Math.hypot(loc.x-source.x,loc.y-source.y,loc.z-source.z);
  if(!inside&&dist>4)return;
  p.playSound(NS+clip+(inside?"_cabin":""),inside?{volume,pitch:1}:{volume:volume*.76*(1-dist/5),pitch:1,location:source});heard.add(p.id);
 }catch{}};
 for(const p of occupants.values())play(p,true);
 if(driver)play(driver,true);
 for(const p of world.getAllPlayers())play(p,currentlyInEngineCabin(p,car));
}
function currentlyInEngineCabin(p,car){
 try{return playerSeat(p).car?.id===car.id;}catch{return false;}
}
function playEngineTransition(car,s,clip,driverId){
 const voices=[],at=chassisPoint(car,s,[0,.70,profileFor(car).front*.58]);
 const occupants=engineOccupants(car),heard=new Set();
 const gliStart=clip===START_ENGINE_SOUND&&car.typeId==="xiyi_jetta:gli_2025";
 const gliStop=clip===STOP_ENGINE_SOUND&&car.typeId==="xiyi_jetta:gli_2025";
 const local=clip===START_ENGINE_SOUND?NS+(gliStart?"gli_engine_start_cabin":"engine_start_cabin"):clip===CRANK?CRANK:NS+(gliStop?"gli_engine_stop_cabin":"engine_stop_cabin");
 const outside=gliStart?NS+"gli_engine_start":gliStop?NS+"gli_engine_stop":clip===CRANK?NS+"ignition_buzz_exterior":clip;
 const level=clip===CRANK?.71:.88;
 // A personal 2D clip mirrors the proven idle route. Never rely solely
 // on a cached camera/seat record or the listener's world-space distance.
 function send(p,inside){
  if(heard.has(p.id))return;
  try{
   if(p.dimension.id!==car.dimension.id)return;
   const gain=inside?1:engineGain(p,car,at);
   if(gain<=0)return;
   const options={volume:level*gain,pitch:1};
   if(!inside)options.location=at;
   const voice=p.playSound(inside?local:outside,options);
   heard.add(p.id);if(voice)voices.push(voice);
  }catch(err){
   if(!s.engineTransitionWarned){console.warn("[Santana engine transition] "+err);s.engineTransitionWarned=true;}
   // Retry the same cue through the positional source only if the local
   // API throws; never play both routes for a successful listener.
   if(inside)try{
    const voice=p.playSound(outside,{volume:level,pitch:1,location:p.location});
    heard.add(p.id);if(voice)voices.push(voice);
   }catch{}
  }
 }
 for(const p of occupants.values())send(p,true);
 try{for(const p of world.getAllPlayers()){
  const active=currentlyInEngineCabin(p,car);
  send(p,occupants.has(p.id)||active||(p.id===driverId&&riddenEntity(p)?.id===car.id));
 }}catch(err){
  if(!s.engineTransitionWarned){console.warn("[Santana engine listeners] "+err);s.engineTransitionWarned=true;}
 }
 return voices;
}
function deliverEngineStart(car,s,now){
 if(s.phase==="off"||s.engineStartSoundAt===undefined||now<s.engineStartSoundAt)return false;
 // Claim before playback so the scheduled and per-tick paths cannot duplicate.
 s.engineStartSoundAt=undefined;
 try{(s.ignitionVoices??=[]).push(...playEngineTransition(car,s,START_ENGINE_SOUND,s.driver));return true;}
 catch(err){if(!s.engineTransitionWarned){console.warn("[Santana engine start] "+err);s.engineTransitionWarned=true;}return false;}
}
function finishEngineAudio(car,s){
 // A cancelled crank is not a shutdown. Do not emit a tail for an unlit engine.
 if(!engineLoopReady(s,system.currentTick))return;
 const gli=car.typeId==="xiyi_jetta:gli_2025";
 if(gli&&s.engineStopSoundAt!==undefined)return;
 s.engineStopSoundAt=system.currentTick;
 // The GLI shutdown recording includes naturally decaying engine RPM. Stop
 // any fallback voice that cannot fade; fade-capable handles retain the
 // brief three-tick crossfade rather than playing two engines at full level.
 if(gli){
  const row=sound.get(car.id);
  for(const v of row?.listeners?.values()??[])if(v.fallback&&typeof v.handle?.setVolume!=="function"&&typeof v.handle?.stop==="function"){
   try{v.handle.stop();v.handle=undefined;}catch{}
  }
 }
 s.engineStopVoices=playEngineTransition(car,s,STOP_ENGINE_SOUND);
}
const ENGINE_START_CUE_TICKS=18;
function startIgnition(car,s,driverId){
 for(const voice of s.engineStopVoices??[])try{voice.stop?.();}catch{}
 s.engineStopVoices=undefined;s.engineStopSoundAt=undefined;
 // Send once to every actual occupant and nearby exterior listener.
 s.ignitionVoices=playEngineTransition(car,s,CRANK,driverId);
 s.engineStartSoundAt=s.startedAt+ENGINE_START_CUE_TICKS;
 const due=s.engineStartSoundAt;
 system.runTimeout(()=>{if(car.isValid&&s.engineStartSoundAt===due)deliverEngineStart(car,s,system.currentTick);},ENGINE_START_CUE_TICKS);
}
function abortIgnition(s){
 s.engineStartSoundAt=undefined;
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
function returnInsertedKey(car,p,s){
 const rec=insertedIgnitionKey(car);
 if(!rec||!p?.isValid||p.id!==rec.holder||!keyIssued(car)||rec.key!==car.getDynamicProperty(VEHICLE_KEY))return false;
 try{
  const health=p.getComponent("minecraft:health");
  if(health&&health.currentValue<=0)return false;
  const inv=p.getComponent("minecraft:inventory")?.container;
  if(!inv)return false;
  // A persisted escrow can survive an inventory write after script/world reload.
  // Identify the same bearer token first; never create an extra matching key.
  let firstFree=-1,originalFree=false;
  for(let i=0;i<inv.size;i++){
   const item=inv.getItem(i);
   if(isCarKey(item)&&item.getDynamicProperty(KEY_BINDING)===rec.key){
    const changed=modernizeCarKey(item,car);if(changed!==item)inv.setItem(i,changed);
    car.setDynamicProperty(IGNITION_ESCROW,undefined);
    actionHint(p,"ignition_key_returned");return true;
   }
   if(!item){if(firstFree<0)firstFree=i;if(i===rec.slot)originalFree=true;}
  }
  const destination=originalFree?rec.slot:firstFree;
  // No item dropping on a full inventory. Keeping the persistent escrow is
  // safer than spawning a key where another player could take it or it despawns.
  if(destination<0){
   if(system.currentTick-(s.keyReturnFullHintAt??-999)>=100){
    s.keyReturnFullHintAt=system.currentTick;actionHint(p,"ignition_key_return_full");
   }
   return false;
  }
  const stack=bindKeyStack(new ItemStack(keyItemFor(car),1),car);
  for(const [key,value] of Object.entries(rec.props??{}))if(key!==KEY_BINDING&&value!==undefined)try{stack.setDynamicProperty(key,value);}catch{}
  if(typeof rec.nameTag==="string")stack.nameTag=rec.nameTag;
  if(Array.isArray(rec.lore))try{stack.setLore(rec.lore);}catch{}
  // Synchronous inventory write first, then clear escrow. If the write fails,
  // the original key remains persisted; if the clear fails after the write,
  // an inventory scan on the next attempt acknowledges the same token.
  inv.setItem(destination,stack);
  car.setDynamicProperty(IGNITION_ESCROW,undefined);
  actionHint(p,"ignition_key_returned");return true;
 }catch(err){console.warn("[Santana ignition return] "+err);return false;}
}
function saveIgnitionState(car,state){
 car.setDynamicProperty(IGNITION_STATE,state);
}
function requestWreckKeyReturn(car,s,attempt=true){
 const rec=insertedIgnitionKey(car);
 if(!rec||!keyIssued(car)||rec.key!==car.getDynamicProperty(VEHICLE_KEY)){
  if(car.getDynamicProperty(IGNITION_STATE)==="on")saveIgnitionState(car,"off");
  return false;
 }
 if(car.getDynamicProperty(IGNITION_STATE)!=="return")saveIgnitionState(car,"return");
 // Escrow and return intent live on the car, not the ephemeral driver state.
 // If the original bearer is offline the next loaded tick retries.
 return attempt&&s.phase==="off"?returnParkedIgnitionKey(car,s):false;
}
function returnParkedIgnitionKey(car,s){
 if(s.phase!=="off"||car.getDynamicProperty(IGNITION_STATE)!=="return")return false;
 const rec=insertedIgnitionKey(car);
 if(!rec){saveIgnitionState(car,"off");return false;}
 const p=world.getAllPlayers().find(p=>p.id===rec.holder);
 const returned=returnInsertedKey(car,p,s);
 if(returned)saveIgnitionState(car,"off");
 return returned;
}
function honk(p,car,s){
 if(isWreck(s)){actionHint(p,"durability_empty");return false;}
 const link=playerSeat(p);
 if(link.door!=="door_front_l"||link.car?.id!==car.id)return false;
 const t=system.currentTick;
 if(t-(s.lastHorn??-999)<10)return false;
 s.lastHorn=t;
 try{
  car.dimension.playSound(NS+"horn",chassisPoint(car,s,[0,.83,profileFor(car).front*.9]),{volume:.90,pitch:1});
  return true;
 }catch(err){
  try{car.dimension.playSound(NS+"horn",chassisPoint(car,s,[0,.83,2.65]),{volume:.90,pitch:1});return true;}catch{return false;}
 }
}
function toggleIgnition(p,car,s){
 const link=playerSeat(p);
 if(!car?.isValid||!p?.isValid||link.door!=="door_front_l"||link.car?.id!==car.id)return false;
 const now=system.currentTick,v=car.getVelocity();
 if(s.overturned){actionHint(p,"overturned_hint");return false;}
 if(Math.hypot(v.x,v.z)>.035||s.collisionSkid||s.collisionRebound||s.rollover){
  actionHint(p,"ignition_stationary");return false;
 }
 if(now-(s.lastIgnitionClick??-999)<8)return false;
 // Stop is possible without a key; starting is a bearer-key action.
 if(s.phase==="running"||s.phase==="starting"){
  s.lastIgnitionClick=now;
  beginGliShutdownLamps(car,s);abortIgnition(s);finishEngineAudio(car,s);saveFuel(car,s);s.phase="off";s.speedCommand=0;s.beamFlashUntil=undefined;
  car.triggerEvent(NS+"lock_drive");syncElectrical(car,s);
  saveIgnitionState(car,"return");
  const returned=returnParkedIgnitionKey(car,s);
  if(!returned)actionHint(p,"ignition_stopped");return true;
 }
 const inserted=insertedIgnitionKey(car);
 if(inserted){
  // Fuel exhaustion or rollover may leave an inserted key. Also recover an
  // old already-repaired wreck whose previous version persisted "off".
  // An explicit ignition action by the original bearer removes it, not starts.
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
 s.driver=p.id;s.coasting=false;s.phase="starting";s.startedAt=now;s.speedCommand=0;s.resumedEngineAudio=false;
 car.triggerEvent(NS+"lock_drive");syncElectrical(car,s);startIgnition(car,s,p.id);
 actionHint(p,"ignition_starting");return true;
}
const HAZARD_DIM=68/1024, HAZARD_PERIOD=14;
const HAZARD_LIT_FRAMES=Object.freeze([420,772,1024,1024,768,512,256,68,68,68,68,68,68,68]);
function hazardCycleFrame(ticks,gliLed=false){
 const phase=((Math.floor(ticks)%HAZARD_PERIOD)+HAZARD_PERIOD)%HAZARD_PERIOD;
 return gliLed?(phase===0?420:phase===1?772:phase<7?1024:0)/1024:HAZARD_LIT_FRAMES[phase]/1024;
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
 if(s.phase!=="running"){actionHint(p,s.phase==="starting"?"ignition_starting":"engine_required");return false;}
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
 // Momentary flash is retained in the mobile panel only; left steering stalk selects turn signals.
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
 s.lastLightControl=now;s.lightSwitch=next;s.beamFlashUntil=undefined;if(next===0)setGliShutdownDeadline(car,s,0);
 syncElectrical(car,s);saveDriverConfig(car,s,{light:next});
 actionHint(p,next===0?"all_lights_off_done":next===1?"cycle_low_active":
    next===2?"cycle_high_active":next===4?"cycle_low_fog_active":"cycle_high_fog_active");
}
function shiftDriver(p,car,s){
 const seat=playerSeat(p);
 if(!seat.seat||!stillDriver(p,car,seat.seat))return;
 const now=system.currentTick;
 if(!requireRunning(p,s))return;
 if(now-(s.lastShift??-999)<6)return;
 const v=car.getVelocity();
 let gas=0;
 try{gas=p.inputInfo.getMovementVector().y;}catch{}
 if(Math.hypot(v.x,v.z)>.025||gas>.04){
  gearHint(p,s.selector??1,true);return;
 }
 s.lastShift=now;
 s.selector=(s.selector??1)===1?-1:1;
 saveDriverConfig(car,s,{gear:s.selector});
 s.speedCommand=0;
 // A physical detent sound occurs exactly once, only on an accepted shift.
 try{playGearShift(car,s,p);}catch{}
 gearHint(p,s.selector);
}
const paintPalettes=Object.freeze({
 [NS+"santana"]:Object.freeze({title:"xiyi_santana.paint.vehicle_title",prefix:"xiyi_santana.paint.",styles:Object.freeze([3,0,2,4,5,6])}),
 "xiyi_jetta:gli_2025":Object.freeze({title:"xiyi_jetta.paint.vehicle_title",prefix:"xiyi_jetta.paint.",styles:Object.freeze([1,2,3,0,4,6])})
}), sprayPanels=new Map();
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
 const palette=paintPalettes[car.typeId];
 if(!palette||!sprayEligible(p,car)||!holdingSpray(p)||sprayPanels.has(p.id)||claimForms.has(p.id))return;
 // Bind the panel to the exact vehicle; DDUI callbacks are independent commands
 // instead of response indexes, so no other model's palette can be selected.
 const token={carId:car.id,carType:car.typeId};
 sprayPanels.set(p.id,token);
 const finish=()=>{if(sprayPanels.get(p.id)===token)sprayPanels.delete(p.id);};
 let form;
 const close=()=>{try{if(form?.isShowing())form.close();}catch{}};
 const apply=style=>{
  if(sprayPanels.get(p.id)!==token||token.applying)return;
  token.applying=true;
  try{
   if(car.id!==token.carId||car.typeId!==token.carType||!palette.styles.includes(style)||!sprayEligible(p,car)||!holdingSpray(p))return;
   // A same-colour confirmation is a no-op. Play only after a real set succeeded.
   if(paintIndex(car)===style)return;
   const state=cars.get(car.id)?.s;
   if(state){ensureHealth20(car,state);syncDamageVisual(car,state,style);}
   else {const packed=car.getProperty(NS+"paint_style");car.setProperty(NS+"paint_style",Number.isFinite(packed)?Math.floor(packed/7)*7+style:style);}
   // Entity property writes become readable next tick. Verify the applied colour
   // and emit exactly one short spatial effect for all players near the vehicle.
   system.runTimeout(()=>{try{
    if(!car.isValid||paintIndex(car)!==style)return;
    const at=car.location;car.dimension.playSound(NS+"paint_spray",{x:at.x,y:at.y+.8,z:at.z},{volume:.84,pitch:1});
   }catch{}},2);
  }catch(err){console.warn("[Vehicle paint] "+err);}
  finally{close();}
 };
 try{
  // Native DDUI uses its own data-driven screen, not server_form.json.
  form=new CustomForm(p,{translate:palette.title}).closeButton();
  const current=paintIndex(car), selected=new ObservableNumber(palette.styles.includes(current)?current:palette.styles[0],{clientWritable:true});
  // Each form owns a new observable and a single immutable list for the exact target vehicle.
  const items=palette.styles.map(style=>({label:{translate:palette.prefix+style},value:style}));
  form.dropdown({translate:"xiyi_santana.paint.choose"},selected,items);
  form.button({translate:"xiyi_santana.paint.apply"},()=>apply(selected.getData()));
  form.show().catch(err=>console.warn("[Vehicle paint] "+err)).finally(finish);
  // Retire only this form. Never close a different player UI on timeout.
  system.runTimeout(()=>{if(sprayPanels.get(p.id)===token){close();}},1200);
 }catch(err){finish();close();console.warn("[Vehicle paint] "+err);}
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
function toggleWiper(car,s,p){
 if(!requireRunning(p,s))return;
 const now=system.currentTick;
 if(now-(s.lastWiperControl??-99)<5)return;
 s.lastWiperControl=now;loadDriverConfig(car,s);
 s.wiperSwitch=!wiperSwitch(s);
 saveDriverConfig(car,s,{wiper:s.wiperSwitch});syncElectrical(car,s);
 actionHint(p,s.wiperSwitch?"wiper_enabled":"wiper_disabled");
}
// SANTANA .99 steering-rack turn cancellation
// Only accepted drive-path yaw can arm the return cam. The motion solver
// normalizes that yaw by signed travel, so the rack side works in reverse too.
function autoCancelTurn(car,s,rider,active,steer,rackYaw){
 const dir=turnSwitch(car,s);
 if(!active||!rider||!dir||s.rollover||s.overturned||
    s.collisionRebound||s.collisionSkid||car.getProperty(NS+"hazard_on")){
  s.turnReturn=undefined;return;
 }
 const row=s.turnReturn?.dir===dir?s.turnReturn:(s.turnReturn={dir,turned:0,samples:0,armed:false,previous:0});
 const signed=steer*dir, returned=Math.abs(steer)<=.08||(row.previous>0&&signed<=0);
 const sameYaw=-rackYaw*dir;
 if(!row.armed){
  // Shallow turns (including at the speed limiter) still latch the cam,
  // but unrelated nudges cannot accumulate across center or an opposite turn.
  if(returned||signed<0||sameYaw<-.015){row.turned=0;row.samples=0;}
  else if(signed>.08&&sameYaw>.01){
   row.turned+=sameYaw;
   if(++row.samples>=2&&row.turned>=3)row.armed=true;
  }
 }
 row.previous=signed;
 if(!row.armed||!returned)return;
 // No additional dwell: use the same filtered rack value as the rendered wheel.
 s.turnSwitch=0;s.turnReturn=undefined;
 syncElectrical(car,s);saveDriverConfig(car,s,{turn:0});
 s.hazardEpoch=undefined;
 actionHint(rider,"turn_off");
}
const mobilePanels=new Map(), touchDash=new Map();
const handBrakePresses=new Map();
function handBrakeHeld(p,car){
 if(!p)return false;
 if(!car||eligibleTouchPlayer(p)){handBrakePresses.delete(p.id);return false;}
 const now=system.currentTick;
 // The current button state is authoritative. An old Pressed event is never
 // allowed to reapply the brake after a successful Released poll.
 try{
  const state=p.inputInfo.getButtonState("Jump");
  if(state==="Pressed"){handBrakePresses.set(p.id,{carId:car.id,tick:now});return true;}
  if(state==="Released"){handBrakePresses.delete(p.id);return false;}
 }catch{}
 // Permit a recent event/sample only during transient polling failures.
 // Expire it: a dropped release event may otherwise block throttle forever.
 const remembered=handBrakePresses.get(p.id);
 if(remembered?.carId===car.id&&now-remembered.tick<=3)return true;
 handBrakePresses.delete(p.id);
 return false;
}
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
    y:o.y+.95+rolloverLift(angle)+rolloverShake(r,now).heave+eye.y,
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
  return !!b&&(b.isAir||drivePassable(b)||(!b.isSolid&&!partialStep.test(b.typeId)));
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
// Bedrock exposes pitch/yaw only. A settled rollover gets a temporary door
// overview, not a purported upside-down camera or redirected interaction ray.
function rescueCameraPose(car,s,door){
 const q=innerDoorPoint(car,s,door),a=aim(car),o=car.location;
 const side=door.endsWith("_l")?-1:1;
 const n=localRollVector(side,0,s.overturned);
 const positions=[[n.x*2.2,Math.max(.65,n.y*2.2+.75),0],
   [n.x*1.5,1.8,0],[side*2.5,2.4,0],[-side*2.5,2.4,0],[0,2.7,.7],[0,2.7,-.7]];
 for(const [x,y,z] of positions){
  const location={x:q.x+x*a.right.x+z*a.forward.x,y:Math.max(q.y+y,o.y+.65),z:q.z+x*a.right.z+z*a.forward.z};
  if(!rolloverCameraSafe(car,location)||!rolloverCameraSafe(car,q))continue;
  const d={x:q.x-location.x,y:q.y-location.y,z:q.z-location.z},dist=Math.hypot(d.x,d.y,d.z);
  if(dist<.3)continue;
  try{
   const hit=car.dimension.getBlockFromRay(location,{x:d.x/dist,y:d.y/dist,z:d.z/dist},
    {maxDistance:Math.ceil(dist),includeLiquidBlocks:true,includePassableBlocks:false});
   if(hit?.block){const b=hit.block.location,f=hit.faceLocation??{x:.5,y:.5,z:.5};
    const along=(b.x+f.x-location.x)*d.x/dist+(b.y+f.y-location.y)*d.y/dist+(b.z+f.z-location.z)*d.z/dist;
    if(along<=dist+.03)continue;
   }
   return {location,facingLocation:q};
  }catch{}
 }
 // A buried door cannot be shown through a solid block. Keep native view;
 // the explicit escape input is independent of the camera and clicked ray.
}
function updateRescueCamera(p,car,seat,door,s){
 let view=rolloverViews.get(p.id),now=system.currentTick;
 if(!view?.rescue||view.car!==car.id||view.door!==door){
  clearRolloverCamera(p);clearChase(p);saveCabinMode(p,"vanilla");
  view={rescue:true,car:car.id,door,lastHint:-Infinity};rolloverViews.set(p.id,view);
 }
 if(now-view.lastHint>=80&&now-(lastVehicleHint.get(p.id)??-999)>=30){
  actionHint(p,"rollover_rescue");view.lastHint=now;
 }
 const pos=car.location,yaw=car.getRotation().y;
 if(view.tick!==undefined&&now-view.tick<4)return;
 const old=view.origin;
 if(old&&Math.hypot(pos.x-old.x,pos.y-old.y,pos.z-old.z)<.045&&Math.abs(yaw-view.yaw)<.5&&view.roll===s.overturned&&now-view.tick<40)return;
 const pose=rescueCameraPose(car,s,door);
 view.tick=now;view.origin={...pos};view.yaw=yaw;view.roll=s.overturned;
 if(!pose){if(savedBool(p,rolloverOwn)){try{p.camera.clear();saveBool(p,rolloverOwn,false);}catch{}}return;}
 const prev=view.pose;
 if(prev&&savedBool(p,rolloverOwn)&&Math.hypot(prev.location.x-pose.location.x,prev.location.y-pose.location.y,prev.location.z-pose.location.z)<.03&&Math.hypot(prev.facingLocation.x-pose.facingLocation.x,prev.facingLocation.y-pose.facingLocation.y,prev.facingLocation.z-pose.facingLocation.z)<.03)return;
 try{p.camera.setCamera(NS+"trailing_camera",{...pose,easeOptions:{easeTime:.18,easeType:"Linear"}});
  saveBool(p,rolloverOwn,true);view.pose=pose;
 }catch{try{p.camera.clear();saveBool(p,rolloverOwn,false);}catch{}}
}
function rescueSeatState(car){const s=cars.get(car.id)?.s;return s&&(s.rollover||s.overturned)?s:undefined;}
function updateSeatCamera(p,car,seat,door){
 clearCockpit(p);
 const state=cars.get(car.id)?.s,mode=cabinMode(p),r=state?.rollover;
 if(!r&&state?.overturned){updateRescueCamera(p,car,seat,door,state);return;}
 if(r&&!r.recovery&&mode!=="chase"){updateRolloverCamera(p,car,seat,r);return;}
 clearRolloverCamera(p);
 if(mode==="chase"&&door==="door_front_l")updateChase(p,car,seat);
 else clearChase(p);
}
function nextCabinMode(p,driver){
 return driver&&cabinMode(p)!=="chase"?"chase":"vanilla";
}
function toggleCabinCamera(p,car,seat){
 const {door}=playerSeat(p);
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
 for(const delay of [2])system.runTimeout(()=>{
  try{
   if(!p.isValid||onboard.get(p.id)!==ride||ride.nativeHandsEpoch!==token||
      cabinMode(p)!=="vanilla"||savedBool(p,chaseOwn)||savedBool(p,rolloverOwn)||!stillDriver(p,ride.car,ride.seat))return;
   ride.nativeHandsNext=0;ride.nativePoseNext=0;ride.nativeViewBin=undefined;
   syncNativeHandView(p,ride.car,ride);
  }catch(err){console.warn("[Santana native hands restore] "+err);}
 },delay);
}
function chasePose(car,prev,dt){
 const o=car.location,current=aim(car).forward,velocity=car.getVelocity();
 const dx=prev?(o.x-prev.origin.x)/dt:0,dz=prev?(o.z-prev.origin.z)/dt:0;
 const travel=Math.hypot(dx,dz),speed=Math.hypot(velocity.x,velocity.z);
 const speedLimitTravel=profileFor(car).maxSpeedKph/KPH_PER_BLOCK_TICK;
 const sample=clamp(prev?travel:speed,0,speedLimitTravel);
 const measured=prev?(prev.measured??sample)+(sample-(prev.measured??sample))*(1-Math.pow(.58,dt)):sample;
 const pf=prev?.forward??current;
 // Shortest signed yaw delta, with a fast response to real steering and
 // a fixed maximum rear-angle error on abrupt turns.
 const turn=Math.atan2(pf.z*current.x-pf.x*current.z,pf.x*current.x+pf.z*current.z);
 const yaw=Math.atan2(current.x,current.z)-clamp(turn*Math.pow(.48,dt),-.36,.36);
 const f={x:Math.sin(yaw),z:Math.cos(yaw)};
 const pace=clamp((measured-.035)/(speedLimitTravel-.035),0,1);
 const desired=5.2+2.15*pace*pace*(3-2*pace);
 const prior=prev?.boom??desired;
 const boom=prior+clamp((desired-prior)*(1-Math.pow(.85,dt)),-.13*dt,.18*dt);
 // Keep camera and aim tied to the current chassis on every tick. A
 // bounded fraction of measured travel compensates for client interpolation;
 // disagreement with the live velocity disables leading at reversals/stops.
 let lx=0,lz=0;
 if(prev&&!prev.blocked&&travel>.02&&speed>.02&&dx*velocity.x+dz*velocity.z>.85*travel*speed){
  const lead=Math.min(1.15,travel*.38),vx=dx/travel,vz=dz/travel;
  try{
   const next=car.dimension.getBlockFromRay({x:o.x,y:o.y+1.15,z:o.z},{x:vx,y:0,z:vz},
    {maxDistance:Math.max(1,Math.ceil(lead)),includeLiquidBlocks:false,includePassableBlocks:false});
   if(!next||roadMarker(next.block)){lx=vx*lead;lz=vz*lead;}
  }catch{}
 }
 // Filter the prediction and camera height rather than jumping on individual
 // velocity/displacement samples or terrain steps. The origin still follows the car.
 const blend=1-Math.pow(.55,dt);
 lx=(prev?.leadX??0)+(lx-(prev?.leadX??0))*blend;
 lz=(prev?.leadZ??0)+(lz-(prev?.leadZ??0))*blend;
 if(prev?.blocked){lx=0;lz=0;}
 const wantY=o.y+1.15, anchorY=prev?clamp((prev.anchorY??wantY)+(wantY-(prev.anchorY??wantY))*blend,wantY-.22,wantY+.22):wantY;
 const target={x:o.x+f.x*.28+lx*.25,y:anchorY,z:o.z+f.z*.28+lz*.25};
 const anchor={x:o.x,y:anchorY,z:o.z};
 const d={x:-f.x*boom+lx,y:1.72,z:-f.z*boom+lz};
 const dist=Math.hypot(d.x,d.y,d.z),v={x:d.x/dist,y:d.y/dist,z:d.z/dist};
 let want=dist;
 try{
  const hit=car.dimension.getBlockFromRay(anchor,v,{maxDistance:Math.ceil(dist),includeLiquidBlocks:false,includePassableBlocks:false});
  if(hit&&!roadMarker(hit.block)){
   const b=hit.block.location,face=hit.faceLocation;
   const along=face?(b.x+face.x-anchor.x)*v.x+(b.y+face.y-anchor.y)*v.y+(b.z+face.z-anchor.z)*v.z:
    (b.x+.5-anchor.x)*v.x+(b.y+.5-anchor.y)*v.y+(b.z+.5-anchor.z)*v.z-.68;
   want=clamp(along-.18,.30,dist);
  }
 }catch{}
 const blocked=want<dist-.01;
 // Obstructions shorten the boom immediately; only obstruction recovery,
 // not normal translation or changing lead, gets a separate spring.
 const radius=prev&&(prev.blocked||prev.recovering)?Math.min(want,prev.radius+.48*dt):want;
 return {target,location:{x:anchor.x+v.x*radius,y:anchor.y+v.y*radius,z:anchor.z+v.z*radius},
         blocked,recovering:!blocked&&radius<dist-.01,radius,boom,measured,anchorY,leadX:lx,leadZ:lz,origin:{x:o.x,y:o.y,z:o.z},forward:f};
}
function updateChase(p,car,seat){
 if(!car||!seat||!savedBool(p,chaseChoice)){clearChase(p);return;}
 let prev=chaseStates.get(p.id);
 if(prev?.car!==car.id||prev?.seat!==seat.id){clearChase(p);prev=undefined;}
 const now=system.currentTick;
 if(prev?.tick===now)return;
 const diff=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
 const moved=prev?diff(car.location,prev.origin):0;
 const elapsed=prev?now-prev.tick:1,dt=clamp(elapsed,1,2);
 const jumped=!!prev&&(elapsed>3||moved>MAX_VALID_TRAVEL*elapsed+.35);
 const pose=chasePose(car,jumped?undefined:prev,dt);
 if(prev&&!jumped&&diff(pose.location,prev.lastLocation??prev.location)<.009&&diff(pose.target,prev.lastTarget??prev.target)<.009){
  // Do not freeze the zoom integrator when the movement is subthreshold.
  // Compare subsequent poses to the last submitted location until the
  // cumulative difference is large enough to send.
  chaseStates.set(p.id,{...pose,lastLocation:prev.lastLocation??prev.location,lastTarget:prev.lastTarget??prev.target,tick:now,car:car.id,seat:seat.id});
  return;
 }
 try{
  const opts={location:pose.location,facingLocation:pose.target};
  // Interpolate every moving tick, including high speed and travel parallel
  // to a wall. Snap only for a teleport or a newly intruding obstruction.
  if(prev&&!jumped&&(!pose.blocked||prev.radius-pose.radius<.48))
   opts.easeOptions={easeTime:.12,easeType:"Linear"};
  p.camera.setCamera(NS+"trailing_camera",opts);
  chaseStates.set(p.id,{...pose,tick:now,car:car.id,seat:seat.id});
  saveBool(p,chaseOwn,true);
  if(!prev)actionHint(p,eligibleTouchPlayer(p)?"camera_return_touch":"camera_return_shift");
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
 const now=playerSeat(p);
 return now.seat?.id===seat.id&&now.door==="door_front_l"&&now.car?.id===car.id;
}
function dashState(p,seat,door=playerSeat(p).door){
 let dash=touchDash.get(p.id);
 if(!dash||dash.seat!==seat.id||dash.door!==door){dash={seat:seat.id,door,collapsed:savedBool(p,collapsedChoice),due:system.currentTick+4,retries:0,quiet:false,lastTouchTick:system.currentTick};touchDash.set(p.id,dash);}
 return dash;
}
function eligibleTouchPlayer(p){
 try{return isTouch(p)||p.clientSystemInfo?.platformType==="Mobile";}catch{return isTouch(p);}
}
function retainTouchDash(p){
 const dash=touchDash.get(p.id),now=system.currentTick;
 if(eligibleTouchPlayer(p)){
  if(dash)dash.lastTouchTick=now;
  return true;
 }
 // Mixed-input Surface may classify a GUI tap as mouse for a tick.
 // Do not close the form before ActionForm's selection promise settles.
 return !!dash&&now-(dash.lastTouchTick??-Infinity)<=40;
}
function releaseTouchDash(p){
 touchDash.delete(p.id);
 const token=mobilePanels.get(p.id);
 if(!token||!mobilePanels.delete(p.id)||token.settled)return;
 // Only a pending vehicle overlay we own needs closure.
 try{if(typeof uiManager!=="undefined")uiManager.closeAllForms(p);}catch{}
}

const hudEditors=new Map(), suppressRaceHud=new Set();
const hudLabel=k=>({translate:"xiyi.vehicle.hud.custom."+k});
function releaseHudEditor(p){
 const token=hudEditors.get(p.id);if(!token)return;
 hudEditors.delete(p.id);
 try{token.form?.close();}catch{}
}
function openHudEditor(p,car,seat,door){
 if(hudEditors.has(p.id)||!sameSeat(p,car,seat,door))return;
 const token={form:undefined,screen:0};hudEditors.set(p.id,token);
 const valid=()=>hudEditors.get(p.id)===token&&sameSeat(p,car,seat,door);
 const finish=()=>{if(hudEditors.get(p.id)===token){hudEditors.delete(p.id);const dash=touchDash.get(p.id);if(dash)dash.due=system.currentTick+6;}};
 const replace=(draw)=>{
  if(!valid()){finish();return;}
  const stamp=++token.screen;
  try{token.form?.close();}catch{}
  system.runTimeout(()=>{
   if(!valid()||stamp!==token.screen){if(!valid())finish();return;}
   try{
    const form=draw();token.form=form;
    form.show().catch(err=>console.warn("[Vehicle HUD settings] "+err)).finally(()=>{if(stamp===token.screen)finish();});
   }catch(err){console.warn("[Vehicle HUD settings] "+err);finish();}
  },3);
 };
 const num=v=>new ObservableNumber(v,{clientWritable:true});
 const buttonLabel=id=>hudLabel("button."+id);
 function menu(){
  replace(()=>{
   const form=new CustomForm(p,hudLabel("title")).closeButton();
   const config=loadHudLayout(p);
   for(const id of HUD_ACTIONS){
    form.button(buttonLabel(id),()=>{if(valid())edit(id);});
   }
   form.button(hudLabel("reset_all"),()=>{if(!valid())return;saveHudLayout(p,defaultHudLayout());finish();try{token.form?.close();}catch{}});
   return form;
  });
 }
 function edit(id){
  replace(()=>{
   const current=loadHudLayout(p),entry=current.buttons[id],form=new CustomForm(p,buttonLabel(id)).closeButton();
   if(id==="settings"){
    const quick=num(current.quick),top=num(HUD_SIZES.indexOf(current.topSize));
    form.dropdown(hudLabel("quick_perspective"),quick,[{label:hudLabel("off"),value:0},{label:hudLabel("on"),value:1}]);
    form.dropdown(hudLabel("native_top_size"),top,HUD_SIZES.map((v,i)=>({label:hudLabel("native_size."+i),value:i})));
    form.button(hudLabel("apply"),()=>{if(!valid())return;saveHudLayout(p,{...loadHudLayout(p),quick:Math.round(quick.getData()),topSize:HUD_SIZES[Math.round(top.getData())]??18});finish();try{token.form?.close();}catch{}});
    form.button(hudLabel("back"),()=>{if(valid())menu();});
    return form;
   }

   // Use real safe-cell indices. Changing an occupied position swaps buttons, never stacks them.
   const slots=HUD_SLOTS.filter(s=>s!==6);const slot=num(slots.indexOf(entry.slot)),size=num(HUD_SIZES.indexOf(entry.size)),opacity=num(HUD_OPACITIES.indexOf(entry.opacity));
   form.dropdown(hudLabel("position"),slot,slots.map((s,i)=>({label:hudLabel("slot."+s),value:i})));
   form.dropdown(hudLabel("size"),size,HUD_SIZES.map((v,i)=>({label:String(v),value:i})));
   form.dropdown(hudLabel("opacity"),opacity,HUD_OPACITIES.map((v,i)=>({label:v+"%",value:i})));
   form.button(hudLabel("apply"),()=>{if(!valid())return;saveHudLayout(p,changeHudButton(loadHudLayout(p),id,{slot:slots[Math.round(slot.getData())]??entry.slot,size:HUD_SIZES[Math.round(size.getData())]??entry.size,opacity:HUD_OPACITIES[Math.round(opacity.getData())]??entry.opacity}));finish();try{token.form?.close();}catch{}});
   form.button(hudLabel("reset_one"),()=>{if(!valid())return;saveHudLayout(p,changeHudButton(loadHudLayout(p),id,defaultHudLayout().buttons[id]));menu();});
   form.button(hudLabel("back"),()=>{if(valid())menu();});
   return form;
  });
 }
 menu();
}

function hotbarSignature(p){try{const slot=p.selectedSlotIndex,item=p.getComponent("minecraft:inventory")?.container?.getItem(slot);return JSON.stringify([slot,item?.typeId??"",item?.amount??0]);}catch{return "";}}
function pauseForHotbar(p,dash){dash.hotbarPause={signature:hotbarSignature(p),started:system.currentTick};dash.quiet=true;actionHint(p,"hotbar_release_hint");}
function resumeAfterHotbar(p,dash){if(!dash.hotbarPause||system.currentTick-dash.hotbarPause.started<4)return;if(hotbarSignature(p)!==dash.hotbarPause.signature){dash.hotbarPause=undefined;dash.quiet=false;dash.due=system.currentTick+8;}}
function openMobileControls(p,car,seat,s){
 const door=playerSeat(p).door, driver=door==="door_front_l";
 if(!door||hudEditors.has(p.id)||mobilePanels.has(p.id)||!sameSeat(p,car,seat,door))return;
 const dash=dashState(p,seat,door),token={};
 if(dash.hotbarPause&&dash.quiet)return;
 dash.hotbarPause=undefined;
 mobilePanels.set(p.id,token);
 const view=new ActionFormData().title(!driver?"xiyi_santana:touch_passenger_exit":dash.collapsed?"xiyi_santana:touch_controls_collapsed":"xiyi_santana:touch_controls");
 loadDriverConfig(car,s);
 const mode=lightSwitch(car,s),turn=turnSwitch(car,s);
 const active=[];
 const icon=(id)=>"textures/ui/xiyi_vehicle/touch/"+id;
 if(driver)active.push({id:"collapse",icon:icon(dash.collapsed?"s_expand":"s_collapse"),action:()=>{dash.collapsed=!dash.collapsed;saveBool(p,collapsedChoice,dash.collapsed);}});
 const add=(id,label,glyph,action)=>{active.push({id,icon:icon(glyph),action});};
 if(driver&&!dash.collapsed){
  // One real native form collection; square icons never create an independent input layer.
  add("left",turn===-1?"turn_off":"turn_left",turn===-1?"n_left_on":"n_left",()=>toggleTurn(car,s,-1,p));
  add("right",turn===1?"turn_off":"turn_right",turn===1?"n_right_on":"n_right",()=>toggleTurn(car,s,1,p));
  const hazard=car.getProperty(NS+"hazard_on");
  add("hazard",hazard?"hazard_disable":"hazard_enable",hazard?"l_hazard_on":"l_hazard",()=>toggleHazard(car,s,p));
  const lightIcon=({0:"n_light_off",1:"n_light_low",2:"n_light_high",3:"n_light_position",4:"n_light_low_fog",5:"n_light_high_fog"})[mode]??"n_light_off";
  add("light",lightCycleLabel(s,mode,car),lightIcon,()=>setHeadlightControl(car,s,"cycle",p));
  add("flash","beam_flash","n_flash",()=>setHeadlightControl(car,s,"flash",p));
  add("wiper",wiperSwitch(s)?"wiper_disable":"wiper_enable",wiperSwitch(s)?"n_wiper_on":"n_wiper",()=>toggleWiper(car,s,p));
  add("gear",s.selector===-1?"panel_gear_d":"panel_gear_r",s.selector===-1?"l_gear_r":"l_gear_d",()=>shiftDriver(p,car,s));
  const ignition=s.phase==="running"||s.phase==="starting"||insertedIgnitionKey(car);
  add("ignition",ignition?"ignition_stop":"ignition_start",ignition?"l_ignition_on":"l_ignition_off",()=>toggleIgnition(p,car,s));
  add("horn","horn","l_horn",()=>honk(p,car,s));
  const chase=nextCabinMode(p,true)==="chase";
  add("camera",chase?"camera_chase":"camera_interior",cabinMode(p)==="chase"?"n_camera_chase":"n_camera_interior",()=>toggleCabinCamera(p,car,seat));
 }
 add("exit","door_open_exit","l_exit",()=>requestDoorExit(p,car,seat,door));
 active.push({id:"settings",icon:icon("n_settings"),action:()=>openHudEditor(p,car,seat,door)});
 const cells=hudButtons(loadHudLayout(p),active);
 for(const cell of cells){if(cell)view.button(cell.style,cell.icon);else view.button("");}

 view.show(p).then(r=>{
  token.settled=true;
  if(mobilePanels.get(p.id)!==token||!sameSeat(p,car,seat,door))return;
  if(r.canceled){
   const busy=String(r.cancelationReason??"").toLowerCase().includes("busy");
   if(busy&&dash.retries<4){dash.retries++;dash.due=system.currentTick+18;}
   else{dash.retries=0;dash.quiet=true; // honor explicit/native close; do not steal inventory focus by reopening.
    dash.due=system.currentTick+4;}
   return;
  }
  dash.retries=0;dash.due=system.currentTick+5;
  cells[r.selection]?.action?.();
 }).catch(err=>{token.settled=true;dash.due=system.currentTick+100;if(p.isValid)console.warn("[Santana touch controls] "+err);})
 .finally(()=>{if(mobilePanels.get(p.id)===token)mobilePanels.delete(p.id);});
}
system.beforeEvents?.startup?.subscribe(({customCommandRegistry:r})=>{
 if(!r)return;
 try{r.registerCommand({name:NS+"hud_test",description:"Toggle instruments for input diagnosis while keeping vehicle controls",permissionLevel:0,cheatsRequired:false},origin=>{const p=origin.sourceEntity;if(p?.typeId!=="minecraft:player")return {status:1};system.run(()=>{if(suppressRaceHud.has(p.id)){suppressRaceHud.delete(p.id);p.sendMessage("Vehicle instruments enabled");}else{suppressRaceHud.add(p.id);raceHud.leave(p,system.currentTick);for(const dt of [4,12])system.runTimeout(()=>{if(p.isValid&&suppressRaceHud.has(p.id))raceHud.leave(p,system.currentTick);},dt);p.sendMessage("Vehicle instruments temporarily hidden; control panel still active.");}});return {status:0};});}catch(err){console.warn("[Vehicle HUD test] "+err);}
 try{r.registerCommand({name:NS+"hud_controls",description:"Reopen vehicle touch controls",permissionLevel:0,cheatsRequired:false},origin=>{const p=origin.sourceEntity;if(p?.typeId!=="minecraft:player")return {status:1};const {car,seat,door}=playerSeat(p);if(!car||!seat||!door)return {status:1,message:"Please sit in a vehicle first."};system.run(()=>{if(!sameSeat(p,car,seat,door))return;const dash=dashState(p,seat,door);dash.quiet=false;dash.due=system.currentTick;const state=cars.get(car.id)?.s;if(state?.ready)openMobileControls(p,car,seat,state);});return {status:0};});}catch(err){console.warn("[Vehicle HUD controls command] "+err);}
 try{r.registerCommand({name:NS+"hud_settings",description:"Open vehicle HUD customization",permissionLevel:0,cheatsRequired:false},origin=>{
  const p=origin.sourceEntity;if(p?.typeId!=="minecraft:player")return {status:1,message:"Players only."};
  const {car,seat,door}=playerSeat(p);if(!car||!door)return {status:1,message:"Please sit in a vehicle first."};
  system.run(()=>{if(sameSeat(p,car,seat,door)){releaseTouchDash(p);openHudEditor(p,car,seat,door);}});
  return {status:0};
 });}catch(err){console.warn("[Vehicle HUD settings command] "+err);}
 try{r.registerCommand({name:NS+"vehicle_camera",description:"Switch vehicle driver camera",permissionLevel:0,cheatsRequired:false},origin=>{
  const p=origin.sourceEntity;
  if(p?.typeId!=="minecraft:player"||playerSeat(p).door!=="door_front_l")
   return {status:1,message:"Only the seated driver can switch this camera."};
  system.run(()=>{
   try{
    const {car,seat,door}=playerSeat(p);
    if(p.isValid&&car?.isValid&&seat&&door==="door_front_l")toggleCabinCamera(p,car,seat);
   }catch{}
  });
  return {status:0};
 });}catch(err){console.warn("[Santana camera command] "+err);}
 try{r.registerCommand({name:NS+"rescue_exit",description:"Pull your jammed door after a rollover",permissionLevel:0,cheatsRequired:false},origin=>{
  const p=origin.sourceEntity;if(p?.typeId!=="minecraft:player")return {status:1};
  const {car,seat,door}=playerSeat(p);if(!car||!seat||!door||!rescueSeatState(car))return {status:1,message:"Only available for a seated rollover occupant."};
  system.run(()=>{if(sameSeat(p,car,seat,door)&&rescueSeatState(car))requestDoorExit(p,car,seat,door);});
  return {status:0};
 });}catch(err){console.warn("[Santana rescue command] "+err);}
});
const shiftCameraEdges=new Map();
function shiftCameraDesktop(p){
 try{if(p.inputInfo.lastInputModeUsed==="KeyboardAndMouse")return true;}catch{}
 return !eligibleTouchPlayer(p);
}
function shiftCameraEdge(p,car,seat,pressed,source){
 const now=system.currentTick;
 let row=shiftCameraEdges.get(p.id);
 if(!row||row.car!==car.id||row.seat!==seat.id){
  row={car:car.id,seat:seat.id,down:false,last:-Infinity,pressEvent:-Infinity,falseCount:0};
  shiftCameraEdges.set(p.id,row);
 }
 if(!pressed){
  if(source==="poll"&&(now-row.pressEvent<=1||++row.falseCount<2))return false;
  row.down=false;return false;
 }
 row.falseCount=0;
 if(source==="event")row.pressEvent=now;
 if(row.down||now-row.last<3){row.down=true;return false;}
 row.down=true;row.last=now;
 const rescue=rescueSeatState(car);
 if(rescue){const live=playerSeat(p);if(!rescue.rollover&&live.car?.id===car.id&&live.seat?.id===seat.id&&live.door)requestDoorExit(p,car,seat,live.door);else if(rescue.rollover)actionHint(p,"righting_wait");}
 else toggleCabinCamera(p,car,seat);
 return true;
}
function pollShiftCamera(p,car,seat,door){
 if((door!=="door_front_l"&&!rescueSeatState(car))||!shiftCameraDesktop(p)){shiftCameraEdges.delete(p.id);return;}
 let pressed=false;
 try{pressed=p.inputInfo.getButtonState("Sneak")==="Pressed";}catch{}
 try{pressed=pressed||p.isSneaking===true;}catch{}
 shiftCameraEdge(p,car,seat,pressed,"poll");
}
world.afterEvents?.playerButtonInput?.subscribe(ev=>{
 try{
  const p=ev.player;
  if(ev.button==="Jump"){
   handBrakePresses.delete(p.id);
   if(ev.newButtonState==="Pressed"){const {car,door}=playerSeat(p);if(car&&door==="door_front_l"&&!eligibleTouchPlayer(p))handBrakePresses.set(p.id,{carId:car.id,tick:system.currentTick});}
   return;
  }
  if(ev.button!=="Sneak")return;
  const {seat,door,car}=playerSeat(p);
  if(!car||!seat||!door||(door!=="door_front_l"&&!rescueSeatState(car))||!shiftCameraDesktop(p))return;
  shiftCameraEdge(p,car,seat,ev.newButtonState==="Pressed","event");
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
 if(!s?.ready||s.failure||s.phase!=="off"||s.rollover||s.overturned)return false;
 const v=car.getVelocity();
 return Math.hypot(v.x,v.z)<.025&&Math.abs(s.speed??0)<.035;
}
function fuelCanToCar(p,car,s,snapshot){
 const held=fuelCanHeld(p);
 if(!held||held.slot!==snapshot.slot||held.litres!==snapshot.litres)return;
 if(!fuelInteractionCooldown(p,car.id))return;
 if(refuelBusy(p,car)){fuelMessage(p,"fuel_gun_busy");return;}
 if(!fuelAllowed(p,car)){fuelMessage(p,"key_vehicle_locked");return;}
 if(!pumpParked(car,s)){fuelMessage(p,"fuel_park_off");return;}
 if(!closeToFuelDoor(p,car,s,true)){fuelMessage(p,"fuel_aim_door");return;}
 if(held.litres<=0){fuelMessage(p,"fuel_can_empty");return;}
 if(fuelLitres(car,s)>=59.999){fuelMessage(p,"fuel_tank_full");return;}
 if(!setFuelDoor(car,s,true,false))return;
 fuelOneShot(car,s,"fuel_door_open");
 canSessions.set(car.id,{p,car,s,slot:held.slot,expected:held.litres,stage:"opening",due:system.currentTick+7,last:system.currentTick});
 fuelMessage(p,"fuel_can_pouring");
}
const FUEL_GUN=NS+"fuel_nozzle",GUN_TOKEN=NS+"nozzle_token",GUN_PUMP=NS+"nozzle_pump";
const fuelSessions=new Map(),canSessions=new Map(),PUMP_GUN_OUT=NS+"pump_gun_out",FUEL_DOOR_CENTER=[-1.11,.94,-2.125];
function refuelBusy(p,car){
 return [...fuelSessions.values(),...canSessions.values()].some(f=>f.p.id===p.id||f.car.id===car.id);
}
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
 for(let i=0;i<inv.size;i++){const item=inv.getItem(i);if(isCarKey(item)&&item.getDynamicProperty(KEY_BINDING)===expected)return true;}
 return false;
}
function setPumpGun(p,b){
 const id=pumpId(b),held=fuelGunHeld(p),old=pumpToken(id);
 if(held){
  if(held.pump!==id||held.token!==old||!old){fuelMessage(p,"fuel_gun_wrong");return;}
  if(fuelSessions.has(id)){fuelMessage(p,"fuel_gun_busy");return;}
  held.inv.setItem(held.slot,undefined);writePumpToken(id,undefined);writePumpReturn(id,undefined);pumpVisual(b,false);pumpOneShot(b,"fuel_nozzle_insert");fuelMessage(p,"fuel_gun_return");return;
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
 writePumpReturn(id,undefined);pumpVisual(b,true);pumpOneShot(b,"fuel_nozzle_remove");fuelMessage(p,"fuel_gun_take");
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
// The pump and each car have separately positioned, short sound voices.
function fuelOneShot(car,s,key){
 try{car.dimension.playSound(NS+key,fuelDoorPoint(car,s),{volume:.75,pitch:1});}catch{}
}
function pumpOneShot(b,key){
 try{const q=pumpBase(b),o=q.location;q.dimension.playSound(NS+key,{x:o.x+.5,y:o.y+1,z:o.z+.5},{volume:.75,pitch:1});}catch{}
}
const FLOW_TICKS=5;
function stopFuelVoice(session){
 try{session.flowVoice?.handle?.stop?.();}catch{}
 session.flowVoice=undefined;
}
function tickFuelVoice(session){
 const now=system.currentTick;
 if(now<(session.flowVoice?.next??0))return;
 stopFuelVoice(session);
 try{const handle=session.car.dimension.playSound(NS+"fuel_flow",fuelDoorPoint(session.car,session.s),{volume:.72,pitch:1});
  session.flowVoice={handle,next:now+FLOW_TICKS};
 }catch{session.flowVoice={next:now+FLOW_TICKS};}
}
function finishFuel(id,reason,returnToPlayer=true){
 const session=fuelSessions.get(id);if(!session)return;fuelSessions.delete(id);
 const {car,s,p,token,gun}=session;
 stopFuelVoice(session);
 try{if(car.isValid){
  if(s.fuelNozzleInserted)fuelOneShot(car,s,"fuel_nozzle_remove");
  if(s.fuelDoorOpen)fuelOneShot(car,s,"fuel_door_close");
  setFuelDoor(car,s,false);saveFuel(car,s);
 }}catch{}
 // The original nozzle stays in escrow while attached to the fuel door.
 // Until delivery succeeds, the pump has a persisted claimant record. A
 // disconnected player can retrieve the same token on returning to this pump.
 if(returnToPlayer&&p.isValid){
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
function finishCan(id,reason,notify=true){
 const session=canSessions.get(id);if(!session)return;canSessions.delete(id);
 stopFuelVoice(session);
 try{if(session.car.isValid){
  if(session.s.fuelDoorOpen)fuelOneShot(session.car,session.s,"fuel_door_close");
  setFuelDoor(session.car,session.s,false);saveFuel(session.car,session.s);
 }}catch{}
 if(notify&&session.p.isValid)fuelMessage(session.p,reason);
}
function beginFuelClosing(session,reason){
 if(session.stage==="closing")return;
 stopFuelVoice(session);session.reason=reason;session.stage="closing";
 const hadGun=!!session.s.fuelNozzleInserted;
 if(hadGun){
  setFuelDoor(session.car,session.s,true,false);
  fuelOneShot(session.car,session.s,"fuel_nozzle_remove");
 }
 // A short withdrawal/closure delay prevents the fuel gun vanishing into
 // the closed flap. No further litres can be credited in this phase.
 session.due=system.currentTick+(hadGun?6:3);
}
function cancelNozzleFuelInteraction(p,car,s){
 for(const f of [...fuelSessions.values(),...canSessions.values()])if(f.p.id===p.id&&f.car.id===car.id&&closeToFuelDoor(p,car,s,true)){
  beginFuelClosing(f,"fuel_gun_stopped");return true;
 }
 return false;
}
function startNozzleFuel(p,car,s,snapshot){
 const g=fuelGunHeld(p);
 if(!g||g.slot!==snapshot.slot||g.token!==snapshot.token)return;
 if(!fuelInteractionCooldown(p,car.id))return;
 if(!validGun(g)){fuelMessage(p,"fuel_gun_invalid");return;}
 if(fuelSessions.has(g.pump)){
  const f=fuelSessions.get(g.pump);if(f.p.id===p.id&&f.car.id===car.id)beginFuelClosing(f,"fuel_gun_stopped");
  else fuelMessage(p,"fuel_gun_busy");return;
 }
 if(refuelBusy(p,car)){fuelMessage(p,"fuel_gun_busy");return;}
 if(!fuelAllowed(p,car)){fuelMessage(p,"key_vehicle_locked");return;}
 if(!pumpParked(car,s)){fuelMessage(p,"fuel_park_off");return;}
 if(!closeToFuelDoor(p,car,s,true)){fuelMessage(p,"fuel_aim_door");return;}
 const pump=pumpById(g.pump),q=pump.location,w=fuelDoorPoint(car,s);
 if(pump.dimension.id!==car.dimension.id||Math.hypot(w.x-q.x-.5,w.y-q.y,w.z-q.z-.5)>4.5){fuelMessage(p,"fuel_gun_range");return;}
 if(fuelLitres(car,s)>=60-.001){fuelMessage(p,"fuel_tank_full");return;}
 writePumpReturn(g.pump,{player:p.id,token:g.token});
 try{g.inv.setItem(g.slot,undefined);if(!setFuelDoor(car,s,true,false))throw Error("Fuel flap unavailable");}
 catch(err){try{g.inv.setItem(g.slot,g.item);writePumpReturn(g.pump,undefined);}catch{} throw err;}
 fuelOneShot(car,s,"fuel_door_open");
 fuelSessions.set(g.pump,{p,car,s,token:g.token,gun:g.item,stage:"opening",due:system.currentTick+7,last:system.currentTick});
 fuelMessage(p,"fuel_gun_preparing");
}
function nextFuelVolume(elapsed,rate,available,space){
 // No catch-up beyond one authorised transfer quantum, including tick lag.
 return Math.max(0,Math.min(Math.max(0,Math.min(elapsed,FLOW_TICKS))*rate,available,space));
}
function validFuelSession(f){
 const {p,car,s}=f;
 return p.isValid&&car.isValid&&p.dimension.id===car.dimension.id&&pumpParked(car,s)&&
  fuelAllowed(p,car)&&closeToFuelDoor(p,car,s,false);
}
function fuelSessionTick(){
 const now=system.currentTick;
 for(const [id,f] of fuelSessions){
  try{
   const {p,car,s}=f,pump=pumpById(id);
   // Disconnection/vehicle invalidation/pump destruction: settle without
   // leaving a live voice or an attached prop; claimant token stays escrowed.
   if(!p.isValid||!car.isValid||!pump||pumpToken(id)!==f.token){finishFuel(id,"fuel_gun_stopped",p.isValid);continue;}
   if(f.stage==="closing"){
    if(now>=f.due)finishFuel(id,f.reason);continue;
   }
   if(!validFuelSession(f)){beginFuelClosing(f,"fuel_gun_stopped");continue;}
   const q=pump.location,w=fuelDoorPoint(car,s);
   if(Math.hypot(w.x-q.x-.5,w.y-q.y,w.z-q.z-.5)>4.5){beginFuelClosing(f,"fuel_gun_stopped");continue;}
   if(f.stage==="opening"){
    if(now<f.due)continue;
    if(!setFuelDoor(car,s,true,true)){beginFuelClosing(f,"fuel_gun_stopped");continue;}
    fuelOneShot(car,s,"fuel_nozzle_insert");f.stage="inserting";f.due=now+4;
    fuelMessage(p,"fuel_gun_started");continue;
   }
   if(f.stage==="inserting"){
    if(now<f.due)continue;
    f.stage="flow";f.last=now;
   }
   const elapsed=now-f.last;
   if(elapsed<FLOW_TICKS){tickFuelVoice(f);continue;}
   f.last=now;
   const amount=nextFuelVolume(elapsed,.08,60,60-fuelLitres(car,s)); // 1.6 L/s.
   const added=addFuel(car,s,amount)||0;
   if(fuelLitres(car,s)>=60-.001){beginFuelClosing(f,"fuel_gun_completed");continue;}
   if(added<=0){beginFuelClosing(f,"fuel_gun_stopped");continue;}
   tickFuelVoice(f);
   if(now%20<5)fuelMessage(p,"fuel_progress",fuelLitres(car,s));
  }catch{finishFuel(id,"fuel_gun_stopped");}
 }
 for(const [id,f] of canSessions){
  try{
   const {p,car,s}=f;
   if(!p.isValid||!car.isValid){finishCan(id,"fuel_gun_stopped",p.isValid);continue;}
   if(f.stage==="closing"){
    if(now>=f.due)finishCan(id,f.reason);continue;
   }
   const held=fuelCanHeld(p);
   if(!validFuelSession(f)||!held||held.slot!==f.slot||Math.abs(held.litres-f.expected)>.0005){
    beginFuelClosing(f,"fuel_gun_stopped");continue;
   }
   if(f.stage==="opening"){
    if(now<f.due)continue;
    f.stage="flow";f.last=now;
   }
   if(now-f.last<FLOW_TICKS){tickFuelVoice(f);continue;}
   const amount=nextFuelVolume(now-f.last,.06,held.litres,60-fuelLitres(car,s));
   f.last=now;
   if(amount<=0){beginFuelClosing(f,"fuel_can_finished");continue;}
   // Debit the selected can first, then credit safely and refund leftovers.
   setCanFuel(held,held.litres-amount);
   let added=0;try{added=clamp(addFuel(car,s,amount)||0,0,amount);}
   finally{
    if(added<amount)setCanFuel(held,held.litres-added);
    f.expected=Math.round((held.litres-added)*1000)/1000;
   }
   if(fuelLitres(car,s)>=59.999||f.expected<=.001){beginFuelClosing(f,"fuel_can_finished");continue;}
   if(added<=0){beginFuelClosing(f,"fuel_gun_stopped");continue;}
   tickFuelVoice(f);
   if(now%20<5)fuelMessage(p,"fuel_progress",fuelLitres(car,s));
  }catch{finishCan(id,"fuel_gun_stopped");}
 }
}
function pumpInteract(p,b){
 if(!p?.isValid||b.typeId!==FUEL_PUMP||!pumpPair(b)||!fuelInteractionCooldown(p,"pump"))return;
 const session=fuelSessions.get(pumpId(b));
 if(session?.p.id===p.id){beginFuelClosing(session,"fuel_gun_stopped");return;}
 if([...canSessions.values()].some(f=>f.p.id===p.id)){fuelMessage(p,"fuel_gun_busy");return;}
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

function seatClickIntent(p,car,target,type){
 if(!nativeSeats.enabled(car)||p.isSneaking)return;
 const mount=riddenEntity(p),predicted=mount?.id===car.id&&!nativeSeats.role(car,p);
 if(mount&&!predicted)return;
 const directSeat=SEAT_IDS[type], directDoor=DOOR_IDS[type];
 if(directDoor&&FOLLOW_TARGETS[target.typeId])return;
 // A client-predicted mount already moved the eye position into seat 0,
 // so never re-project this changed viewpoint onto the driver's door.
 const hit=!predicted&&!directSeat&&!directDoor?section(p,car):undefined;
 let door=directSeat??directDoor??hit?.key;
 if(predicted&&!door){
  const open=nativeSeats.slots.filter(k=>car.getProperty(NS+k)&&!nativeSeats.taken(car,k,p));
  if(open.length===1)door=open[0];
 }
 if(!door||door==="trunk"||!car.getProperty(NS+door))return;
 if(directSeat||predicted||openDoorAim(p,car,door)==="seat"||(!directDoor&&hit?.seat))return door;
}
world.beforeEvents.playerInteractWithEntity.subscribe(ev=>{
 const target=ev.target, type=sourceType(target), car=getCar(target);
 if(!car)return;
 const p=ev.player;
 // Capture ride context at input time, not after a scheduled dismount.
 const mountedAtClick=riddenEntity(p)?.id;
 let keySnapshot, fuelSnapshot, gunSnapshot, wrenchSnapshot,keyAtClick=false,emptyAtClick=false;
 try{keySnapshot=heldKey(p);keyAtClick=!!keySnapshot||isCarKey(ev.itemStack);emptyAtClick=!ev.itemStack&&emptyMainHand(p);fuelSnapshot=fuelCanHeld(p);gunSnapshot=fuelGunHeld(p);wrenchSnapshot=wrenchHeld(p);}catch{}
 let intendedSeat,capturedGliStalk,capturedGliLight,capturedGliHazard,capturedSantanaControl;
 try{
  intendedSeat=seatClickIntent(p,car,target,type);
 // Store pure in-memory intent during the read-only before event, before
 // native prediction or update() can observe an unrequested first rider.
 if(intendedSeat&&!keySnapshot&&!fuelSnapshot&&!gunSnapshot&&!wrenchSnapshot&&!lockedCar(car))nativeSeats.reserve(car,p,intendedSeat);
  if(car.typeId===NS+"santana"&&mountedAtClick){const live=playerSeat(p),state=cars.get(car.id)?.s;if(state&&live.car?.id===car.id&&live.door==="door_front_l")capturedSantanaControl=santanaCabinAim(p,car,state);}
  if(car.typeId==="xiyi_jetta:gli_2025"&&mountedAtClick){const live=playerSeat(p),state=cars.get(car.id)?.s;if(state&&live.car?.id===car.id&&live.door==="door_front_l"){capturedGliStalk=gliPlaqueHit(p,car,state)?.type;capturedGliLight=gliHeadlightAim(p,car,state);capturedGliHazard=hazardFaceDistance(p,car,state)!==undefined;}}
 }catch{}
 // Clicking a door never goes through Minecraft's generic first-free-seat action.
 ev.cancel=true;
 system.run(()=>{
  try{
   if(!car.isValid||!p.isValid||!cars.get(car.id)?.s.ready)return;
   const mounted=riddenEntity(p), state=cars.get(car.id).s;
   // A delayed duplicate emitted from the cabin must not become an outside-door click.
   if(mounted?.id!==mountedAtClick&&!(intendedSeat&&!mountedAtClick&&mounted?.id===car.id))return;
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
   // A destroyed shell can be inspected without a key but never boarded.
   // Item-specific fuel/key/wrench paths retain their original handling.
   if(!mounted&&isWreck(state)&&nativeSeats.enabled(car)&&emptyMainHand(p)){
    const door=DOOR_IDS[type]??SEAT_IDS[type]??section(p,car)?.key;
    if(!door)return;
    const v=car.getVelocity(), key=p.id+":"+car.id+":door_input", now=system.currentTick;
    if(Math.hypot(v.x,v.z)>.03||(click.get(key)??-999)+6>now)return;
    click.set(key,now);toggle(car,door,p);return;
   }
   if(!mounted&&lockedCar(car)){actionHint(p,"key_vehicle_locked");return;}
   if(!mounted&&tryRepairCar(p,car,state,wrenchSnapshot))return;
   if(!mounted&&state.overturned){actionHint(p,"overturned_hint");return;}
   if(!mounted&&p.isSneaking&&holdingSpray(p)){openSpray(p,car,state);return;}
   if(mounted){
    const live=playerSeat(p);
    // Some client mount paths reserve the first slot before the scheduled
    // handler. Use the captured outside target; never infer driver from it.
    if(intendedSeat&&nativeSeats.hasIntent(car,p)&&mounted.id===car.id&&(!mountedAtClick||!live.door)&&!nativeSeats.pending(p)){
     boardSeat(p,car,intendedSeat,assigned=>{joinGrace.delete(p.id);saveSeat(p,car,assigned);if(car.getProperty(NS+intendedSeat))toggle(car,intendedSeat);actionHint(p,"board_"+assigned);});
     return;
    }
    // In a settled rollover a real matching door click must not be intercepted by the steering controls.
    if(state.overturned&&live.car?.id===car.id&&live.door&&(DOOR_IDS[type]===live.door||looksAtInnerDoor(p,car,state,live.door)||(emptyAtClick&&savedBool(p,rolloverOwn)&&rolloverViews.get(p.id)?.rescue===true))){requestDoorExit(p,car,live.seat,live.door);return;}
    const aimedStalk=live.car?.id===car.id&&live.door==="door_front_l"?(capturedGliStalk??preciseStalkTarget(p,car,state)):undefined;
     const explicitStalk=live.door==="door_front_l"&&stalkAction(type)!==undefined;
     const santanaControl=car.typeId===NS+"santana"&&live.car?.id===car.id&&live.door==="door_front_l"?(capturedSantanaControl??santanaCabinAim(p,car,state)):undefined;
     // GLI's left dashboard switch sits near the inner handle sightline.
     // Let a directly hit or precisely aimed cabin control win over a broad door-ray fallback.
     const gliDriver=car.typeId==="xiyi_jetta:gli_2025"&&live.car?.id===car.id&&live.door==="door_front_l";
     const gliCabinPriority=gliDriver&&(capturedGliHazard||capturedGliLight||[HAZARD,HEADLIGHT,SHIFTER,IGNITION,IGNITION_LOCK].includes(type)||[HAZARD,HEADLIGHT,IGNITION].some(k=>looksAtGliCabinControl(p,car,state,k))||looksAtWheelKey(p,car,state)||looksAtShifter(p,car));
     if(!santanaControl&&!aimedStalk&&!explicitStalk&&!gliCabinPriority&&live.car?.id===car.id&&live.door&&(DOOR_IDS[type]===live.door||looksAtInnerDoor(p,car,state,live.door))){
     requestDoorExit(p,car,live.seat,live.door);return;
    }
    if(stillDriver(p,car,mounted)){
     if(keyAtClick&&(type===IGNITION||type===IGNITION_LOCK||santanaControl===IGNITION||santanaControl===IGNITION_LOCK||looksAtWheelKey(p,car,state)||(gliDriver?looksAtGliCabinControl(p,car,state,IGNITION):looksAtIgnition(p,car,state)))){physicalWheelControl(p,car,state,keyAtClick,emptyAtClick);return;}
     if(santanaControl){runSantanaCabinControl(santanaControl,p,car,state,keyAtClick,emptyAtClick);return;}
     // Explicit GLI knob input takes precedence over broad cabin rays.
     // A touch on the physical lever also shifts; the separate touch panel
     // retains its existing gear button.
     if(gliDriver&&!aimedStalk&&(capturedGliHazard||hazardFaceDistance(p,car,state)!==undefined)){toggleHazard(car,state,p);return;}
     if(gliDriver&&!aimedStalk&&(capturedGliLight||gliHeadlightAim(p,car,state))){setHeadlightControl(car,state,"power",p);return;}
     if(gliDriver&&!aimedStalk&&looksAtShifter(p,car)){shiftDriver(p,car,state);return;}
     // The engine may report the shifter proxy first along this sightline.
     // Intention is the visible rocker under the crosshair, not that proxy.
     const explicitCabin=[HAZARD,HEADLIGHT,STALK,SHIFTER,IGNITION,IGNITION_LOCK,TURN_UPPER,TURN_LOWER,WIPER_STALK].includes(type);
     const rayStalk=aimedStalk??preciseStalkTarget(p,car,state);
     const stalkTarget=rayStalk??(stalkAction(type)!==undefined&&(!profileFor(car).wheelPlaques||eligibleTouchPlayer(p))?type:undefined);
     if(stalkTarget){
      if(stalkTarget===TURN_UPPER||stalkTarget===TURN_LOWER){runStalkAction(stalkTarget,p,car,state);return;}
      if(gliDriver&&rayStalk){runStalkAction(rayStalk,p,car,state);return;}
      if(eligibleTouchPlayer(p)){dashState(p,mounted).quiet=false;openMobileControls(p,car,mounted,state);}
      else runStalkAction(stalkTarget,p,car,state);
      return;
     }
     if(type===IGNITION_LOCK||looksAtWheelKey(p,car,state)||(!wheelControlRow(car,IGNITION_LOCK)&&!explicitCabin&&type!==IGNITION&&looksAtIgnition(p,car,state,profileFor(car).ignitionLock,.072))){
      toggleIgnition(p,car,state);return;
     }
     const gliPrecise=!!profileFor(car).headSize, touchCabin=eligibleTouchPlayer(p);
      const hornAim=gliPrecise?looksAtGliCabinControl(p,car,state,IGNITION):looksAtIgnition(p,car,state);
      if((type===IGNITION&&(!gliPrecise||touchCabin||hornAim))||(hornAim&&(!explicitCabin||holdingMatchingKey(p,car)))){
      physicalWheelControl(p,car,state,keyAtClick,emptyAtClick);
      return;
     }
     const hazardAim=gliPrecise?looksAtGliCabinControl(p,car,state,HAZARD):looksAtCabinTarget(p,car,profileFor(car).hazard);
      const hazardHit=(type===HAZARD&&(!gliPrecise||touchCabin||hazardAim))||hazardAim;
     const lightAim=gliPrecise?looksAtGliCabinControl(p,car,state,HEADLIGHT):looksAtCabinTarget(p,car,profileFor(car).head);
     const powerHit=(type===HEADLIGHT&&(!gliPrecise||touchCabin||lightAim))||lightAim;
          const shiftHit=type===SHIFTER||looksAtShifter(p,car);
     if(eligibleTouchPlayer(p)&&(hazardHit||shiftHit||powerHit)){
      dashState(p,mounted).quiet=false;openMobileControls(p,car,mounted,state);
     }
     else if(hazardHit)toggleHazard(car,state,p);
     else if(powerHit&&(!gliPrecise||looksAtGliCabinControl(p,car,state,HEADLIGHT)))setHeadlightControl(car,state,"power",p);
     else if(shiftHit&&(!gliPrecise||looksAtShifter(p,car)))shiftDriver(p,car,state);
    }
    return;
   }
   if([SHIFTER,HAZARD,HEADLIGHT,STALK,IGNITION,IGNITION_LOCK,TURN_UPPER,TURN_LOWER,WIPER_STALK].includes(type))return;
   const directDoor=DOOR_IDS[type], directSeat=SEAT_IDS[type];
   if(directSeat&&(!car.getProperty(NS+directSeat)||seatsOccupied(car,directSeat).taken))return;
   const hit=(!directDoor&&!directSeat)?section(p,car):undefined;
   const k=intendedSeat??directDoor??directSeat??hit?.key;
   if(!k)return;
   const key=p.id+":"+car.id+":door_input", now=system.currentTick;
   // One physical click can be reported by both a moving latch and the body.
   // Debounce across doors of this car, not independently by target bone.
   if((click.get(key)??-999)+6>now)return;
   const vel=car.getVelocity();
   if(Math.hypot(vel.x,vel.z)>.03)return;
   click.set(key,now);
   const open=car.getProperty(NS+k);
   const aimAt=open?(directSeat?"seat":directDoor&&FOLLOW_TARGETS[target.typeId]?"door":openDoorAim(p,car,k)):undefined;
   const board= intendedSeat===k||open&&!p.isSneaking&&aimAt!=="door"&&
      (directSeat||aimAt==="seat"||(!directDoor&&hit?.seat));
   if(k==="trunk"||!board){toggle(car,k,p);return;}
   if(isWreck(state)){actionHint(p,"durability_empty");return;}
   boardSeat(p,car,k,assigned=>{joinGrace.delete(p.id);saveSeat(p,car,assigned);if(car.getProperty(NS+k))toggle(car,k);actionHint(p,"board_"+assigned);});
  }catch(e){console.warn("[Santana interact] "+e);}
 });
});

const onboard=new Map(), seatRestore=new Map(), clearRideLater=new Map(), presentPlayers=new Set();
const DISMOUNT_LEASE=NS+"door_dismount_restore_v1", doorExitRequests=new Map(), stuckDoorTaps=new Map();
const JUMP_LEASE=NS+"door_jump_restore_v1";
function updateDoorJump(p,hold){
 try{
  const input=p.inputPermissions, cat=InputPermissionCategory.Jump;
  if(cat===undefined||!input)return;
  if(hold){
   if(!input.isPermissionCategoryEnabled(cat))return;
   p.setDynamicProperty(JUMP_LEASE,true);
   input.setPermissionCategory(cat,false);
  }else if(p.getDynamicProperty(JUMP_LEASE)===true){
   input.setPermissionCategory(cat,true);
   p.setDynamicProperty(JUMP_LEASE,undefined);
  }
 }catch{}
}
function holdDoorDismount(p){
 updateDoorJump(p,true);
 try{
  const input=p.inputPermissions, cat=InputPermissionCategory.Dismount;
  if(cat===undefined||!input?.isPermissionCategoryEnabled(cat))return;
  // Journal ownership before switching the permission, so reload and rejoin can restore it.
  p.setDynamicProperty(DISMOUNT_LEASE,true);
  input.setPermissionCategory(cat,false);
 }catch{}
}
function releaseDoorDismount(p){
 updateDoorJump(p,false);
 try{
  if(p.getDynamicProperty(DISMOUNT_LEASE)!==true)return;
  p.inputPermissions.setPermissionCategory(InputPermissionCategory.Dismount,true);
  p.setDynamicProperty(DISMOUNT_LEASE,undefined);
 }catch{}
}
function clearDoorExitState(id){
 if(typeof handBrakePresses!=="undefined")handBrakePresses.delete(id);
 shiftCameraEdges.delete(id);
 doorExitRequests.delete(id);stuckDoorTaps.delete(id);
}
function sameSeat(p,car,seat,door){
 if(!p?.isValid||!car?.isValid||nativeSeats.pending(p))return false;
 const live=playerSeat(p);
 return live.car?.id===car.id&&live.seat?.id===seat.id&&live.door===door;
}
function exitTapCount(s,door){
 if(!s)return 1;
 if(s.overturned||isBurning(s))return 5;
 const side=regionLevel(s.regionWear?.[door.endsWith("_l")?2:3]??0);
 if(side>=3)return 5;
 if(side===2)return 4;
 if((s.impactUntil??0)>system.currentTick||s.collisionRebound||s.collisionSkid||s.crashAirborne)return 3;
 return 1;
}
// Door-specific, terrain-supported landing. Never search across to a different door.
function doorExitCandidates(car,seat,door){
 const a=aim(car),o=car.location,row=nativeSeats.slotPos(car,door);
 let side=door.endsWith("_l")?-1:1;
 const state=cars.get(car.id)?.s;
 // On the roof, the physical left door is on the right of the upright
 // chassis. Side rest uses the rolled handle's lateral location, while
 // retaining the same logical door, ground and headroom validation.
 if(state?.overturned&&!state.rollover){
  const n=localRollVector(side,0,state.overturned);
  if(Math.abs(n.x)>.5)side=Math.sign(n.x);
  else{const q=innerDoorPoint(car,state,door),offset=(q.x-o.x)*a.right.x+(q.z-o.z)*a.right.z;if(Math.abs(offset)>.025)side=Math.sign(offset);}
 }
 const se=nativeSeats.enabled(seat)&&row?{x:o.x+row[2]*a.forward.x-row[0]*a.right.x,z:o.z+row[2]*a.forward.z-row[0]*a.right.z}:seat.location;
 const fore=(se.x-o.x)*a.forward.x+(se.z-o.z)*a.forward.z;
 const ox=a.right.x*side,oz=a.right.z*side,dim=car.dimension;
 const minRadius=Math.max(1.69,(a.profile.halfWidth??1.1)+.46);
 const opts={includeLiquidBlocks:true,includePassableBlocks:false};
 const topAt=(x,z)=>{
  const h=driveRay(dim,{x,y:o.y+1.45,z},{x:0,y:-1,z:0},{...opts,maxDistance:4});
  if(!h?.block||h.face!=="Up"||h.block.isLiquid||drivePassable(h.block))return undefined;
  const fy=h.faceLocation?.y;if(!Number.isFinite(fy))return undefined;
  const y=h.block.location.y+(Math.abs(fy)<1e-6?1:fy);
  return y>=o.y-1.65&&y<=o.y+1.35?y:undefined;
 };
 const result=[];
 for(const extra of [0,.28,.55])for(const shift of [0,-.32,.32]){
  try{
   const radius=minRadius+extra,x=o.x+a.forward.x*(fore+shift)+ox*radius,z=o.z+a.forward.z*(fore+shift)+oz*radius;
   const feet=[[0,0],[.29,.29],[-.29,.29],[.29,-.29],[-.29,-.29]];
   const floors=feet.map(([dx,dz])=>topAt(x+dx,z+dz));
   if(floors.some(v=>v===undefined))continue;
   const floor=Math.max(...floors);if(floor-Math.min(...floors)>.51)continue;
   const exit={x,y:floor+.025,z};
   // Validate standing-height clearance across the complete player footprint.
   const clear=feet.every(([dx,dz])=>[.075,.85,1.72].every(dy=>{
    const b=dim.getBlock({x:x+dx,y:exit.y+dy,z:z+dz});
    if(!b||b.isLiquid)return false;
    if(b.isAir||drivePassable(b))return true;
    // Partial ground blocks can legally contain feet above their collision top.
    return !b.isSolid&&dy===.075&&Math.floor(floors[feet.findIndex(f=>f[0]===dx&&f[1]===dz)])===b.location.y;
   }));
   if(!clear)continue;
   // Ensure the path at door sill height can reach the candidate without crossing a wall.
   const startRadius=Math.max(.9,minRadius-.55),d=radius-startRadius;
   let route=true;
   for(const height of [.45,1.35]){
    const start={x:o.x+a.forward.x*(fore+shift)+ox*startRadius,y:Math.max(o.y+.3,floor)+height,z:o.z+a.forward.z*(fore+shift)+oz*startRadius};
    const hit=driveRay(dim,start,{x:ox,y:0,z:oz},{...opts,maxDistance:Math.ceil(d)});
    if(hit?.block){
     const bx=hit.block.location.x+(hit.face==="East"?1:hit.face==="West"?0:(hit.faceLocation?.x??.5)),bz=hit.block.location.z+(hit.face==="South"?1:hit.face==="North"?0:(hit.faceLocation?.z??.5));
     const dist=(bx-start.x)*ox+(bz-start.z)*oz;
     if(dist>=-.01&&dist<=d+.32){route=false;break;}
    }
   }
   if(route)result.push({exit,ox,oz});
  }catch{}
 }
 return result;
}
function blockedDoorExit(p){
 try{p.onScreenDisplay.setActionBar({rawtext:[{text:"§e"} ,{translate:"action.interact.xiyi_santana.door_exit_blocked"}]});}catch{}
}
function requestDoorExit(p,car,seat,door){
 if(!sameSeat(p,car,seat,door))return false;
 const s=cars.get(car.id)?.s, t=system.currentTick;
 if(s?.rollover){actionHint(p,"righting_wait");return false;}
 const priorRequest=doorExitRequests.get(p.id);
 if(priorRequest&&t<=priorRequest.until)return false;
 const need=exitTapCount(s,door), key=car.id+":"+door;
 let taps=stuckDoorTaps.get(p.id);
 if(!taps||taps.key!==key||t-taps.last>100)taps={key,done:0,last:-Infinity,need};
 if(t-taps.last<5)return false;
 taps.need=Math.max(taps.need,need);
 taps.done++;taps.last=t;
 if(taps.done<taps.need){
  stuckDoorTaps.set(p.id,taps);
  try{p.onScreenDisplay.setActionBar({translate:"action.interact.xiyi_santana.door_jammed",with:[String(taps.done),String(taps.need)]});}catch{}
  return false;
 }
 stuckDoorTaps.delete(p.id);
 try{
  const ride=seat.getComponent(RIDE);
  if(!ride?.getRiders().some(r=>r.id===p.id))return false;
   const candidates=doorExitCandidates(car,seat,door);
   // An absent calibrated landing is not a reason to refuse ejection; native placement is the fallback.
   const vel=car.getVelocity();
   doorExitRequests.set(p.id,{seat,car,door,vx:vel.x,vz:vel.z,until:t+12,candidates});
  ride.ejectRider(p);
   if(nativeSeats.enabled?.(car)&&seat.id===car.id)nativeSeats.forgetRole?.(car,p);
   return true;
 }catch(err){
  doorExitRequests.delete(p.id);console.warn("[Santana door release] "+err);
  return false;
 }
}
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
const CAR_KEY_ITEM=NS+"santana_key", JETTA_KEY_ITEM="xiyi_jetta:gli_key", CAR_BADGE_ITEM=NS+"santana_badge";
function keyItemFor(car){return car.typeId==="xiyi_jetta:gli_2025"?JETTA_KEY_ITEM:CAR_KEY_ITEM;}
function isCarKey(item){return item?.typeId===CAR_KEY_ITEM||item?.typeId===JETTA_KEY_ITEM;}
function modernizeCarKey(item,car){if(!isCarKey(item)||item.typeId===keyItemFor(car))return item;const out=bindKeyStack(new ItemStack(keyItemFor(car),1),car);try{for(const p of item.getDynamicPropertyIds())out.setDynamicProperty(p,item.getDynamicProperty(p));}catch{}if(typeof item.nameTag==="string")out.nameTag=item.nameTag;try{out.setLore(item.getRawLore?.()??item.getLore?.()??[]);}catch{}return out;}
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
 const riders=nativeSeats.enabled(car)?[...car.getComponent(RIDE).getRiders(),...vehicleParts(car)]:car.getComponent(RIDE)?.getRiders()??[];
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
 const replacement=new ItemStack(keyItemFor(car),1);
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
 if(!isCarKey(item))return undefined;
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
 if(claimForms.has(p.id)||sprayPanels.has(p.id))return;
 const online=world.getAllPlayers().filter(q=>q.isValid).sort((a,b)=>a.id===p.id?-1:b.id===p.id?1:a.name.localeCompare(b.name));
 if(!online.length)return;
 const ids=online.map(q=>q.id),token={car:car.id,slot:held.slot};
 claimForms.set(p.id,token);
 const valid=()=>claimForms.get(p.id)===token&&p.isValid&&car.isValid&&isVehicleAdmin(p)&&!ownerId(car)&&
  p.dimension.id===car.dimension.id&&Math.hypot(p.location.x-car.location.x,p.location.y-car.location.y,p.location.z-car.location.z)<=7&&
  !riddenEntity(p)&&recoveryParked(car,state);
 const finish=()=>{if(claimForms.get(p.id)===token){claimForms.delete(p.id);unlockPaintCamera(p);}};
 // Native claim forms need neither overlay camera lock nor manual touch capture.
 system.runTimeout(()=>{
  if(claimForms.get(p.id)!==token)return;
  finish();try{if(p.isValid)uiManager.closeAllForms(p);}catch{}
 },1200);
 // Five player rows per page guarantee every choice remains touchable, including
 // on a small screen. Preserve original snapshot IDs across page transitions.
 const size=5,pages=Math.ceil(ids.length/size);
 function showPage(page){
  if(!valid()){finish();return;}
  const form=new ActionFormData().title({translate:"action.interact.xiyi_santana.key_claim_title"}).body({translate:"action.interact.xiyi_santana.key_claim_warning"});
  const choices=online.slice(page*size,(page+1)*size).map(q=>({id:q.id,text:q.name}));
  if(page>0)choices.push({page:page-1,text:{translate:"action.interact.xiyi_santana.key_claim_previous"}});
  if(page+1<pages)choices.push({page:page+1,text:{translate:"action.interact.xiyi_santana.key_claim_next"}});
  choices.push({text:{translate:"xiyi_santana.paint.cancel"}});
  for(const c of choices)form.button(c.text);
  try{
   form.show(p).then(result=>{
    if(!valid()||result.canceled||!Number.isInteger(result.selection)){finish();return;}
    const choice=choices[result.selection];
    if(Number.isInteger(choice?.page)){system.runTimeout(()=>showPage(choice.page),2);return;}
    if(!choice?.id){finish();return;}
    const target=world.getAllPlayers().find(q=>q.isValid&&q.id===choice.id);
    if(!target){actionHint(p,"key_claim_offline");finish();return;}
    const nowHeld=heldKey(p),live=cars.get(car.id)?.s;
    if(nowHeld&&nowHeld.slot===token.slot&&typeof nowHeld.binding!=="string"&&live?.ready)
     recoverVehicleKey(p,car,live,nowHeld,target,true);
    finish();
   }).catch(err=>{finish();console.warn("[Vehicle owner claim form] "+err);});
  }catch(err){finish();console.warn("[Vehicle owner claim form] "+err);}
 }
 showPage(0);
}
const VEHICLE_LOCK_DOORS=["door_front_l","door_front_r","door_rear_l","door_rear_r","trunk"];
function vehicleReadyToLock(car,s,tick=system.currentTick){
 return VEHICLE_LOCK_DOORS.every(k=>car.getProperty(NS+k)!==true&&(s.doorCloseUntil?.[k]??0)<=tick);
}
function confirmRemoteLock(car,s,locked,now=system.currentTick){
 s.unlockFlashPulses=locked?1:2;s.unlockFlashPending=false;s.unlockFlashStart=now;
 syncVehicleVisualFlags(car,s);
 set(car,s,"hazard_filament",Math.round(hazardCycleFrame(0,car.typeId==="xiyi_jetta:gli_2025")*1024)/1024);
 {
  try{car.dimension.playSound(NS+"remote_horn",chassisPoint(car,s,[0,.83,profileFor(car).front*.9]),{volume:.56,pitch:1});}
  catch{try{car.dimension.playSound(NS+"remote_horn",car.location,{volume:.56,pitch:1});}catch{}}
 }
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
 const refreshed=modernizeCarKey(held.item,car);if(refreshed!==held.item)try{held.inv.setItem(held.slot,refreshed);}catch{}
 const next=!lockedCar(car);
 if(next&&!vehicleReadyToLock(car,state,now)){actionHint(p,"key_close_doors_first");return;}
 car.setDynamicProperty(KEY_LOCKED,next);
 confirmRemoteLock(car,state,next,now);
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
 const stack=bindKeyStack(new ItemStack(keyItemFor(car),1),car);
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
 if(s.unlockFlashPending){s.unlockFlashPending=false;s.unlockFlashStart=now;}
 const age=s.unlockFlashStart===undefined?-1:now-s.unlockFlashStart;
 if(age>=0&&age<HAZARD_PERIOD*(s.unlockFlashPulses??2))return age;
 const was=s.unlockFlashStart!==undefined;
 s.unlockFlashStart=undefined;s.unlockFlashPulses=undefined;
 // Remove the confirmation override and resume a fresh normal cycle, if
 // a regular turn signal/hazard remains enabled.
 if(was)s.hazardEpoch=undefined;
 if(was||((car.getComponent("minecraft:mark_variant")?.value??0)%2===1))
  syncVehicleVisualFlags(car,s);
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
 if(deadEntity?.typeId==="minecraft:player"){releaseDoorDismount(deadEntity);clearDoorExitState(deadEntity.id);onboard.delete(deadEntity.id);joinGrace.delete(deadEntity.id);forgetSeat(deadEntity);}
});
world.afterEvents?.playerSpawn?.subscribe(({player,initialSpawn})=>{
 resetPlayerEngineAudio(player.id,system.currentTick);
 releaseDoorDismount(player);clearDoorExitState(player.id);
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
 dropPlayerEngineAudio(playerId);
 clearDoorExitState(playerId);
 for(const [id,f] of fuelSessions)if(f.p.id===playerId)finishFuel(id,"fuel_gun_stopped",false);
 for(const [id,f] of canSessions)if(f.p.id===playerId)finishCan(id,"fuel_gun_stopped",false);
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
 if(isWreck(state)){forgetSeat(p);return;}
 if(nativeSeats.enabled(car)){
  const current=riddenEntity(p);
  if(nativeSeats.pending(p))return;
  if(current?.id===car.id){
   const logical=nativeSeats.role(car,p);if(logical){rec.door=logical;rec.attempted=true;}
   return;
  }
  if(current){
   if(SEAT_IDS[current.typeId]!==rec.door)return;
   const owner=current.getDynamicProperty(NS+"owner");
   if(owner!==rec.vehicle&&owner!==car.id)return;
   if(getCar(current)&&getCar(current).id!==car.id)return;
   try{current.getComponent(RIDE)?.ejectRider(p);}catch{}
   return;
  }
  const requested=rec.door;
   boardSeat(p,car,requested,assigned=>{rec.door=assigned;rec.attempted=true;if(car.getProperty(NS+requested))toggle(car,requested);});
  return;
 }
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
 noteEngineSeatRestored(p.id,now);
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
   const speed=Math.hypot(v.vx,v.vz);
   let placedAtDoor=false,ox=0,oz=0;
   // Recalculate against current car position; the native eject can finish one tick later.
   for(const {exit,ox:dx,oz:dz} of doorExitCandidates(car,v.seat,v.door)){
    try{if(p.tryTeleport(exit,{dimension:car.dimension,checkForBlocks:true})){placedAtDoor=true;ox=dx;oz=dz;break;}}catch{}
   }
   // No safe door landing: keep the native dismount position rather than forcing a remount.
   if(!car.getProperty(NS+v.door))toggle(car,v.door);
   actionHint(p,"left_vehicle");
   if(speed>.045){
   const vel=p.getVelocity(),factor=Math.min(1,1.16/speed);
   const boost=placedAtDoor?clamp(speed*.22,.08,.15):0;
   p.applyImpulse({x:v.vx*factor+ox*boost-vel.x,y:Math.max(0,.135-vel.y),z:v.vz*factor+oz*boost-vel.z});
  }
 }catch(e){console.warn("[Santana exit] "+e);}
}
// A rendered player can lose transient playAnimation controllers after the
// pause/menu or camera transition while the server rider remains unchanged.
// The role marker runs independently of the visually blended pose.
function nativeHandsEmpty(p){
 try{const eq=p.getComponent("minecraft:equippable");return !!eq&&emptyMainHand(p)&&!eq.getEquipment(EquipmentSlot.Offhand);}catch{return false;}
}
function playNativeHandRole(p,seat,mode){
 p.playAnimation("animation.xiyi_santana.native_hand_role_"+mode,{
  players:[p],controller:"controller.animation.xiyi_santana.native_hand_role",blendOutTime:0,
  stopExpression:"!query.is_riding_any_entity_of_type('"+seat.typeId+"')"
 });
}
function nativeHandViewBin(p,car){
 const f=aim(car).forward,rot=p.getRotation(),view=worldViewYaw(p,rot.y);
 const cy=angle(Math.atan2(-f.x,f.z)*180/Math.PI);
 if(!Number.isFinite(view)||!Number.isFinite(cy))return 30;
 // Limit the pose correction to the existing native seat hemisphere, not
 // a full world heading. This never writes player camera rotation.
 return Math.round(clamp(angle(view-cy),-90,90)/3)+30;
}
function syncNativeHandView(p,car,ride){
 try{
  if(ride.door!=="door_front_l"||!stillDriver(p,car,ride.seat))return;
  const tick=system.currentTick,wall=Date.now(),state=cars.get(car.id)?.s;
  const paused=ride.nativeHandsWall!==undefined&&wall-ride.nativeHandsWall>350;
  ride.nativeHandsWall=wall;
  const native=cabinMode(p)==="vanilla"&&!savedBool(p,chaseOwn)&&!savedBool(p,rolloverOwn)&&!state?.rollover&&!state?.overturned;
  const mode=native?(nativeHandsEmpty(p)?"empty":"item"):"off";
  const changed=ride.nativeHandsMode!==mode;
  const refresh=changed||paused||tick>=(ride.nativeHandsNext??0);
  const poseRefresh=changed||paused||tick>=(ride.nativePoseNext??0);
  if(mode!=="empty"){
   if(refresh){
    playNativeHandRole(p,ride.seat,mode);
    ride.nativeHandsMode=mode;ride.nativeHandsNext=tick+20;ride.nativePoseNext=0;ride.nativeViewBin=undefined;
   }
   return;
  }
  // Initialise the exact current steering and body pose before making the
  // hands visible. A pause/rejoin may have discarded any of these values.
  if(poseRefresh){
   ride.handSteerBin=undefined;ride.bodyYawBin=undefined;
   syncSeatBodyYaw(p,car,ride);syncSteeringHands(p,car,ride);
   ride.nativeViewBin=undefined;
  }
  const bin=nativeHandViewBin(p,car);
  if(refresh||poseRefresh||(ride.nativeViewBin!==bin&&tick-(ride.nativeViewTick??-999)>=2)){
   // One controller now sets both the local driver marker and its measured
   // vehicle-relative yaw. 0 degrees is the neutral wheel-facing pose.
   // Looking sideways changes only projection, never the player's camera.
   p.playAnimation("animation.xiyi_santana.native_view_"+bin,{
    players:[p],controller:"controller.animation.xiyi_santana.native_hand_role",blendOutTime:0,
    stopExpression:"!query.is_riding_any_entity_of_type('"+ride.seat.typeId+"')"
   });
   ride.nativeViewBin=bin;ride.nativeViewTick=tick;
  }
  // Marker/angle maintenance need not restart the visible pose.
  if(poseRefresh){playNativeDriverHands(p);ride.nativePoseNext=tick+40;}
  if(refresh||poseRefresh){ride.nativeHandsMode=mode;ride.nativeHandsNext=tick+20;}
 }catch(err){ride.nativeHandsNext=system.currentTick+20;if(!ride.nativeHandsWarn){ride.nativeHandsWarn=true;console.warn("[Santana native hands recovery] "+err);}}
}
function playNativeDriverHands(p){
 const active=playerSeat(p);
 const mountType=active.seat?.typeId??(NS+"seat_front_l");
 const model=active.car?.typeId==="xiyi_jetta:gli_2025"?"gli":"santana";
 p.playAnimation("animation.xiyi_santana.native_driver_hands_"+model,{
  players:[p],controller:"controller.animation.xiyi_santana.native_hands",
  blendOutTime:0,
  stopExpression:"!query.is_riding_any_entity_of_type('"+mountType+"')"
 });
}
function playSeatPose(p,door){
 const driver=door==="door_front_l";
 const type=playerSeat(p).seat?.typeId??(NS+"seat_"+door.slice(5));
 try{
  p.playAnimation(driver?"animation.xiyi_santana.driver_hands":"animation.xiyi_santana.passenger_body",{
   controller:"controller.animation.xiyi_santana.seat_pose",
   blendOutTime:.12,
   // Client evaluation stops the pose immediately when this exact seat
   // type is no longer ridden, including ordinary mounts and other mods.
   stopExpression:"!query.is_riding_any_entity_of_type('"+type+"')"
  });
  if(driver){const ride=onboard.get(p.id);if(ride){syncNativeHandView(p,ride.car,ride);queueNativeHandRestore(p);}}
   else {const mounted=playerSeat(p).seat;if(mounted)playNativeHandRole(p,mounted,"off");
    p.playAnimation("animation.xiyi_santana.native_passenger_hands_reset",{players:[p],controller:"controller.animation.xiyi_santana.native_hands",blendOutTime:.10,stopExpression:"!query.is_riding_any_entity_of_type('"+type+"')"});}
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
 let observed=previous?angle(viewYaw-previous.viewYaw):0;
 let nativeScore=previous?.nativeScore??0;
 // If the previous scripted rotation applied in the next tick rather than
 // synchronously, remove only that known motion from this observation.
 if(previous?.pending){
  const deferred=angle(observed-previous.pending);
  const residual=v=>Math.min(Math.abs(v),Math.abs(angle(v-turn)));
  if(residual(deferred)+.035<residual(observed))observed=deferred;
 }
 // At low speeds (<.3 deg/tick), the old .30 deg equality tolerance
 // falsely classified a stationary world view as following the car.
 const threshold=Math.max(.018,Math.min(.12,Math.abs(turn)*.27));
 let correction=0;
 if(previous&&Math.abs(turn)>.018&&Math.abs(turn)<15){
  const followed=Math.abs(angle(observed-turn))<=threshold;
  const staticWorld=Math.abs(observed)<=threshold;
  if(followed&&!staticWorld)nativeScore=Math.min(2,nativeScore+1);
  else if(staticWorld&&!followed)nativeScore=Math.max(-2,nativeScore-1);
  // Clear evidence wins immediately. Only use history for mixed user
  // input, because native motion and manual look arrive in one value.
  if(staticWorld&&!followed||!followed&&nativeScore<=0)correction=turn;
 }
 let relative=angle(viewYaw+correction-carYaw);
 if(previous&&Math.abs(relative)>90){
  const last=angle(previous.viewYaw-previous.carYaw);
  if(Math.abs(last)>=89&&Math.sign(relative)!==Math.sign(last))relative=90*Math.sign(last);
 }
 return {yaw:angle(carYaw+clamp(relative,-90,90)),nativeScore,turnCorrection:correction};
}
function worldViewYaw(p,fallback){
 const v=p.getViewDirection();
 return Math.hypot(v.x,v.z)>.0001?angle(Math.atan2(-v.x,v.z)*180/Math.PI):angle(fallback);
}
function syncSeatViewYaw(p,car,ride){
 // Native rideable controls look direction without scripted setRotation feedback.
 // Only legacy nested-seat vehicles need yaw compensation.
 if(ride.seat?.id===car.id&&nativeSeats.enabled(car)){ride.viewYawState=undefined;return;}
 try{
  if((ride.door==="door_front_l"&&cabinMode(p)==="chase")||
     savedBool(p,chaseOwn)||savedBool(p,rolloverOwn)||cars.get(car.id)?.s.rollover){
   ride.viewYawState=undefined;return;
  }
  const forward=aim(car).forward,rot=p.getRotation();
  const carYaw=angle(Math.atan2(-forward.x,forward.z)*180/Math.PI);
  const viewYaw=worldViewYaw(p,rot.y);
  if(!Number.isFinite(carYaw)||!Number.isFinite(viewYaw)||!Number.isFinite(rot.y))return;
  const state=ride.viewYawState,next=cabinViewYaw(state,carYaw,viewYaw);
  const turn=next.turnCorrection,limit=angle(next.yaw-viewYaw-turn);
  // Mounted iOS calibration had inverse supplemental setRotation. Keep
  // that default but learn the observed sign if a runtime applies the
  // command synchronously; no permanent guessed score masks slow turns.
  let sign=state?.commandSign??-1;
  let command=angle(limit+sign*turn),post=viewYaw,pending=0;
  if(Math.abs(command)>.015){
   p.setRotation({x:rot.x,y:angle(rot.y+command)});
   post=worldViewYaw(p,p.getRotation().y);
   const response=angle(post-viewYaw);
   if(Math.abs(limit)<.02&&Math.abs(turn)>.025&&Math.abs(response)>.02&&
       Math.abs(Math.abs(response)-Math.abs(command))<=Math.max(.04,Math.abs(command)*.20)){
    const responseSign=Math.sign(response*command);
    sign=responseSign;
    const remaining=angle(next.yaw-post);
    if(Math.abs(remaining)>.025){
     const r=p.getRotation();p.setRotation({x:r.x,y:angle(r.y+sign*remaining)});
     post=worldViewYaw(p,p.getRotation().y);
    }
   }
   const expected=angle(next.yaw-post);
   if(Math.abs(expected)>.025&&Math.abs(response)<.02)pending=expected;
  }
  // Never save the hoped-for yaw as an observation, which caused the
  // stale native-follow confidence and eventual missing compensation.
  ride.viewYawState={carYaw,viewYaw:post,nativeScore:next.nativeScore,commandSign:sign,pending};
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
  const bin=Math.round(steer*100)+100;
  if(ride.handSteerBin===bin)return;
  p.playAnimation("animation.xiyi_santana.hand_steer_"+bin,{
   controller:"controller.animation.xiyi_santana.hand_steer_sync",
   blendOutTime:0,
   stopExpression:"!query.is_riding_any_entity_of_type('"+ride.seat.typeId+"')"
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
  if(nativeSeats.pending(p))continue;
  const {seat,door,car}=playerSeat(p);
  let v=onboard.get(p.id);
  // Native shape can be temporarily compressed. Do not fire exit logic or
  // write a wrong record until the four slots are again verified.
  if(car&&!door){const pending=seatRestore.get(p.id);if(pending&&restoreCarMatches(car,pending))tryResumeSeat(p,pending);continue;}
  if(!car){
   const posePending=v&&seatPosePending.get(v.seat.id);
   if(posePending?.player.id===p.id&&system.currentTick<=posePending.tick+1)continue;
   raceHud.leave(p,system.currentTick);
   clearRolloverCamera(p);clearChase(p);releaseTouchDash(p);releaseHudEditor(p);clearCockpit(p);
   releaseDoorDismount(p);
   const deliberate=doorExitRequests.get(p.id);
   clearDoorExitState(p.id);
   if(deliberate&&system.currentTick<=deliberate.until&&!seat){
    onboard.delete(p.id);forgetSeat(p);doorExit(p,deliberate);continue;
   }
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
  if(!suppressRaceHud.has(p.id)&&(system.currentTick%4===0||!v)){const s=cars.get(car.id)?.s;if(s?.conditionLoaded){let gear=0;try{gear=Number(car.getProperty(NS+"gear"))||0;}catch{}raceHud.tick(p,s,gear,system.currentTick,profileFor(car).maxSpeedKph);}}
  unlockPaintCamera(p); // Release only our own stale paint-panel camera lock.
  holdDoorDismount(p);
  if((doorExitRequests.get(p.id)?.until??Infinity)<system.currentTick)doorExitRequests.delete(p.id);
  clearRideLater.delete(p.id);
  const pending=seatRestore.get(p.id);
  if(pending)confirmSeatRestore(p,car,seat,door,pending);
  else joinGrace.delete(p.id);
  if(!v||v.seat.id!==seat.id||v.door!==door){
   v={seat,car,door,vx:0,vz:0};
   onboard.set(p.id,v);
   saveSeat(p,car,door);
   playSeatPose(p,door);
   const side=cars.get(car.id)?.s.overturned;if(side)playOverturnedRider(p,seat,side);
  }
  // Passengers get only the compact door button; the driver keeps the dashboard.
  pollShiftCamera(p,car,seat,door);
  updateSeatCamera(p,car,seat,door);
  syncSeatViewYaw(p,car,v);
  syncSeatBodyYaw(p,car,v);
  if(door==="door_front_l"){syncSteeringHands(p,car,v);syncNativeHandView(p,car,v);}
  if(retainTouchDash(p)){
   const dash=dashState(p,seat,door),s=cars.get(car.id)?.s;
   resumeAfterHotbar(p,dash);
   if(s?.ready&&!dash.quiet&&!dash.hotbarPause&&dash.due<=system.currentTick)openMobileControls(p,car,seat,s);
  }else if(touchDash.has(p.id))releaseTouchDash(p);
  const n=car.getVelocity();v.vx=n.x;v.vz=n.z;
 }
 for(const id of presentPlayers)if(!online.has(id)){suppressRaceHud.delete(id);
  hudEditors.delete(id);clearDoorExitState(id);presentPlayers.delete(id);joinGrace.delete(id);onboard.delete(id);seatRestore.delete(id);clearRideLater.delete(id);rolloverViews.delete(id);
 }
 raceHud.prune(online);
}

function stopEngineVoice(voice){
 try{voice?.handle?.stop?.();}catch{}
 if(voice?.listeners){for(const v of voice.listeners.values())stopEngineVoice(v);voice.listeners.clear();}
}
// SoundInstance is scoped to the live client session; server tracking is not
// confirmation that a player who is still loading the world heard the packet.
const engineAudioSessions=new Map();
function forgetEngineListener(playerId){
 for(const row of sound.values()){
  const voice=row.listeners?.get(playerId);
  if(voice){stopEngineVoice(voice);row.listeners.delete(playerId);}
 }
}
function resetPlayerEngineAudio(playerId,now){
 forgetEngineListener(playerId);
 const session={spawnAt:now,readyAt:now+30,seatRestored:false};
 engineAudioSessions.set(playerId,session);return session;
}
function noteEngineSeatRestored(playerId,now){
 const session=engineAudioSessions.get(playerId)??resetPlayerEngineAudio(playerId,now);
 if(session.seatRestored)return;
 session.seatRestored=true;
 // Native seat restore settles after initial spawn; renew the listener once.
 session.readyAt=Math.max(session.readyAt,now+8);
 forgetEngineListener(playerId);
}
function dropPlayerEngineAudio(playerId){
 forgetEngineListener(playerId);engineAudioSessions.delete(playerId);
}
function engineAudioSession(playerId,now){
 return engineAudioSessions.get(playerId)??resetPlayerEngineAudio(playerId,now);
}
function makeEngineListener(s,session){
 // Resume the exact same native infinite-loop source as ordinary ignition.
 // Old forced section playback causes audible decoder/tick boundary transients.
 // Only use finite sections if the native SoundInstance actually lacks controls.
 return {resume:!!(s.resumedEngineAudio||s.startedAt<session.spawnAt)};
}
function engineLoopReady(s,now){return s.phase==="running"&&now-s.startedAt>=IGNITION_SOUND_TICKS;}
const ENGINE_PHASES=30,ENGINE_RADIUS=16;
const ENGINE_RATES=[[4,4],[7,6],[6,5],[5,4],[8,6],[7,5],[6,4],[8,5]];
function engineSpan(target){
 return ENGINE_RATES.reduce((best,pair)=>Math.abs(pair[0]/pair[1]-target)<Math.abs(best[0]/best[1]-target)?pair:best);
}
function engineGain(player,car,pos){
 if(player.dimension.id!==car.dimension.id)return 0;
 // Cabin passengers hear their actual car, not world audio frozen at ignition.
 if(currentlyInEngineCabin(player,car))return 1;
 const p=player.location,dist=Math.hypot(p.x-pos.x,p.y-pos.y,p.z-pos.z);
 return dist>=ENGINE_RADIUS?0:clamp((ENGINE_RADIUS-dist)/4,0,1)/(1+(Math.max(0,dist-.25)/4)**2);
}
function tickEngineListener(row,p,pitch,volume,now,clip=CLIP){
 if(!row.fallback){
  let needsVoice=!row.handle;
  if(!needsVoice&&now-(row.voiceAt??now)>=8)try{needsVoice=row.handle.durationInfo?.isActive===false;}catch{needsVoice=true;}
  if(needsVoice){
   stopEngineVoice(row);
   try{
    const initialVolume=row.resume?volume*.12:volume;
    row.handle=p.playSound(clip,{pitch,volume:initialVolume,loopCount:-1});
    row.voiceAt=now;
    if(typeof row.handle?.setPitch!=="function"||typeof row.handle?.setVolume!=="function"){
     stopEngineVoice(row);row.handle=undefined;row.fallback=true;
    }else{row.lastPitch=pitch;row.lastVolume=initialVolume;}
   }catch{row.fallback=true;}
  }
  if(!row.fallback){
   try{
    if(Math.abs(pitch-row.lastPitch)>.006){row.handle.setPitch(pitch);row.lastPitch=pitch;}
    const ramp=row.resume?Math.min(1,.12+.88*(now-row.voiceAt)/5):1;
    const audible=volume*ramp;
    if(Math.abs(audible-row.lastVolume)>.025){row.handle.setVolume(audible);row.lastVolume=audible;}
    if(ramp===1)row.resume=false;
    return;
   }catch{stopEngineVoice(row);row.handle=undefined;row.fallback=true;}
  }
 }
 if(now<(row.next??0))return;
 const [span,ticks]=engineSpan(pitch);
 // Pre-rendered exact PCM durations; no decoder delay or API pitch rounding.
 // Do not stop/clip a naturally ending prior section at every boundary.
 row.handle=p.playSound(clip+"_section_"+(row.index??0)+"_"+span+"_"+ticks,{pitch:1,volume});
 if(clip===NS+"gli_engine")row.shutdownInitialVolume=volume;
 row.index=((row.index??0)+span)%ENGINE_PHASES;row.next=now+ticks;
}
function responsiveEnginePitch(current,target){
 // One engine source remains attached to the real car/listener. Faster
 // pitch following shortens the audible lag without resetting the voice.
 return current+(target-current)*(target>current?.42:.30);
}
// Single-tick listener index: actual rider is keyed independently of location.
 // No persistent snapshots, nor changes to the phase/handle state machine.
function engineListenerIndex(players){
 const dims=new Map();
 const cell=(x,z)=>Math.floor(x/ENGINE_RADIUS)+":"+Math.floor(z/ENGINE_RADIUS);
 for(const p of players){
  try{
   const dim=p.dimension.id;
   let group=dims.get(dim);
   if(!group){group={players:[],rows:[],cells:new Map(),cabins:new Map()};dims.set(dim,group);}
   group.players.push(p);
  }catch{}
 }
 return dims;
}
function hydrateEngineListenerGroup(group){
 if(group.hydrated)return;
 group.hydrated=true;
 const cell=(x,z)=>Math.floor(x/ENGINE_RADIUS)+":"+Math.floor(z/ENGINE_RADIUS);
 for(const p of group.players){
  try{
   let cabin;try{cabin=playerSeat(p).car?.id;}catch{}
   let pos;try{pos=p.location;}catch{}
   const snap={p,pos,cabin};group.rows.push(snap);
   if(cabin){let list=group.cabins.get(cabin);if(!list){list=[];group.cabins.set(cabin,list);}list.push(snap);}
   if(pos&&Number.isFinite(pos.x)&&Number.isFinite(pos.z)){
    const key=cell(pos.x,pos.z);let list=group.cells.get(key);
    if(!list){list=[];group.cells.set(key,list);}list.push(snap);
   }
  }catch{}
 }
}
function engineListenerCandidates(group,source,carId){
 if(!group)return [];
 hydrateEngineListenerGroup(group);
 if(group.rows.length<=8)return group.rows;
 const cx=Math.floor(source.x/ENGINE_RADIUS),cz=Math.floor(source.z/ENGINE_RADIUS);
 const rows=new Set(group.cabins.get(carId)??[]);
 // Closed 16-block-radius query fits the source cell and its eight XZ neighbours.
 for(let dx=-1;dx<=1;dx++)for(let dz=-1;dz<=1;dz++)
  for(const snap of group.cells.get((cx+dx)+":"+(cz+dz))??[])rows.add(snap);
 return rows;
}
function indexedEngineGain(snap,carId,pos){
 if(snap.cabin===carId)return 1;
 const p=snap.pos;if(!p)return 0;
 const dist=Math.hypot(p.x-pos.x,p.y-pos.y,p.z-pos.z);
 return dist>=ENGINE_RADIUS?0:clamp((ENGINE_RADIUS-dist)/4,0,1)/(1+(Math.max(0,dist-.25)/4)**2);
}
function soundTick(){
 const now=system.currentTick;let listeners;
 for(const [id,row] of sound){
  const rec=cars.get(id);
  if(!rec||!engineLoopReady(rec.s,now)||rec.s.startedAt!==row.startedAt||rec.e.dimension.id!==row.dimension){
   const decay=rec?.s.engineStopSoundAt;
   const age=decay===undefined?99:now-decay;
   if(rec&&rec.s.phase==="off"&&rec.e.dimension.id===row.dimension&&age>=0&&age<3){
    // Three 50ms ticks: the tail's fade-in meets the falling idle rather than
    // resetting to silence. Clip-based fallback voices finish naturally.
    for(const v of row.listeners.values())if(!v.fallback||(rec.e.typeId==="xiyi_jetta:gli_2025"&&typeof v.handle?.setVolume==="function")){
     try{
      const initial=v.fallback?(v.shutdownInitialVolume??v.lastVolume??.88):(v.lastVolume??.88);
      v.handle?.setVolume?.(initial*[.87,.5,.12][age]);
     }catch{}
    }
    continue;
   }
   stopEngineVoice(row);sound.delete(id);
  }
 }
 for(const [id,{e,s}] of cars){
  if(!engineLoopReady(s,now))continue;
  let row=sound.get(id);
  if(!row){row={startedAt:s.startedAt,dimension:e.dimension.id,pitch:1,listeners:new Map()};sound.set(id,row);}
  const throttle=clamp(s.throttle??0,0,1),target=clamp(1+clamp(((s.rpm??700)-700)/5800,0,1)*.43+throttle*.17,1,1.6);
  row.pitch=responsiveEnginePitch(row.pitch,target);
  // Build lazily, after syncRiders(), only when a running engine needs listeners.
  listeners??=engineListenerIndex(world.getPlayers());
  const group=listeners.get(row.dimension);
  if(!group){for(const v of row.listeners.values())stopEngineVoice(v);row.listeners.clear();continue;}
  const source=chassisPoint(e,s,[0,.70,profileFor(e).front*.58]),heard=new Set();
  for(const snap of engineListenerCandidates(group,source,id)){
   const p=snap.p,gain=indexedEngineGain(snap,id,source);if(!(gain>0)||p.isValid===false)continue;
   const audioSession=engineAudioSession(p.id,now);
   // Do not start against the transient seat while rejoining. Confirmed
   // restore refreshes this listener once; normal startup uses the same clip.
   if(now<audioSession.readyAt||seatRestore.has(p.id)&&now-audioSession.spawnAt<60)continue;
   heard.add(p.id);
   let voice=row.listeners.get(p.id);
   if(!voice){voice=makeEngineListener(s,audioSession);row.listeners.set(p.id,voice);}
   const volume=clamp(gain*(.88+.52*throttle+.18*(row.pitch-1)),0,1.55);
   try{tickEngineListener(voice,p,row.pitch,volume,now,e.typeId==="xiyi_jetta:gli_2025"?NS+"gli_engine":CLIP);}
   catch(err){if(!s.soundErr){console.warn("[Santana moving engine] "+err);s.soundErr=true;}}
  }
  for(const [pid,v] of row.listeners)if(!heard.has(pid)){stopEngineVoice(v);row.listeners.delete(pid);}
 }
}

// Temporary light markers are unique to this addon, non-solid and self-expiring.
 // Only create them in existing air; never clear or replace anyone's blocks.
const ROAD_NEAR=NS+"beam_light_near",ROAD_FAR=NS+"beam_light_far";
const roadLights=new Map();
const roadKey=(d,p)=>d.id+":"+p.x+","+p.y+","+p.z;
const roadMarker=b=>b&&(b.typeId===ROAD_NEAR||b.typeId===ROAD_FAR);
const drivePassable=b=>!!b&&(roadMarker(b)||isNonCollidingBlock(b));
const driveRay=(dim,start,dir,options)=>firstPhysicalRay(dim,start,dir,options,drivePassable);
system.beforeEvents?.startup?.subscribe(({blockComponentRegistry})=>{
 blockComponentRegistry.registerCustomComponent(NS+"trace_cleanup",{onTick({block}){try{
  if(roadMarker(block)&&!roadLights.has(roadKey(block.dimension,block.location)))block.setType("minecraft:air");
 }catch{}}});
});
// Shared same-pass cell reads and bounded distant/static tracing cache.
 // World modifications not delivered as events (e.g. /fill) are caught by
 // mandatory periodic re-tracing and per-pass live target validation.
const roadTraceCache=new Map(),roadTraceEpoch=new Map();let roadTraceGlobalEpoch=0;
function invalidateRoadTrace(ev){
 if(!roadTraceCache.size)return;
 try{
  const dim=ev.dimension?.id??ev.block?.dimension?.id;
  if(dim){roadTraceEpoch.set(dim,(roadTraceEpoch.get(dim)??0)+1);return;}
 }catch{}
 roadTraceGlobalEpoch++;
}
for(const event of ["playerPlaceBlock","playerBreakBlock","explosion","pistonActivate"]){
 try{world.afterEvents?.[event]?.subscribe(invalidateRoadTrace);}catch{}
}
function roadLightObserverIndex(){
 const dims=new Map();
 try{
  for(const p of world.getPlayers()){
   const dim=p.dimension.id,at=p.location;
   let rows=dims.get(dim);if(!rows){rows=[];dims.set(dim,rows);}rows.push(at);
  }
  return dims;
 }catch{return undefined;} // fail open: trace now
}
function roadLightObserverNear(observers,dim,o){
 return !observers||(observers.get(dim)??[]).some(p=>Math.hypot(p.x-o.x,p.y-o.y,p.z-o.z)<=48);
}
function roadLightTick(){
 const desired=new Map(),read=new Map(),active=new Set(),now=system.currentTick;
 let observers,observerIndexReady=false;
 function blockAt(dim,pos,key){
  if(read.has(key))return read.get(key);
  const block=dim.getBlock(pos);read.set(key,block);return block;
 }
 for(const [id,{e,s}] of cars){
  if(!s.ready||isWreck(s))continue;
  try{
   const mode=vehicleHeadlight(e,s,lightSwitch(e,s));
   if(!hasRoadBeam(mode))continue;
   active.add(id);
   const a=aim(e).forward,o=e.location,dim=e.dimension;
   // Both beams share the same cell in the front half of the body.
   const inside={x:o.x+a.x*1.5,y:o.y+.83,z:o.z+a.z*1.5};
   const nose={x:o.x+a.x*2.35,y:inside.y,z:o.z+a.z*2.35};
   const basePos={x:Math.floor(inside.x),y:Math.floor(inside.y),z:Math.floor(inside.z)};
   const baseKey=roadKey(dim,basePos),base=blockAt(dim,basePos,baseKey);
   if(!base){roadTraceCache.delete(id);continue;}
   const baseBlocked=!base.isAir&&!roadMarker(base);
   const epoch=roadTraceEpoch.get(dim.id)??0;
   // Do not quantize: even a sub-block translation or yaw change retraces.
   const signature=[dim.id,nose.x,nose.y,nose.z,a.x,a.z,mode,baseKey,baseBlocked].join("|");
   const cached=roadTraceCache.get(id);
   let reuse=cached&&cached.signature===signature&&cached.epoch===epoch&&cached.global===roadTraceGlobalEpoch&&now-cached.at<20;
   if(reuse&&roadTraceCache.size<4)reuse=false; // single/few lamps: avoid observer-query overhead
   if(reuse){
    if(!observerIndexReady){observers=roadLightObserverIndex();observerIndexReady=true;}
    if(roadLightObserverNear(observers,dim.id,o))reuse=false;
   }
   let blocked;
   if(reuse)blocked=cached.blocked;
   else{
    const hit=dim.getBlockFromRay(nose,{x:a.x,y:0,z:a.z},{
     maxDistance:1.5,includeLiquidBlocks:true,includePassableBlocks:false});
    blocked=!!(hit&&!roadMarker(hit.block))||baseBlocked;
    roadTraceCache.set(id,{signature,epoch,global:roadTraceGlobalEpoch,at:now,blocked});
   }
   const pos={...basePos,y:basePos.y+(blocked?1:0)};
   const key=roadKey(dim,pos),want=hasHighBeam(mode)?ROAD_FAR:ROAD_NEAR;
   if(desired.get(key)?.want!==ROAD_FAR)desired.set(key,{dim,pos,want});
  }catch{roadTraceCache.delete(id);}
 }
 for(const id of roadTraceCache.keys())if(!active.has(id))roadTraceCache.delete(id);
 // Cached Block handles only occur within this synchronous invocation; no block
 // snapshots survive the tick. Validate every removal/write against real type.
 for(const [key,old] of roadLights)if(!desired.has(key)){
  try{
   const b=blockAt(old.dim,old.pos,key);
   if(roadMarker(b))b.setType("minecraft:air");
  }catch{}
  roadLights.delete(key);
 }
 for(const [key,row] of desired){
  try{
   const b=blockAt(row.dim,row.pos,key);
   if(!b||(!b.isAir&&!roadMarker(b))){roadLights.delete(key);continue;}
   if(b.typeId!==row.want)b.setType(row.want);
   roadLights.set(key,row);
  }catch{roadLights.delete(key);}
 }
}

// Native lifecycle signals keep the registry current; initial and periodic
// reconciliation cope with startup/reload or a missed event. Never delete a
// whole dimension registry when the engine query itself fails.
const liveVehicles=new Map(),registryScanAt=new Map();
let registryEvents=false;
function registerLiveVehicle(e){
 try{if(!e?.isValid||!isVehicle(e))return;liveVehicles.set(e.id,e);}catch{}
}
try{
 const ev=world.afterEvents;
 if(ev.entitySpawn&&ev.entityLoad&&ev.entityRemove){
  ev.entitySpawn.subscribe(({entity})=>{registerLiveVehicle(entity);clearBumperCells();});
  ev.entityLoad.subscribe(({entity})=>{registerLiveVehicle(entity);clearBumperCells();});
  ev.entityRemove.subscribe(({removedEntityId})=>{liveVehicles.delete(removedEntityId);clearBumperCells();});
  registryEvents=true;
 }
}catch{}
function vehicleRowsForUpdate(){
 const now=system.currentTick,byDim=new Map();
 for(const dim of allDims){
  const d=world.getDimension(dim);
  if(!registryEvents||!registryScanAt.has(d.id)||now>=registryScanAt.get(d.id)){
   try{
    const found=d.getEntities({families:["xiyi_vehicle"]}).filter(isVehicle),ids=new Set(found.map(e=>e.id));
    for(const [id,e] of liveVehicles)try{if(!e.isValid||(e.dimension.id===d.id&&!ids.has(id)))liveVehicles.delete(id);}catch{liveVehicles.delete(id);}
    for(const e of found)registerLiveVehicle(e);
    registryScanAt.set(d.id,now+40);
   }catch{registryScanAt.delete(d.id);}
  }
  byDim.set(d.id,[]);
 }
 for(const [id,e] of liveVehicles)try{
  if(!e.isValid){liveVehicles.delete(id);continue;}
  const a=byDim.get(e.dimension.id);if(a)a.push(e);
 }catch{liveVehicles.delete(id);}
 return byDim;
}
function parkedRuntimeSleep(e,s,players,now){
 // Only unattended, wholly settled off vehicles. Keep fire, health and
 // native seat reconciliation outside this sleep gate. Any pending physics,
 // damage/repair, light transition or invalid support forces normal cadence.
 let quiet=false;
 try{
  if(s.phase!=="off"||!s.conditionLoaded||s.failure||s.durability<=20||!s.ready||!s.paintMigrationDone||
     s.ignitionVoices||s.engineStopSoundAt!==undefined||s.engineStopVoices||s.fuelDoorOpen||s.exitGuard||
     s.landingAudioFlight||s.suspensionSettling||s.landingBounce||s.stepArticulation||s.handBrake||s.wiperSweepStart!==undefined||s.wiperStopAt!==undefined||
     s.unlockFlashPending||s.unlockFlashStart!==undefined||s.hazardAudible||s.shutdownLampUntil||
     s.hazard_filament||s.brake_filament||s.tail_filament||s.reverse_filament||beamFlash(s,now)||
     lightSwitch(e,s)!==0||e.getProperty(NS+"hazard_on")||e.getProperty(NS+"headlights")||
     !nativeSeats.enabled(e)||e.getComponent(RIDE)?.getRiders().some(r=>r.typeId==="minecraft:player"||r.typeId===NATIVE_FILL)||
     !s.nativeParts||IDS.some(id=>!s.nativeParts.get(id)?.isValid)||
     Object.values(s.followers??{}).some(p=>typeof p==="object"&&!p?.isValid)||
     [...Object.values(SEAT_IDS),"trunk"].some(k=>e.getProperty(NS+k))||
     Object.values(SEAT_IDS).some(k=>Math.abs(s.handlePose?.[k]??0)>.001)||
     e.isOnGround!==true||!quietParked(e,s))throw 0;
  const v=e.getVelocity(),o=e.location,yaw=e.getRotation().y,prev=s.runtimeSleepPose;
  if(Math.hypot(v.x,v.y,v.z)>.0005||Math.abs(s.diveNow??0)>.012||
     players.some(p=>p.dim===e.dimension.id&&Math.hypot(p.x-o.x,p.y-o.y,p.z-o.z)<8)||
     (prev&&(Math.hypot(o.x-prev.x,o.y-prev.y,o.z-prev.z)>.002||Math.abs(angle(yaw-prev.yaw))>.1)))throw 0;
  s.runtimeSleepPose={...o,yaw};
  s.runtimeQuietSince??=now;quiet=now-s.runtimeQuietSince>=20;
 }catch{s.runtimeQuietSince=undefined;s.runtimeSleepPose=undefined;return false;}
 // Stagger by vehicle id, but force the original ignition-key retry tick.
 const offset=String(e.id).split("").reduce((a,c)=>a+c.charCodeAt(0),0)%10;
 return quiet&&now%20!==0&&(now+offset)%10!==0;
}
function update(){
 if(system.currentTick%100===0)for(const [id,t] of seatRestoreHold)if(t<=system.currentTick)seatRestoreHold.delete(id);
 fuelSessionTick();
 processKeyPlacements();
 const seen=new Set(),vehicleRegistry=vehicleRowsForUpdate();
 const playerPositions=[];for(const p of world.getAllPlayers())try{if(p.isValid)playerPositions.push({...p.location,dim:p.dimension.id});}catch{}
 // Register all dimensions before simulating any motion or collision.
 for(const rows of vehicleRegistry.values())for(const e of rows){const rec=cars.get(e.id)??{e,s:{}};rec.e=e;cars.set(e.id,rec);}
 for(const dim of allDims){
  const d=world.getDimension(dim);
  const vehicleRows=vehicleRegistry.get(d.id)??[];
  for(const e of vehicleRows){const rec=cars.get(e.id)??{e,s:{}};rec.e=e;cars.set(e.id,rec);}
  for(const e of vehicleRows){
   seen.add(e.id);
   const rec=cars.get(e.id)??{e,s:{}};
   rec.e=e;cars.set(e.id,rec);
   try{ensureHealth20(e,rec.s);const destroyed=tickVehicleFailure(e,rec.s);if(destroyed&&rec.s.failure.salvage){continueSalvage(e,rec.s);continue;}smokeWreck(e,rec.s);if(!destroyed&&parkedRuntimeSleep(e,rec.s,playerPositions,system.currentTick)){nativeSeats.tick(e);continue;}const beforeMove=e.location;if(ensure(e,rec.s,true)){if(!destroyed){nativeSeats.tick(e);reconcileSeatPose(e,rec.s);drive(e,rec.s);syncMovingStalkTargets(e,rec.s);syncGliGearLever(e,rec.s);debugGliWheelTargets(e,rec.s);}else if(nativeSeats.enabled(e)){setParkedCollision(e,rec.s,true);}if(parkedProxyRefresh(e,rec.s)){const parts=vehicleParts(e);articulateSeats(e,rec.s,parts);followInteractionTargets(e,rec.s,parts);syncExteriorPrompts(e,rec.s,parts);}}const afterMove=e.location;if(Math.hypot(afterMove.x-beforeMove.x,afterMove.y-beforeMove.y,afterMove.z-beforeMove.z)>2)clearBumperCells();}catch(err){if(!rec.s.err){console.warn("[Santana runtime] "+err);rec.s.err=true;}}
  }
  if((system.currentTick+allDims.indexOf(dim)*13)%40===0){const uniqueFollowers=new Map();for(const family of ["xiyi_santana_support","xiyi_santana_interaction","xiyi_santana_native_seat_fill"])for(const part of d.getEntities({families:[family]})){
   if(!IDS.includes(part.typeId)&&!FOLLOW_TARGETS[part.typeId]&&part.typeId!==NATIVE_FILL)continue;
   try{
    const attached=part.typeId===NATIVE_FILL?riddenEntity(part):getCar(part);
    if(attached){
     // An old crash/reload may leave multiple detached proxies with the same owner/type.
     // Never deduplicate native vehicle mounts or different owners.
     const def=FOLLOW_TARGETS[part.typeId];
     if(def){
      const key=attached.id+":"+part.typeId,previous=uniqueFollowers.get(key),preferred=cars.get(attached.id)?.s.followers?.[def.source];
      if(previous?.isValid&&previous.id!==part.id){
       const keep=preferred?.isValid&&preferred.id===part.id?part:previous;
       const drop=keep.id===part.id?previous:part;
       drop.remove();orphans.delete(drop.id);uniqueFollowers.set(key,keep);continue;
      }
      uniqueFollowers.set(key,part);
     }
     orphans.delete(part.id);continue;
    }
    if(SEAT_IDS[part.typeId]&&part.getComponent(RIDE)?.getRiders().some(p=>p.typeId==="minecraft:player"&&p.isValid))continue;
    const since=orphans.get(part.id)??system.currentTick;
    orphans.set(part.id,since);
    if(system.currentTick-since>=(part.typeId===NATIVE_FILL?120:40)){part.remove();orphans.delete(part.id);}
   }catch{}
  }
 }
 }
 for(const [id,rec] of cars)if(!seen.has(id)){
  nativeSeats.release(rec.e);
  abortIgnition(rec.s);stopEngineVoice(rec.s.brakeVoice);
  try{if(rec.e.isValid&&rec.s.conditionLoaded)saveFuel(rec.e,rec.s);}catch{}
  for(const part of Object.values(rec.s.followers??{}))try{if(part?.isValid)part.remove();}catch{}
  // Persistent independent supports unload with their car; re-adopt by owner on load.
  rec.s.nativeParts?.clear();
  cars.delete(id);
 }
 applyVehicleHits();
 applyCrashDamage();
 if(system.currentTick%5===0)roadLightTick();
 try{syncRiders();}catch(e){if(!sound.riderErr){console.warn("[Santana rider] "+e);sound.riderErr=true;}}
 try{soundTick();}catch(e){if(!sound.err){console.warn("[Santana engine tick] "+e);sound.err=true;}}
 if(system.currentTick%100===0){for(const [k,t] of click)if(system.currentTick-t>100)click.delete(k);for(const [k,t] of pumpBlasts)if(system.currentTick-t>120)pumpBlasts.delete(k);for(const [k,t] of livingHitCooldown)if(system.currentTick-t>120)livingHitCooldown.delete(k);}
}
system.runInterval(update,1);

