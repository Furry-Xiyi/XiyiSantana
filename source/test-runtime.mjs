import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
let loop, interact, join, leave, posTick=0;
const forms=[];
class ActionFormData{
 buttons=[];
 title(v){this.heading=v.translate??v;return this;}
 button(v,icon){this.buttons.push(icon??v.translate);return this;}
 show(player){return new Promise(resolve=>forms.push({buttons:this.buttons,heading:this.heading,resolve,player}));}
}
const attached = process.argv.includes('--attached');
const reads=filename=>fs.readFileSync(new URL(filename,import.meta.url),"utf8");
const constants=reads("../addon/XiyiSantana_BP/scripts/pack-data.js").replace(/export /g,"");
const namespace="xiyi_santana:", carType=namespace+"santana";
const START=Number(constants.match(/START_TICKS = (\d+)/)[1]);
const ENGINE=Number(constants.match(/ENGINE_TICKS = (\d+)/)[1]);
const cars=[], players=[], all=[], events=[];
const d={id:"minecraft:overworld",getEntities(filter){return all.filter(e=>e.isValid&&e.typeId===filter.type)},
 getBlock(){return {isAir:true};},spawnParticle(id,position){events.push({id,position,kind:"particle",at:system.currentTick});},playSound(id,p,opt){
 if(p?.typeId===carType){
  if(!attached)throw new TypeError("Expected Vector3");
  const target=p.id,event={target,id,source:p,at:system.currentTick,pitch:opt.pitch,loopCount:opt.loopCount,end:opt.loopCount===-1?Infinity:system.currentTick+START};
  events.push(event);
  return {attachedEntity:p,stop(){event.end=Math.min(event.end,system.currentTick)},setPitch(pitch){events.push({kind:"pitch",id,target,pitch})}};
 }
 events.push({target:"world",id,at:system.currentTick,opt});
},
 spawnEntity(typeId,location){const e=entity(typeId,location);return e;}};
const eDim={getEntities:()=>[]};
const world={getDimension:name=>name==="overworld"?d:eDim,getAllPlayers:()=>players,getEntity:id=>all.find(e=>e.isValid&&e.id===id),afterEvents:{playerSpawn:{subscribe(f){join=f}},playerLeave:{subscribe(f){leave=f}}},beforeEvents:{playerInteractWithEntity:{subscribe(f){interact=f}}}};
const system={currentTick:0,runInterval(f){loop=f},run(f){f()},runTimeout(f,t){forLater.push([system.currentTick+t,f])}};
const forLater=[];
function entity(typeId,loc){
 const props=new Map(),dc=new Map(),riders=[];
 const e={id:"e"+(++posTick),typeId,isValid:true,dimension:d,location:{...loc},yaw:0,velocity:{x:0,y:0,z:0},drive:false,
 getRotation(){return {y:e.yaw}},setRotation(r){e.yaw=r.y;},teleport(l,o){e.location={...l};e.yaw=o.rotation.y;},applyImpulse(i){e.velocity={x:e.velocity.x+i.x,y:e.velocity.y+i.y,z:e.velocity.z+i.z};},getVelocity(){return e.velocity},clearVelocity(){e.velocity={x:0,y:0,z:0}},remove(){e.isValid=false;if(e.mount){const a=e.mount.riders;a.splice(a.indexOf(e),1);}for(const r of riders)r.mount=undefined;},
 setProperty(k,v){props.set(k,v)},getProperty(k){return props.get(k)},setDynamicProperty(k,v){dc.set(k,v)},getDynamicProperty(k){return dc.get(k)},
 triggerEvent(k){if(k.endsWith("lock_drive"))e.drive=k.endsWith("unlock_drive");events.push({at:system.currentTick,id:k,target:e.id})},mount:undefined,riders,
 getComponent(k){if(k==="minecraft:riding")return e.mount?{entityRidingOn:e.mount}:e.typeId==="minecraft:player"?{get entityRidingOn(){throw new Error("Failed to get property entityRidingOn");}}:undefined;if(k==="minecraft:rideable")return {getRiders:()=>riders.filter(x=>x.isValid),addRider(p){if(p.mount||riders.length===(e.typeId===carType?19:1))return false;p.mount=e;riders.push(p);return true}}}};
 all.push(e);return e;
}
function player(location){
 const e=entity("minecraft:player",location);e.playAnimation=(id,opt)=>events.push({type:"playAnimation",id,opt,target:e.id}); const input={x:0,y:0};e.isSneaking=false;e.inputInfo={getMovementVector:()=>input};
 e.onScreenDisplay={setActionBar(message){events.push({kind:"actionbar",target:e.id,key:message.translate});}};
 e.camera={setCamera(name,o){events.push({kind:"camera",target:e.id,name,o});},clear(){events.push({kind:"camera-clear",target:e.id});}};
 e.tryTeleport=(where,opts)=>{
  if(Object.hasOwn(opts,"keepVelocity"))throw new Error("Unsupported functionality: keepVelocity is not supported for player teleportation.");
  e.location=where;e.clearVelocity();events.push({kind:"exit-position",target:e.id,opts});return true;
 };
 e.getHeadLocation=()=>({...e.location,y:e.location.y+1.62});e.getViewDirection=()=>({x:0,y:-.21,z:-.978});
 e.playSound=(id,opt)=>{
  const event={location:opt.location,at:system.currentTick,id,target:e.id,end:opt.loopCount===-1?Infinity:system.currentTick+Math.ceil(START/opt.pitch),pitch:opt.pitch,loopCount:opt.loopCount};
  events.push(event);
  return {stop(){event.stopped=true;event.end=Math.min(event.end,system.currentTick)},setPitch(p){events.push({kind:"pitch",id,target:e.id,pitch:p})},setVolume(v){events.push({kind:"volume",id,target:e.id,volume:v})}};
 };
 e.stopSound=id=>events.push({at:system.currentTick,target:e.id,stop:id});players.push(e);return [e,input];
}
vm.runInNewContext(constants+"\n"+reads("santana-runtime.js").replace(/^import [^\r\n]*\r?\n/gm,"").replace("const DRIVER_HANDS_PREVIEW=false;", "const DRIVER_HANDS_PREVIEW=true;"),{world,system,console,ActionFormData});
function tick(n){for(let i=0;i<n;i++){
 system.currentTick++;for(const e of all)if(e.isValid&&e.typeId===carType){e.location.x+=e.velocity.x;e.location.z+=e.velocity.z;e.velocity.x*=.84;e.velocity.z*=.84;}for(const [t,f] of forLater)if(t===system.currentTick)f();loop();
}}
const car=entity(carType,{x:0,y:0,z:0}), spare=entity(carType,{x:8,y:0,z:0});
const [driver,gas]=player({x:0,y:0,z:1});
const [other,g2]=player({x:8,y:0,z:1});
tick(1);assert.equal(car.riders.length,19);
car.riders.find(x=>x.typeId===namespace+"seat_front_l").getComponent("minecraft:rideable").addRider(driver);gas.y=1;
spare.riders.find(x=>x.typeId===namespace+"seat_front_l").getComponent("minecraft:rideable").addRider(other);g2.y=1;
tick(1);
let start=system.currentTick;
assert.equal(car.drive,false);
assert.equal(events.filter(x=>x.target===driver.id&&x.id===namespace+"ignition").length,1);
for(let i=0;i<START-1;i++){
 car.velocity={x:0,y:0,z:.08};tick(1);assert.equal(car.drive,false);assert.equal(car.velocity.z,0);
}
gas.y=0;tick(1);
assert.equal(system.currentTick,start+START);assert.equal(car.drive,true);
const first=events.find(e=>e.id===namespace+"engine"&&e.target===(attached?car.id:driver.id));assert.equal(first.at,start+START);assert.equal(first.pitch,1);
tick(95);assert.equal(events.filter(x=>x.id===namespace+"engine"&&x.target===(attached?car.id:driver.id)&&x.loopCount===-1).length,attached?1:2);
assert.equal(car.getProperty(namespace+"speed"),0);
gas.y=.62;
const parkedZ=car.location.z;tick(45);assert.ok(car.location.z>parkedZ+7);
assert.equal(car.getProperty(namespace+"throttle"),.62);
assert.ok(car.getProperty(namespace+"spin")>.3);
assert.ok(car.getProperty(namespace+"speed")>1);
assert.ok(events.some(x=>x.id===namespace+"engine"&&x.target===(attached?car.id:driver.id)&&x.pitch>1.1));
if(attached){
 assert.equal(events.filter(x=>x.target===spare.id&&x.loopCount===-1).length,1);
 assert.equal(first.source,car);
 assert.ok(!events.some(x=>x.target===driver.id&&x.id===namespace+"engine"));
}
for(const p of [driver,other]){
 const list=events.filter(x=>x.target===p.id&&x.end&&x.id.endsWith("ignition"));
 assert.equal(list.length,1); assert.ok(list.every(x=>x.end===start+START&&!x.stopped&&(!x.location||x.target!==driver.id)));
}
gas.y=0;car.clearVelocity();tick(2);const [ped]=player({x:car.location.x,y:car.location.y,z:car.location.z-3.7});
ped.getViewDirection=()=>({x:0,y:-.22,z:.975});
ped.isSneaking=true;car.clearVelocity();
interact({target:car,player:ped,cancel:false});
assert.equal(car.getProperty(namespace+"trunk"),true);
assert.ok(events.some(x=>x.id===namespace+"door_open"&&x.target==="world"));
tick(8);interact({target:car,player:ped,cancel:false});
assert.equal(car.getProperty(namespace+"trunk"),false);
tick(7);assert.ok(events.some(x=>x.id===namespace+"door_close"&&x.target==="world"));const reverseAt=car.location.z;
gas.y=-.55;tick(36);assert.ok(car.location.z>=reverseAt-.001,"S never makes D reverse");
const shiftCar=car.riders.find(x=>x.typeId===namespace+"shifter");
interact({target:shiftCar,player:driver,cancel:false});tick(1);
assert.equal(car.getProperty(namespace+"gear"),-1);
gas.y=.55;tick(36);assert.ok(car.location.z<reverseAt-3);assert.equal(car.getProperty(namespace+"gear"),-1);
gas.x=.8;tick(8);assert.ok(car.yaw>1,"reverse right steering reverses yaw");gas.x=0;gas.y=0;car.clearVelocity();
console.log("PASS: six supports, five latch and four seat proxies, start lock, exact idle transition, one loop per vehicle with two cars audible, sustained idle, moving pitch and pedal/axle, rear hatch and recorded door event");

