import { system, world } from "@minecraft/server";
import { ActionFormData, uiManager } from "@minecraft/server-ui";
import { IDS, DOOR_IDS, SEAT_IDS, START_TICKS, EXHAUST_TIP, WHEEL_ANCHORS, HAZARD_TARGET, HEAD_TARGETS, FOLLOW_TARGETS } from "./pack-data.js";
const CAR="xiyi_santana:santana", NS="xiyi_santana:", RIDE="minecraft:rideable";
const allDims=["overworld","nether","the_end"], cars=new Map(), sound=new Map(), click=new Map(), orphans=new Map();
const CLIP=NS+"engine", CRANK=NS+"ignition", SHIFTER=NS+"shifter", HAZARD=NS+"hazard_switch";
const HEADLIGHT=NS+"headlight_switch", STALK=NS+"beam_stalk";
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
function aim(e){
 const t=e.getRotation().y*Math.PI/180;
 return {forward:{x:-Math.sin(t),z:Math.cos(t)},right:{x:-Math.cos(t),z:-Math.sin(t)}};
}
function riddenEntity(e){
 try{return e?.getComponent("minecraft:riding")?.entityRidingOn;}catch{return undefined;}
}
const FOLLOW_BY_SOURCE=Object.fromEntries(Object.entries(FOLLOW_TARGETS).map(([id,def])=>[def.source,id]));
function sourceType(e){return FOLLOW_TARGETS[e?.typeId]?.source??e?.typeId;}
function getCar(e){
 if(e?.typeId===CAR)return e;
 if(FOLLOW_TARGETS[e?.typeId])try{
  const owner=world.getEntity(e.getDynamicProperty(NS+"owner"));
  return owner?.isValid&&owner.typeId===CAR&&owner.dimension.id===e.dimension.id?owner:undefined;
 }catch{return undefined;}
 if(e&&IDS.includes(e.typeId))try{
  const v=riddenEntity(e);
  return v?.typeId===CAR?v:undefined;
 }catch{}
}
function ensure(car,s){
 if(s.ready && system.currentTick%20!==0)return true;
 const rc=car.getComponent(RIDE),r=rc.getRiders(),parts=r.filter(x=>IDS.includes(x.typeId));
 // Append missing non-seat controls without moving any current occupant
 // or rebuilding the collision proxies in an existing world.
 const optional=[HAZARD,HEADLIGHT,STALK];
 const baseIds=IDS.filter(id=>!optional.includes(id));
 const have=new Set(parts.map(p=>p.typeId));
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
    if(rider&&(getCar(rider)?.id===car.id||rider.typeId===CAR||SEAT_IDS[rider.typeId]))continue;
    const isCar=e.typeId===CAR,isPlayer=e.typeId==="minecraft:player",isKnown=vehicleEntityClasses.has(e.typeId)||/_(?:chest_)?boat$/.test(e.typeId);
    if(!isCar&&!isPlayer&&!isKnown&&!e.getComponent("minecraft:health"))continue;
    if(isPlayer&&String(e.getGameMode?.()).toLowerCase()==="spectator")continue;
    const at=e.location;
    if(isCar){targets.push({at:{x:at.x,y:at.y+.82,z:at.z},ey:.73,axis:aim(e)});continue;}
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
  const extent=v=>b.axis?2.93*dot(v,b.axis.forward)+1.01*dot(v,b.axis.right):Math.abs(v.x)*b.ex+Math.abs(v.z)*b.ez;
  if(lateral>1.02+extent(axis.right))continue;
  room=Math.min(room,Math.max(0,along-extent(axis.forward)-length-.10));
  if(room<.004)return 0;
 }
 return room;
}
function blockBumperRoom(car,origin,dir,right,length,distance){
 const depth=.96,extent=depth*.5,width=1.04,skin=.10;
 const c={x:origin.x+dir.x*(length-extent),z:origin.z+dir.z*(length-extent)};
 const ux=Math.abs(right.x)*width+Math.abs(dir.x)*extent;
 const uz=Math.abs(right.z)*width+Math.abs(dir.z)*extent;
 const axes=[{x:1,z:0},{x:0,z:1},dir,right];
 const dot=(a,b)=>a.x*b.x+a.z*b.z;
 let limit=distance;
 const y0=Math.floor(origin.y+.70),y1=Math.floor(origin.y+1.01);
 for(let x=Math.floor(c.x-ux+Math.min(0,dir.x*(distance+skin)));x<=Math.floor(c.x+ux+Math.max(0,dir.x*(distance+skin)));x++){
  for(let z=Math.floor(c.z-uz+Math.min(0,dir.z*(distance+skin)));z<=Math.floor(c.z+uz+Math.max(0,dir.z*(distance+skin)));z++){
   let lo=0,hi=limit+skin;
   const delta={x:x+.5-c.x,z:z+.5-c.z};
   for(const a of axes){
    const w=Math.abs(dot(a,right))*width+Math.abs(dot(a,dir))*extent+.5*(Math.abs(a.x)+Math.abs(a.z));
    const p=dot(a,delta),v=dot(a,dir);
    if(Math.abs(v)<1e-6){if(Math.abs(p)>=w-.001){hi=-1;break;}continue;}
    const t0=(p-w)/v,t1=(p+w)/v;
    lo=Math.max(lo,Math.min(t0,t1));hi=Math.min(hi,Math.max(t0,t1));
    if(lo>hi)break;
   }
   if(lo>hi)continue;
   for(let y=y0;y<=y1;y++)try{
    const b=car.dimension.getBlock({x,y,z});
    if(!b||!b.isSolid||roadMarker(b)||/(?:slab|stairs|wall|fence|pane|door|gate|trapdoor)$/.test(b.typeId))continue;
    limit=Math.min(limit,Math.max(0,lo-skin));
    if(limit<.004)return 0;
   }catch{}
  }
 }
 return limit;
}
function bumperClearance(car,axis,speed,targets=[]){
 if(Math.abs(speed)<.004)return speed;
 const sense=Math.sign(speed), distance=Math.abs(speed);
 // The authored front/rear bumpers extend 2.93/2.91 blocks from the root.
 const length=sense>0?2.93:2.91,inset=.72,gap=.10;
 const origin=car.location, dir={x:axis.forward.x*sense,y:0,z:axis.forward.z*sense};
 let allowed=entityMotionRoom(origin,axis,sense,length,distance,targets);
 if(allowed<.004)return 0;
 allowed=blockBumperRoom(car,origin,dir,axis.right,length,allowed);
 if(allowed<.004)return 0;
 const lanes=[[-1.04,.70],[-.52,.70],[0,.70],[.52,.70],[1.04,.70],[-1.00,1.02],[0,1.02],[1.00,1.02]];
 for(const [side,high] of lanes){
  // Start inside the body, not already in the wall; keep both rows above half slabs.
  const start={x:origin.x+dir.x*(length-inset)+axis.right.x*side,y:origin.y+high,
               z:origin.z+dir.z*(length-inset)+axis.right.z*side};
  try{
   // Give Bedrock an integer probe range, then clip to the exact requested travel.
   const hit=car.dimension.getBlockFromRay(start,dir,{maxDistance:Math.max(2,Math.ceil(inset+allowed+gap)),includeLiquidBlocks:false,includePassableBlocks:false});
   if(!hit||roadMarker(hit.block))continue;
   const w=hit.block.location,f=hit.faceLocation;
   // Preserve real in-block contact fractions on fences, walls and panes.
   // Bedrock can wrap 1.0 to 0 on a full cube's positive face.
   const fx=hit.face==="East"&&Math.abs(f.x)<1e-6?1:f.x;
   const fz=hit.face==="South"&&Math.abs(f.z)<1e-6?1:f.z;
   const travel=(w.x+fx-start.x)*dir.x+(w.z+fz-start.z)*dir.z;
   if(Number.isFinite(travel))allowed=Math.max(0,Math.min(allowed,travel-inset-gap));
  }catch{}
  if(allowed<.004)return 0;
 }
 return sense*allowed;
}
function settleBumperGuard(e,s){
 const row=s.bumperGuard;
 s.bumperGuard=undefined;
 if(!row||row.tick+1!==system.currentTick||row.dimension!==e.dimension.id)return;
 const at=e.location,dx=at.x-row.x,dz=at.z-row.z;
 if(dx*row.xDir+dz*row.zDir<=row.allowed+.006||Math.hypot(dx,dz)>1.8||Math.abs(at.y-row.y)>.8)return;
 // Correct only excess movement from native physics while touching an obstruction.
 try{
  const velocity=e.getVelocity();
  e.teleport({x:row.x+row.xDir*row.allowed,y:at.y,z:row.z+row.zDir*row.allowed},
    {dimension:e.dimension,rotation:e.getRotation(),checkForBlocks:false});
  e.clearVelocity();
  if(Math.abs(velocity.y)>.008)e.applyImpulse({x:0,y:velocity.y,z:0});
  s.speedCommand=0;
 }catch{}
}
function moveByInput(e,active,throttle,steer,coast=false,s={},brake=0){
 settleBumperGuard(e,s);
 const f0=aim(e).forward,v=e.getVelocity();
 const actual=v.x*f0.x+v.z*f0.z;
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
 const requested=speed,targets=Math.abs(speed)>=.004?nearbyBumperTargets(e):[];
 speed=bumperClearance(e,aim(e),speed,targets);
 if(active&&Math.abs(speed)>.02&&Math.abs(steer)>.025){
  const previous=e.getRotation().y;
  const yaw=angle(previous-steer*2.75*clamp(Math.abs(speed)/.30,.24,1)*(speed<0?-1:1));
  const t=yaw*Math.PI/180, axis={forward:{x:-Math.sin(t),z:Math.cos(t)},right:{x:-Math.cos(t),z:-Math.sin(t)}};
  const room=bumperClearance(e,axis,speed,targets);
  if(Math.abs(room)>.015){e.setRotation({x:0,y:yaw});speed=room;}
 }
 s.speedCommand=speed;
 const f=aim(e).forward, x=f.x*speed-v.x, z=f.z*speed-v.z;
 if(Math.abs(requested)-Math.abs(speed)>.016){
  const at=e.location,sign=Math.sign(requested);
  s.bumperGuard={x:at.x,y:at.y,z:at.z,tick:system.currentTick,dimension:e.dimension.id,
                 xDir:f.x*sign,zDir:f.z*sign,allowed:Math.abs(speed)};
 }
 if(!speed&&Math.abs(requested)>.016){
  if(Math.abs(v.x)+Math.abs(v.z)>.0005){
   e.clearVelocity();
   if(Math.abs(v.y)>.008)e.applyImpulse({x:0,y:v.y,z:0});
  }
 }else if(Math.abs(x)+Math.abs(z)>.0005)e.applyImpulse({x,y:0,z});
}

