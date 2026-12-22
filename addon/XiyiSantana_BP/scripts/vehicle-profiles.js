import { WHEEL_ANCHORS, EXHAUST_TIP, HAZARD_TARGET, HEAD_TARGETS, FOLLOW_TARGETS } from './pack-data.js';
export const CAR_TYPES = Object.freeze(['xiyi_santana:santana','xiyi_jetta:gli_2025']);
export const CAR_BADGES = Object.freeze({'xiyi_santana:santana_badge':'xiyi_santana:santana','xiyi_jetta:gli_badge':'xiyi_jetta:gli_2025'});
export function isVehicle(entity){return !!entity && CAR_TYPES.includes(entity.typeId);}
const base={halfLength:2.93,halfWidth:1.01,front:2.93,rear:2.91,wheels:WHEEL_ANCHORS,exhaust:EXHAUST_TIP,hazard:HAZARD_TARGET,head:HEAD_TARGETS.headlight_switch,stalk:HEAD_TARGETS.beam_stalk,shifter:[0,.595,.39],ignition:[.5125,1.0775,.531875],ignitionLock:[.375,1.006,.665],fuelDoor:[-1.11,.94,-2.125]};
const gli = {"hasFog":false,"halfLength":3.14,"halfWidth":1.18,"front":3.14,"rear":3.14,"wheels":[{"key":"front_l","right":-1.025,"forward":1.919},{"key":"front_r","right":1.025,"forward":1.919},{"key":"rear_l","right":-1.017,"forward":-1.618},{"key":"rear_r","right":1.017,"forward":-1.618}],"seats":[[0.48,0.55,0.24],[-0.48,0.55,0.24],[0.49,0.58,-1.04],[-0.49,0.58,-1.04]],"latches":[[1.18,1.15,0.12],[-1.18,1.15,0.12],[1.13,1.15,-1.15],[-1.13,1.15,-1.15],[0,1.08,-3.04]],"shifter":[0,0.71,0.48],"hazard":[0,1.24,0.86],"head":[-0.88,1.16,0.91],"stalk":[-0.7,1.14,0.68],"ignition":[0.46,1.215,0.63],"ignitionLock":[0.44,1.18,0.87],"fuelDoor":[-1.14,1.09,-2.01],"exhaust":{"right":-0.72,"up":0.42,"back":3.07}};
export function profileFor(entity){return entity?.typeId==='xiyi_jetta:gli_2025'?gli:base;}
export function followerDef(entity,type){
 const def=FOLLOW_TARGETS[type]; if(!def||entity?.typeId!=='xiyi_jetta:gli_2025')return def;
 const id=type.split(':')[1];
 const names=['front_l','front_r','rear_l','rear_r'];
 for(let i=0;i<names.length;i++){
  if(id==='follow_seat_'+names[i])return {...def,point:gli.seats[i]};
  if(id==='follow_latch_door_'+names[i]){
   const side=i%2?-1:1,front=i<2,pivot=[side*1.08,.85,front?-1.34:.12],center=[side*1.18,1.17,front?.02:1.21];
   return {...def,point:gli.latches[i],handle:{pivot,center,angle:side*(front?52:47)}};
  }
 }
 const point=({follow_latch_trunk:gli.latches[4],follow_shifter:gli.shifter,follow_hazard_switch:gli.hazard,follow_headlight_switch:[-gli.head[0],gli.head[1],gli.head[2]],follow_beam_stalk:[-gli.stalk[0],gli.stalk[1],gli.stalk[2]],follow_ignition_switch:gli.ignition,follow_ignition_lock:gli.ignitionLock})[id];
 return point?{...def,point}:def;
}
export function seatAnchor(entity,id,fallback){if(entity?.typeId!=='xiyi_jetta:gli_2025')return fallback;const i=['seat_front_l','seat_front_r','seat_rear_l','seat_rear_r'].indexOf(id.split(':')[1]);return i<0?fallback:gli.seats[i];}