const doc=JSON.parse(reads("../addon/XiyiSantana_BP/entities/santana.json"))["minecraft:entity"];
const latchKey="xiyi_santana:latch_";
const expects=["door_front_r","door_rear_l","door_rear_r","door_front_l"];
const veh=entity(carType,{x:30,y:0,z:0});tick(1);
assert.equal(veh.riders.length,19);
const pax=[];
for(const k of expects){
 const [p]=player({x:32,y:0,z:0});
 const t=veh.riders.find(x=>x.typeId===latchKey+k);
 assert.ok(t);
 interact({target:t,player:p,cancel:false});
 assert.equal(veh.getProperty(namespace+k),true);
 assert.equal(p.mount,undefined);
 tick(6);
 const seatTarget=veh.riders.find(x=>x.typeId===namespace+"seat_"+k.slice(5));
 interact({target:seatTarget,player:p,cancel:false});
 assert.equal(veh.getProperty(namespace+k),false);
 assert.equal(p.mount,veh.riders.find(x=>x.typeId===namespace+"seat_"+k.slice(5)));
 pax.push(p);
}
const [extra]=player({x:32,y:0,z:0});
const t=veh.riders.find(x=>x.typeId===latchKey+"door_front_r");tick(6);
interact({target:t,player:extra,cancel:false});tick(6);
interact({target:t,player:extra,cancel:false});
assert.equal(veh.getProperty(namespace+"door_front_r"),false,"right-clicking an open door closes rather than boards");
assert.equal(extra.mount,undefined);
assert.equal(veh.riders.filter(x=>x.typeId==="minecraft:player").length,0);assert.equal(veh.riders.filter(x=>x.typeId.includes(":seat_")&&x.riders.some(p=>p.typeId==="minecraft:player")).length,4);
const rr=doc.components["minecraft:rideable"];
assert.equal(rr.seat_count,19);assert.equal(rr.family_types.includes("player"),false);
console.log("PASS: opening before boarding; four independently selected seat entities; rejected fifth occupant");

for(const yaw of [0,90,180,270])for(const k of expects){
 const fixture=entity(carType,{x:110+10*yaw,y:0,z:0});fixture.yaw=yaw;tick(1);
 const radians=yaw*Math.PI/180, sign=k.endsWith("_l")?-1:1;
 const f={x:-Math.sin(radians),z:Math.cos(radians)},r={x:-Math.cos(radians),z:-Math.sin(radians)};
 const [p]=player(fixture.location),rear=k.includes("_rear_");
 const latch=fixture.riders.find(x=>x.typeId===latchKey+k);
 const seat=fixture.riders.find(x=>x.typeId===namespace+"seat_"+k.slice(5));
 const setRay=(rearward)=>{
  p.getHeadLocation=()=>({x:fixture.location.x+sign*2.4*r.x-rearward*f.x,y:1.12,z:fixture.location.z+sign*2.4*r.z-rearward*f.z});
  p.getViewDirection=()=>({x:-sign*r.x,y:-.08,z:-sign*r.z});
 };
 setRay(rear?.59:-.72);
 interact({target:latch,player:p,cancel:false});
 assert.ok(fixture.getProperty(namespace+k));tick(6);
 interact({target:latch,player:p,cancel:false});
 assert.equal(fixture.getProperty(namespace+k),false,"clicking moved panel closes "+yaw+k);
 assert.equal(p.mount,undefined);tick(6);
 interact({target:latch,player:p,cancel:false});tick(6);
 setRay(rear?1.03:-.31);
 interact({target:latch,player:p,cancel:false});
 assert.equal(p.mount,seat,"even when a stale latch intercepts the cabin click "+yaw+k);
 assert.equal(fixture.getProperty(namespace+k),false);
 fixture.remove();p.isValid=false;players.splice(players.indexOf(p),1);
}
console.log("PASS: all four seats at four headings; door panel closes and intercepted cabin click boards");

