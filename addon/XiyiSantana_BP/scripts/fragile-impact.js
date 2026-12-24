import { firstPhysicalRay, isNonCollidingBlock } from "./physical-contact.js";
// Actual high-speed collision only; do not add or carve any sweep exemption.
const colors="white orange magenta light_blue yellow lime pink gray light_gray cyan purple blue brown green red black".split(" ");
const woods="oak spruce birch jungle acacia dark_oak mangrove cherry azalea flowering_azalea pale_oak".split(" ");
const allowed=new Set([
 "glass","glass_pane","stained_glass","stained_glass_pane","tinted_glass","leaves","leaves2",
 ...colors.flatMap(c=>[c+"_stained_glass",c+"_stained_glass_pane"]),
 ...woods.map(w=>w+"_leaves")
].map(x=>"minecraft:"+x));
const dot=(p,q)=>p.x*q.x+p.z*q.z;
const MIN=.30;

export function captureBrittleDrive(e,s,tick,active,axis,speed){
 s.brittleDrive42=undefined;
 if(!active||!s.driver||Math.abs(speed)<.29||
    s.stepTrace?.reason==="ok"||s.collisionRebound||s.collisionSkid)return;
 const o=e.location,sign=Math.sign(speed);
 s.brittleDrive42={x:o.x,y:o.y,z:o.z,tick,sign,driver:s.driver,dim:e.dimension.id,epoch:s.motionEpoch,
   dir:{x:axis.forward.x*sign,z:axis.forward.z*sign},limit:Math.abs(speed)};
}
export function observeBrittleDrive(e,s,tick,active){
 const row=s.brittleDrive42;s.brittleDrive42=undefined;
 if(!active||!row||row.tick+1!==tick||row.driver!==s.driver||row.dim!==e.dimension.id||
    row.epoch!==s.motionEpoch||s.motionOwner!=="drive"||s.collisionRebound||s.collisionSkid)return;
 const o=e.location,d={x:o.x-row.x,z:o.z-row.z}, along=dot(d,row.dir);
 const cross=Math.abs(d.x*row.dir.z-d.z*row.dir.x);
 if(along>=MIN&&along<=row.limit+.04&&cross<.10+along*.12&&Math.abs(o.y-row.y)<.16){
  s.brittleApproach42={tick,sign:row.sign,dim:row.dim,driver:row.driver,epoch:row.epoch,dir:row.dir,speed:along};
 }
}
export function breakBrittleContact(e,s,tick,axis,sign,permission,excluded){
 if(!permission||!sign||s.stepTrace?.reason==="ok"||s.collisionSkid)return;
 const m=s.brittleApproach42,dir={x:axis.forward.x*sign,y:0,z:axis.forward.z*sign};
 if(!m||m.sign!==sign||m.speed<MIN||m.tick+1<tick||m.dim!==e.dimension.id||
    m.driver!==s.driver||m.epoch!==s.motionEpoch||dot(dir,m.dir)<.95)return;
 const t=s.brittleContact42;if(t!==undefined&&tick<t+10)return;
 try{
  const o=e.location,length=sign>0?(axis.profile?.front??2.93):(axis.profile?.rear??2.91), inset=.25;
  const hits=[];
  for(const [side,y] of [[-1.00,.70],[-.5,.70],[0,.70],[.5,.70],[1.00,.70],[-.99,1.15],[0,1.15],[.99,1.15]]){
   const p={x:o.x+dir.x*(length-inset)+axis.right.x*side,y:o.y+y,
            z:o.z+dir.z*(length-inset)+axis.right.z*side};
   const hit=firstPhysicalRay(e.dimension,p,dir,{maxDistance:1,includeLiquidBlocks:false,includePassableBlocks:false},b=>isNonCollidingBlock(b)||b.typeId==="xiyi_santana:beam_light_near"||b.typeId==="xiyi_santana:beam_light_far");
   if(!hit?.block||!hit.faceLocation)continue;
   const b=hit.block,L=b.location,F=hit.faceLocation;
   const x=F.x+(hit.face==="East"&&Math.abs(F.x)<1e-6?1:0);
   const z=F.z+(hit.face==="South"&&Math.abs(F.z)<1e-6?1:0);
   const d=(L.x+x-p.x)*dir.x+(L.z+z-p.z)*dir.z;
   // Ray only confirms a hit virtually at the nose/tail, not one merely ahead.
   if(Number.isFinite(d)&&d>=.10&&d<=.33)hits.push({b,d,L});
  }
  hits.sort((a,b)=>a.d-b.d);
  const contact=hits[0];if(!contact)return;
  const {L}=contact,b=e.dimension.getBlock(L);
  if(!b||!allowed.has(b.typeId)||b.typeId!==contact.b.typeId||b.isLiquid||b.isWaterlogged||
     b.hasTag?.("xiyi:protected")||b.hasTag?.("xiyicity:protected")||b.hasTag?.("xiyi_santana:protected")||
     b.getComponent?.("minecraft:inventory")||excluded(b,dir))return;
  b.setType("minecraft:air");
  s.brittleContact42=tick;
  s.brittleApproach42=undefined;
  return L;
 }catch{}
}