// Independent downward raycasts at the four authored hub centers. This only
// articulates client bones; the native seat, cameras, movement and hitboxes stay put.
function suspension(e,s,moving){
 const t=system.currentTick;
 if(t<(s.suspensionAt??0))return;
 const cadence=moving?2:6;
 s.suspensionAt=t+cadence;
 const a=aim(e),at=e.location,h=[];
 const probeHeight=1.28, maxRise=1.125, maxDrop=1.05;
 for(const w of WHEEL_ANCHORS){
  try{
   const hit=e.dimension.getBlockFromRay({
    x:at.x+w.right*a.right.x+w.forward*a.forward.x, y:at.y+probeHeight,
    z:at.z+w.right*a.right.z+w.forward*a.forward.z
   },{x:0,y:-1,z:0},{maxDistance:probeHeight+maxDrop,includeLiquidBlocks:false,includePassableBlocks:false});
   // BDS returns an Up hit on a full block with faceLocation.y wrapped
   // to zero. Half slabs retain .5; use the actual full-block top for Up.
   const dy=hit?.faceLocation.y;
   const top=hit?.face==="Up"&&Math.abs(dy)<1e-6?1:dy;
   const v=hit?hit.block.location.y+top-at.y:NaN;
   h.push(Number.isFinite(v)&&v>=-maxDrop&&v<=maxRise?v:undefined);
  }catch{h.push(undefined);}
 }
 const contact=h.filter(x=>x!==undefined).sort((x,y)=>x-y);
 const blended={body_pitch:0,body_roll:0,body_heave:0};
 if(contact.length>=2&&contact.at(-1)>-.68){
  const mid=contact.length>>1;
  const middle=contact.length%2?contact[mid]:(contact[mid-1]+contact[mid])/2;
  const floor=h.map(x=>x??middle), [fl,fr,rl,rr]=floor;
  const wheelbase=WHEEL_ANCHORS[0].forward-WHEEL_ANCHORS[2].forward;
  const track=WHEEL_ANCHORS[1].right-WHEEL_ANCHORS[0].right;
  const rad=180/Math.PI;
  blended.body_pitch=clamp(Math.atan2((fl+fr-rl-rr)*.5,wheelbase)*rad,-15,15);
  blended.body_roll=clamp(Math.atan2((fl+rl-fr-rr)*.5,track)*rad,-10,10);
  blended.body_heave=clamp(floor.reduce((x,y)=>x+y,0)/4,-.26171875,.33203125);
 }
 for(const [i,w] of WHEEL_ANCHORS.entries()){
  const floor=h[i];
  const grounded=contact.length>=2&&contact.at(-1)>-.68;
  const travel=grounded?(floor===undefined?blended.body_heave-.16:floor):-.035;
  blended["travel_"+w.key]=clamp(travel,-.421875,maxRise);
  const opposite=h[i^1];
  const camber=grounded&&floor!==undefined&&opposite!==undefined?(floor-opposite)*(i%2?-1:1)*2:0;
  blended["camber_"+w.key]=clamp(camber,-3,3);
 }
 const gain=1-Math.pow(.75,cadence);
 for(const [k,goal] of Object.entries(blended)){
  const last=s.suspension?.[k]??0;
  const next=Math.abs(goal-last)<.004?goal:last+(goal-last)*gain;
  (s.suspension??={})[k]=next;
  set(e,s,k,Math.round(next*256)/256);
 }
}

