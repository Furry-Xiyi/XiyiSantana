export const HUD_LAYOUT_KEY="xiyi_santana:touch_hud_layout_v5";
export const HUD_ACTIONS=["collapse","left","right","hazard","light","flash","wiper","gear","ignition","horn","camera","exit","settings"];
export const HUD_SLOTS=[0,1,2,10,11,12,7,8,17,18,27,28,6];
export const HUD_SIZES=[18,22,26],HUD_OPACITIES=[50,75,100];
const defaults=[8,0,1,2,10,11,12,18,17,27,7,28,6];
const nearest=(n,values,def)=>typeof n==="number"&&Number.isFinite(n)?values.reduce((a,b)=>Math.abs(a-n)<=Math.abs(b-n)?a:b):def;
export function defaultHudLayout(){
 return {v:5,quick:1,topSize:18,buttons:Object.fromEntries(HUD_ACTIONS.map((id,i)=>[id,{slot:defaults[i],size:["gear","ignition","horn","hazard","exit"].includes(id)?26:22,opacity:100}]))};
}
export function normalizeHud(value){
 const d=defaultHudLayout(),used=new Set(),out={v:5,quick:value?.quick===0?0:1,topSize:nearest(value?.topSize,HUD_SIZES,18),buttons:{}};
 for(const id of HUD_ACTIONS){const b=value?.buttons?.[id],a=d.buttons[id];const allowed=id==="settings"?[6]:HUD_SLOTS.filter(s=>s!==6);const requested=allowed.includes(b?.slot)?b.slot:a.slot;const slot=!used.has(requested)?requested:!used.has(a.slot)?a.slot:allowed.find(s=>!used.has(s));used.add(slot);out.buttons[id]={slot,size:nearest(b?.size,HUD_SIZES,a.size),opacity:nearest(b?.opacity,HUD_OPACITIES,a.opacity)};}
 return out;
}
export function loadHudLayout(player){
 try{
  const raw=player.getDynamicProperty(HUD_LAYOUT_KEY);if(typeof raw==="string")return normalizeHud(JSON.parse(raw));
  const prior=player.getDynamicProperty("xiyi_santana:touch_hud_layout_v4"),d=defaultHudLayout();
  if(typeof prior==="string"){const q=JSON.parse(prior);d.quick=q.quick??1;d.topSize=q.topSize??18;for(const k of HUD_ACTIONS){const b=q?.buttons?.[k];if(b){d.buttons[k].size=b.size;d.buttons[k].opacity=b.opacity;}}}
  return normalizeHud(d);
 }catch{return defaultHudLayout();}
}
export function saveHudLayout(player,value){const config=normalizeHud(value);player.setDynamicProperty(HUD_LAYOUT_KEY,JSON.stringify(config));return config;}
export function changeHudButton(config,id,entry){
 config=normalizeHud(config);
 if(!HUD_ACTIONS.includes(id)||id==="settings"||entry.slot===6||!HUD_SLOTS.includes(entry.slot))return config;
 const previous=config.buttons[id].slot,other=HUD_ACTIONS.find(k=>k!==id&&config.buttons[k].slot===entry.slot);
 if(other)config.buttons[other].slot=previous;
 config.buttons[id]={slot:entry.slot,size:entry.size,opacity:entry.opacity};
 return normalizeHud(config);
}
export function hudButtons(config,active){
 const data=normalizeHud(config),cells=Array.from({length:50},()=>undefined);
 for(const item of active){const style=data.buttons[item.id];if(!style)continue;cells[style.slot]={...item,style:item.id==="settings"?"XYTOP"+data.topSize+"_"+data.quick:"XY"+([0,1,2,10,11,12].includes(style.slot)?"L":"R")+style.size+"_"+style.opacity};}
 return cells;
}