const v0=veh.location.z, driver2=pax[3], gexit=driver2.inputInfo.getMovementVector();
tick(54);gexit.y=.9;tick(35);
assert.ok(veh.location.z>v0+6);
assert.ok(veh.getVelocity().z>.90,"reaches useful speed despite simulated engine friction");
gexit.x=.75;tick(5);assert.ok(veh.yaw<0,"forward right steering turns opposite previous version");
gexit.x=0;tick(8);
for(const k of expects){
 const seat=JSON.parse(reads("../addon/XiyiSantana_BP/entities/seat_"+k.slice(5)+".json"))["minecraft:entity"];
 assert.deepEqual(seat.components["minecraft:rideable"].seats[0].position,[0,k.includes("front")?-.29:-.335,0]);
}
const seatExit=driver2.mount;
const indexExit=seatExit.riders.indexOf(driver2);
seatExit.riders.splice(indexExit,1);driver2.mount=undefined;
const atJump=veh.location.z, before=veh.getVelocity().z;
tick(1);
assert.ok(!events.some(x=>x.kind?.startsWith("camera")),"native camera never overridden");
assert.ok(events.some(x=>x.kind==="exit-position"&&x.target===driver2.id&&x.opts.checkForBlocks&&!Object.hasOwn(x.opts,"keepVelocity")));
assert.equal(veh.getProperty(namespace+"door_front_l"),true);
assert.ok(driver2.getVelocity().z>.12 && driver2.getVelocity().y>0);
assert.ok(veh.getVelocity().z>before*.65&&veh.getVelocity().z<before);
tick(2);assert.ok(veh.location.z>atJump+1);
console.log("PASS: native player camera and lowered seats, right steering, inherited momentum, braking coast");

const passenger=pax[0], passengerSeat=passenger.mount;
passenger.tryTeleport=()=>false;
passengerSeat.riders.splice(passengerSeat.riders.indexOf(passenger),1);
passenger.mount=undefined;
tick(1);
assert.ok(!events.some(x=>x.kind==="exit-position"&&x.target===passenger.id));
assert.ok(veh.getProperty(namespace+"door_front_r"));
assert.ok(passenger.getVelocity().z>.045);
assert.ok(Math.abs(passenger.getVelocity().x)<.25);
tick(180);assert.ok(Math.hypot(veh.getVelocity().x,veh.getVelocity().z)<.001,"coasting always ends in a stop");
console.log("PASS: failed exit placement keeps vanilla position and forward momentum without sideways push");
const free=entity(carType,{x:200,y:0,z:0}), jumped=entity(carType,{x:220,y:0,z:0});
const [hold,holdInput]=player(free.location), [bail,bailInput]=player(jumped.location);
tick(1);
for(const [c,p] of [[free,hold],[jumped,bail]])c.riders.find(x=>x.typeId===namespace+"seat_front_l").getComponent("minecraft:rideable").addRider(p);
holdInput.y=bailInput.y=1;tick(START+45);
const fullSpeed=free.getVelocity().z, seatBail=bail.mount;assert.ok(fullSpeed>.92);
holdInput.y=0;seatBail.riders.splice(seatBail.riders.indexOf(bail),1);bail.mount=undefined;
const trace=[];
for(let i=0;i<170;i++){
 tick(1);
 const v=free.getVelocity().z,j=jumped.getVelocity().z;
 assert.ok(Math.abs(v-j)<.001,"release and exit traces must match");
 if(i)assert.ok(v<=trace.at(-1)+.001,"coast must not increase speed");
 trace.push(v);
}
assert.ok(trace[0]>fullSpeed*.95 && trace[20]>fullSpeed*.72 && trace[20]<fullSpeed*.93);
assert.equal(trace.at(-1),0);
console.log("PASS: neutral throttle and driver exit share the same gradual coast curve under native-style drag");

for(const c of [free,jumped]){
 assert.equal(c.getProperty(namespace+"brake_lamp"),false,"coasting must not light brake lamps");
 assert.equal(c.getProperty(namespace+"reverse_lamp"),false,"forward coast is not reverse");
}
holdInput.y=1;tick(35);
holdInput.y=-1;tick(1);
assert.equal(free.getProperty(namespace+"brake_lamp"),true,"red on while braking");
assert.ok(free.getProperty(namespace+"brake_filament")>.20&&free.getProperty(namespace+"brake_filament")<.30,"first braking tick glows dimly, not instantly full");
tick(1);assert.equal(free.getProperty(namespace+"brake_filament"),.5);tick(3);assert.equal(free.getProperty(namespace+"brake_filament"),1);
assert.equal(free.getProperty(namespace+"reverse_lamp"),false,"white off before reverse engages");
const gearProxy=free.riders.find(x=>x.typeId===namespace+"shifter");
interact({target:gearProxy,player:hold,cancel:false});tick(5);
assert.ok(free.getProperty(namespace+"gear")>=0,"shift while moving must be ignored");
tick(45);assert.equal(free.getVelocity().z,0);
assert.ok(free.getProperty(namespace+"gear")>=0,"stationary while holding brake still not in reverse");
const [outside]=player({...free.location});
interact({target:gearProxy,player:outside,cancel:false});tick(6);
assert.equal(outside.mount,undefined);
assert.ok(free.getProperty(namespace+"gear")>=0,"outside interaction cannot shift");
const [paxTest]=player({...free.location});
free.riders.find(x=>x.typeId===namespace+"seat_front_r").getComponent("minecraft:rideable").addRider(paxTest);tick(1);
interact({target:gearProxy,player:paxTest,cancel:false});tick(6);
assert.ok(free.getProperty(namespace+"gear")>=0,"passenger cannot shift");
interact({target:gearProxy,player:hold,cancel:false});tick(1);
assert.equal(free.getProperty(namespace+"gear"),-1);
assert.equal(hold.mount.typeId,namespace+"seat_front_l","shifting never ejects driver");
holdInput.y=1;tick(40);
assert.ok(free.getVelocity().z<-.11);
assert.ok(Math.abs(free.getVelocity().z+.26)<.005,"full reverse capped at .26 blocks/tick request");
assert.ok(Math.abs(jumped.getVelocity().z)<.001,"parked car unaffected");
assert.equal(free.getProperty(namespace+"brake_lamp"),true,"requested red while reversing");
assert.equal(free.getProperty(namespace+"reverse_lamp"),true,"white reverse only after direction change");
holdInput.y=0;
const thumbBrake=free.location.z;
holdInput.y=-1;tick(1);
assert.ok(free.getProperty(namespace+"brake_dive")<-.3,"reverse braking lifts the nose and settles the tail");
tick(34);assert.ok(free.location.z<=thumbBrake&&free.getVelocity().z===0,"brake stops in R without moving forwards");
assert.ok(Math.abs(free.getProperty(namespace+"brake_dive"))<.03,"reverse pitch rebounds at rest");
tick(8);interact({target:gearProxy,player:hold,cancel:false});tick(1);
holdInput.y=0;
assert.equal(free.getProperty(namespace+"reverse_lamp"),false);
assert.ok(free.getProperty(namespace+"reverse_filament")>.82,"filament stays lit at the moment reverse switches off");
tick(2);assert.ok(free.getProperty(namespace+"reverse_filament")>.35&&free.getProperty(namespace+"reverse_filament")<.65);
tick(4);assert.equal(free.getProperty(namespace+"reverse_filament"),0);
assert.equal(free.getProperty(namespace+"brake_lamp"),false,"lamps off after reverse coast reaches zero");
assert.equal(free.getProperty(namespace+"reverse_lamp"),false);

const guardCar=entity(carType,{x:315,y:0,z:40});
const [inside]=player(guardCar.location);tick(8);
const rear=guardCar.riders.find(x=>x.typeId===namespace+"seat_rear_l");
rear.getComponent("minecraft:rideable").addRider(inside);tick(1);
inside.tryTeleport=()=>false;
rear.riders.splice(rear.riders.indexOf(inside),1);inside.mount=undefined;
const stamp=system.currentTick;tick(25);
const guards=guardCar.riders.filter(x=>x.typeId.startsWith(namespace+"support_")).map(x=>x.id);
assert.ok(!events.some(x=>x.at>stamp&&guards.includes(x.target)&&x.id===namespace+"parked_collision"),"blocked dismount leaves collision off while rider is inside the shell");
inside.location={x:guardCar.location.x+2,y:0,z:40};
tick(4);
assert.ok(events.some(x=>x.at>stamp&&guards.includes(x.target)&&x.id===namespace+"parked_collision"),"shell collision returns once rider clears");
console.log("PASS: brake/reverse states and shell clearance during a blocked exit");

