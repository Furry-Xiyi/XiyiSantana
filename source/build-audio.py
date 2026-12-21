from pathlib import Path
import json,sys
import numpy as np
root=Path(__file__).resolve().parent
sys.path.insert(0,str(root/".audio-deps"))
import soundfile as sf
d=root/"audio"; d.mkdir(exist_ok=True)
dur={}
car,sr=sf.read(root/"audio-reference/lacetti.ogg",always_2d=True)
car=np.mean(car,axis=1)
# Preserve both audible flares and the full end transition. Remove two seconds
# only from the comparatively steady section between them. The new one-shot
# is exactly 3.75 seconds (75 ticks) and joins the same adjacent idle sample.
start,cut1,cut2,end,loop_end=[round(x*sr) for x in (9.14,11.61,13.61,14.89,16.39)]
dc=np.mean(car[start:loop_end])
gain=.66/np.max(np.abs(car[start:loop_end]-dc))
pre=(car[start:cut1]-dc)*gain
post=(car[cut2:end]-dc)*gain
blend=round(.075*sr)
fade=.5-.5*np.cos(np.linspace(0,np.pi,blend))
pre[-blend:]=pre[-blend:]*(1-fade)+(car[cut2-blend:cut2]-dc)*gain*fade
ign=np.concatenate((pre,post))
assert abs(len(ign)/sr-3.75)<1e-8
assert np.array_equal(ign[-round(1.2*sr):],(car[end-round(1.2*sr):end]-dc)*gain)
engine=(car[end:loop_end]-dc)*gain
n=round(.055*sr);t=np.linspace(0,1,n)
engine[-n:]=engine[-n:]*(1-t)+(car[end-n:end]-dc)*gain*t
ign[:round(.016*sr)]*=np.linspace(0,1,round(.016*sr))
door,sd=sf.read(root/"audio-reference/door.ogg",always_2d=True)
for name,y,s in [("ignition",ign,sr),("engine",engine,sr),("door_open",np.mean(door[round(.12*sd):round(1.08*sd)],axis=1),sd),("door_close",np.mean(door[round(2.78*sd):round(3.57*sd)],axis=1),sd)]:
 if name.startswith("door"):
  y-=y.mean()
  y*=(.52 if name=="door_open" else .68)/max(np.max(np.abs(y)),1e-5)
  y[:round(.017*s)]*=np.linspace(0,1,round(.017*s))
  y[-round(.048*s):]*=np.linspace(1,0,round(.048*s))
 assert np.max(np.abs(y))<1
 out=d/(name+".ogg");sf.write(out,y,s,format="OGG",subtype="VORBIS")
 meta=sf.info(out);assert meta.frames==len(y) and meta.channels==1
 dur[name]=meta.duration
# Locally synthesized mechanical relay clicks: a short armature impact,
# a second release bounce, and a very subdued plastic cabin resonance.
for key,length,body,freq,seed in [
 ("hazard_pickup",.050,690,2370,502),("hazard_release",.046,520,1720,102)]:
 sr2=24000
 rng=np.random.default_rng(seed); t=np.arange(round(length*sr2))/sr2
 def imp(delay,f,d):
  q=np.maximum(t-delay,0); return (t>=delay)*np.sin(2*np.pi*f*q)*np.exp(-q/d)
 noise=rng.standard_normal(len(t))
 smooth=np.convolve(noise,[.12,.22,.32,.22,.12],mode="same")
 v=.48*imp(.002,freq,.0038)+.31*imp(.002,body,.007)+.19*imp(.0075,freq*.8,.0027)
 v+=(noise-smooth)*.075*np.exp(-np.maximum(t-.002,0)/.0028)*(t>=.002)
 v*=np.minimum(1,(length-t)/.007)
 v*=.59/np.max(np.abs(v))
 path=d/(key+".ogg");sf.write(path,v,sr2,format="OGG",subtype="VORBIS")
 meta=sf.info(path)
 assert meta.channels==1 and meta.frames==len(v) and .03<meta.duration<.09
 dur[key]=meta.duration
(root/"audio-durations.json").write_text(json.dumps(dur,indent=2)+"\n",encoding="utf-8")
print(dur)
