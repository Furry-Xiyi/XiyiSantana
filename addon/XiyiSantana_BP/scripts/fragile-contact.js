// Conservative, measured bumper contact with one-cell decorative vegetation.
// No blacklist wildcard, terrain clipping exception, command, or predictive deletion.
// setType is used only after a fresh read and intentionally spawns no item.
const FRAGILE=new Set([
 "minecraft:short_grass","minecraft:tallgrass","minecraft:fern","minecraft:deadbush","minecraft:dead_bush",
 "minecraft:dandelion","minecraft:poppy","minecraft:blue_orchid","minecraft:allium","minecraft:azure_bluet",
 "minecraft:red_tulip","minecraft:orange_tulip","minecraft:white_tulip","minecraft:pink_tulip",
 "minecraft:oxeye_daisy","minecraft:cornflower","minecraft:lily_of_the_valley","minecraft:red_flower","minecraft:yellow_flower",
 "minecraft:brown_mushroom","minecraft:red_mushroom"
]);
const MIN_DRIVE=.15, MIN_MEASURED=.14, COOLDOWN=8;
const dot=(a,b)=>a.x*b.x+a.z*b.z;
function frontEntry(c,dir,right,delta,x,z){
 const p={x:x+.5-c.x,z:z+.5-c.z};
 let enter=0,leave=1;
 // Swept physical strip vs the center of the plant, not its entire voxel.
 // Do not include the tip's visual overhang or a full-block roadside margin.
 for(const axis of [{x:1,z:0},{x:0,z:1},dir,right]){
  const span=.11*Math.abs(dot(axis,dir))+.99*Math.abs(dot(axis,right))+
    .20*(Math.abs(axis.x)+Math.abs(axis.z));
  const c0=dot(p,axis),v=dot(delta,axis);
  if(Math.abs(v)<1e-7){if(Math.abs(c0)>=span)return;continue;}
  const t0=(c0-span)/v,t1=(c0+span)/v;
  enter=Math.max(enter,Math.min(t0,t1));leave=Math.min(leave,Math.max(t0,t1));
  if(enter>leave)return;
 }
 // A plant already overlapping at the start was not struck this tick.
 return enter>1e-4?enter:undefined;
}
export function rememberFragileTravel(e,s,tick,active,axis,speed,requested){
 s.fragileTravel42=undefined;
 if(!active||!s.driver||Math.abs(speed)<MIN_DRIVE||Math.abs(speed-requested)>.006||
    s.stepTrace?.reason==="ok"||s.pendingSourceImpact||s.collisionRebound||s.collisionSkid)return;
 const p=e.location,sgn=Math.sign(speed);
 s.fragileTravel42={x:p.x,y:p.y,z:p.z,tick,driver:s.driver,dimension:e.dimension.id,
  dir:{x:axis.forward.x*sgn,z:axis.forward.z*sgn},right:axis.right,profile:axis.profile,
  limit:Math.abs(speed),epoch:s.motionEpoch};
}
export function settleFragileTravel(e,s,tick,allowed){
 const row=s.fragileTravel42;s.fragileTravel42=undefined;
 if(!row||!allowed||row.tick+1!==tick||row.dimension!==e.dimension.id||row.driver!==s.driver||
    row.epoch!==s.motionEpoch||s.motionOwner!=="drive"||s.collisionSkid||s.collisionRebound||s.pendingSourceImpact)return;
 try{
  const at=e.location,d={x:at.x-row.x,z:at.z-row.z},v=e.getVelocity();
  const f=dot(row.dir,d),side=Math.abs(dot(row.right,d));
  if(f<MIN_MEASURED||f>row.limit+.035||side>.065+f*.12||Math.abs(at.y-row.y)>.16||dot(row.dir,v)<.095)return;
  const prior=s.fragileContact42;
  if(prior&&prior.dimension===row.dimension&&
     (tick<prior.tick+COOLDOWN||Math.hypot(at.x-prior.x,at.z-prior.z)<.95))return;
  const sign=dot(row.dir,{x:row.right.z,z:-row.right.x})>0?1:-1;
  const length=sign>0?(row.profile?.front??2.93):(row.profile?.rear??2.91);
  const c={x:row.x+row.dir.x*(length-.23),z:row.z+row.dir.z*(length-.23)};
  const wx=.11*Math.abs(row.dir.x)+.99*Math.abs(row.right.x)+.20;
  const wz=.11*Math.abs(row.dir.z)+.99*Math.abs(row.right.z)+.20;
  const candidates=[];
  const loY=Math.floor(Math.min(row.y,at.y)+.09),hiY=Math.floor(Math.max(row.y,at.y)+.58);
  for(let x=Math.floor(c.x-wx+Math.min(0,d.x));x<=Math.floor(c.x+wx+Math.max(0,d.x));x++)
   for(let z=Math.floor(c.z-wz+Math.min(0,d.z));z<=Math.floor(c.z+wz+Math.max(0,d.z));z++){
    const hit=frontEntry(c,row.dir,row.right,d,x,z);
    if(hit===undefined)continue;
    // Check a low height along the same measured path; never dig below.
    const yAt=row.y+(at.y-row.y)*hit;
    for(let y=loY;y<=hiY;y++)if(y<=yAt+.58&&y+.30>=yAt+.09)candidates.push({x,y,z,hit});
   }
  candidates.sort((a,b)=>a.hit-b.hit);
  for(const {x,y,z} of candidates){
   const b=e.dimension.getBlock({x,y,z});
   if(!b)return; // fail closed at any unloaded candidate in path
   if(!FRAGILE.has(b.typeId)||b.isSolid||b.isLiquid||b.isWaterlogged||
      b.hasTag?.("xiyi:protected")||b.hasTag?.("xiyicity:protected")||b.hasTag?.("xiyi_santana:protected")||
      b.getComponent?.("minecraft:inventory"))continue;
   b.setType("minecraft:air");
   s.fragileContact42={x:at.x,z:at.z,tick,dimension:row.dimension};
   return {x,y,z};
  }
 }catch{}
}