const solidOn=events.find(e=>e.target===guards[0]&&e.id===namespace+"parked_collision"&&e.at>stamp);
const rootPin=events.filter(e=>e.target===guardCar.id&&e.id===namespace+"parking_pin"&&e.at>stamp).at(-1);
assert.ok(rootPin&&solidOn.at-rootPin.at>=2,"shrink chassis before enabling parked shell collision");
assert.equal(doc.component_groups[namespace+"parking_pin"]["minecraft:collision_box"].height,.16);
console.log("PASS: Preview-style no-rider exception and parked shell/root non-overlap sequencing");

for(const yaw of [0,90,180,270]){
 const c=entity(carType,{x:420+10*yaw,y:2,z:6});c.yaw=yaw;
 const [p]=player(c.location);
 tick(1);
 c.riders.find(a=>a.typeId===namespace+"seat_front_l").getComponent("minecraft:rideable").addRider(p);
 const at=system.currentTick;
 const phi=yaw*Math.PI/180;
 const nozzle={x:c.location.x+.7303125*Math.cos(phi)+2.951875*Math.sin(phi),y:2.2590625,
               z:c.location.z+.7303125*Math.sin(phi)-2.951875*Math.cos(phi)};
 const ownSmoke=()=>events.filter(a=>a.kind==="particle"&&a.id==="minecraft:basic_smoke_particle"&&Math.hypot(
   a.position.x-nozzle.x,a.position.y-nozzle.y,a.position.z-nozzle.z)<.000001);
 tick(START+12);assert.equal(ownSmoke().length,0,"no smoke in ignition");
 tick(53);assert.ok(ownSmoke().length>=2 && ownSmoke().length<=3);
 assert.ok(ownSmoke().every((a,i,l)=>a.at>=at+START+15&&(!i||a.at-l[i-1].at===23)));
 const seat=p.mount,n=ownSmoke().length;
 seat.riders.splice(seat.riders.indexOf(p),1);p.mount=undefined;
 tick(50);assert.equal(ownSmoke().length,n,"exhaust stops when engine shuts down");
 c.remove();p.isValid=false;players.splice(players.indexOf(p),1);
}
console.log("PASS: sparse vanilla exhaust at the actual nozzle in four directions, only with running engine");

const pose=JSON.parse(reads("../addon/XiyiSantana_RP/animations/santana.driver_pose.animation.json")).animations["animation.xiyi_santana.driver_hands"];
assert.deepEqual(Object.keys(pose.bones),["leftarm","rightarm"]);
assert.equal(pose.blend_weight,"v.is_first_person ? 0.0 : 1.0");
assert.ok(events.some(e=>e.type==="playAnimation"&&e.target===driver.id&&e.opt.stopExpression.includes("xiyi_santana:seat_front_l")));
for(const p of pax.slice(0,3))assert.ok(!events.some(e=>e.type==="playAnimation"&&e.target===p.id),"no passenger pose");
console.log("PASS: scoped driver-only arm animation, no first-person override");

const own=entity(carType,{x:4000,y:0,z:20});
const [returning]=player(own.location);
const prop=namespace+"last_seat";
tick(2);
const reserved=own.riders.find(x=>x.typeId===namespace+"seat_rear_r");
const dismount=p=>{p.mount.riders.splice(p.mount.riders.indexOf(p),1);p.mount=undefined;};
const logOut=p=>{dismount(p);players.splice(players.indexOf(p),1);leave({playerId:p.id});};
const logIn=p=>{players.push(p);join({player:p,initialSpawn:true});};
assert.equal(reserved.getComponent("minecraft:rideable").addRider(returning),true);
tick(2);
assert.equal(JSON.parse(returning.getDynamicProperty(prop)).vehicle,own.id);
logOut(returning);tick(20);logIn(returning);tick(10);
assert.equal(returning.mount,reserved);
const retryRecord=JSON.parse(returning.getDynamicProperty(prop));
retryRecord.vehicle="prior-session-id";
returning.setDynamicProperty(prop,JSON.stringify(retryRecord));
logOut(returning);players.push(returning);join({player:returning,initialSpawn:false});tick(10);
assert.equal(returning.mount,reserved,"saved vehicle identity resolves even when the old entity lookup misses");
dismount(returning);tick(12);
assert.equal(returning.getDynamicProperty(prop),undefined);
assert.equal(reserved.getComponent("minecraft:rideable").addRider(returning),true);
tick(2);logOut(returning);
const [occupant]=player(own.location);
assert.equal(reserved.getComponent("minecraft:rideable").addRider(occupant),true);
logIn(returning);tick(16);
assert.equal(returning.mount,undefined);
assert.equal(occupant.mount,reserved);
assert.equal(returning.getDynamicProperty(prop),undefined);
logOut(occupant);own.remove();logIn(occupant);tick(160);
assert.equal(occupant.mount,undefined);
assert.equal(occupant.getDynamicProperty(prop),undefined);
if(attached) {
 const moving=events.find(x=>x.target===free.id&&x.loopCount===-1);
 assert.ok(moving);
 for (const [i,a] of events.entries())if(a.loopCount===-1)
  assert.ok(!events.slice(i+1).some(b=>b.loopCount===-1&&b.target===a.target&&b.at<a.end),"same vehicle never owns overlapping loops");
}
console.log("PASS: restore exact seat; clear normal dismount, occupied seat and missing vehicle");

