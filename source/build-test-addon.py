import json, shutil, uuid, zipfile, math, struct, copy
from pathlib import Path
from santana_render_split import build_render
from overlay_client_qa import build_overlay
root=Path(__file__).resolve().parents[1]
base=root/"addon"
BP=base/"XiyiSantana_BP"
RP=base/"XiyiSantana_RP"
NS="xiyi_santana"
def ident(s):return NS+":"+s
def uid(s):return str(uuid.uuid5(uuid.NAMESPACE_URL,"https://github.com/Furry-Xiyi/XiyiSantana/"+s))
def out(d,p,v):
 f=d/p; f.parent.mkdir(parents=True,exist_ok=True)
 f.write_text(json.dumps(v,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
def cp(src,d,p):
 f=d/p; f.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(src,f)
VER=[1,0,0]; ENGINE=[1,26,70]; F="1.26.70"
for d,kind in [(BP,"Behavior"),(RP,"Resources")]:
 m={"format_version":2,"header":{"name":"pack.name","description":"pack.description","uuid":uid(kind),"version":VER,"min_engine_version":ENGINE},"modules":[{"type":"data" if d==BP else "resources","uuid":uid(kind+" module"),"version":VER}]}
 if d==BP:
  m["modules"].append({"type":"script","language":"javascript","uuid":uid("script"),"version":VER,"entry":"scripts/main.js"})
  m["dependencies"]=[{"uuid":uid("Resources"),"version":VER},{"module_name":"@minecraft/server","version":"2.11.0"},{"module_name":"@minecraft/server-ui","version":"2.0.0"}]
 else:m["capabilities"]=["pbr"]
 out(d,"manifest.json",m)
 out(d,"texts/languages.json",["en_US","zh_CN"])
 for lang in ["en_US","zh_CN"]:
  suffix=("行为包" if d==BP else "资源包") if lang=="zh_CN" else kind
  title=("惜忆载具：大众·桑塔纳2000 · "+suffix) if lang=="zh_CN" else ("Xiyi Vehicles: Volkswagen Santana 2000 ("+suffix+")")
  description="可驾驶的桑塔纳2000，支持四人乘坐、车辆灯光、悬挂和触屏车控。" if lang=="zh_CN" else "A drivable Santana 2000 with four seats, vehicle lighting, suspension, and touch controls."
  (d/"texts"/(lang+".lang")).write_text("pack.name="+title+"\npack.description="+description+"\n",encoding="utf-8")
# Seats use +Z forward. Solid platform dimensions are derived from V4 vertex extents, in blocks.
# Each part has a compact square AABB; joining their edges gives a stepped longitudinal silhouette.
parts=[
 ("hood",0,.23,2.03,1.78,.872), ("front_deck",0,.23,1.23,2.04,.885),
 ("body",0,.24,-.34,2.06,.944), ("roof",0,1.643,-.36,1.35,.201),
 ("rear_deck",0,.23,-1.35,2.02,.944),("trunk",0,.23,-2.17,1.46,.942)]
# Offsets from the five V4 door/boot targets and four upholstered seat cushions.
# Bedrock rideable axes point opposite to the geo axes; player seat origins sit
# approximately 3/16 block below the supporting surface (vanilla cushion reference).
DOOR_POINTS=[
 ("door_front_l",[1.15,.72,.20],.55,.86),
 ("door_front_r",[-1.15,.72,.20],.55,.86),
 ("door_rear_l",[1.15,.72,-1.05],.55,.86),
 ("door_rear_r",[-1.15,.72,-1.05],.55,.86),
 ("trunk",[0,.72,-2.78],1.76,.88)]
SEAT_POINTS={
 "door_front_l":[.514,.554,.185], "door_front_r":[-.514,.554,.185],
 "door_rear_l":[.493,.591,-1.050], "door_rear_r":[-.493,.591,-1.050]}

properties={ident(k):{"type":"bool","default":False,"client_sync":True} for k in ["door_front_l","door_front_r","door_rear_l","door_rear_r","trunk","brake_lamp","reverse_lamp","hazard_on"]}
for k,v in {"speed":[0,180],"spin":[-1.5,1.5],"rpm":[0,6500],"throttle":[0,1],"steer":[-1,1],"gear":[-1,5],"brake_filament":[0,1],"tail_filament":[0,1],"reverse_filament":[0,1],"hazard_filament":[0,1]}.items():
 properties[ident(k)]={"type":"int" if k=="gear" else "float","range":v if k=="gear" else [float(x) for x in v],"default":0 if k=="gear" else 0.0,"client_sync":True}
# Runtime and animation share the exact published model wheel centers.
geo_source=json.loads((root/"santana.geo.json").read_text(encoding="utf-8"))["minecraft:geometry"][0]
bone_by_name={b["name"]:b for b in geo_source["bones"]}
wheel_keys=["front_l","front_r","rear_l","rear_r"]
wheel_anchors=[dict(key=k,right=-bone_by_name["wheel_"+k]["pivot"][0]/16,
                     forward=-bone_by_name["wheel_"+k]["pivot"][2]/16) for k in wheel_keys]
suspension_props={"body_pitch":[-15.,15.],"body_roll":[-10.,10.],"body_heave":[-.26171875,.33203125]}
for k in wheel_keys:
 suspension_props["travel_"+k]=[-.421875,1.125]
 suspension_props["camber_"+k]=[-3.,3.]
suspension_props["brake_dive"]=[-2.4,3.25]
properties[ident("headlights")]={"type":"int","range":[0,2],"default":0,"client_sync":True}
for k,limits in suspension_props.items():
 properties[ident(k)]={"type":"float","range":limits,"default":0.0,"client_sync":True}
ids=[ident("support_"+x[0]) for x in parts]
click_ids={ident("latch_"+k):k for k,_p,_w,_h in DOOR_POINTS}
ids.extend(click_ids)
seat_ids={ident("seat_"+k.removeprefix("door_")):k for k in SEAT_POINTS}
ids.extend(seat_ids)
ids.extend([ident("shifter"),ident("hazard_switch"),ident("headlight_switch"),ident("beam_stalk")])
seats=[]
for i,(_,x,y,z,_,_) in enumerate(parts):
 # Keep these internal seats occupied in a deterministic order, ahead of any player seats.
 seats.append({"position":[x,y,z],"min_rider_count":0,"max_rider_count":19,"lock_rider_rotation":0})
for _,p,_,_ in DOOR_POINTS:
 seats.append({"position":p,"min_rider_count":0,"lock_rider_rotation":0})
for xyz in SEAT_POINTS.values():seats.append({"position":xyz,"min_rider_count":0,"lock_rider_rotation":1})
seats.append({"position":[0,.595,.39],"min_rider_count":0,"lock_rider_rotation":1})
# Santana 2000 GSi instrument panel, fig. 0-45: hazard is the middle
# cell of five below the twin vents (fog, demist, hazard, alarm, ABS).
hazard_button=[0,16.49,-11.85]  # dash pad surface, +Z toward driver
hazard_target=[round(-hazard_button[0]/16,5),round((hazard_button[1]-.78)/16,5),round(-hazard_button[2]/16,5)]
seats.append({"position":hazard_target,"min_rider_count":0,"lock_rider_rotation":1})
# Original-style master above the outboard left vent and beam stalk by the column.
head_controls={"headlight_switch":[13.30,18.91,-11.82],"beam_stalk":[10.49,16.78,-8.20]}
head_targets={k:[round(-x/16,5),round((y-.74)/16,5),round(-z/16,5)] for k,(x,y,z) in head_controls.items()}
for pos in head_targets.values():seats.append({"position":pos,"min_rider_count":0,"lock_rider_rotation":1})

no_push={"presets":[{"push_mode":"none"}]}
collider_rc="controller.render.xiyi_santana_invisible"; car_rc="controller.render.xiyi_santana"
body={
 "description":{"identifier":ident("santana"),"is_spawnable":True,"is_summonable":True,"is_experimental":False,"properties":properties},
 "components":{
 "minecraft:type_family":{"family":["xiyi_vehicle","mob"]},
 "minecraft:health":{"value":8,"max":8},"minecraft:collision_box":{"width":2.08,"height":1.15},
 "minecraft:physics":{"has_collision":True,"has_gravity":True},
 
 "minecraft:pushable_by_entity":no_push,
 "minecraft:friction_modifier":{"value":.12},"minecraft:movement":{"value":1.2},"minecraft:movement.basic":{},
 "minecraft:rideable":{"seat_count":len(seats),"controlling_seat":0,"family_types":["xiyi_santana_support"],"interact_text":"action.interact.xiyi_santana.use","crouching_skip_interact":False,"rider_can_interact":True,"pull_in_entities":False,"seats":seats},
 "minecraft:custom_hit_test":{"hitboxes":[{"width":w,"height":round(y+h,3),"pivot":[x,round((y+h)/2,3),z]} for _,x,y,z,w,h in [parts[0],parts[2],parts[3],parts[5]]]},
 "minecraft:persistent":{}
 }, "component_groups": {ident("drive_ready"): {"minecraft:is_saddled":{}},
   ident("parking_pin"):{"minecraft:collision_box":{"width":.12,"height":.16}}},
 "events":{ident("lock_drive"):{"remove":{"component_groups":[ident("drive_ready")]}},ident("unlock_drive"):{"add":{"component_groups":[ident("drive_ready")]}},
           ident("parking_pin"):{"add":{"component_groups":[ident("parking_pin")]}},
           ident("driving_hull"):{"remove":{"component_groups":[ident("parking_pin")]}}}}
def yaw_boxes(ent,width,height):
 # Square engine boxes cannot rotate; fit them inside the intended footprint.
 groups=[ident("yaw_box_"+str(i)) for i in range(1,10)]
 for i,g in enumerate(groups,1):
  a=math.radians(i*5)
  ent["component_groups"][g]={"minecraft:collision_box":{"width":round(width/(math.cos(a)+math.sin(a)),4),"height":height}}
 for i in range(10):
  event={"remove":{"component_groups":[g for j,g in enumerate(groups,1) if j!=i]}}
  if i:event["add"]={"component_groups":[groups[i-1]]}
  ent["events"][ident("yaw_box_"+str(i))]=event
yaw_boxes(body,2.08,1.15)
out(BP,"entities/santana.json",{"format_version":F,"minecraft:entity":body})
for (part,_,_,_,w,h),id in zip(parts,ids):
 components={"minecraft:type_family":{"family":["xiyi_santana_support","mob"]},
  "minecraft:collision_box":{"width":w,"height":h},"minecraft:pushable_by_entity":no_push,
  "minecraft:physics":{"has_collision":False,"has_gravity":False},"minecraft:pushable_by_entity":no_push,
  "minecraft:knockback_resistance":{"value":1},"minecraft:health":{"value":1,"max":1},
  "minecraft:damage_sensor":{"triggers":[{"cause":"all","deals_damage":"no"}]},
  "minecraft:persistent":{}}
 support={"description":{"identifier":id,"is_spawnable":False,"is_summonable":True,"is_experimental":False},"components":components,
   "component_groups":{ident("parked_solid"):{"minecraft:is_collidable":{}}},
   "events":{ident("parked_collision"):{"add":{"component_groups":[ident("parked_solid")]}},
             ident("moving_clearance"):{"remove":{"component_groups":[ident("parked_solid")]}}}}
 yaw_boxes(support,w,h)
 out(BP,"entities/support_"+part+".json",{"format_version":F,"minecraft:entity":support})
 out(RP,"entity/support_"+part+".entity.json",{"format_version":"1.10.0","minecraft:client_entity":{"description":{"identifier":id,"materials":{"default":"entity_alphatest"},"textures":{"default":"textures/entity/xiyi_santana/blank"},"geometry":{"default":"geometry.xiyi_santana.blank"},"render_controllers":[collider_rc]}}})
# The driver's real seat is on the controlled main entity. Each passenger door
# owns one non-controlling nested seat, so access order cannot reshuffle occupants.
for k,xyz,w,h in DOOR_POINTS:
 id=ident("latch_"+k)
 event=ident("latch_click")
 co={"minecraft:type_family":{"family":["xiyi_santana_support","mob"]},
  "minecraft:collision_box":{"width":w,"height":h},
  "minecraft:physics":{"has_collision":False,"has_gravity":False},"minecraft:pushable_by_entity":no_push,
  "minecraft:knockback_resistance":{"value":1},"minecraft:health":{"value":1,"max":1},
  "minecraft:damage_sensor":{"triggers":[{"cause":"all","deals_damage":"no"}]},"minecraft:persistent":{},
  "minecraft:interact":{"interactions":[{"interact_text":"action.interact.xiyi_santana."+("trunk" if k=="trunk" else "door"),"on_interact":{"event":event,"target":"self"},"swing":True}]}}

 events={event:{}}
 groups={}
 if k!="trunk":
  sign=1 if k.endswith("_l") else -1
  front="_front_" in k
  # With the leaf open, drop the broad box at its old position and select
  # the outboard half of the swung panel instead. The seat proxy stays put.
  groups[ident("latch_clearance")]={
   "minecraft:collision_box":{"width":.12,"height":.12},
   "minecraft:custom_hit_test":{"hitboxes":[
     {"width":.45,"height":1.15,"pivot":[sign*offset,.15,along]} for offset,along in
     ([(.42,.55),(.70,.35)] if front else [(.40,.76),(.66,.55)])
   ]}}
  events[ident("latch_opened")]={"add":{"component_groups":[ident("latch_clearance")]}}
  events[ident("latch_closed")]={"remove":{"component_groups":[ident("latch_clearance")]}}
 out(BP,"entities/latch_"+k+".json",{"format_version":F,"minecraft:entity":{"description":{"identifier":id,"is_spawnable":False,"is_summonable":True},"components":co,"component_groups":groups,"events":events}})
 out(RP,"entity/latch_"+k+".entity.json",{"format_version":"1.10.0","minecraft:client_entity":{"description":{"identifier":id,"materials":{"default":"entity_alphatest"},"textures":{"default":"textures/entity/xiyi_santana/blank"},"geometry":{"default":"geometry.xiyi_santana.blank"},"render_controllers":[collider_rc]}}})
for k,xyz in SEAT_POINTS.items():
 id=ident("seat_"+k.removeprefix("door_"))
 co={"minecraft:type_family":{"family":["xiyi_santana_support","mob"]},"minecraft:collision_box":{"width":.68,"height":.94},
  "minecraft:physics":{"has_collision":False,"has_gravity":False},"minecraft:pushable_by_entity":no_push,"minecraft:health":{"value":1,"max":1},
  "minecraft:knockback_resistance":{"value":1},"minecraft:damage_sensor":{"triggers":[{"cause":"all","deals_damage":"no"}]},
  "minecraft:persistent":{},"minecraft:rideable":{"seat_count":1,"family_types":["player"],"pull_in_entities":False,
   "interact_text":"action.interact.xiyi_santana.seat","crouching_skip_interact":False,"rider_can_interact":k=="door_front_l","seats":[{"position":[0,-.29 if "front" in k else -.335,0]}]}}
 out(BP,"entities/seat_"+k.removeprefix("door_")+".json",{"format_version":F,"minecraft:entity":{"description":{"identifier":id,"is_spawnable":False,"is_summonable":True},"components":co}})
 out(RP,"entity/seat_"+k.removeprefix("door_")+".entity.json",{"format_version":"1.10.0","minecraft:client_entity":{"description":{"identifier":id,"materials":{"default":"entity_alphatest"},"textures":{"default":"textures/entity/xiyi_santana/blank"},"geometry":{"default":"geometry.xiyi_santana.blank"},"render_controllers":[collider_rc]}}})

# Isolated center-console target; its max X .13 stays inside the gap between seat selectors.
out(BP,"entities/shifter.json",{"format_version":F,"minecraft:entity":{
 "description":{"identifier":ident("shifter"),"is_spawnable":False,"is_summonable":True},
 "components":{
   "minecraft:type_family":{"family":["xiyi_santana_support","mob"]},
   "minecraft:collision_box":{"width":.26,"height":.25},
   "minecraft:physics":{"has_collision":False,"has_gravity":False},"minecraft:pushable_by_entity":no_push,
   "minecraft:health":{"value":1,"max":1},"minecraft:damage_sensor":{"triggers":[{"cause":"all","deals_damage":"no"}]},
   "minecraft:persistent":{},
   "minecraft:interact":{"interactions":[{"interact_text":"action.interact.xiyi_santana.vehicle_controls","on_interact":{"event":ident("shift_click"),"target":"self"},"swing":False}]}
 },"events":{ident("shift_click"):{}}}})
out(RP,"entity/shifter.entity.json",{"format_version":"1.10.0","minecraft:client_entity":{"description":{
 "identifier":ident("shifter"),"materials":{"default":"entity_alphatest"},"textures":{"default":"textures/entity/xiyi_santana/blank"},
 "geometry":{"default":"geometry.xiyi_santana.blank"},"render_controllers":[collider_rc]}}})

out(BP,"entities/hazard_switch.json",{"format_version":F,"minecraft:entity":{
 "description":{"identifier":ident("hazard_switch"),"is_spawnable":False,"is_summonable":True},
 "components":{
   "minecraft:type_family":{"family":["xiyi_santana_support","mob"]},
   "minecraft:collision_box":{"width":.17,"height":.108},
   "minecraft:physics":{"has_collision":False,"has_gravity":False},"minecraft:pushable_by_entity":no_push,
   "minecraft:health":{"value":1,"max":1},"minecraft:damage_sensor":{"triggers":[{"cause":"all","deals_damage":"no"}]},
   "minecraft:persistent":{},
   "minecraft:interact":{"interactions":[{"interact_text":"action.interact.xiyi_santana.vehicle_controls","on_interact":{"event":ident("hazard_click"),"target":"self"},"swing":False}]}
 },"events":{ident("hazard_click"):{}}}})
out(RP,"entity/hazard_switch.entity.json",{"format_version":"1.10.0","minecraft:client_entity":{"description":{
 "identifier":ident("hazard_switch"),"materials":{"default":"entity_alphatest"},"textures":{"default":"textures/entity/xiyi_santana/blank"},
 "geometry":{"default":"geometry.xiyi_santana.blank"},"render_controllers":[collider_rc]}}})

for k in head_controls:
 id=ident(k)
 out(BP,"entities/"+k+".json",{"format_version":F,"minecraft:entity":{
  "description":{"identifier":id,"is_spawnable":False,"is_summonable":True},
  "components":{"minecraft:type_family":{"family":["xiyi_santana_support","mob"]},
   "minecraft:collision_box":{"width":.19,"height":.12},
   "minecraft:physics":{"has_collision":False,"has_gravity":False},"minecraft:pushable_by_entity":no_push,
   "minecraft:health":{"value":1,"max":1},"minecraft:damage_sensor":{"triggers":[{"cause":"all","deals_damage":"no"}]},
   "minecraft:persistent":{},"minecraft:interact":{"interactions":[
    {"interact_text":"action.interact.xiyi_santana.vehicle_controls","on_interact":{"event":ident("headlight_click"),"target":"self"},"swing":False}]}},
  "events":{ident("headlight_click"):{}}}})
 out(RP,"entity/"+k+".entity.json",{"format_version":"1.10.0","minecraft:client_entity":{"description":{
  "identifier":id,"materials":{"default":"entity_alphatest"},"textures":{"default":"textures/entity/xiyi_santana/blank"},
  "geometry":{"default":"geometry.xiyi_santana.blank"},"render_controllers":[collider_rc]}}})
for k,light in [("beam_light_near",12),("beam_light_far",15)]:
 out(BP,"blocks/"+k+".json",{"format_version":F,"minecraft:block":{
  "description":{"identifier":ident(k)},
  "components":{"minecraft:light_emission":light,"minecraft:light_dampening":0,
   "minecraft:collision_box":False,"minecraft:selection_box":False,
   "minecraft:geometry":"minecraft:geometry.full_block",
   "minecraft:material_instances":{"*":{"texture":"santana_beam_air","render_method":"alpha_test","ambient_occlusion":0.0}},
   "minecraft:tick":{"interval_range":[20,20],"looping":True},ident("trace_cleanup"):{}}
 }})
out(RP,"textures/terrain_texture.json",{"resource_pack_name":"xiyi_santana","texture_name":"atlas.terrain",
 "texture_data":{"santana_beam_air":{"textures":"textures/entity/xiyi_santana/blank"}}})
# The legacy rider slots stay put for storage/migration. A separate copy of
# each non-seat interaction proxy can follow the animated chassis on slopes.
contact_points={"latch_"+k:pos for k,pos,_w,_h in DOOR_POINTS}
contact_points.update({"shifter":[0,.595,.39],"hazard_switch":hazard_target,**head_targets})
contact_points.update({"seat_"+k.removeprefix("door_"):pos for k,pos in SEAT_POINTS.items()})
followers={}
source_geometry_meta=json.loads((root/"source/parts.json").read_text(encoding="utf-8"))["cubes"]
for k,pos in contact_points.items():
 f=BP/"entities"/(k+".json")
 model=json.loads(f.read_text(encoding="utf-8"))
 entity=model["minecraft:entity"]
 key=ident("follow_"+k)
 moved=copy.deepcopy(model)
 m=moved["minecraft:entity"]
 m["description"]["identifier"]=key
 m["description"]["is_summonable"]=True
 m["components"]["minecraft:type_family"]={"family":["xiyi_santana_interaction","mob"]}
 door_handle=None
 if k.startswith("latch_door_"):
  door=k.removeprefix("latch_")
  bone=bone_by_name[door]; authored=[p for p in source_geometry_meta if p["group"]==door]
  handle,=(c for c,a in zip(bone["cubes"],authored) if a["name"]=="door_handle")
  center=[x+q/2 for x,q in zip(handle["origin"],handle["size"])]
  door_handle={"pivot":[round(x/16,6) for x in bone["pivot"]],
               "center":[round(x/16,6) for x in center],"angle":(52 if "_front_" in door else 47)*(1 if door.endswith("_l") else -1)}
  m["components"]["minecraft:collision_box"]={"width":.32,"height":.40}
  m["component_groups"].pop(ident("latch_clearance"),None)
  m["events"].pop(ident("latch_opened"),None)
  m["events"].pop(ident("latch_closed"),None)
 if k.startswith("seat_"):
  m["components"].pop("minecraft:rideable",None)
  m["components"]["minecraft:interact"]={"interactions":[{"interact_text":"action.interact.xiyi_santana.seat","on_interact":{"event":ident("seat_target_click"),"target":"self"}}]}
  m.setdefault("events",{})[ident("seat_target_click")]={}
 out(BP,"entities/follow_"+k+".json",moved)
 original=json.loads((RP/"entity"/(k+".entity.json")).read_text(encoding="utf-8"))
 original["minecraft:client_entity"]["description"]["identifier"]=key
 out(RP,"entity/follow_"+k+".entity.json",original)
 hide=ident("hide_static_interact")
 entity.setdefault("component_groups",{})[hide]={"minecraft:collision_box":{"width":.025,"height":.025},
   "minecraft:custom_hit_test":{"hitboxes":[{"width":.025,"height":.025,"pivot":[0,0,0]}]}}
 entity.setdefault("events",{})[ident("fallback_hide")]={"add":{"component_groups":[hide]}}
 entity["events"][ident("fallback_show")]={"remove":{"component_groups":[hide]}}
 out(BP,"entities/"+k+".json",model)
 source=ident(k)
 followers[key]={"source":source,"point":pos}
 if door_handle:followers[key]["handle"]=door_handle
out(RP,"models/entity/invisible.geo.json",{"format_version":"1.12.0","minecraft:geometry":[{"description":{"identifier":"geometry.xiyi_santana.blank","texture_width":1,"texture_height":1,"visible_bounds_width":1,"visible_bounds_height":1,"visible_bounds_offset":[0,0,0]},"bones":[{"name":"root","pivot":[0,0,0],"cubes":[{"origin":[0,0,0],"size":[1,1,1],"uv":[0,0]}]}]}]})
from PIL import Image
blank=RP/"textures/entity/xiyi_santana/blank.png";blank.parent.mkdir(parents=True,exist_ok=True);Image.new("RGBA",(1,1),(0,0,0,0)).save(blank)
out(RP,"render_controllers/santana.render_controllers.json",{"format_version":"1.8.0","render_controllers":{
 car_rc:{"geometry":"Geometry.default","materials":[{"*":"Material.default"}],"textures":["Texture.default"],"is_hurt_color":{"r":0,"g":0,"b":0,"a":0}},
 collider_rc:{"geometry":"Geometry.default","materials":[{"*":"Material.default"}],"textures":["Texture.default"],"part_visibility":[{"*":False}]}}})
get=lambda k:"q.property('"+ident(k)+"')"
props=["door_front_l","door_front_r","door_rear_l","door_rear_r","trunk","speed","rpm","steer","throttle",*suspension_props]
speed_prop={"speed":9,"rpm":9,"steer":12,"throttle":13}
smooth=" ".join(f"v.{k} = math.lerp(v.{k}, {get(k)}, math.clamp(q.delta_time * {speed_prop.get(k,10)}, 0, 1));" for k in props)
smooth+=" v.wheel = math.mod(v.wheel + "+get("spin")+"*2995.82*q.delta_time, 360);"
G=json.loads((root/"santana.geo.json").read_text(encoding="utf-8"))["minecraft:geometry"][0]["description"]["identifier"]
desc={"identifier":ident("santana"),"materials":{"default":"entity_alphablend"},"textures":{"default":"textures/entity/xiyi_santana/santana"},"geometry":{"default":G},"render_controllers":[car_rc],
 "animations":{"drive":"animation.xiyi_santana.drive"},
 "scripts":{"initialize":["v."+x+"=0;" for x in props+["wheel"]],"pre_animation":[smooth],"animate":["drive"]},
 "spawn_egg":{"base_color":"#832821","overlay_color":"#303238"}}
out(RP,"entity/santana.entity.json",{"format_version":"1.10.0","minecraft:client_entity":{"description":desc}})
# Geometry X/Z pose angles need the opposite sign to the sampled pitch/roll.
# Hub heights are direct positive-up translations, not chassis-relative offsets.
anim={"suspension_chassis":{"position":[0,"v.body_heave * 16",0],"rotation":["-v.body_pitch + v.brake_dive",0,"-v.body_roll"]}}
for k in wheel_keys:
 anim["suspension_"+k]={"position":[0,"v.travel_"+k+" * 16",0],"rotation":[0,0,"-v.camber_"+k]}
for k,sgn,r in [("door_front_l",1,52),("door_front_r",-1,52),("door_rear_l",1,47),("door_rear_r",-1,47)]:
 anim[k]={"rotation":[0,"v."+k+"*"+str(sgn*r),0]}
anim["trunk_lid"]={"rotation":["v.trunk*77",0,0]}
for end in ("front","rear"):
 for side in ("l","r"):
  anim["wheel_"+end+"_"+side]={"rotation":["v.wheel",0,0]}
  if end=="front":anim["steer_front_"+side]={"rotation":[0,"v.steer*-21",0]}
anim["steering_wheel"]={"rotation":[0,0,"v.steer*112"]}
anim["speedometer"]={"rotation":[0,0,"v.speed * -1.6"]}
anim["tachometer"]={"rotation":[0,0,"v.rpm * -0.044"]}
anim["accelerator"]={"rotation":["v.throttle*-15",0,0]}
gear=get("gear")
anim["gear_lever"]={"rotation":[f"{gear} < 0 ? -12 : ({gear} == 0 ? 0 : (math.mod({gear},2) > 0 ? 12 : -12))",0,f"{gear} < 0 ? 13 : ({gear} == 0 ? 0 : ({gear} < 3 ? -9 : ({gear} > 4 ? 9 : 0)))"]}
out(RP,"animations/santana.drive.animation.json",{"format_version":"1.8.0","animations":{"animation.xiyi_santana.drive":{"loop":True,"bones":anim}}})
# Player keeps the original rig, camera and inventory; override just two arm bones for the driver.
out(RP,"animations/santana.driver_pose.animation.json",{"format_version":"1.8.0","animations":{
 "animation.xiyi_santana.driver_hands":{
  "loop":True,"blend_weight":"v.is_first_person ? 0.0 : 1.0",
  "bones":{
    "leftarm":{"position":[0,0,1.75],"rotation":["-73 - this","12 - this","-16 - this"]},
    "rightarm":{"position":[0,.4,.45],"rotation":["-34 - this","-16 - this","17 - this"]}
  }}
}})
cp(root/"santana.geo.json",RP,"models/entity/santana.geo.json")
for f in ("santana.png","santana_mer.png","santana.texture_set.json"):
 cp(root/f,RP,"textures/entity/xiyi_santana/"+f)
for language,n in [("en_US","Santana B2 (1985)"),("zh_CN","大众桑塔纳 B2（1985）")]:
 f=RP/"texts"/(language+".lang")
 n="大众·桑塔纳2000" if language=="zh_CN" else "Volkswagen Santana 2000"
 with f.open("a",encoding="utf-8") as bits:
  bits.write("entity."+ident("santana")+".name="+n+"\nitem.spawn_egg.entity."+ident("santana")+".name="+n+"\n")
out(RP,"texts/languages.json",["en_US","zh_CN"])
out(RP,"texts/languages.json",["en_US","zh_CN"])
for language, labels in {
 "en_US":{"use":"Use vehicle","door":"Open / close door","trunk":"Open / close trunk","seat":"Take seat","shift":"Shift gear","shift_wait":"Stop and release the accelerator to shift","gear_d":"D  Drive","gear_r":"R  Reverse"},
 "zh_CN":{"use":"操作车辆","door":"开关车门","trunk":"开关后备箱","seat":"入座","shift":"换挡","shift_wait":"停车并松开油门后换挡","gear_d":"D 前进","gear_r":"R 倒车"}
}.items():
 lang=RP/"texts"/(language+".lang")
 existing=lang.read_text(encoding="utf-8").splitlines() if lang.exists() else []
 existing=[line for line in existing if not line.startswith("action.interact.xiyi_santana.")]
 seat_names={
  "en_US":["Volkswagen Santana 2000 Driver","Volkswagen Santana 2000 Front Passenger","Volkswagen Santana 2000 Rear Left","Volkswagen Santana 2000 Rear Right"],
  "zh_CN":["大众·桑塔纳2000 主驾驶","大众·桑塔纳2000 副驾驶","大众·桑塔纳2000 左后座","大众·桑塔纳2000 右后座"]}[language]
 fixed=[f"entity.{sid}.name={name}" for sid,name in zip(seat_ids,seat_names)]
 fixed.extend(f"action.hint.exit.{sid}={name}" for sid,name in zip(seat_ids,seat_names))
 fixed.append("entity.xiyi_santana:shifter.name="+labels["shift"])
 labels["hazard"]={"zh_CN":"双闪","zh_TW":"雙閃"}.get(lang.stem,"Hazard lights")
 labels.update({
  "vehicle_controls":"车辆控制","lights_off":"关闭大灯","lights_on":"开启近光灯","beam_far":"切到远光灯","beam_near":"切回近光灯","hazard_enable":"开启双闪","hazard_disable":"关闭双闪",
  "panel_gear_d":"切换到 D 前进挡","panel_gear_r":"切换到 R 倒挡",
 } if language=="zh_CN" else {
  "vehicle_controls":"Vehicle controls","lights_off":"Turn headlights off","lights_on":"Turn low beams on","beam_far":"Switch to high beam","beam_near":"Switch to low beam","hazard_enable":"Turn hazard lights on","hazard_disable":"Turn hazard lights off",
  "panel_gear_d":"Shift to D · Drive","panel_gear_r":"Shift to R · Reverse",
 })
 # Action-bar feedback has its own completed-action translations.
 zh=language=="zh_CN"
 labels.update({
  "hazard_enabled":"双闪已开启" if zh else "Hazard lights on",
  "hazard_disabled":"双闪已关闭" if zh else "Hazard lights off",
  "low_beam_active":"近光灯已开启" if zh else "Low beams on",
  "high_beam_active":"远光灯已开启" if zh else "High beams on",
  "lights_disabled":"大灯已关闭" if zh else "Headlights off",
  "left_vehicle":"已下车" if zh else "Exited the vehicle",
  "trunk_opened":"后备箱已打开" if zh else "Trunk opened",
  "trunk_closed":"后备箱已关闭" if zh else "Trunk closed",
 })
 for k,word,seat in (("door_front_l","左前车门","主驾驶"),("door_front_r","右前车门","副驾驶"),
                     ("door_rear_l","左后车门","左后座"),("door_rear_r","右后车门","右后座")):
  eng={"door_front_l":"Front left","door_front_r":"Front right","door_rear_l":"Rear left","door_rear_r":"Rear right"}[k]
  labels[k+"_opened"]=word+"已打开" if zh else eng+" door opened"
  labels[k+"_closed"]=word+"已关闭" if zh else eng+" door closed"
  labels["board_"+k]="已入座："+seat if zh else "Seated: "+("Driver" if k=="door_front_l" else eng)
 fixed.append("entity.xiyi_santana:hazard_switch.name="+labels["hazard"])
 lang.write_text("\n".join(existing+[f"action.interact.xiyi_santana.{key}={val}" for key,val in labels.items()]+fixed)+"\n",encoding="utf-8")
src=root/"source"
snd={}; durations=json.loads((src/"audio-durations.json").read_text(encoding="utf-8"))
for k in ("engine","ignition","door_open","door_close"):
 asset="sounds/xiyi_santana/"+k
 cp(src/"audio"/(k+".ogg"),RP,asset+".ogg")
 snd[ident(k)]={"category":"neutral","sounds":[{"name":asset,"stream":False}],"max_distance":20 if k=="engine" else (1.75 if k=="ignition" else 13)}
for k in ("hazard_pickup","hazard_release"):
 asset="sounds/xiyi_santana/"+k
 cp(src/"audio"/(k+".ogg"),RP,asset+".ogg")
 snd[ident(k)]={"category":"neutral","sounds":[{"name":asset,"stream":False}],"max_distance":1.75}
out(RP,"sounds/sound_definitions.json",{"format_version":"1.14.0","sound_definitions":snd})
cp(src/"santana-runtime.js",BP,"scripts/main.js")
# Derive the nozzle position from the authored visible outlet cube rather than from the bumper.
geo=json.loads((root/"santana.geo.json").read_text(encoding="utf-8"))["minecraft:geometry"][0]
authored_cubes=json.loads((src/"parts.json").read_text(encoding="utf-8"))["cubes"]
rear=next(b for b in geo["bones"] if b["name"]=="rear")
meta=[c for c in authored_cubes if c["group"]=="rear"]
nozzle,= [cube for cube,info in zip(rear["cubes"],meta) if info["name"]=="exhaust"]
orig,span=nozzle["origin"],nozzle["size"]
outlet={"right":-(orig[0]+span[0]*.5)/16,"up":(orig[1]+span[1]*.5)/16,"back":(orig[2]+span[2])/16+.045}
data=BP/"scripts/pack-data.js";data.write_text("export const IDS = "+json.dumps(ids)+";\nexport const ENGINE_TICKS = "+str(math.ceil(durations["engine"]*20))+";\nexport const DOOR_IDS = "+json.dumps(click_ids)+";\nexport const SEAT_IDS = "+json.dumps(seat_ids)+";\nexport const START_TICKS = "+str(math.ceil(durations["ignition"]*20))+";\nexport const EXHAUST_TIP = "+json.dumps(outlet)+";\nexport const WHEEL_ANCHORS = "+json.dumps(wheel_anchors)+";\nexport const HAZARD_TARGET = "+json.dumps(hazard_target)+";\nexport const HEAD_TARGETS = "+json.dumps(head_targets)+";\nexport const FOLLOW_TARGETS = "+json.dumps(followers)+";\n",encoding="utf-8")
cp(src/"AUDIO-CREDITS.md",RP,"AUDIO-CREDITS.md")
build_render(RP,out,car_rc,collider_rc,hazard_button,head_controls)
build_overlay(RP)
dest=root/"dist"/"XiyiSantana-1.0.0-International-NativeSeat-Drive-Fix.mcaddon";dest.parent.mkdir(exist_ok=True)
# Write only the generated pack roots, never include original assets/scripts or caches.
with zipfile.ZipFile(dest,"w",zipfile.ZIP_DEFLATED) as z:
 for tree in (BP,RP):
  for path in sorted(tree.rglob("*")):
   if path.is_file():z.write(path,path.relative_to(base).as_posix())
with zipfile.ZipFile(dest) as z:
 assert z.testzip() is None
 assert len(z.namelist())==len(set(z.namelist()))
print(f"{dest.name}: {dest.stat().st_size:,} bytes, {len(parts)} collision supports, 4 assigned seats, 5 latches and 1 shifter")

