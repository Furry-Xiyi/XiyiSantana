"""Split Bedrock car into opaque, window and lens passes without altering the authored BB project."""
from collections import Counter,defaultdict
from copy import deepcopy
from pathlib import Path
import json
import numpy as np
from PIL import Image,ImageDraw
ROOT=Path(__file__).resolve().parents[1]
def build_render(rp,out,rc,ghost,hazard_button,head_controls):
 original=json.loads((ROOT/"santana.geo.json").read_text(encoding="utf-8"))
 src=original["minecraft:geometry"][0]
 groups=defaultdict(list)
 for c in json.loads((ROOT/"source/parts.json").read_text(encoding="utf-8"))["cubes"]:groups[c["group"]].append(c)
 pixels=np.asarray(Image.open(ROOT/"santana.png").convert("RGBA"))
 solid=pixels.copy()
 glass=np.zeros_like(pixels)
 geoms=[deepcopy(src) for _ in range(3)]
 for layer,g in zip(("solid","window","lens"),geoms):
  g["description"]["identifier"]+="_"+layer
 for g in geoms:
  for b in g["bones"]:b.pop("cubes",None)
 stats=Counter()
 side_repeaters=deepcopy(src)
 side_repeaters["description"].update({"identifier":"geometry.xiyi_santana.side_repeaters","texture_width":32,"texture_height":16})
 for b in side_repeaters["bones"]:b.pop("cubes",None)
 for i,b in enumerate(src["bones"]):
  cubes=b.get("cubes",[])
  authored=groups[b["name"]]
  assert len(cubes)==len(authored)
  for cube,c in zip(cubes,authored):
   assert set(cube["uv"])==set(c["faces"])
   if c["name"]=="wing_repeater":
    # Render the lamp body itself, not a translucent sticker through its opaque lens.
    part=deepcopy(cube)
    part["uv"]={face:{"uv":[2,2],"uv_size":[28,12]} for face in cube["uv"]}
    side_repeaters["bones"][i].setdefault("cubes",[]).append(part)
    stats["original_faces"]+=len(part["uv"]);stats["repeater_faces"]+=len(part["uv"])
    continue
   uv=[{}, {}, {}]
   for f,v in cube["uv"].items():
    x,y,X,Y=c["faces"][f]
    u,a=v["uv"];du,dv=v["uv_size"]
    assert (x,y,X,Y)==(min(u,u+du),min(a,a+dv),max(u,u+du),max(a,a+dv))
    stats["original_faces"]+=1
    ch=pixels[y:Y,x:X,3]
    assert ch.size>0
    pane=c["name"] in {"windshield","rear_glass","front_window","rear_window"} and np.any((ch>0)&(ch<160))
    lens=b["name"].startswith(("headlamp_","taillamp_")) and np.any((ch>0)&(ch<255))
    if pane or lens:
     # Split opaque seals and the tinted panes, rather than letting a pane depth-sort the body.
     ys,xs=slice(max(0,y-2),min(pixels.shape[0],Y+2)),slice(max(0,x-2),min(pixels.shape[1],X+2))
     region=pixels[ys,xs]
     alpha=region[:,:,3]
     if pane:
      hard=alpha>=160
      translucent=(alpha>0)&~hard
     else:
      hard=alpha==255
      translucent=(alpha>0)&~hard
     solid[ys,xs,3]=np.where(hard,255,0)
     glass[ys,xs]=region
     glass[ys,xs,3]=np.where(translucent,alpha,0)
     pad0=np.s_[y:Y,x:X,3]
     old=pixels[pad0];sa=solid[pad0];ga=glass[pad0]
     assert np.array_equal(np.maximum(sa,ga)>0,old>0)
     assert not np.any((sa>0)&(ga>0))
     assert np.array_equal(ga[ga>0],old[ga>0])
     if np.any(sa):
      uv[0][f]=v
      stats["solid_faces"]+=1
      stats["mixed_windows" if pane else "mixed_lenses"]+=1
     if np.any(ga):
      n=1 if pane else 2
      uv[n][f]=v
      stats["window_faces" if pane else "lens_faces"]+=1
    else:
     uv[0][f]=v;stats["solid_faces"]+=1
   for k,x in enumerate(uv):
    if x:
     q=deepcopy(cube);q["uv"]=x
     geoms[k]["bones"][i].setdefault("cubes",[]).append(q)
 assert stats["window_faces"]==6
 assert stats["solid_faces"]+stats["window_faces"]+stats["lens_faces"]+stats["repeater_faces"]==stats["original_faces"]+stats["mixed_windows"]+stats["mixed_lenses"]
 assert np.array_equal(solid[:,:,:3],pixels[:,:,:3])
 assert np.array_equal(glass[glass[:,:,3]>0],pixels[glass[:,:,3]>0])
 # All passes retain the original animated skeleton. Identical pivots keep doors and glass synchronized.
 for g in geoms:
  assert [{k:v for k,v in b.items() if k!="cubes"} for b in g["bones"]]==[{k:v for k,v in b.items() if k!="cubes"} for b in src["bones"]]
 # Four outward rear lens faces only; the transparent lamp glow never sorts with the car body.
 lamp_layers={}
 levels=16
 # Vanilla entity_alphablend does not enable USE_UV_ANIM. Select a
 # texture frame instead, without a custom shader or pack-wide material edits.
 lamp_frames=[Image.new("RGBA",(128,256)) for _ in range(levels)]
 for j,kind in enumerate(("brake","reverse","hazard","tail")):
  lamp=deepcopy(src)
  lamp["description"]["identifier"]+="_"+kind+"_glow"
  cells=0
  for i,b in enumerate(lamp["bones"]):
   b.pop("cubes",None)
   front=b["name"].startswith("headlamp_")
   if not b["name"].startswith("taillamp_") and not(kind=="hazard" and front):continue
   side="north" if front else "south"
   wanted=("glass_indicator" if front else "glass_turn") if kind=="hazard" else "glass_"+kind
   for cube,c in zip(src["bones"][i].get("cubes",[]),groups[b["name"]]):
    if c["name"]!=wanted or side not in cube["uv"]:continue
    x,y,X,Y=c["faces"][side]
    region=Image.fromarray(pixels[y:Y,x:X]).resize((60,60),Image.Resampling.BICUBIC)
    ar=np.asarray(region).astype(np.float32)
    xx,yy=np.meshgrid(np.linspace(-1,1,60),np.linspace(-1,1,60))
    ridge=(ar[:,:,0]*.30+ar[:,:,1]*.59+ar[:,:,2]*.11)/255
    hotspot=np.exp(-(xx*xx*1.5+yy*yy*3))
    value=np.clip(.45+.23*ridge+.48*hotspot,0,1)
    # The two red position lenses reuse the two existing red filament tiles.
    u,v=(cells%2)*64+2,((0 if kind=="tail" else j)+(cells//2 if kind=="hazard" else 0))*64+2
    for frame in range(levels if kind!="tail" else 0):
     power=frame/(levels-1)
     # Warm dim filament, brighter center and wider halo as it heats.
     color=(255,22+26*power,11+18*power) if kind=="brake" else ((255,91+75*power,12+29*power) if kind=="hazard" else (255,159+78*power,103+101*power))
     alpha=np.clip((1-np.maximum(abs(xx),abs(yy)))*8,0,1)*(.30+.24*power+.45*hotspot)
     rgb=value[:,:,None]*np.array(color)[None,None,:]*(.54+.46*power)
     image=Image.fromarray(np.dstack([rgb,alpha*245*power**1.10]).astype(np.uint8))
     lamp_frames[frame].paste(image,(u,v))
    face=deepcopy(cube);face["origin"][2]+=(-.045 if front else .045)
    old=cube["uv"][side]["uv_size"]
    face["uv"]={side:{"uv":[u+(60 if old[0]<0 else 0),v+(60 if old[1]<0 else 0)],
                              "uv_size":[-60 if old[0]<0 else 60,-60 if old[1]<0 else 60]}}
    b.setdefault("cubes",[]).append(face)
    cells+=1
  assert cells==(4 if kind=="hazard" else 2),(kind,cells)
  lamp["description"].update({"texture_width":128,"texture_height":256})
  lamp_layers[kind]=lamp
 # A shallow black rocker with the original-style red warning triangle.
 switch=deepcopy(src)
 switch["description"].update({"identifier":"geometry.xiyi_santana.hazard_button","texture_width":128,"texture_height":32})
 for b in switch["bones"]:
  b.pop("cubes",None)
  if b["name"]=="dashboard":
   x,y,z=hazard_button
   b["cubes"]=[]
   def molded(mx,my,mz,w,h,d,face):
    uv={f:{"uv":[120,1],"uv_size":[5,5]} for f in ("north","east","south","west","up","down")}
    uv["south"]={"uv":face,"uv_size":[20,18]}
    b["cubes"].append({"origin":[mx-w/2,my-h/2,mz],"size":[w,h,d],"uv":uv})
   molded(x,y,z-.008,4.67,.665,.079,[103,0])
   for i in range(5):
    mx=x+(2-i)*.875
    molded(mx,y,z+.06,.69,.548,.082,[i*20+1,12])
 # South face UV is authored left-to-right from high X to low X. Lay the
 # overlays onto the warning-light area of the actual cluster texture.
 def cluster_icon(face,u,v,pw,ph,uv,uv_size):
  x,y,z=face["origin"];w,h,d=face["size"]
  iw,ih=w*pw,h*ph
  return {"origin":[x+(1-u)*w-iw/2,y+(1-v)*h-ih/2,z+d+.012],
          "size":[iw,ih,.014],"uv":{"south":{"uv":uv,"uv_size":uv_size}}}
 cluster=deepcopy(src)
 cluster["description"].update({"identifier":"geometry.xiyi_santana.dash_turn","texture_width":64,"texture_height":32})
 for i,b in enumerate(cluster["bones"]):
  b.pop("cubes",None)
  if b["name"]!="dashboard":continue
  binnacle=next(c for c,info in zip(src["bones"][i]["cubes"],groups["dashboard"]) if info["name"]=="instrument_binnacle")
  # Flank the upper warning tiles without covering their lenses or dial ticks.
  b["cubes"]=[cluster_icon(binnacle,u,280/420,36/900,16/420,[2+32*j,4],[27,13])
              for j,u in enumerate((378/900,520/900))]
 # Both headlight modes illuminate their front lenses. Only the main beam has
 # an instrument telltale on the Santana 2000 reference cluster.
 heads={}
 for idx,kind in enumerate(("low","high")):
  g=deepcopy(src)
  g["description"].update({"identifier":"geometry.xiyi_santana.headlights_"+kind,"texture_width":128,"texture_height":128})
  for i,b in enumerate(g["bones"]):
   b.pop("cubes",None)
   if b["name"].startswith("headlamp_"):
    for c,a in zip(src["bones"][i]["cubes"],groups[b["name"]]):
     if a["name"]!="glass_main" or "north" not in c["uv"]:continue
     part=deepcopy(c);part["origin"][2]-=.06
     du,dv=c["uv"]["north"]["uv_size"]
     u=2 if b["name"].endswith("_L") else 66;v=idx*48+2
     part["uv"]={"north":{"uv":[u+(60 if du<0 else 0),v+(44 if dv<0 else 0)],
       "uv_size":[-60 if du<0 else 60,-44 if dv<0 else 44]}}
     b.setdefault("cubes",[]).append(part)
   if b["name"]=="dashboard" and kind=="high":
    c=next(c for c,a in zip(src["bones"][i]["cubes"],groups["dashboard"]) if a["name"]=="instrument_binnacle")
    # Exact center of the existing blue lens in the authored face.
    b["cubes"]=[cluster_icon(c,421/900,326/420,32/900,21/420,[36,99],[25,16])]
  assert sum(len(b.get("cubes",[])) for b in g["bones"])==(3 if kind=="high" else 2),kind
  heads[kind]=g
 trim=deepcopy(src)
 trim["description"].update({"identifier":"geometry.xiyi_santana.headlight_controls","texture_width":128,"texture_height":32})
 for b in trim["bones"]:
  b.pop("cubes",None)
  if b["name"]!="dashboard":continue
  b["cubes"]=[]
  for k,(x,y,z) in head_controls.items():
   ww,hh,dd=(.62,.67,.20) if k=="headlight_switch" else (1.07,.22,.20)
   uv={f:{"uv":[110,5],"uv_size":[7,6]} for f in ("north","east","south","west","up","down")}
   uv["south"]={"uv":[8,1] if k=="headlight_switch" else [36,1],"uv_size":[19,10]}
   b["cubes"].append({"origin":[x-ww/2,y-hh/2,z],"size":[ww,hh,dd],"uv":uv})
 # Same added pivots in all render passes, including the lamp overlays.
 # Wheels are siblings of the pitching chassis; front steering is below each carrier.
 endpoints={"steer_front_l":"front_l","steer_front_r":"front_r",
            "wheel_rear_l":"rear_l","wheel_rear_r":"rear_r"}
 for g in [*geoms,*lamp_layers.values(),side_repeaters,switch,cluster,*heads.values(),trim]:
  original_bones=g["bones"]
  rebuilt=[]
  for bone in original_bones:
   if bone.get("parent")=="root":
    k=endpoints.get(bone["name"])
    if k:
     carrier="suspension_"+k
     rebuilt.append({"name":carrier,"parent":"root","pivot":list(bone["pivot"])})
    else:carrier="suspension_chassis"
    bone["parent"]=carrier
   rebuilt.append(bone)
   if bone["name"]=="root":
    rebuilt.append({"name":"suspension_chassis","parent":"root","pivot":[0,6.12,0]})
  g["bones"]=rebuilt
  assert len({b["name"] for b in rebuilt})==len(rebuilt)
  assert rebuilt[0]["name"]=="root"
 out(rp,"models/entity/santana.geo.json",{"format_version":original["format_version"],"minecraft:geometry":[*geoms,*lamp_layers.values(),side_repeaters,switch,cluster,*heads.values(),trim]})
 at=rp/"textures/entity/xiyi_santana";at.mkdir(parents=True,exist_ok=True)
 button=Image.new("RGBA",(128,32),(20,19,20,255))
 draw=ImageDraw.Draw(button)
 for i in range(5):
  x=i*20+1
  draw.rounded_rectangle((x,12,x+17,29),radius=2,fill=(39,37,38,255),outline=(73,67,67,255))
  draw.line((x+2,26,x+15,26),fill=(28,26,27,255))
  if i==0: # Fog switch
   draw.arc((x+4,16,x+10,23),-95,95,fill=(167,164,155,255),width=1)
   for yy in (17,19,21):draw.line((x+10,yy,x+13,yy+1),fill=(167,164,155,255))
  elif i==1: # Rear demister
   draw.rectangle((x+4,16,x+13,23),outline=(167,164,155,255))
   for v in (x+6,x+8,x+10):draw.line((v,22,v+1,17),fill=(167,164,155,255))
  elif i==2: # Hazard icon; same cap size as its neighbors
   draw.line([(x+4,23),(x+8,16),(x+13,23),(x+4,23)],fill=(224,46,40,255),width=1)
  elif i==3:draw.ellipse((x+7,18,x+10,21),fill=(87,26,30,255))
  else:draw.rectangle((x+5,18,x+12,21),outline=(154,137,88,255))
 # Face artwork of the left master switch and the small stalk cap.
 draw.rounded_rectangle((8,1,26,10),radius=2,fill=(29,29,30,255),outline=(73,72,70,255))
 draw.arc((16,2,24,9),-100,100,fill=(190,186,170,255),width=1)
 for yy in (4,6,8):draw.line((12,yy,15,yy),fill=(190,186,170,255))
 draw.rounded_rectangle((36,1,54,10),radius=2,fill=(27,26,27,255),outline=(63,60,61,255))
 for yy in (4,6,8):draw.line((43,yy,50,yy),fill=(161,161,153,255))
 button.save(at/"santana_hazard_button.png",optimize=True)
 # Warm near beam, brighter near-white high beam, and the blue high-beam telltale.
 beam_img=Image.new("RGBA",(128,128))
 bz=np.zeros((128,128,3),dtype=np.uint8)
 bz[:,:,2]=152
 fx,fy=np.meshgrid(np.linspace(-1,1,60),np.linspace(-1,1,44))
 for idx in (0,1):
  glow=np.exp(-(fx*fx*(1.05+idx*.32)+(fy+(.13 if idx==0 else 0))**2*(2.5-idx*.5)))
  edge=np.clip((1-np.maximum(abs(fx),abs(fy)))*11,0,1)
  rgba=np.empty((44,60,4),dtype=np.uint8)
  rgb=np.array((255,227,166) if idx==0 else (255,242,206))
  rgba[:,:,:3]=np.clip(rgb[None,None,:]*(.68+.30*glow[:,:,None]),0,255)
  rgba[:,:,3]=np.rint(edge*(.50+.43*glow)*255)
  for u in (2,66):
   v=idx*48+2
   beam_img.paste(Image.fromarray(rgba),(u,v))
   bz[v:v+44,u:u+60,1]=np.rint(edge*glow*(205 if idx==0 else 255))
 u=36
 draw=ImageDraw.Draw(beam_img)
 col=(104,177,255,255)
 draw.arc((u+12,100,u+24,112),-100,100,fill=col,width=2)
 draw.line((u+17,101,u+17,111),fill=col,width=2)
 for yy in (102,106,110):draw.line((u+2,yy,u+13,yy),fill=col,width=1)
 mask=np.asarray(beam_img)[99:115,u:u+25,3]
 bz[99:115,u:u+25,1]=np.where(mask>0,220,0)
 beam_img.save(at/"santana_headlights.png",optimize=True)
 Image.fromarray(bz).save(at/"santana_headlights_mer.png",optimize=True)
 out(rp,"textures/entity/xiyi_santana/santana_headlights.texture_set.json",{"format_version":"1.21.30",
  "minecraft:texture_set":{"color":"santana_headlights","metalness_emissive_roughness":"santana_headlights_mer"}})
 telltale=Image.new("RGBA",(64,32))
 ink=ImageDraw.Draw(telltale)
 shape=[(4,10),(13,5),(13,8),(25,8),(25,12),(13,12),(13,15)]
 ink.polygon(shape,fill=(89,242,100,255))
 ink.polygon([(32+30-x,y) for x,y in shape],fill=(89,242,100,255))
 telltale.save(at/"santana_dash_turn.png",optimize=True)
 mat=np.zeros((32,64,3),dtype=np.uint8)
 mat[:,:,2]=170
 mat[:,:,1]=np.where(np.asarray(telltale)[:,:,3]>0,220,0)
 Image.fromarray(mat).save(at/"santana_dash_turn_mer.png",optimize=True)
 out(rp,"textures/entity/xiyi_santana/santana_dash_turn.texture_set.json",{"format_version":"1.21.30",
  "minecraft:texture_set":{"color":"santana_dash_turn","metalness_emissive_roughness":"santana_dash_turn_mer"}})
 Image.fromarray(solid).save(at/"santana.png",optimize=True)
 Image.fromarray(glass).save(at/"santana_glass.png",optimize=True)
 (at/"santana_rear_filaments.png").unlink(missing_ok=True)
 mer_green=[]
 for frame,img in enumerate(lamp_frames):
  key=f"santana_rear_filaments_{frame:02}"
  img.save(at/(key+".png"),optimize=True)
  rgba=np.asarray(img)
  coverage=rgba[:,:,3].astype(np.float32)/255
  onset=frame/(levels-1)
  mer=np.zeros((*rgba.shape[:2],3),dtype=np.uint8)
  # Non-metallic lenses. The lit area alone emits, with peak and halo
  # following the same authored filament ramp as ordinary graphics.
  mer[:,:,1]=np.rint(np.minimum(1,coverage*1.10)*255*onset**.70).astype(np.uint8)
  mer[:,:,2]=np.where(coverage>0,112,184)
  assert not mer[:,:,1][coverage==0].any()
  mer_green.append(mer[:,:,1].astype(np.uint32).sum())
  Image.fromarray(mer).save(at/(key+"_mer.png"),optimize=True)
  out(rp,"textures/entity/xiyi_santana/"+key+".texture_set.json",{"format_version":"1.21.30",
   "minecraft:texture_set":{"color":key,"metalness_emissive_roughness":key+"_mer"}})
 assert mer_green[0]==0 and all(b>a for a,b in zip(mer_green,mer_green[1:]))
 for j,kind in enumerate(("brake","reverse","hazard_front","hazard_rear")):
  frames=[np.asarray(img)[j*64:(j+1)*64,:,3] for img in lamp_frames]
  assert not frames[0].any()
  for a,b in zip(frames,frames[1:]):
   assert np.all(b>=a) and b.sum()>a.sum(),kind
  for x in (0,64):
   assert frames[-1][:,x:x+64].max()>=225,kind
 out(rp,"textures/entity/xiyi_santana/santana_glass.texture_set.json",{"format_version":"1.21.30","minecraft:texture_set":{"color":"santana_glass","metalness_emissive_roughness":"santana_mer"}})
 # Small opaque amber textures with PBR in the matching output frame. At
 # frame zero they are an ordinary tinted lens; at full power the entire lens
 # visibly warms and brightens instead of showing a hidden inner plane.
 sx,sy=np.meshgrid(np.linspace(-1,1,32),np.linspace(-1,1,16))
 glow=np.exp(-(sx*sx*1.6+sy*sy*2.9))
 ribs=np.cos(np.arange(32)*np.pi/2)[None,:]
 off=np.array([158,73,28]); bright=np.array([255,190,55])
 for i in range(levels):
  strength=i/(levels-1)
  rgb=(off+(bright-off)*strength)[None,None,:]*(.81+.13*glow+.06*ribs)[:,:,None]
  col=np.zeros((16,32,4),dtype=np.uint8);col[:,:,:3]=np.rint(rgb).astype(np.uint8);col[:,:,3]=255
  mer=np.zeros((16,32,3),dtype=np.uint8)
  mer[:,:,1]=np.rint((.60+.40*glow)*(strength**.92)*245).astype(np.uint8)
  mer[:,:,2]=118
  key=f"santana_side_repeaters_{i:02}"
  Image.fromarray(col).save(at/(key+".png"),optimize=True)
  Image.fromarray(mer).save(at/(key+"_mer.png"),optimize=True)
  out(rp,"textures/entity/xiyi_santana/"+key+".texture_set.json",{"format_version":"1.21.30",
   "minecraft:texture_set":{"color":key,"metalness_emissive_roughness":key+"_mer"}})
 legacy=rp/"materials/xiyi_santana.material"
 if legacy.is_file():legacy.unlink()
 clear={"r":0,"g":0,"b":0,"a":0}
 def ctrl(geometry,material,texture):
  return {"geometry":"Geometry."+geometry,"materials":[{"*":"Material."+material}],"textures":["Texture."+texture],"is_hurt_color":clear}
 rc_map={rc:ctrl("default","default","default"),rc+"_lens":ctrl("lens","lens","glass"),rc+"_window":ctrl("window","window","glass"),
   ghost:{"geometry":"Geometry.default","materials":[{"*":"Material.default"}],"textures":["Texture.default"],"part_visibility":[{"*":False}]}}
 rc_map[rc+"_hazard_button"]=ctrl("hazard_button","default","hazard_button")
 rc_map[rc+"_dash_turn"]=ctrl("dash_turn","default","dash_turn")
 rc_map[rc+"_dash_turn"]["ignore_lighting"]=True
 rc_map[rc+"_headlight_controls"]=ctrl("headlight_controls","default","hazard_button")
 for kind in heads:
  rc_map[rc+"_beam_"+kind]=ctrl("beam_"+kind,"lens","headlights")
  rc_map[rc+"_beam_"+kind]["ignore_lighting"]=True
 for kind in lamp_layers:
  lamp_rc=ctrl(kind,kind,"filament_00")
  lamp_rc["ignore_lighting"]=True
  frame=f"math.clamp(math.floor(q.property('xiyi_santana:{kind}_filament') * 15 + 0.5),0,15)"
  lamp_rc["arrays"]={"textures":{"Array.filament_levels":[f"Texture.filament_{i:02}" for i in range(levels)]}}
  lamp_rc["textures"]=[f"Array.filament_levels[{frame}]"]
  rc_map[rc+"_"+kind]=lamp_rc
 side_base=ctrl("side_repeaters","default","side_00")
 side_lit=ctrl("side_repeaters","default","side_00")
 side_lit["ignore_lighting"]=True
 side_lit["arrays"]={"textures":{"Array.side_levels":[f"Texture.side_{i:02}" for i in range(levels)]}}
 side_lit["textures"]=["Array.side_levels[math.clamp(math.floor(q.property('xiyi_santana:hazard_filament') * 15 + 0.5),0,15)]"]
 rc_map[rc+"_side_idle"]=side_base
 rc_map[rc+"_side_lit"]=side_lit
 out(rp,"render_controllers/santana.render_controllers.json",{"format_version":"1.8.0","render_controllers":rc_map})
 ep=rp/"entity/santana.entity.json"
 obj=json.loads(ep.read_text(encoding="utf-8")); d=obj["minecraft:client_entity"]["description"]
 d["geometry"]={k:g["description"]["identifier"] for k,g in zip(("default","window","lens"),geoms)}
 d["textures"]["glass"]="textures/entity/xiyi_santana/santana_glass"
 d["materials"]={"default":"entity_alphatest","window":"entity_alphablend","lens":"entity_alphablend"}
 d["render_controllers"]=[rc,rc+"_lens",rc+"_window",rc+"_hazard_button"]
 d["geometry"]["hazard_button"]=switch["description"]["identifier"]
 d["textures"]["hazard_button"]="textures/entity/xiyi_santana/santana_hazard_button"
 d["geometry"]["dash_turn"]=cluster["description"]["identifier"]
 d["textures"]["dash_turn"]="textures/entity/xiyi_santana/santana_dash_turn"
 d["geometry"]["headlight_controls"]=trim["description"]["identifier"]
 d["textures"]["headlights"]="textures/entity/xiyi_santana/santana_headlights"
 d["render_controllers"].append(rc+"_headlight_controls")
 for idx,(kind,g) in enumerate(heads.items(),1):
  d["geometry"]["beam_"+kind]=g["description"]["identifier"]
  d["render_controllers"].append({rc+"_beam_"+kind:f"q.property('xiyi_santana:headlights') == {idx}"})

 d["render_controllers"].append({rc+"_dash_turn":"q.property('xiyi_santana:hazard_filament') > 0.06640625"})
 d["geometry"]["side_repeaters"]=side_repeaters["description"]["identifier"]
 d["render_controllers"].extend([{rc+"_side_idle":"q.property('xiyi_santana:hazard_filament') < 0.03333333"},
                                  {rc+"_side_lit":"q.property('xiyi_santana:hazard_filament') >= 0.03333333"}])
 for i in range(levels):
  d["textures"][f"filament_{i:02}"]=f"textures/entity/xiyi_santana/santana_rear_filaments_{i:02}"
  d["textures"][f"side_{i:02}"]=f"textures/entity/xiyi_santana/santana_side_repeaters_{i:02}"
 for kind,g in lamp_layers.items():
  d["geometry"][kind]=g["description"]["identifier"]
  d["materials"][kind]="entity_alphablend"
  d["render_controllers"].append({rc+"_"+kind:f"q.property('xiyi_santana:{kind}_filament') > 0.03333333"})
 out(rp,"entity/santana.entity.json",obj)
 (ROOT/"source/render-split-check.json").write_text(json.dumps(dict(stats),indent=2)+"\n",encoding="utf-8")
 print("Separate solid, window and lens render paths:",dict(stats))