const rig=entity(carType,{x:5100,y:5,z:10});
let terrain="flat", probes=0;
d.getBlockFromRay=(o,dir,opt)=>{
 if(Math.abs(o.x-5100)>4 || Math.abs(o.z-10)>4)return;
 probes++;
 assert.equal(dir.y,-1);
 assert.equal(opt.includeLiquidBlocks,false);
 const yaw=rig.yaw*Math.PI/180;
 const left=(o.x-5100)*Math.cos(yaw)+(o.z-10)*Math.sin(yaw)>0;
 const front=-(o.x-5100)*Math.sin(yaw)+(o.z-10)*Math.cos(yaw)>0;
 if(terrain==="air"||(terrain==="edge"&&front))return;
 const corner=(front?"front_":"rear_")+(left?"l":"r");
 const height=terrain==="up"&&front?.5:terrain==="down"&&!front?.5:terrain==="one"&&front&&left?.5:terrain===corner?1:0;
 const blockY=height===1?5:height===.5?5:4;
 return {block:{location:{y:blockY}},face:"Up",faceLocation:{y:height===.5?.5:0}};
};
const propOf=k=>rig.getProperty(namespace+k);
tick(36);
assert.equal(propOf("body_pitch"),0);
assert.equal(propOf("body_roll"),0);
assert.equal(propOf("travel_front_l"),0);
assert.ok(probes>=16&&probes<=28,"parked four-corner sampling is throttled");
terrain="up";tick(42);
assert.ok(propOf("body_pitch")>7);
assert.ok(propOf("travel_front_l")>.48&&propOf("travel_rear_l")<.02);
terrain="down";tick(42);
assert.ok(propOf("body_pitch")<-7);
rig.yaw=90;
terrain="one";tick(42);
assert.ok(propOf("body_pitch")>3&&propOf("body_roll")>6);
assert.ok(propOf("travel_front_l")>.48 && Math.abs(propOf("travel_front_r"))<.02);
assert.ok(propOf("camber_front_l")>0 && propOf("camber_rear_l")===0);
const cornerKeys=["front_l","front_r","rear_l","rear_r"];
for(const yaw of [0,90,180,270])for(const key of cornerKeys){
 rig.yaw=yaw;terrain=key;tick(42);
 for(const k of cornerKeys)assert.ok(Math.abs(propOf("travel_"+k)-(k===key?1:0))<.02,[yaw,key,k,propOf("travel_"+k)]);
 assert.equal(Math.sign(propOf("body_roll")),key.endsWith("_l")?1:-1);
 assert.equal(Math.sign(propOf("body_pitch")),key.startsWith("front")?1:-1);
}
terrain="edge";tick(42);
assert.ok(Math.abs(propOf("body_pitch"))<.1&&propOf("travel_front_l")<-.1);
terrain="air";tick(42);
assert.ok(Math.abs(propOf("body_roll"))<.1 && propOf("travel_front_l")>-.06);
const poseDrive=JSON.parse(reads("../addon/XiyiSantana_RP/animations/santana.drive.animation.json")).animations["animation.xiyi_santana.drive"].bones;
assert.deepEqual(poseDrive.suspension_chassis.rotation,["-v.body_pitch + v.brake_dive",0,"-v.body_roll"],"Preview maps positive uphill and raised left side to the corrected X and Z rotations");
const renderGeos=JSON.parse(reads("../addon/XiyiSantana_RP/models/entity/santana.geo.json"))["minecraft:geometry"];
for(const geo of renderGeos){
 const bones=Object.fromEntries(geo.bones.map(b=>[b.name,b]));
 assert.equal(bones.body.parent,"suspension_chassis");
 assert.equal(bones.taillamp_L.parent,"rear");
 assert.equal(bones.rear.parent,"suspension_chassis");
 for(const k of ["front_l","front_r","rear_l","rear_r"]){
  const carrier="suspension_"+k, wheel="wheel_"+k;
  assert.equal(bones[carrier].parent,"root");
  assert.deepEqual(bones[carrier].pivot,bones[wheel].pivot);
  assert.equal(poseDrive[carrier].position[1],"v.travel_"+k+" * 16");
  assert.equal(poseDrive[carrier].rotation[2],"-v.camber_"+k);
  if(k.startsWith("front")){
   assert.equal(bones["steer_"+k].parent,carrier);
   assert.equal(bones[wheel].parent,"steer_"+k);
  } else assert.equal(bones[wheel].parent,carrier);
  assert.equal(poseDrive[wheel].rotation[0],"v.wheel");
 }
}
console.log("PASS: uphill/downhill pitch, one-wheel slab at 90 degrees, edge and airborne leveling, independent hub travel, all five render layers share rig");

const hazard=free.riders.find(x=>x.typeId===namespace+"hazard_switch");
assert.ok(hazard);
const hazardState=namespace+"hazard_on", hz=namespace+"hazard_filament";
interact({target:hazard,player:paxTest,cancel:false});
tick(1);assert.notEqual(free.getProperty(hazardState),true,"passenger cannot toggle");
const hazardDef=JSON.parse(reads("../addon/XiyiSantana_BP/entities/hazard_switch.json"))["minecraft:entity"];
assert.equal(hazardDef.components["minecraft:interact"].interactions[0].interact_text,"action.interact.xiyi_santana.vehicle_controls");
assert.ok(reads("../addon/XiyiSantana_RP/texts/zh_CN.lang").includes("action.interact.xiyi_santana.hazard=双闪"));
const previousGear=free.getProperty(namespace+"gear");
interact({target:hazard,player:hold,cancel:false});
assert.equal(free.getProperty(hazardState),true);
tick(1);assert.ok(free.getProperty(hz)>0&&free.getProperty(hz)<1);
tick(2);assert.equal(free.getProperty(hz),1);
tick(3);assert.ok(free.getProperty(hz)>0&&free.getProperty(hz)<1);
tick(3);assert.equal(free.getProperty(hz),68/1024);
tick(5);assert.ok(free.getProperty(hz)>0&&free.getProperty(hz)<1);
assert.equal(free.getProperty(namespace+"gear"),previousGear);
dismount(hold);tick(7);
assert.equal(free.getProperty(hazardState),true,"continues without driver");
const originalParts=free.riders.filter(x=>x!==hazard).map(x=>x.id);
hazard.remove();tick(22);
const replacement=free.riders.find(x=>x.typeId===namespace+"hazard_switch");
assert.ok(replacement&&replacement!==hazard,"existing vehicle gains new target");
assert.deepEqual(free.riders.filter(x=>x!==replacement).map(x=>x.id),originalParts);
assert.equal(free.getProperty(hazardState),true);
const freeSeat=free.riders.find(x=>x.typeId===namespace+"seat_front_l");
assert.ok(freeSeat.getComponent("minecraft:rideable").addRider(hold));tick(1);
interact({target:replacement,player:hold,cancel:false});
assert.equal(free.getProperty(hazardState),false);
tick(8);assert.equal(free.getProperty(hz),0);
const hazardGeo=renderGeos.find(g=>g.description.identifier.endsWith("_hazard_glow"));
assert.equal(hazardGeo.bones.filter(x=>x.name.startsWith("headlamp_")&&x.cubes?.some(c=>Object.keys(c.uv).join(",")==="north")).length,2);
assert.equal(hazardGeo.bones.filter(x=>x.name.startsWith("taillamp_")&&x.cubes?.some(c=>Object.keys(c.uv).join(",")==="south")).length,2);
console.log("PASS: RMB/native touch interact label, driver-only toggle, independent chassis target migration, all four bulbs pulse and fade while parked, no gear interference");

const mobile=hold;
mobile.inputInfo.lastInputModeUsed="Touch";
holdInput.y=0;holdInput.x=0;free.clearVelocity();tick(START+10);
const lever=free.riders.find(x=>x.typeId===namespace+"shifter");
interact({target:lever,player:mobile,cancel:false});
interact({target:replacement,player:mobile,cancel:false});
assert.equal(forms.length,1);
const pref="action.interact.xiyi_santana.";
assert.equal(forms[0].heading,"xiyi_santana:touch_controls");
assert.ok(forms[0].buttons[0].endsWith("/collapse"));
assert.equal(forms[0].buttons[1],pref+"hazard_enable");
assert.ok(forms[0].buttons[2].startsWith(pref+"panel_gear_"));
assert.equal(free.getProperty(hazardState),false,"opening panel doesn't toggle");
const setButton=async(index,selection)=>{forms[index].resolve({selection});await new Promise(resolve=>setImmediate(resolve));tick(6);};
await setButton(0,0);
assert.equal(forms[1].buttons.length,1);assert.ok(forms[1].buttons[0].endsWith("/expand"));
await setButton(1,0);
assert.equal(forms[2].buttons[1],pref+"hazard_enable");
await setButton(2,1);
assert.equal(free.getProperty(hazardState),true);
assert.equal(forms[3].buttons[1],pref+"hazard_disable");
const currentGear=free.getProperty(namespace+"gear");
await setButton(3,2);
assert.notEqual(free.getProperty(namespace+"gear"),currentGear);
const current=forms.at(-1);
dismount(mobile);tick(2);current.resolve({selection:1});await new Promise(resolve=>setImmediate(resolve));
assert.equal(free.getProperty(hazardState),true,"stale overlay cannot toggle after dismount");
for(const n of ["BP","RP"]){
 const pack="../addon/XiyiSantana_"+n;
 const h=JSON.parse(reads(pack+"/manifest.json")).header;
 assert.equal(h.name,"pack.name");assert.equal(h.description,"pack.description");
 for(const lang of ["en_US","zh_CN"])assert.match(reads(pack+"/texts/"+lang+".lang"),/^pack\.name=.+$/m);
}
const dashboard=JSON.parse(reads("../addon/XiyiSantana_RP/ui/server_form.json"));
assert.equal(dashboard.main_screen_content.controls[0].server_form_factory.control_ids.long_form,"@server_form.xiyi_santana_route");
assert.equal(dashboard["third_party_server_screen@common.base_screen"].is_showing_menu,false);
assert.equal(dashboard.xiyi_santana_overlay.anchor_to,"top_left");
assert.ok(dashboard.xiyi_santana_route.controls[0]["ordinary_action_form@server_form.long_form"].bindings.some(b=>b.source_property_name?.includes("(not ")));
console.log("PASS: automatic touch overlay, collapse/expand, toggle, shift, dismount and separate vanilla form routing");