function smokeExhaust(e,s,throttle){
 if(s.phase!=="running"){s.nextExhaust=undefined;return;}
 const t=system.currentTick;
 if(s.nextExhaust===undefined){s.nextExhaust=t+15;return;}
 if(t<s.nextExhaust)return;
 s.nextExhaust=t+(throttle>.2?16:23);
 const a=aim(e),at=e.location;
 const {right,up,back}=EXHAUST_TIP;
 try{
  e.dimension.spawnParticle("minecraft:basic_smoke_particle",{
   x:at.x+right*a.right.x-back*a.forward.x,
   y:at.y+up,
   z:at.z+right*a.right.z-back*a.forward.z
  });
 }catch(err){if(!s.exhaustWarned){console.warn("[Santana exhaust] "+err);s.exhaustWarned=true;}}
}

function drive(e,s){
 const rider=findSeat(e,"door_front_l")?.getComponent(RIDE)?.getRiders().find(p=>p.typeId==="minecraft:player");
 const id=rider?.id, now=system.currentTick;
 if(id!==s.driver || (!id && s.phase===undefined)){
  if(s.phase==="starting")abortIgnition(s);

  if(!id&&s.driver){s.coasting=true;s.coastStarted=now;s.parkedSince=undefined;}
  if(id){s.coasting=false;s.selector=1;}
  s.driver=id;s.phase=id?"starting":"off";s.startedAt=now;
  e.triggerEvent(NS+"lock_drive");
  if(id)startIgnition(e,s,id);
 }
 if(s.phase==="starting"&&now-s.startedAt>=START_TICKS){
  // Drop references only. Let the one-shot finish without a stop packet.
  s.ignitionVoices=undefined;
  s.phase="running";e.triggerEvent(NS+"unlock_drive");
 }
 const active=s.phase==="running", at=e.location;
 const delta=s.lastLoc?{x:at.x-s.lastLoc.x,z:at.z-s.lastLoc.z}:{x:0,z:0};
 s.lastLoc={x:at.x,z:at.z};
 const f0=aim(e).forward, displacement=Math.hypot(delta.x,delta.z);
 const kmh=(active||s.coasting)&&displacement<1.5?clamp(displacement*72/1.3195,0,180):0;
 const roll=(active||s.coasting)&&displacement<1.5?clamp(delta.x*f0.x+delta.z*f0.z,-1.5,1.5):0;
 let input;
 try{input=rider?.inputInfo.getMovementVector();}catch(err){
  if(rider&&!s.inputWarned){console.warn("[Santana driver input] "+err);s.inputWarned=true;}
 }
 const full=active?clamp(input?.y??0,-1,1):0, rawSteer=active?clamp(input?.x??0,-1,1):0;
 let keyboard=false;
 try{keyboard=rider?.inputInfo.lastInputModeUsed==="KeyboardAndMouse";}catch{}
 // Keyboard diagonal vectors are normalized by the engine (A -> .707
 // once W is pressed); the digital steering axis must stay independent.
 const steer=keyboard&&Math.abs(rawSteer)>.15?Math.sign(rawSteer):rawSteer;
 const pedalGas=full>.04?full:0, brakePedal=full<-.04?-full:0;
 const throttle=pedalGas*(s.selector??1);
 s.filteredSteer=active?(s.filteredSteer??0)+(steer-(s.filteredSteer??0))*.42:0;
 const vel=e.getVelocity(), horizontal=Math.hypot(vel.x,vel.z);
 if(s.coasting&&(horizontal<.008||now-s.coastStarted>=180))s.coasting=false;
 if(id||s.coasting||horizontal>.008)s.parkedSince=undefined;
 else s.parkedSince??=now;
 let exiting=false;
 const guard=s.exitGuard, recent=guard?.p;
 if(recent?.isValid&&recent.dimension.id===e.dimension.id){
  const p=recent.location, right=aim(e).right, dx=p.x-at.x,dz=p.z-at.z;
  const side=dx*right.x+dz*right.z, fore=dx*f0.x+dz*f0.z;
  exiting=now<guard.until||(Math.abs(side)<1.42&&Math.abs(fore)<3.30&&p.y-at.y>-.20&&p.y-at.y<1.43);
 }
 if(guard&&!exiting)s.exitGuard=undefined;
 setParkedCollision(e,s,!exiting&&!id&&!s.coasting&&(s.parkedCollision||(s.parkedSince!==undefined&&now-s.parkedSince>=4)));
 const longitudinal=vel.x*f0.x+vel.z*f0.z;
 const braking=active&&brakePedal>.04;
 // Body pitch from terrain stays untouched. Only the rendered chassis
 // noses down under strong forward braking; braking in reverse sinks the tail.
 const diveGoal=active&&brakePedal>.82&&Math.abs(longitudinal)>.022?
     Math.sign(longitudinal)*(longitudinal>0?3.25:2.4)*clamp((brakePedal-.82)/.18,0,1)*clamp(Math.abs(longitudinal)/.13,0,1):0;
 const dive=s.diveNow??0;
 s.diveNow=dive+(diveGoal-dive)*(Math.abs(diveGoal)>Math.abs(dive)?.47:.24);
 if(Math.abs(s.diveNow)<.012)s.diveNow=0;
 set(e,s,"brake_dive",Math.round(s.diveNow*256)/256);

 const reversing=active&&s.selector===-1;
 set(e,s,"brake_lamp",braking||reversing);
 set(e,s,"reverse_lamp",reversing);
 // Replicate physical brightness, rather than making the render pass appear
 // or disappear as soon as a Boolean is delivered to the client.
 const roadLamps=(e.getProperty(NS+"headlights")??0)>0;
 const dimRed=7/15; // Texture indices 0-15 correspond to frames 1-16.
 for(const [k,goal] of [["brake_filament",braking?1:(roadLamps||reversing?dimRed:0)],
                       ["tail_filament",roadLamps?dimRed:0],["reverse_filament",reversing?1:0]]){
  const prior=s[k]??0;
  const next=prior<goal?Math.min(goal,prior+.25):Math.max(goal,prior-149/1024);
  set(e,s,k,Math.round(next*1024)/1024);
 }
 const hazard=e.getProperty(NS+"hazard_on")===true;
 if(hazard)s.hazardEpoch??=now;
 else s.hazardEpoch=undefined;
 // A constant 14-tick period: 7 visibly lit ticks, 7 at dim idle.
 // Seed the first pulse at the same floor as the following pulses.
 const phase=hazard?(now-s.hazardEpoch)%14:0;
 const supply=hazard&&phase<4, floor=hazard?68/1024:0;
 const filament=clamp(Math.max(s.hazard_filament??0,floor)+(supply?352/1024:-.25),floor,1);
 set(e,s,"hazard_filament",Math.round(filament*1024)/1024);
 // Match the telltales and exterior: treat the lowest glowing frame as dim.
 // Click on that shared visible state transition, not on filament decay start.
 const visible=filament>68/1024;
 if(visible!==(s.hazardAudible??false)){
  s.hazardAudible=visible;
  hazardRelay(e,visible);
 }
 suspension(e,s,active||s.coasting||horizontal>.025);
 moveByInput(e,active,throttle,s.filteredSteer,s.coasting,s,brakePedal);
 const pedal=active?Math.abs(throttle):0;
 const rpm=active?clamp(700+kmh*38+pedal*1800,0,6350):s.phase==="starting"?220:0;
 const gear=active&&s.selector===-1?-1:kmh<.8?(pedal>.1?(throttle<0?-1:1):0):roll<-.013?-1:kmh<15?1:kmh<28?2:kmh<44?3:kmh<64?4:5;
 s.motion=kmh;
 set(e,s,"speed",Math.round(kmh*10)/10);
 set(e,s,"spin",Math.round(roll*1000)/1000);
 set(e,s,"rpm",Math.round(rpm));
 set(e,s,"throttle",Math.round(pedal*100)/100);
 smokeExhaust(e,s,pedal);
 set(e,s,"gear",active?gear:0);
 set(e,s,"steer",(Math.round(s.filteredSteer*100)/100)||0);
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
 const key="door_"+(z<.44?"front_":"rear_")+(lx<-.35||(lx<=.35&&x<0)?"l":"r");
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
 const pivot=6.12/16, rad=Math.PI/180;
 const pitch=((s.body_pitch??0)-(s.brake_dive??0))*rad;
 const roll=(s.body_roll??0)*rad;
 const right=-left, y0=up-pivot;
 const afterX=right*Math.cos(roll)+y0*Math.sin(roll);
 const afterY=y0*Math.cos(roll)-right*Math.sin(roll);
 const afterZ=forward*Math.cos(pitch)-afterY*Math.sin(pitch);
 const h=pivot+(s.body_heave??0)+afterY*Math.cos(pitch)+forward*Math.sin(pitch);
 return {x:origin.x+afterX*a.right.x+afterZ*a.forward.x,y:origin.y+h,
         z:origin.z+afterX*a.right.z+afterZ*a.forward.z};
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
 for(const part of car.getComponent(RIDE).getRiders()){
  const k=part.typeId,type=FOLLOW_BY_SOURCE[k],def=FOLLOW_TARGETS[type];
  if(!def)continue;
  try{
   let target=follow[k];
   if(!def.handle&&!follow.active){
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
    target.setRotation(car.getRotation());
    syncDoorTarget(car,target);
    if(def.handle)part.triggerEvent(NS+"latch_closed");
    part.triggerEvent(NS+"fallback_hide");
    follow[k]=target;
   }
   const last=target.location;
   if(Math.hypot(at.x-last.x,at.y-last.y,at.z-last.z)>.009||Math.abs(angle(target.getRotation().y-car.getRotation().y))>.3)
    target.teleport(at,{dimension:car.dimension,rotation:car.getRotation(),checkForBlocks:false});
  }catch(err){
   if(!s.followerWarn){s.followerWarn=true;console.warn("[Santana follow pivot] "+err);}
  }
 }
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
 const at=car.location,a=aim(car),[x,y,z]=HAZARD_TARGET;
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
function hazardRelay(car,pickup){
 playCabinOneShot(car,NS+(pickup?"hazard_pickup":"hazard_release"),pickup ? .34 : .29);
}
function toggleHazard(car,s,p){
 const now=system.currentTick;
 if(now-(s.lastHazard??-99)<6)return;
 s.lastHazard=now;
 const on=car.getProperty(NS+"hazard_on")!==true;
 set(car,s,"hazard_on",on);
 s.hazardEpoch=undefined;
 actionHint(p,on?"hazard_enabled":"hazard_disabled");
}
function setHeadlightControl(car,s,which,p){
 const now=system.currentTick;
 if(now-(s.lastLightControl??-99)<5)return;
 const mode=car.getProperty(NS+"headlights")??0;
 if(which!=="power"&&mode===0)return;
 s.lastLightControl=now;
 const next=which==="power"?(mode===0?1:0):(mode===1?2:1);
 set(car,s,"headlights",next);
 actionHint(p,next===2?"high_beam_active":next===1?"low_beam_active":"lights_disabled");
}
function shiftDriver(p,car,s){
 const now=system.currentTick;
 if(now-(s.lastShift??-999)<6)return;
 s.lastShift=now;
 const v=car.getVelocity();
 let gas=0;
 try{gas=p.inputInfo.getMovementVector().y;}catch{}
 if(s.phase!=="running"||Math.hypot(v.x,v.z)>.025||gas>.04){
  gearHint(p,s.selector??1,true);return;
 }
 s.selector=(s.selector??1)===1?-1:1;
 s.speedCommand=0;
 gearHint(p,s.selector);
}
const mobilePanels=new Map(), touchDash=new Map();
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
 if(!dash||dash.seat!==seat.id){dash={seat:seat.id,collapsed:false,due:system.currentTick+4,retries:0,quiet:false};touchDash.set(p.id,dash);}
 return dash;
}
function eligibleTouchPlayer(p){
 try{return isTouch(p)||p.clientSystemInfo?.platformType==="Mobile";}catch{return isTouch(p);}
}
function releaseTouchDash(p){
 touchDash.delete(p.id);
 if(!mobilePanels.delete(p.id))return;
 try{if(typeof uiManager!=="undefined")uiManager.closeAllForms(p);}catch{}
}
function openMobileControls(p,car,seat,s){
 if(mobilePanels.has(p.id)||!stillDriver(p,car,seat))return;
 const dash=dashState(p,seat),token={};
 mobilePanels.set(p.id,token);
 const view=new ActionFormData().title("xiyi_santana:touch_controls");
 const mode=car.getProperty(NS+"headlights")??0;
 view.button("", "textures/ui/santana/"+(dash.collapsed?"expand":"collapse"));
 if(!dash.collapsed){
  view.button(controlText(car.getProperty(NS+"hazard_on")?"hazard_disable":"hazard_enable"));
  view.button(controlText(s.selector===-1?"panel_gear_d":"panel_gear_r"));
  view.button(controlText(mode===0?"lights_on":"lights_off"));
  if(mode!==0)view.button(controlText(mode===1?"beam_far":"beam_near"));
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
  if(r.selection===0){dash.collapsed=!dash.collapsed;return;}
  if(dash.collapsed)return;
  if(r.selection===1)toggleHazard(car,s,p);
  else if(r.selection===2)shiftDriver(p,car,s);
  else if(r.selection===3)setHeadlightControl(car,s,"power",p);
  else if(r.selection===4&&mode!==0)setHeadlightControl(car,s,"beam",p);
 }).catch(err=>{dash.quiet=true;if(p.isValid)console.warn("[Santana touch controls] "+err);})
 .finally(()=>{if(mobilePanels.get(p.id)===token)mobilePanels.delete(p.id);});
}
world.beforeEvents.playerInteractWithEntity.subscribe(ev=>{
 const target=ev.target, type=sourceType(target), car=getCar(target);
 if(!car)return;
 const p=ev.player;
 // Clicking a door never goes through Minecraft's generic first-free-seat action.
 ev.cancel=true;
 system.run(()=>{
  try{
   if(!car.isValid||!p.isValid||!cars.get(car.id)?.s.ready)return;
   const mounted=riddenEntity(p), state=cars.get(car.id).s;
   if(mounted){
    if(SEAT_IDS[mounted.typeId]==="door_front_l"&&getCar(mounted)?.id===car.id){
     // The engine may report the shifter proxy first along this sightline.
     // Intention is the visible rocker under the crosshair, not that proxy.
     const hazardHit=type===HAZARD||looksAtCabinTarget(p,car,HAZARD_TARGET);
     const powerHit=type===HEADLIGHT||looksAtCabinTarget(p,car,HEAD_TARGETS.headlight_switch);
     const beamHit=type===STALK||looksAtCabinTarget(p,car,HEAD_TARGETS.beam_stalk);
     const shiftHit=type===SHIFTER||looksAtShifter(p,car);
     if(eligibleTouchPlayer(p)&&(hazardHit||shiftHit||powerHit||beamHit)){
      dashState(p,mounted).quiet=false;openMobileControls(p,car,mounted,state);
     }
     else if(hazardHit)toggleHazard(car,state,p);
     else if(powerHit)setHeadlightControl(car,state,"power",p);
     else if(beamHit)setHeadlightControl(car,state,"beam",p);
     else if(shiftHit)shiftDriver(p,car,state);
    }
    return;
   }
   if([SHIFTER,HAZARD,HEADLIGHT,STALK].includes(type))return;
   const directDoor=DOOR_IDS[type], directSeat=SEAT_IDS[type];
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
const LAST_SEAT=NS+"last_seat", VEHICLE_KEY=NS+"vehicle_key", joinGrace=new Map();
function forgetSeat(p){
 try{p.setDynamicProperty(LAST_SEAT,undefined);}catch{}
 clearRideLater.delete(p.id);seatRestore.delete(p.id);
}
function saveSeat(p,car,door){
 try{
  let key=car.getDynamicProperty(VEHICLE_KEY);
  if(typeof key!=="string"){key=car.id;car.setDynamicProperty(VEHICLE_KEY,key);}
  p.setDynamicProperty(LAST_SEAT,JSON.stringify({v:2,vehicle:car.id,key,dimension:car.dimension.id,door}));
 }catch{}
}
function queueSeatRestore(p){
 if(seatRestore.has(p.id))return true;
 try{
  const raw=p.getDynamicProperty(LAST_SEAT);
  if(typeof raw!=="string")return;
  const rec=JSON.parse(raw);
  if(![1,2].includes(rec?.v)||typeof rec.vehicle!=="string"||typeof rec.dimension!=="string"||!Object.values(SEAT_IDS).includes(rec.door)){forgetSeat(p);return;}
  const at=p.location, t=system.currentTick;
  seatRestore.set(p.id,{...rec,next:t+3,deadline:t+150,origin:{x:at.x,y:at.y,z:at.z}});
  return true;
 }catch{forgetSeat(p);}
}
world.afterEvents?.entityDie?.subscribe(({deadEntity})=>{
 if(deadEntity?.typeId==="minecraft:player"){onboard.delete(deadEntity.id);joinGrace.delete(deadEntity.id);forgetSeat(deadEntity);}
});
world.afterEvents?.playerSpawn?.subscribe(({player})=>{
 presentPlayers.add(player.id);
 if(queueSeatRestore(player))joinGrace.set(player.id,system.currentTick+25);
});
world.afterEvents?.playerLeave?.subscribe(({playerId})=>{
 presentPlayers.delete(playerId);joinGrace.delete(playerId);seatRestore.delete(playerId);clearRideLater.delete(playerId);onboard.delete(playerId);mobilePanels.delete(playerId);touchDash.delete(playerId);
});
function tryResumeSeat(p,rec){
 const t=system.currentTick;
 if(t<rec.next)return;
 rec.next=t+5;
 const at=p.location;
 if(t>rec.deadline||p.dimension.id!==rec.dimension||
    Math.hypot(at.x-rec.origin.x,at.z-rec.origin.z)>4||Math.abs(at.y-rec.origin.y)>3){forgetSeat(p);return;}
 let car;
 try{car=world.getEntity(rec.vehicle);}catch{}
 if(!car?.isValid&&typeof rec.key==="string"){
  for(const {e} of cars.values()){
   if(e.isValid&&e.dimension.id===p.dimension.id&&e.getDynamicProperty(VEHICLE_KEY)===rec.key){car=e;break;}
  }
 }
 if(!car?.isValid)return;
 if(car.typeId!==CAR||car.dimension.id!==p.dimension.id){forgetSeat(p);return;}
 const loc=car.location;
 if(Math.hypot(at.x-loc.x,at.z-loc.z)>7||Math.abs(at.y-loc.y)>3.5){forgetSeat(p);return;}
 if(!cars.get(car.id)?.s.ready)return;
 const {mount,taken}=seatsOccupied(car,rec.door);
 if(!mount?.isValid)return;
 if(taken){forgetSeat(p);return;}
 const vel=car.getVelocity();
 if(Math.hypot(vel.x,vel.z)>.12)return;
 if(mount.getComponent(RIDE).addRider(p)){
  seatRestore.delete(p.id);joinGrace.delete(p.id);
  if(car.getProperty(NS+rec.door))toggle(car,rec.door);
 }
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
const DRIVER_HANDS_PREVIEW=false;
function playDriverHands(p){
 try{
  p.playAnimation("animation.xiyi_santana.driver_hands",{
   controller:"controller.animation.xiyi_santana.driver_hands",
   blendOutTime:.12,
   stopExpression:"!query.is_riding_any_entity_of_type('xiyi_santana:seat_front_l')"
  });
 }catch(err){console.warn("[Santana driver hands] "+err);}
}
function syncRiders(){
 const online=new Set();
 for(const p of world.getAllPlayers()){
  online.add(p.id);
  if(!presentPlayers.has(p.id)){presentPlayers.add(p.id);if(queueSeatRestore(p))joinGrace.set(p.id,system.currentTick+25);}
  const seat=riddenEntity(p);
  const door=seat&&SEAT_IDS[seat.typeId], car=door?getCar(seat):undefined;
  let v=onboard.get(p.id);
  if(!car){
   releaseTouchDash(p);
   if(v){
    onboard.delete(p.id);
    // Save-and-quit can briefly remove a rider before the leave event. Only
    // clear the seat if the player remains in the world after the detach.
    if(!p.isSneaking&&system.currentTick<(joinGrace.get(p.id)??0)){
     queueSeatRestore(p);
    }else{
     clearRideLater.set(p.id,system.currentTick+8);
     doorExit(p,v);
    }
   }
   // A saved seat may load before its parent car. Let the engine settle that
   // attachment instead of deleting the reservation on the first tick.
   if(seat&&!door&&seatRestore.has(p.id))forgetSeat(p);
   const pending=seatRestore.get(p.id);
   if(pending&&!seat)tryResumeSeat(p,pending);
   if((clearRideLater.get(p.id)??Infinity)<=system.currentTick&&!pending)forgetSeat(p);
   continue;
  }
  clearRideLater.delete(p.id);seatRestore.delete(p.id);
  if((joinGrace.get(p.id)??0)<=system.currentTick)joinGrace.delete(p.id);
  if(!v||v.seat.id!==seat.id){
   v={seat,car,door,vx:0,vz:0};
   onboard.set(p.id,v);
   saveSeat(p,car,door);
   if(DRIVER_HANDS_PREVIEW&&door==="door_front_l")playDriverHands(p);
  }
  if(door==="door_front_l"&&eligibleTouchPlayer(p)){
   const dash=dashState(p,seat),s=cars.get(car.id)?.s;
   if(s?.ready&&!dash.quiet&&dash.due<=system.currentTick)openMobileControls(p,car,seat,s);
  }else if(touchDash.has(p.id))releaseTouchDash(p);
  const n=car.getVelocity();v.vx=n.x;v.vz=n.z;
 }
 for(const id of presentPlayers)if(!online.has(id)){
  presentPlayers.delete(id);joinGrace.delete(id);onboard.delete(id);seatRestore.delete(id);clearRideLater.delete(id);
 }
}

function stopEngine(p,voice){
 if(typeof voice.handle?.stop==="function")voice.handle.stop();
 else if(typeof p?.stopSound==="function")p.stopSound(voice.clip);
}
// The entity overload exists on newer Preview API versions, not 2.11 stable.
const attachedVoices=new Map();
let attachedAudio;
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
   if(s.phase!=="running")continue;
   const clip=CLIP;
   const target=clamp(1+s.motion/100+s.throttle*.17,1,1.6);
   try{
    const old=attachedVoices.get(id);
    if(old){
     const pitch=old.pitch+(target-old.pitch)*.19;
     if(Math.abs(old.pitch-pitch)>=.002){old.handle.setPitch(pitch);old.pitch=pitch;}
     continue;
    }
    const pitch=system.currentTick===s.startedAt+START_TICKS?1:target;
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
   if(e.dimension.id!==p.dimension.id||s.phase!=="running")continue;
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
    const pitch=system.currentTick===s.startedAt+START_TICKS?1:target;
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
  if(!s.ready)continue;
  try{
   const mode=e.getProperty(NS+"headlights")??0;
   if(!mode)continue;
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
   const key=roadKey(dim,pos),want=mode===2?ROAD_FAR:ROAD_NEAR;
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
 const seen=new Set();
 for(const dim of allDims){
  const d=world.getDimension(dim);
  for(const e of d.getEntities({type:CAR})){
   seen.add(e.id);
   const rec=cars.get(e.id)??{e,s:{}};
   rec.e=e;cars.set(e.id,rec);
   try{if(ensure(e,rec.s)){drive(e,rec.s);if(system.currentTick%2===0)followInteractionTargets(e,rec.s);}}catch(err){if(!rec.s.err){console.warn("[Santana runtime] "+err);rec.s.err=true;}}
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
  for(const part of Object.values(rec.s.followers??{}))try{if(part?.isValid)part.remove();}catch{}
  cars.delete(id);
 }
 if(system.currentTick%5===0)roadLightTick();
 try{syncRiders();soundTick();}catch(e){if(!sound.err){console.warn("[Santana rider] "+e);sound.err=true;}}
 if(system.currentTick%100===0)for(const [k,t] of click)if(system.currentTick-t>100)click.delete(k);
}
system.runInterval(update,1);