mobile.inputInfo.lastInputModeUsed="KeyboardAndMouse";
free.clearVelocity();tick(12);
assert.ok(freeSeat.getComponent("minecraft:rideable").addRider(mobile));tick(1);
const targetDef=constants.match(/HAZARD_TARGET = (\[[^;]+\])/);
const [tx,ty,tz]=JSON.parse(targetDef[1]);
const rad=free.yaw*Math.PI/180;
const targetAt={x:free.location.x-Math.cos(rad)*tx-Math.sin(rad)*tz,
 y:free.location.y+ty+.067,z:free.location.z-Math.sin(rad)*tx+Math.cos(rad)*tz};
const eyeAt={x:free.location.x+.46,y:free.location.y+1.28,z:free.location.z-.15};
mobile.getHeadLocation=()=>eyeAt;
const ray={x:targetAt.x-eyeAt.x,y:targetAt.y-eyeAt.y,z:targetAt.z-eyeAt.z};
const mag=Math.hypot(ray.x,ray.y,ray.z);
mobile.getViewDirection=()=>({x:ray.x/mag,y:ray.y/mag,z:ray.z/mag});
assert.equal(free.getProperty(hazardState),true);
const gearBeforeBlockedClick=free.getProperty(namespace+"gear");
interact({target:lever,player:mobile,cancel:false});
assert.equal(free.getProperty(hazardState),false,"visible hazard button wins when Bedrock initially picks the shifter proxy");
assert.equal(free.getProperty(namespace+"gear"),gearBeforeBlockedClick,"right-click on hazard never shifts");
console.log("PASS: desktop red-triangle ray takes priority over intercepted shifter entity");

const group=renderGeos.find(g=>g.description.identifier==="geometry.xiyi_santana.hazard_button").bones.find(b=>b.name==="dashboard").cubes;
assert.equal(group.length,6);
const caps=group.slice(1);
assert.ok(caps.every(x=>x.size.join(",")===caps[2].size.join(",")));
const centers=caps.map(c=>+(c.origin[0]+c.size[0]/2).toFixed(5));
assert.deepEqual(centers,[1.75,.875,0,-.875,-1.75]);
assert.equal(tx,0,"the interaction target uses the middle slot");
console.log("PASS: same-size five-switch row, red triangle and interaction centered under the vents");
const sideGeo=renderGeos.find(g=>g.description.identifier==="geometry.xiyi_santana.side_repeaters");
const repeaters=sideGeo.bones.find(b=>b.name==="body").cubes;
assert.equal(repeaters.length,2);
assert.ok(repeaters.every(c=>Object.keys(c.uv).length===6));
assert.deepEqual(repeaters.map(x=>x.origin[0]),[17.62,-17.88]);
const solidBody=renderGeos[0].bones.find(b=>b.name==="body").cubes;
for(const c of repeaters)assert.ok(!solidBody.some(x=>x.origin.every((v,i)=>v===c.origin[i])&&x.size.every((v,i)=>v===c.size[i])));
assert.equal(hazardGeo.bones.reduce((n,b)=>n+(b.cubes?.length??0),0),4);
const sideRc=JSON.parse(reads("../addon/XiyiSantana_RP/render_controllers/santana.render_controllers.json")).render_controllers;
assert.equal(sideRc["controller.render.xiyi_santana_side_lit"].ignore_lighting,true);
assert.ok(sideRc["controller.render.xiyi_santana_side_lit"].textures[0].includes("hazard_filament"));
console.log("PASS: side lamps replace the opaque bulbs without overlap; both use the shared hazard timing and distinct emissive textures");


const relay=[];
const behindCar=free.location;
const speaker={x:behindCar.x-Math.cos(rad)*tx-Math.sin(rad)*tz,
 y:behindCar.y+.06+ty,z:behindCar.z-Math.sin(rad)*tx+Math.cos(rad)*tz};
const [within]=player(speaker),[outsideRelay]=player(speaker),[otherDimension]=player(speaker);
within.getHeadLocation=()=>({...speaker,x:speaker.x+1.749});
outsideRelay.getHeadLocation=()=>({...speaker,x:speaker.x+1.751});
otherDimension.getHeadLocation=()=>speaker;
otherDimension.dimension={id:"minecraft:nether"};
const dry=[];
for(const p of [outsideRelay,otherDimension])p.playSound=(id)=>{if(id.startsWith(namespace+"hazard_")||id===namespace+"ignition")dry.push(id);};
const originalPlay=within.playSound;
within.playSound=(id,opts)=>{
 if(id.startsWith(namespace+"hazard_"))relay.push({id,pos:opts.location,at:system.currentTick,filament:free.getProperty(hz)});
 return originalPlay(id,opts);
};
tick(7);relay.length=0;interact({target:replacement,player:mobile,cancel:false});
const relayAt=system.currentTick;
tick(29);
assert.deepEqual(relay.map(x=>x.id.slice(namespace.length)),[
 "hazard_pickup","hazard_release","hazard_pickup","hazard_release","hazard_pickup"]);
assert.deepEqual(relay.map(x=>x.at-relayAt),[1,8,15,22,29]);
assert.ok(relay.every(x=>Math.abs(x.pos.y-free.location.y-.06-ty)<.001));
assert.ok(relay.every(r=>r.id.endsWith("pickup")?r.filament>68/1024:r.filament===68/1024));
interact({target:replacement,player:mobile,cancel:false});
assert.equal(relay.at(-1).id,namespace+"hazard_pickup","off request stays quiet while filament is visibly lit");
tick(4);
assert.equal(relay.at(-1).id,namespace+"hazard_release");
assert.ok(relay.at(-1).filament < 0.03333333);
const relayStop=relay.length;
tick(40);assert.equal(relay.length,relayStop);
assert.equal(dry.length,0,"listeners beyond 1.75 blocks and in other dimensions get no sound packet");
const defs=JSON.parse(reads("../addon/XiyiSantana_RP/sounds/sound_definitions.json")).sound_definitions;
assert.equal(defs[namespace+"hazard_pickup"].max_distance,1.75);
assert.equal(defs[namespace+"hazard_release"].max_distance,1.75);
assert.equal(defs[namespace+"engine"].max_distance,20);
assert.equal(defs[namespace+"ignition"].max_distance,1.75);
assert.equal(defs[namespace+"door_open"].max_distance,13);
console.log("PASS: relay click synchronized, <=1.75 blocks only, no leakage or other sound changes");

const cluster=renderGeos.find(g=>g.description.identifier==="geometry.xiyi_santana.dash_turn");
const arrows=cluster.bones.find(b=>b.name==="dashboard").cubes;
assert.equal(arrows.length,2);
const [nearGeo,farGeo]=["low","high"].map(k=>renderGeos.find(g=>g.description.identifier==="geometry.xiyi_santana.headlights_"+k));
assert.equal(nearGeo.bones.find(b=>b.name==="dashboard").cubes?.length??0,0);
const highIcon=farGeo.bones.find(b=>b.name==="dashboard").cubes[0];
const center=c=>c.origin.map((x,i)=>x+c.size[i]/2);
const uvOf=c=>{const [x,y]=center(c);return [(12.73-x)/9.04,(20.41-y)/4.24];};
const highUV=uvOf(highIcon),leftUV=uvOf(arrows[0]),rightUV=uvOf(arrows[1]);
assert.ok(leftUV[0]>.40&&leftUV[0]<highUV[0]&&rightUV[0]>.55&&rightUV[0]<.60);
assert.ok(Math.abs(highUV[0]-421/900)<1e-8&&Math.abs(highUV[1]-326/420)<1e-8);
assert.ok([leftUV,rightUV].every(([,v])=>v>.65&&v<.69));
const client=JSON.parse(reads("../addon/XiyiSantana_RP/entity/santana.entity.json"))["minecraft:client_entity"].description;
assert.equal(client.render_controllers.find(x=>Object.keys(x)[0]==="controller.render.xiyi_santana_dash_turn")["controller.render.xiyi_santana_dash_turn"],"q.property('xiyi_santana:hazard_filament') > 0.06640625");
console.log("PASS: both instrument arrows belong to the dashboard and follow the same hazard phase");

const starter=entity(carType,{x:6120,y:0,z:4}),starterPos={x:6120,y:ty+.06,z:4+tz};
const [starterDriver]=player(starterPos), [nearStart]=player(starterPos), [farStart]=player(starterPos);
starterDriver.getHeadLocation=()=>({...starterPos,x:starterPos.x+2});
nearStart.getHeadLocation=()=>({...starterPos,x:starterPos.x+1.749});
farStart.getHeadLocation=()=>({...starterPos,x:starterPos.x+1.751});
tick(2);
const seatToStart=starter.riders.find(x=>x.typeId===namespace+"seat_front_l");
assert.ok(seatToStart.getComponent("minecraft:rideable").addRider(starterDriver));
tick(1);
for(const p of [starterDriver,nearStart,farStart]){
 const clicks=events.filter(e=>e.target===p.id&&e.id===namespace+"ignition");
 assert.equal(clicks.length,p===farStart?0:1);
 if(clicks.length){assert.equal(clicks[0].end,system.currentTick+START);assert.equal(!clicks[0].location,p===starterDriver);}
}
console.log("PASS: starter one-shot is not stopped at the normal handoff; near only at 1.75 blocks");

const hlcar=entity(carType,{x:8200,y:5,z:0});
const [tester,throttle]=player(hlcar.location);
tick(2);
const targetPower=hlcar.riders.find(x=>x.typeId===namespace+"headlight_switch");
const targetBeam=hlcar.riders.find(x=>x.typeId===namespace+"beam_stalk");
const drv=hlcar.riders.find(x=>x.typeId===namespace+"seat_front_l");
assert.ok(drv.getComponent("minecraft:rideable").addRider(tester));
tick(START+2);
const cells=new Map();
const blockKey=p=>[Math.floor(p.x),Math.floor(p.y),Math.floor(p.z)].join(",");
d.getBlock=p=>{
 const k=blockKey(p),owner=d;
 return {location:{x:Math.floor(p.x),y:Math.floor(p.y),z:Math.floor(p.z)},dimension:owner,
  get isAir(){return (cells.get(k)??"minecraft:air")==="minecraft:air"},
  get typeId(){return cells.get(k)??"minecraft:air"},
  setType(v){cells.set(k,v);}};
};
let wall=false;
d.getBlockFromRay=(at,dir,opt)=>{
 if(dir.y===-1&&Math.abs(at.x-8200)<2){
  const h=at.z-hlcar.location.z>0?.5:0;
  return {face:"Up",block:{location:{y:h?5:4}},faceLocation:{y:h}};
 }
 if(wall&&dir.y===0)return {block:{location:{x:8200,y:5,z:4},typeId:"minecraft:stone"},faceLocation:{x:0,z:0}};
};
interact({target:targetPower,player:tester,cancel:false});tick(6);
assert.equal(hlcar.getProperty(namespace+"headlights"),1);
assert.equal(cells.get("8200,5,1"),namespace+"beam_light_near");
interact({target:targetBeam,player:tester,cancel:false});tick(6);
assert.equal(hlcar.getProperty(namespace+"headlights"),2);
assert.equal(cells.get("8200,5,1"),namespace+"beam_light_far");
wall=true;cells.set("8200,5,3","minecraft:stone");tick(6);
assert.equal(cells.get("8200,5,1"),"minecraft:air");
assert.equal(cells.get("8200,5,3"),"minecraft:stone");
assert.equal(cells.get("8200,6,1"),namespace+"beam_light_far");
interact({target:targetBeam,player:tester,cancel:false});tick(6);
assert.equal(cells.get("8200,6,1"),namespace+"beam_light_near");
wall=false;tick(6);
assert.equal(cells.get("8200,6,1"),"minecraft:air");
assert.equal(cells.get("8200,5,1"),namespace+"beam_light_near");
wall=true;cells.set("8200,6,1","minecraft:stone");tick(6);
assert.equal(cells.get("8200,5,1"),"minecraft:air");
assert.equal(cells.get("8200,6,1"),"minecraft:stone");
cells.set("8200,6,1","minecraft:air");tick(6);
interact({target:targetPower,player:tester,cancel:false});tick(6);
assert.equal(hlcar.getProperty(namespace+"headlights"),0);
assert.equal(cells.get("8200,6,1"),"minecraft:air");
const pitchBefore=hlcar.getProperty(namespace+"body_pitch");
assert.ok(pitchBefore>7);
throttle.y=-1;hlcar.velocity={x:0,y:0,z:.45};tick(1);
assert.ok(hlcar.getProperty(namespace+"brake_dive")>1);
assert.ok(Math.abs(pitchBefore-hlcar.getProperty(namespace+"body_pitch"))<.05);
throttle.y=0;tick(25);assert.ok(hlcar.getProperty(namespace+"brake_dive")<.04);
const frameOf=k=>Math.round(hlcar.getProperty(namespace+k)*15)+1;
assert.equal(frameOf("tail_filament"),1);assert.equal(frameOf("brake_filament"),1);
const power=()=>interact({target:d.getEntities({type:namespace+"follow_headlight_switch"}).find(e=>e.getDynamicProperty(namespace+"owner")===hlcar.id)??targetPower,player:tester,cancel:false});
power();tick(10);
assert.equal(frameOf("tail_filament"),8);assert.equal(frameOf("brake_filament"),8);
assert.equal(frameOf("reverse_filament"),1);
throttle.y=-1;hlcar.velocity={x:0,y:0,z:.4};tick(1);
assert.ok(frameOf("brake_filament")>8&&frameOf("brake_filament")<16);
tick(5);assert.equal(frameOf("brake_filament"),16);assert.equal(frameOf("tail_filament"),8);
throttle.y=0;tick(10);
assert.equal(frameOf("brake_filament"),8);assert.equal(frameOf("tail_filament"),8);
power();tick(10);
assert.equal(frameOf("brake_filament"),1);assert.equal(frameOf("tail_filament"),1);
const actionIds=events.filter(e=>e.kind==="actionbar"), prefix="action.interact.xiyi_santana.";
for(const k of ["door_front_l_opened","board_door_front_l","left_vehicle","trunk_opened",
   "hazard_enabled","hazard_disabled","gear_r","low_beam_active","high_beam_active","lights_disabled"])
 assert.ok(actionIds.some(e=>e.key===prefix+k),k);
for(const language of ["zh_CN","en_US"]){
 const lang=reads("../addon/XiyiSantana_RP/texts/"+language+".lang");
 for(const {key} of actionIds)assert.ok(lang.includes(key+"="),[language,key]);
}
assert.equal(actionIds.filter(e=>e.target===tester.id&&e.key===prefix+"high_beam_active").length,1);
console.log("PASS: localized, player-only action-bar feedback for successful vehicle controls");
console.log("PASS: position lamps and brake baseline use exact frame 8, ramp to 16 on braking, return to 8 on release and go dark when headlights are off");
console.log("PASS: near/far/off on their own controls, both beams share a cell inside the car, lift by one for walls, and never replace solid blocks, full-brake dive adds over uphill pitch");

tick(6);
const followFront=d.getEntities({type:namespace+"follow_latch_door_front_l"}).find(e=>e.getDynamicProperty(namespace+"owner")===hlcar.id);
const followRear=d.getEntities({type:namespace+"follow_latch_door_rear_l"}).find(e=>e.getDynamicProperty(namespace+"owner")===hlcar.id);
const followSeat=d.getEntities({type:namespace+"follow_seat_front_l"}).find(e=>e.getDynamicProperty(namespace+"owner")===hlcar.id);
assert.ok(followFront&&followRear&&followSeat);
assert.ok(followFront.location.y>followRear.location.y,"door targets independently follow uphill angle");
assert.equal(tester.mount,drv,"actual driver remains seated on native seat");
const fY=followRear.location.y;
hlcar.velocity={x:0,y:0,z:0.40};throttle.y=-1;tick(2);
assert.ok(followRear.location.y>fY,"brake dive raises the rear handle relative to uphill resting pose");
assert.equal(tester.mount,drv);
const followHaz=d.getEntities({type:namespace+"follow_hazard_switch"}).find(e=>e.getDynamicProperty(namespace+"owner")===hlcar.id);
assert.ok(followHaz);
interact({target:followHaz,player:tester,cancel:false});
assert.equal(hlcar.getProperty(namespace+"hazard_on"),true);
d.getBlockFromRay=undefined;throttle.y=0;tick(56);
assert.ok(followFront.isValid&&followRear.isValid&&!followSeat.isValid,"flat pose retains moving handle targets but recycles temporary seat proxies");
assert.equal(tester.mount,drv);
console.log("PASS: independent door, seat and switch hit targets track slopes and braking; actual rider not remounted");

const wallCar=entity(carType,{x:9250,y:4,z:0});
const [wallPlayer,wallGas]=player(wallCar.location);
tick(8);
const ownHandle=()=>d.getEntities({type:namespace+"follow_latch_door_front_l"}).find(e=>e.getDynamicProperty(namespace+"owner")===wallCar.id);
const handle=ownHandle(), closed={...handle.location};
interact({target:handle,player:wallPlayer,cancel:false});tick(14);
assert.ok(handle.location.x>closed.x+.6&&handle.location.z>closed.z+.3,"open handle swings outward and towards front hinge");
const wallSeat=wallCar.riders.find(x=>x.typeId===namespace+"seat_front_l");
interact({target:wallSeat,player:wallPlayer,cancel:false});tick(14);
assert.equal(wallPlayer.mount,wallSeat);
assert.ok(Math.hypot(handle.location.x-closed.x,handle.location.z-closed.z)<.02);
for(const [yaw,step] of [[0,0],[14,3],[29,6],[45,9],[90,0]]){
 wallCar.yaw=yaw;tick(2);
 assert.equal(events.findLast(e=>e.target===wallCar.id&&e.id.startsWith(namespace+"yaw_box_"))?.id,namespace+"yaw_box_"+step,String(yaw));
}
const collision=JSON.parse(reads("../addon/XiyiSantana_BP/entities/support_body.json"))["minecraft:entity"];
const widths=Object.values(collision.component_groups).map(x=>x["minecraft:collision_box"]?.width).filter(Boolean);
assert.equal(widths.length,9);
assert.ok(widths.every((w,i)=>!i||w<widths[i-1]));
wallCar.yaw=0;
const walls=[7,-7];
d.getBlockFromRay=(o,dir,opt)=>{
 if(Math.abs(o.x-9250)>2||!dir.z||dir.y!==0)return;
 const face=dir.z>0?walls[0]:walls[1], length=(face-o.z)/dir.z;
 if(length<0||length>opt.maxDistance)return;
 return {face:dir.z>0?"North":"South",block:{location:{x:Math.floor(o.x),y:4,z:dir.z>0?face:face-1},typeId:"minecraft:stone"},
  faceLocation:{x:o.x-Math.floor(o.x),y:.72,z:0}};
};
tick(START+8);wallGas.y=1;tick(115);
assert.ok(wallCar.location.z>3.8&&wallCar.location.z+2.93<7,JSON.stringify([wallCar.location,wallCar.velocity]));
wallGas.y=0;tick(6);
const ws=wallCar.riders.find(x=>x.typeId===namespace+"shifter");
interact({target:ws,player:wallPlayer,cancel:false});tick(8);wallGas.y=1;tick(155);
assert.ok(wallCar.location.z< -3.8&&wallCar.location.z-2.91> -7,JSON.stringify([wallCar.location,wallCar.velocity]));
console.log("PASS: actual handle sweeps with its door; seat stays separate; dynamic yaw fits; forward and reverse bumpers stop before walls");

d.getBlockFromRay=undefined;
const prevGet=d.getEntities;
d.getEntities=function(q){
 return q.type?prevGet(q):all.filter(e=>e.isValid&&Math.hypot(e.location.x-q.location.x,e.location.y-q.location.y,e.location.z-q.location.z)<=q.maxDistance);
};
const [pedestrian]=player({x:9250.74,y:4,z:1});
const dropped=entity("minecraft:item",{x:9250,y:4,z:-2});
const seatOwner=d.getEntities({type:namespace+"follow_latch_door_front_l"}).find(e=>e.getDynamicProperty(namespace+"owner")===wallCar.id);
wallGas.y=0;tick(8);interact({target:ws,player:wallPlayer,cancel:false});tick(8);
wallGas.y=1;tick(115);
assert.ok(wallCar.location.z< -2.3&&wallCar.location.z> -2.6,JSON.stringify(wallCar.location));
assert.ok(seatOwner.isValid&&dropped.isValid);
pedestrian.location.x+=6;tick(100);
assert.ok(wallCar.location.z>1,"clearing the route resumes motion");
console.log("PASS: vehicle brakes for an off-center player, ignores own proxies and dropped items, resumes when clear");

const steerCar=entity(carType,{x:9700,y:0,z:0});
const [keys,keyAxis]=player(steerCar.location);
keys.inputInfo.lastInputModeUsed="KeyboardAndMouse";
tick(2);
assert.ok(steerCar.riders.find(x=>x.typeId===namespace+"seat_front_l").getComponent("minecraft:rideable").addRider(keys));
keyAxis.x=-1;tick(START+20);assert.equal(steerCar.getProperty(namespace+"steer"),-1);
keyAxis.x=-Math.SQRT1_2;keyAxis.y=Math.SQRT1_2;tick(12);
assert.equal(steerCar.getProperty(namespace+"steer"),-1,"adding forward must not pull held left toward center");
keyAxis.x=Math.SQRT1_2;tick(18);assert.equal(steerCar.getProperty(namespace+"steer"),1);
keys.inputInfo.lastInputModeUsed="Gamepad";keyAxis.x=-Math.SQRT1_2;tick(18);
assert.equal(steerCar.getProperty(namespace+"steer"),-.71,"analog input preserves partial steering");
keyAxis.x=0;tick(18);assert.equal(steerCar.getProperty(namespace+"steer"),0);
console.log("PASS: holding W together with A/D keeps full keyboard steering, gamepad still permits analog steering");
