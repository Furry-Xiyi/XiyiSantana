const {createCanvas}=require('@napi-rs/canvas'),fs=require('fs');
const {abs,sin,cos,tan,atan2,hypot,PI,round,max,min}=Math,rad=PI/180
const L=95.952,W=17.896,H=29.552,F=-27.90,R=F+53.84,T=6.12,B=15.75;
const groups=[],cubes=[],tiles=[];let group;
function bone(name,origin=[0,0,0],parent="root"){groups.push({name,origin,parent});group=name}
bone("root",[0,0,0],null)
const paint=['#c8584e','#a22a30','#841a27','#671320'],skirt=['#ac2631','#951c26','#851722','#550e1c'],black=['#454752','#262832','#181b24','#10121a'],rubber=['#262632','#151721'],silver=['#ffffff','#abaeb2','#62727c','#dddfe3'],trim='#161921',coal='#0d1016',red='#a72229',chrome='#bdc6c9';
function grad(c,h,p){if(!Array.isArray(p))return p;let g=c.createLinearGradient(0,0,0,h);p.forEach((v,i)=>g.addColorStop(i/(p.length-1),v));return g}
function rect(c,x,y,w,h,p){c.save();c.translate(x,y);c.fillStyle=grad(c,h,p);c.fillRect(0,0,w,h);c.restore()}
function poly(c,p,col){c.fillStyle=col;c.beginPath();p.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.closePath();c.fill()}
function line(c,p,col,w){c.strokeStyle=col;c.lineWidth=w;c.beginPath();p.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.stroke()}
function circle(c,x,y,r,col){c.fillStyle=col;c.beginPath();c.arc(x,y,r,0,2*PI);c.fill()}
function label(c,x,y,s,h,color,font='Arial'){c.textAlign='center';c.textBaseline='middle';c.fillStyle=color;c.font='bold '+h+'px "'+font+'"';c.fillText(s,x,y)}
function spec(fn,d=9){return {fn,d}}
function box(name,from,to,color,faces={},rotation=[0,0,0],origin=from.map((v,i)=>(v+to[i])/2)){
 const o={name,from,to,rotation,origin,group,faces:{}},[x,y,z]=to.map((v,i)=>v-from[i]);cubes.push(o);
 if(min(x,y,z)<0)throw Error(name)
 for(const [side,[w,h]] of Object.entries({north:[x,y],south:[x,y],east:[z,y],west:[z,y],up:[x,z],down:[x,z]})){
 const p=side in faces?faces[side]:color;if(!p)continue
 let k=p.d||1.25,tw=max(5,round(w*k)),th=max(5,round(h*k));if(!p.fn){tw=min(tw,16);th=min(th,32)}
 if(/^(headlamp|taillamp)_[LR]$/.test(group)){if(typeof p!='string')throw Error('non-solid lamp face');tw=th=4}tiles.push({o,side,w,h,tw,th,p})
 }
 return o
}
function flip(c,w,s){if(s>0){c.translate(w,0);c.scale(-1,1)}}
function run(name,x1,x2,y,z,y2,z2,t,p,faces={}){let l=hypot(y2-y,z2-z),a=-atan2(y2-y,z2-z)/rad;
return box(name,[x1,y-t,z],[x2,y,z+l],p,faces,[a,0,0],[0,y,z])}
function emblem(c,x,y,r){c.save();c.translate(x,y);c.scale(r,r);circle(c,0,0,1,chrome);circle(c,0,0,.87,'#101620');line(c,[[-.43,-.79],[0,.03],[.43,-.79]],'#f6f7eb',.145);line(c,[[-.83,-.35],[-.35,.69],[0,.06],[.35,.69],[.83,-.35]],'#f6f7eb',.14);c.restore()}

let seed=17285
function rand(){seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296}
function spot(c,x,y,rx,ry,col){c.save();c.translate(x,y);c.scale(rx,ry);let g=c.createRadialGradient(0,0,0,0,0,1);g.addColorStop(0,col);g.addColorStop(1,col.slice(0,7)+'00');circle(c,0,0,1,g);c.restore()}
function brushed(c,w,h,base){rect(c,0,0,w,h,base);for(let j=0;j<h;j+=.22){let x=rand()*w;rect(c,x,j,rand()*w,.05,'#e4dfd322')}}
function rivet(c,x,y,r=.26){circle(c,x,y,r*1.25,'#0e1217');circle(c,x,y,r,'#8e8b80');circle(c,x,y+.06,r*.66,'#4e4c48')}
const steel=['#66696b','#46494b','#242527','#3c4041'],pipe=['#aea59a','#776755','#473c33'],felt=['#262528','#393736','#302e30','#17191c']
const belly=spec((c,w,h)=>{
 brushed(c,w,h,['#1c2021','#393a37','#2e3030','#282828','#191a1c'])
 for(let i=0;i<2;i++){c.save();flip(c,w,i)
 for(let j of [1.2,4.6,9.62]){rect(c,j,4,1.4,h-10,'#17191b');rect(c,j+.2,4,1.08,h-10,'#575550');rect(c,j+.41,4,.85,h-10,'#3c3d3e')}
 for(let y of [3,11,21,29,48,62,74,82]){rect(c,0,y,w/2,1.68,steel);for(let x of [2.6,7,10.25])rivet(c,x,y+.75)}
 for(let y of [14,33,51,68]){rect(c,2.1,y,7,8,'#151919');rect(c,2.4,y+.25,6.4,7.41,'#393838');for(let k=0;k<4;k++)rect(c,2.86+k*1.46,y+.8,.8,5.8,steel)}
 for(let j of [.23,.61])line(c,[[6.3+j,3],[6.3+j,18],[8+j,22],[8+j,58],[6+j,66],[6+j,76]],'#978675',.145)
 c.restore()}
 for(let i=0;i<3600;i++)rect(c,w*rand(),h*rand(),rand()*.28,rand()*.58,rand()>.55?'#c9ac8222':'#13121630')
},8)
bone('underbody')
box('floor_pan',[-13.35,3.64,-44],[13.35,6.31,44],trim,{down:belly,up:felt})
for(const z of [F,R])box('axle_beam',[-14.6,3.30,z-1.22],[14.6,5.41,z+1.22],steel,{down:spec((c,w,h)=>{rect(c,0,0,w,h,steel);for(let i of [2,5,w-2,w-5])rivet(c,i,h/2,.44)})})
box('sump',[-6.6,2.95,-36.65],[6.62,4.21,-25.22],steel,{down:spec((c,w,h)=>{rect(c,0,0,w,h,steel);for(let i=1;i<h-1;i+=1.1)rect(c,1.1,i,w-2.2,.84,steel);rivet(c,2.1,2,.45)})})
box('tank',[-8,3.21,15],[11,4.18,24.53],trim,{down:spec((c,w,h)=>{rect(c,0,0,w,h,steel);for(const i of [2,15])rect(c,i,0,1.28,h,'#171c20')})})
box('silencer',[-12.64,2.96,29],[-6.61,4.42,42.3],steel,{down:spec((c,w,h)=>{brushed(c,w,h,pipe);for(const i of [1,4.9,h-1.1])rect(c,0,i,w,.55,steel)})})
for(const [x,z,x2,z2] of [[-1,-31],[-1,-17,-1,8],[-1,8,-9.91,17],[-9.91,17,-9.91,31]].map((a,i)=>i?a:[-1,-31,-1,-17])){
 box('exhaust_pipe',[x-.61,3.04,z],[x+.61,3.83,z+hypot(x2-x,z2-z)],pipe,{},[0,atan2(x2-x,z2-z)/rad,0],[x,3.52,z])
}
bone('body')
for(const [a,b] of [[-45.8,-18.63]]){
box('bulkhead',[-13.35,6.22,a],[13.35,17.38,b],trim)
box('belt_carrier',[-17.28,13.55,a],[17.28,17.33,b],red)
}
for(const [a,b] of [[-45.75,F-7.2],[R+7.2,45.75]])box('lower_body',[-16.87,4.05,a],[16.87,a>0?6.47:13.64,b],skirt)
for(const s of [-1,1])box('sill_inner',[s*14.95-1.9,4.05,F+7.2],[s*14.95+1.9,15.81,R-7.2],trim)
box('carpet',[-15.67,6.24,-18.65],[15.67,6.74,20.65],felt)
box('parcel_shelf',[-16.78,16.54,20.48],[16.78,19.30,30.5],felt,{up:spec((c,w,h)=>{rect(c,0,0,w,h,felt);for(const x of [6,w-6]){circle(c,x,4.8,2.5,trim);for(let j=-1.85;j<2;j+=.31)rect(c,x-1.65,4.8+j,3.3,.1,'#646363')}})})
for(const s of [-1,1]){
 const side=s>0?'east':'west'
 const skin=spec((c,w,h)=>{
 flip(c,w,s)
 const y=v=>17.44-v,z=v=>v+45.9;
 rect(c,0,0,w,h,['#aa3637','#9b252b','#861622','#661320','#701722','#84232d','#731624','#590f1e','#320b14'])
 spot(c,w*.42,1.4,w*.68,1.02,'#ffc6a943');spot(c,w*.73,8,w*.43,2,'#fda48d1d');spot(c,31,5,12,5,'#2b041227');rect(c,0,6.13,w,.65,['#2a090e77','#24041200']);for(let j=0;j<450;j++)rect(c,w*rand(),10+rand()*3.6,rand()*.25,.13,'#d7b79a20');for(const [i,col] of [[.12,'#f47b64'],[.25,'#82141b'],[1.95,'#8e2025'],[2,'#cf4543'],[11.1,'#631523'],[11.22,'#b7363b']])rect(c,0,i,w,.105,col)
 for(const path of [[[-19.5,17.44],[-20.0,13],[-19.75,5.4]],[[2.5,17.44],[2.3,12],[2.5,5.4]],[[23.6,17.44],[23.5,15.8],[21.9,13.7],[19.4,11.5]]]){
 const pts=path.map(([a,b])=>[z(a),y(b)]);line(c,pts.map(([u,v])=>[u+.13,v]),'#da5049',.15);line(c,pts,'#461322',.17)}
 line(c,[[z(-19.75),y(5.4)],[z(18.8),y(5.4)]],'#460f19',.14)
 if(s>0){c.lineJoin='round';let p=[[32.13,1],[35.81,1],[35.81,4],[32.13,4],[32.13,1]].map(([x,y])=>[z(x),y]);line(c,p.map(([u,v])=>[u,v+.102]),'#cd605480',.116);line(c,p,'#460f19',.152);rect(c,z(32.2),1.08,3.53,2.85,['#a83436','#98272f','#85202a']);rect(c,z(35.45),2.24,.22,.55,'#51121d')}
 for(const a of [F,R]){
 for(const [r,col] of [[7.6,'#711923'],[7.46,'#d95950'],[7.25,'#932630'],[7.08,'#321824']]){
 circle(c,z(a),y(T),r,col);rect(c,z(a)-r,y(T),2*r,3,col)}
 c.save();c.globalCompositeOperation='destination-out';circle(c,z(a),y(T),6.86,'#000');rect(c,z(a)-6.86,y(T),13.72,4,'#000');c.restore()
 }
 },10)

 // exposed pressings change slope at each height; map continuous door lines over them
 const facets=[[4.05,16.98],[5.55,17.41],[8.83,17.68],[11.54,17.79],[15.04,17.78],[16.82,17.61],[17.44,17.4]]
 for(let j=1;j<facets.length;j++){
 let [y,x]=facets[j-1],[yy,xx]=facets[j],l=hypot(yy-y,xx-x)
 let panel=spec((c,w,h)=>{c.scale(1,h/(yy-y));c.translate(0,yy-17.44);skin.fn(c,w,13.39)},11)
 box('fender_skin',[s*x-.009,y,-45.9],[s*x+.009,y+l+.012,45.9],null,{[side]:panel},[0,0,s*atan2(x-xx,yy-y)/rad],[s*x,y,0])
 }
 for(const a of [F,R]){
 for(let k=-6;k<=6;k++){
 const da=PI/13,p=[s*17.58,T,a],r=7.11,hw=r*tan(da*.5)+.044
 box('arch_lip',[s*17.55-.338,T+6.87,a-hw],[s*17.55+.338,T+7.31,a+hw],skirt,{up:'#b43438',down:'#39141a',[side]:['#c8514c','#821620','#590c18']},[k*180/13,0,0],p)
 }
 box('splash_guard',[s*15.77-1.76,1.92,a+6.93],[s*15.77+1.76,5.17,a+7.27],black,{},[-7,0,0])
 }
 for(const a of [F,R]){
 for(let i=-5;i<=5;i++){
 const arc=PI/11,hw=6.9*tan(arc/2)
 box('wheelhouse',[min(s*13.28,s*17.77),T+6.86,a-hw],[max(s*13.28,s*17.77),T+6.93,a+hw],null,{down:'#201b22'},[i*180/11,0,0],[0,T,a])
 }
 for(const e of [-1,1])box('arch_return',[min(s*13.28,s*17.77),4.05,a+6.87*e-.03],[max(s*13.28,s*17.77),6.2,a+6.87*e+.03],trim)
 }
 const edge=(name,a,b,lo,hi,x,d,p,faces={})=>box(name,[s*x-d/2,lo,a],[s*x+d/2,hi,b],p,faces)
 for(const [a,b] of [[-44.9,F-5.4],[F+5.4,R-5.4],[R+5.4,44.8]])edge('rub_strip',a,b,10.47,11.40,17.82,.152,black,{[side]:spec((c,w,h)=>{rect(c,0,0,w,h,black);rect(c,0,.1,w,.10,chrome)},10)})
 edge('rocker',F+7.25,R-7.25,3.91,4.78,17.21,.66,black)
 for(const a of [-2.1,18.45]){
 edge('door_handle',a,a+3.53,14.69,15.54,17.855,.26,black)
 edge('recess',a-.13,a+3.64,14.36,15.42,17.736,.18,'#4b111d');edge('lift',a+.2,a+3.32,15.16,15.36,18.02,.13,silver)
 }
 edge('wing_repeater',-23.1,-21.8,14.41,15.03,17.75,.26,['#ffde89','#e98119','#ab3712'])
}
bone('bonnet')
const hood=spec((c,w,h)=>{
 rect(c,0,0,w,h,['#7b1622','#a7272f','#ad3036','#a42c33','#6b1421']);spot(c,w*.2,h*.39,w*.44,h*.71,'#ffdacf39');spot(c,w*.9,h*.51,w*.39,h*.87,'#ffceb125')
 for(let s of [0,1]){c.save();flip(c,w,s)
 line(c,[[1.3,0],[1.8,h]],'#651323',.11);line(c,[[1.52,0],[1.99,h]],'#ed7261',.12)
 poly(c,[[3.45,0],[4.3,h],[5.05,h],[3.8,0]],'#b5242b')
 line(c,[[3.45,0],[4.3,h]],'#e35a4f',.16);c.restore()}
 rect(c,1.84,h-1.64,w-3.68,1.64,trim)
 for(let i=3;i<w-3;i+=.38)rect(c,i,h-1.45,.16,1.12,'#515057')
},10)
run('hood',-16.21,16.21,17.9,-46.22,19.30,-18.6,2.35,paint,{up:hood})


// The hood, door tops and deck share one cross section. The long edge of each
// outboard bevel follows the pitch of the adjacent panel without horizontal steps.
for(const s of [-1,1]){
 const side=s<0?'west':'east'
 const xz=(a,b)=>[min(s*a,s*b),max(s*a,s*b)]
 const dx=1.215,drop=.415,len=hypot(dx,drop),roll=-s*atan2(drop,dx)
 const wingFinish=(kind,bevel)=>spec((c,w,h)=>{
   if(bevel){
     if(s<0){c.translate(w,0);c.scale(-1,1)}
     rect(c,0,0,w,h,kind==='front'?['#821923','#a72830','#b4363a','#a53136','#932a30']:['#942931','#97252e','#ac3335','#901f2b'])
     const reflection=c.createLinearGradient(0,0,w,0)
     ;[[0,'#ffdbb90b'],[.31,'#ffd1b333'],[.8,'#fac6a52a'],[1,'#8d152327']].forEach(([v,k])=>reflection.addColorStop(v,k))
     rect(c,0,0,w,h,reflection)
   }else{
     flip(c,w,s);rect(c,0,0,w,h,['#ad393b','#97272d','#91242b','#982d31','#82222c'])
     spot(c,w*.65,.48,w*.53,1.13,'#f0a28326')
   }
 },14)
 const wing=(kind,zA,zB,heightA,heightB)=>{
   const pitch=-atan2(heightB-heightA,zB-zA),d=hypot(heightB-heightA,zB-zA)
   const x0=16.199*s,ax=x0+s*len,at=[x0,heightA,zA]
   const r=[atan2(sin(pitch)*cos(roll),cos(pitch))/rad,Math.asin(-sin(pitch)*sin(roll))/rad,atan2(cos(pitch)*sin(roll),cos(roll))/rad]
   // limited thickness keeps the inner edge tucked under the central panel
   box('wing_'+kind,[min(ax,x0),heightA-.485,zA],[max(ax,x0),heightA,zA+d],paint,{up:wingFinish(kind,true)},r,at)
   const y=heightA-drop*cos(pitch),z=zA-drop*sin(pitch)
   const [lo,hi]=xz(16.158,17.408)
   box('wing_wall_'+kind,[lo,y-2.038,z],[hi,y-.014,z+d],paint,{[side]:wingFinish(kind,false)},[pitch/rad,0,0],[0,y,z])
 }
 wing('front',-46.22,-18.604,17.9,19.30)
 wing('rear',30.453,46.06,19.30,18.82)
 // Keep the centre doors independently hinged, sharing the same shoulder contour.
 const [lo,hi]=xz(16.108,17.406)
 const doorBand=spec((c,w,h)=>{
   flip(c,w,s);rect(c,0,0,w,h,['#ab383a','#97282e','#93242b','#9a2b30'])
   for(const x of [21.135,42.149]){rect(c,x,0,.108,h,'#42131a');rect(c,x+.11,0,.073,h,'#c84e48')}
   spot(c,w*.45,.39,w*.53,.63,'#ffc5a922')
 },13)
 box('upper_door',[lo,17.342,-18.6],[hi,18.87,30.45],paint,{[side]:doorBand})
 const [bx,ex]=xz(16.199,16.199+len)
 box('door_bevel',[bx,18.82,-18.6],[ex,19.30,30.45],paint,{up:spec((c,w,h)=>{
    if(s<0){c.translate(w,0);c.scale(-1,1)}
    let g=c.createLinearGradient(0,0,w,0)
    ;['#84252d','#c14a46','#bd4541','#a33538'].forEach((v,i)=>g.addColorStop(i/3,v))
    rect(c,0,0,w,h,g)
    for(let y of [21.135,42.149])rect(c,0,y,w,.106,'#4a1a20')
 },14)},[0,0,roll/rad],[16.199*s,19.3,0])
 let [l,r]=xz(15.1,16.58)
 box('door_cap',[l,18.79,-18.78],[r,19.135,22.4],black)
}
bone('cabin')
const vinyl=['#58514a','#3d3936','#282624','#16181a'],velour=['#938575','#756959','#574c43','#3c3732']
function cloth(channels=1){return spec((c,w,h)=>{
 rect(c,0,0,w,h,velour)
 for(let i=0;i<channels;i++){
 let d=w/channels,x=i*d+.15
 for(const j of [.12,.83])rect(c,x+j*d,0,d*.034,h,['#3f3933','#917e67','#55483d'])
 rect(c,x+d*.17,.29,d*.625,h-.61,['#584d42','#ad9984','#716352','#4a4036'])
 for(let k=0;k<h-.9;k+=.53){rect(c,x+d*.17,.46+k,d*.625,.109,'#2a211c88');rect(c,x+d*.17,.57+k,d*.625,.082,'#e4c89e72')}
 for(let k=0;k<d*.625;k+=.52)rect(c,x+d*.17+k,.3,.1,h-.61,'#2b252242')
 }
},12)}
for(let s of [-1,1]){
 const inside=s<0?'east':'west',outer=s<0?'west':'east'
 box('door_card',[s*16.28-.86,6.13,-18.7],[s*16.28+.86,18.97,20.64],vinyl,{[inside]:spec((c,w,h)=>{
 flip(c,w,-s);rect(c,0,0,w,h,vinyl)
 for(let [a,b] of [[.4,20.65],[21.23,w-.2]]){
 rect(c,a,1.73,b-a,7.7,'#191918');rect(c,a+.3,1.98,b-a-.6,7.18,velour)
 for(let j=2.2;j<8.8;j+=.35)rect(c,a+.36,j,b-a-.7,.12,'#241b193a')
 rect(c,a+3,2.78,3.65,.96,trim);rect(c,a+3.22,3,2.89,.3,silver)
 rect(c,a+1,9.76,b-a-2,1.43,black);circle(c,a+3.96,6.1,.55,trim);line(c,[[a+3.94,6.12],[a+2.16,7.08]],trim,.44);circle(c,a+2.16,7.08,.42,'#77716c')
 }
 },9)})
 for(let a of [-12,8])box('arm_rest',[s*14.93-.64,12.65,a],[s*14.93+.64,13.67,a+8.05],vinyl)
 const x=s*8.23
 bone(s<0?'driver_seat':'passenger_seat',[x,8,1],'cabin')
 box('floor_mat',[x-5.46,6.74,-16.72],[x+5.46,6.89,-6.05],trim,{up:spec((c,w,h)=>{rect(c,0,0,w,h,'#242427');rect(c,.26,.26,w-.52,h-.52,'#383633');for(let a=.65;a<h-.6;a+=.45)rect(c,.67,a,w-1.34,.17,'#252525')})})
 box('seat_base',[x-5.39,6.57,-8.4],[x+5.39,9.72,1.31],black)
 box('squab',[x-5.89,9.56,-9.57],[x+5.89,11.86,1.61],velour,{up:cloth()},[4,0,0])
 box('seat_back',[x-5.7,10.4,-.61],[x+5.7,21.98,1.68],velour,{north:cloth(),south:spec((c,w,h)=>{rect(c,0,0,w,h,velour);rect(c,1,h*.5,w-2,h*.39,vinyl);rect(c,1.03,h*.55,w-2.06,h*.33,velour)})},[11,0,0],[x,10.4,0])
 for(const a of [-1,1]){
 box('bolster',[x+a*5.06-.85,11,-9.19],[x+a*5.06+.85,12.57,-.62],velour,{},[4,0,0])
 box('headrest_post',[x+a*1.84-.15,21.36,2.35],[x+a*1.84+.15,23.14,2.69],silver)
 }
 box('headrest',[x-3.42,22.8,1.16],[x+3.42,25.64,4.02],velour,{north:cloth()},[9,0,0])
 box('headrest_top',[x-3.14,25.52,1.61],[x+3.14,25.98,4.01],velour,{},[9,0,0])
 box('seatbelt_buckle',[x-s*6.28-.37,9.71,-1.48],[x-s*6.28+.37,12.56,-.4],trim,{up:'#b33729'})
 group='cabin'
 box('B_pillar',[s*16.29-.35,19.1,2.09],[s*16.29+.35,29.02,3.18],vinyl,{},[0,0,s*16.98],[s*16.29,19.1,2.6])
 box('shoulder_belt',[s*14.35-.13,11.63,2.12],[s*14.35+.13,25.74,3.05],trim)
}
box('rear_cushion',[-14.33,7.1,10.73],[14.33,12.46,20.64],velour,{up:cloth(3)})
box('rear_backrest',[-14.3,11,18.6],[14.3,21.36,20.85],velour,{north:cloth(3)},[13,0,0],[0,11,19])
box('headliner',[-13.38,28.42,-4.22],[13.38,28.86,16.69],velour)
for(let s of [-1,1])box('sunvisor',[8*s-4.88,27.98,-4.57],[8*s+4.88,28.42,-1.57],velour,{},[-6,0,0])
box('mirror_mount',[-.32,26.21,-5],[.32,28.51,-4.12],black)
box('inside_mirror',[-2.63,25.41,-5.24],[2.63,26.86,-4.46],black,{south:spec((c,w,h)=>{rect(c,0,0,w,h,trim);rect(c,.16,.16,w-.32,h-.32,['#a4aaac','#707576','#414446'])})},[0,-12,0])
bone('dashboard',[0,17,-13],'cabin')
function vents(c,x,y,w,h){rect(c,x,y,w,h,coal);for(let i=.12;i<h;i+=.22)rect(c,x,y+i,w,.069,'#6d6a63');rect(c,x+w*.5,y,.14,h,'#85827b')}
box('dash_pad',[-15.77,13.07,-18.76],[15.77,19.25,-11.85],vinyl,{south:spec((c,w,h)=>{
 rect(c,0,0,w,h,vinyl);rect(c,0,2.89,w,.18,'#827668');rect(c,19.21,3.32,10.28,2.49,trim);rect(c,19.34,3.47,10,2.21,vinyl);rect(c,23.42,3.74,2.25,.59,trim)
 for(let a of [.55,12.92,15.84,27.86])vents(c,a,.81,2.6,1.61)
 rect(c,13,3,5.42,2.77,coal);for(let a=0;a<3;a++){rect(c,13.43,3.36+a*.71,4.5,.21,silver);rect(c,14+a,3.15+a*.71,.56,.63,black)}
},14),up:spec((c,w,h)=>{rect(c,0,0,w,h,vinyl);for(let a of [2,17.2])vents(c,a,1.6,12.2,1.19)})})
box('instrument_binnacle',[-12.73,16.17,-15.45],[-3.69,20.41,-11.32],black,{south:spec((c,w,h)=>{
 const ink='#edeee1',shadow='#06080b',xmid=4.52
 rect(c,0,0,w,h,['#0b0b0c','#232422','#131516'])
 for(const [x,rpm] of [[1.89,false],[7.15,true]]){
  circle(c,x,2.16,1.806,'#08090a')
  circle(c,x,2.16,1.758,grad(c,h,['#868980','#393c3c','#111417','#59594e']))
  circle(c,x,2.16,1.673,'#101317')
  spot(c,x,2.35,1.56,1.64,'#4e504b66')
  for(let j=0;j<=48;j++){
    let a=(141+j*5.6)*rad,r=j%8==0?1.296:j%4==0?1.355:j%2==0?1.399:1.49
    const col=rpm&&j>=41?'#e6442b':ink
    line(c,[[x+r*cos(a),2.16+r*sin(a)],[x+1.573*cos(a),2.16+1.573*sin(a)]],col,j%8==0?.049:.031)
    if(j%8==0)label(c,x+cos(a)*1.031,2.16+sin(a)*1.031+(j==0?.24:0),String(rpm?j/8:j*3.75),.286,col)
  }
  circle(c,x,2.16,.266,shadow)
  label(c,x,1.692,rpm?'×1000':'km/h',.196,'#c7c9bf')
  if(!rpm){
    rect(c,x-.545,2.51,1.09,.277,'#545550')
    for(let i=0;i<6;i++){rect(c,x-.527+.179*i,2.536,.16,.23,i==5?'#f1ede4':'#0c1012');label(c,x-.451+.179*i,2.652,'0',.204,i==5?shadow:ink)}
  } else label(c,x,2.68,'r/min',.186,'#c8c9ba')
 }
 // Fuel scale centred above a pump symbol. +50 degrees is F in the local XY plane.
 let path=[]
 for(let a=50;a<=130;a+=2)path.push([xmid+.94*cos(rad*a),1.49-.94*sin(rad*a)])
 line(c,path,ink,.037)
 for(let j=0;j<9;j++){
   let a=(50+10*j)*rad,r=j%2?.83:.745
   line(c,[[xmid+r*cos(a),1.49-r*sin(a)],[xmid+.967*cos(a),1.49-.967*sin(a)]],j>=7?'#f26239':ink,j%2?.038:.058)
 }
 label(c,3.744,.52,'E',.304,'#ff7e52');label(c,5.296,.52,'F',.304,ink)
 label(c,4.52,.303,'½',.211,ink)
 rect(c,4.355,1.915,.285,.411,ink);rect(c,4.4,1.958,.192,.159,shadow);rect(c,4.298,2.306,.405,.065,ink)
 line(c,[[4.625,2.15],[4.694,2.15],[4.694,2.268],[4.78,2.268],[4.78,2.026],[4.708,1.95]],ink,.044)
 for(let j=0;j<4;j++){
   let x=4.017+j%2*.559,y=2.688+Math.floor(j/2)*.452
   rect(c,x-.026,y-.025,.472,.363,shadow)
   rect(c,x,y,.418,.304,['#75251c','#1d593c','#1b3d5c','#96511f'][j])
   rect(c,x+.04,y+.052,.338,.035,'#ffffff35')
 }
 for(let x of [.254,w-.254])for(let y of [.25,h-.25])rivet(c,x,y,.075)
},55)})
box('centre_stack',[-3,7.3,-16.03],[3,13.62,-11.48],vinyl,{south:spec((c,w,h)=>{
 rect(c,0,0,w,h,black);rect(c,.26,.65,w-.52,2.07,coal);rect(c,1.28,1.03,3.32,.51,'#a39e72')
 for(let i of [.78,w-.78]){circle(c,i,1.73,.49,'#747576');circle(c,i,1.73,.41,trim)}
 for(let j=0;j<6;j++)rect(c,1.34+j*.57,1.94,.45,.32,steel)
 rect(c,.55,3.25,w-1.1,.89,vinyl);rect(c,.51,4.54,w-1,1,coal)
},20)})
box('tunnel',[-1.94,6.44,-12.25],[1.94,9.37,8.12],vinyl)
box('shift_boot',[-1.46,9.32,-7.33],[1.46,10.37,-4.59],black)
box('gearshift',[-.24,10,-6.24],[.24,13.83,-5.76],silver,{},[-8,0,0])
box('knob',[-.66,13.39,-6.87],[.66,14.54,-5.49],black,{up:spec((c,w,h)=>{rect(c,0,0,w,h,trim);label(c,.64,.38,'1 3 5',.32,chrome);label(c,.64,.95,'2 4 R',.32,chrome)},28)})
box('handbrake',[-1.22,9.25,-2.64],[-.48,10.18,3.84],black,{},[10,0,0])
for(let i=0;i<3;i++)box('pedal',[-11.87+i*2.53,7.52,-15.21],[-10.28+i*2.53,9.57,-14.73],black,{},[-16,0,0])
box('steering_column',[-8.94,15.48,-12.76],[-7.46,16.78,-8.45],black,{},[-27,0,0])
bone('column_angle',[-8.2,17.24,-8.51],'dashboard')
groups.at(-1).rotation=[-24,0,0]
bone('steering_wheel',[-8.2,17.24,-8.51],'column_angle')
const hub=[-8.2,17.24,-8.51]
function steerBox(name,x,y,z,w,h,d,col,ang=0,faces={}){
 const pitch=0
 let p=[hub[0]+x,hub[1]+y*cos(pitch)-z*sin(pitch),hub[2]+z*cos(pitch)+y*sin(pitch)]
 box(name,p.map((v,i)=>v-[w,h,d][i]/2),p.map((v,i)=>v+[w,h,d][i]/2),col,faces,[atan2(sin(pitch)*cos(ang*rad),cos(pitch))/rad,Math.asin(-sin(pitch)*sin(ang*rad))/rad,atan2(cos(pitch)*sin(ang*rad),cos(ang*rad))/rad],p)
}
for(let i=0;i<20;i++){let a=i*18*rad;steerBox('rim',-sin(a)*3.71,cos(a)*3.71,0,1.29,.58,.61,black,i*18)}
steerBox('spokes',0,0,0,7.11,.92,.57,black)
steerBox('horn',0,0,.28,3.84,1.63,.73,vinyl,0,{south:spec((c,w,h)=>{rect(c,0,0,w,h,black);emblem(c,w/2,h/2,.54)},25)})
bone('glasshouse')
const y0=19.3,y1=28.96,x0=16.69,x1=13.74,z0=-18.6,z1=-4.48,z2=16.88,z3=30.45,sl=hypot(y1-y0,x0-x1)

function glaze(c,w,h,path,side=false,rear=false){
 c.save();c.beginPath();for(let [x,y] of path)c.lineTo(x,y);c.closePath();c.clip()
 c.clearRect(0,0,w,h)
 rect(c,0,0,w,h,side?['#203840a2','#61808d55','#7e9ea635','#38565b50']:['#273f4d98','#678b9846','#88b1bf35','#49565946'])
 poly(c,[[0,h*.64],[w,h*.17],[w,h*.54],[0,h*.84]],'#d8f3ff10')
 for(let a of [.27,.36,.89]){let k=a==.27?.079:.016;poly(c,[[a*w,0],[(a+k)*w,0],[(a+k-.17)*w,h],[(a-.17)*w,h]],'#daeefa12')}
 if(rear)for(let y=3;y<h-1;y+=1.2)rect(c,0,y,w,.062,'#a3876375')
 c.restore();line(c,[...path,path[0]],trim,.32)
}
for(const s of [-1,1]){
 const side=s>0?'east':'west'
 const pane=spec((c,w,h)=>{
 flip(c,w,s);let a=z1-z0,b=z2-z0
 const shell=[[-.18,h],[a-.08,-.08],[b+.13,-.08],[w+.18,h]]
 poly(c,shell,grad(c,h,['#ac373e','#791720','#8f2128']))
 c.save();c.clip()
 const border=[[1.38,h-.26],[a+.18,.17],[b-1.55,.17],[w-6.42,h-.26]]
 poly(c,border,trim)
 glaze(c,w,h,[[2.9,h-.95],[a+.72,1.01],[20.61,.99],[20.51,h-.97]],true)
 glaze(c,w,h,[[21.97,h-.97],[22.05,1.0],[b-2.17,1.0],[w-8.13,h-.97]],true)
 line(c,[[29.95,.95],[31.55,h-.92]],trim,.45)
 line(c,[[4.55,h-.94],[7.75,h-4.83]],trim,.30)
 poly(c,[[1.8,h-.48],[5.21,h-3.1],[5.9,h-.51]],'#161a24')
 line(c,[border[0],border[1],border[2],border[3]],'#d6d6cc',.19)
 line(c,[[.92,h-.35],[w-6.0,h-.35]],silver[0],.19)
 line(c,[[21.21,.07],[21.08,h]],'#090e14',.14)
 line(c,[[b-.9,.15],[w-6.02,h]],'#4b1220',.14)
 for(let i=0;i<4;i++)line(c,[[w-7.62+i*.43,h-4.1],[w-4.73+i*.43,h-1.14]],'#351d25',.18)
 c.restore()},14)
 const angle=s*atan2(x0-x1,y1-y0)/rad
 box('window_surround',[s*x0-.01,y0,z0],[s*x0+.01,y0+sl,z3],null,{[side]:pane},[0,0,angle],[s*x0,y0,0])
 box('rain_gutter',[s*13.83-.12,28.8,z1-.1],[s*13.83+.12,29.22,z2+.12],black,{[side]:silver})
 box('window_sill',[s*16.76-.14,19.12,z0],[s*16.76+.14,19.52,z3-5.97],black,{up:chrome})

 const mx=s*18.76, mz=-11.39, yaw=s<0?20:-31
 box('mirror_foot',[min(s*16.42,s*17.21),19.26,-12.86],[max(s*16.42,s*17.21),20.32,-10.91],black)
 box('mirror_stem',[min(s*16.45,s*18.5),19.66,mz-.47],[max(s*16.45,s*18.5),20.26,mz+.18],trim,{},[0,s*12,0])
 for(const [name,dx,dy,dz,dz2,p] of [['mirror_cap',1.53,1,-.8,-.45,black],['mirror_shell',1.89,1.23,-.47,.53,black],['mirror',1.73,1.06,.52,.61,trim]]){
 box(name,[mx-dx,21.26-dy,mz+dz],[mx+dx,21.26+dy,mz+dz2],p,name=='mirror'?{south:spec((c,w,h)=>{rect(c,0,0,w,h,trim);rect(c,.09,.09,w-.18,h-.18,['#91afbb','#cad8d9','#62737a','#697474']);poly(c,[[.11,h-.11],[w*.44,h*.57],[w-.1,h*.47],[w-.1,h-.1]],'#20273363')},20)}:{},[0,yaw,0],[mx,21.26,mz])
 }
}
for(const rear of [false,true]){
 const wind=spec((c,w,h)=>{
 if(!rear){c.translate(0,h);c.scale(1,-1)}
 const d=x0-x1
 poly(c,[[-.13,h],[d-.14,0],[w-d+.14,0],[w+.13,h]],grad(c,h,paint))
 poly(c,[[.63,h],[d+.32,.21],[w-d-.32,.21],[w-.63,h]],trim)
 glaze(c,w,h,[[1.52,h-1.05],[d+1.02,1],[w-d-1.02,1],[w-1.52,h-1.05]],false,rear)
 if(!rear){
 }
 },12)
 run(rear?'rear_glass':'windshield',-x0,x0,rear?y1:y0,rear?z2:z0,rear?y0:y1,rear?z3:z1,.02,null,{up:wind})
}

box('roof',[-9.6,28.64,z1-.21],[9.6,H,z2+.23],paint,{up:spec((c,w,h)=>{rect(c,0,0,w,h,['#8c1b28','#b53539','#ab2930','#84202d']);spot(c,w*.21,h*.36,w*.71,h*.88,'#ffd9be2c')})})
for(let s of [-1,1]){
 for(let [x,y,xx,yy] of [[9.58,H,12.69,29.37],[12.68,29.37,13.87,28.98]]){
 const b=s*x,a=b+s*hypot(xx-x,yy-y)
 box('crown',[min(a,b),y-.58,z1-.21],[max(a,b),y,z2+.23],paint,{up:x<10?'#ae373b':'#bf4f4b'},[0,0,s*atan2(yy-y,xx-x)/rad],[b,y,0])
 }
}
for(let x of [-7.73,6.19]){
 box('wiper_arm',[x-4.96,19.67,-18.42],[x+1.58,19.82,-18.16],trim,{},[4,-8,4])
 box('wiper_blade',[x-5.31,19.99,-17.82],[x+5.31,20.17,-17.54],black,{},[0,0,0])
}
bone('front')

box('grille',[-10.01,12,-46.36],[10.01,16.99,-45.78],coal,{north:spec((c,w,h)=>{rect(c,0,0,w,h,coal);for(let j=.12;j<w;j+=.53)rect(c,j,0,.09,h,'#443f39')})})
for(let i=0;i<7;i++)box('grille_slat',[-9.9,12.35+.69*i,-46.55],[9.9,12.66+.69*i,-46.30],black,{north:i==0||i==6?silver:['#656066','#26292e','#171720']})
box('front_roundel',[-1.79,12.69,-46.88],[1.79,16.27,-46.59],null,{north:spec((c,w,h)=>emblem(c,w/2,h/2,w*.495),32)})
box('apron',[-17.73,5.28,-46.08],[17.73,12.08,-45.49],skirt,{north:spec((c,w,h)=>{rect(c,0,0,w,h,skirt);for(let i of [4.66,5.31,5.96])rect(c,7.53,i,w-15.06,.4,coal)})})
bone('rear')
box('rear_panel',[-17.76,5.3,45.6],[17.76,17.052,46.18],skirt)
box('plate_recess',[-6.24,11.52,46.15],[6.24,17.02,46.37],black,{south:'#16181b'})

box('exhaust',[-12.45,3.42,41],[-10.92,4.87,46.51],silver,{south:spec((c,w,h)=>{rect(c,0,0,w,h,silver);circle(c,w/2,h/2,.60,coal)},18)})

for(const e of [-1,1]){
 bone(e<0?'front_bumper':'rear_bumper')
 const face=e<0?'north':'south',y=e<0?8:8.13
 function bumper(c,w,h){rect(c,0,0,w,h,['#494951','#272931','#1d2028','#11131a']);rect(c,0,.43,w,.27,silver);rect(c,0,h-.53,w,.14,'#080f15')}
 const z=e*(L/2-(e<0?2.11:1.9))
 box('bumper',[-16.18,y,z-1.9],[16.18,y+3.61,z+1.9],black,{[face]:spec(bumper,10)})
 for(const s of [-1,1]){
 const side=s>0?'east':'west'

 const zt=z+e*1.9
 box('bumper_end',[s*16.84-1.056,y,e<0?zt+1.74:41.97],[s*16.84+1.056,y+3.61,e<0?-41.97:zt-1.74],black,{[side]:spec(bumper,10)})
 box('bumper_chamfer',[s*16.99-1.245,y,z+e*1.016-(e>0?1.86:.001)],[s*16.99+1.245,y+3.61,z+e*1.016+(e<0?1.86:.001)],black,{[face]:spec(bumper,10)},[0,e*s*45,0],[s*16.99,y,z+e*1.016])
 }
 let p=e<0?y+1.55:14.11,u=e<0?-L/2+.14:46.55
 box('display_plate',[-5.09,p-1.58,u-.14],[5.09,p+1.58,u+.14],trim,{[face]:spec((c,w,h)=>{
 rect(c,0,0,w,h,'#d7dbd5');rect(c,.11,.12,w-.22,h-.24,['#184ca4','#112e78'])
 for(let j of [1.01,w-1.01])for(let k of [.36,h-.36])rivet(c,j,k,.125)
 },25)})
}
for(const [a,axle] of [[F,'front'],[R,'rear']])for(const s of [-1,1]){
 const side=s>0?'east':'west',wheel=axle+'_'+(s>0?'r':'l'),pivot=[s*B,T,a]
 if(a==F)bone('steer_'+wheel,pivot)
 bone('wheel_'+wheel,pivot,a==F?'steer_'+wheel:'root')
 let n=24,d=T*tan(PI/n)
 for(let i=0;i<n;i++){
 box('tread',[s*B-1.89,2*T-.09,a-d],[s*B+1.89,2*T,a+d],null,{up:spec((c,w,h)=>{
 rect(c,0,0,w,h,'#282831')
 for(let j=.35;j<w-.25;j+=.78){rect(c,j,0,.18,h,'#14141b');line(c,[[j-.23,0],[j+.12,.55],[j-.23,1.25]],'#171820',.11)}
 },6)},[i*360/n,0,0],pivot)
 }

 const edgeX=s*17.718
 box('wheel_center',[edgeX-.04,T-2.12,a-2.12],[edgeX+.04,T+2.12,a+2.12],null,{[side]:spec((c,w,h)=>{c.translate(2.12,2.12);circle(c,0,0,2.09,'#393a3d');circle(c,0,0,1.98,'#a1a19f');spot(c,0,-1.2,2,.84,'#fffbe085');for(let k=0;k<4;k++){c.rotate(PI/2);rivet(c,0,1.6,.35)}circle(c,0,0,1.23,trim);emblem(c,0,0,.87)},24)})
 for(const outer of [true,false]){
 const x=s*(B+(outer?1.89:-1.89)),dir=outer?side:s>0?'west':'east'
 box('sidewall',[x-.006,0,a-T],[x+.006,2*T,a+T],null,{[dir]:spec((c,w,h)=>{
 c.translate(T,T);c.beginPath();for(let i=0;i<n;i++){let ang=(i+.5)*2*PI/n;c.lineTo(T*cos(ang)/cos(PI/n),T*sin(ang)/cos(PI/n))}c.closePath();c.fillStyle='#17181e';c.fill()
 for(const [r,col] of [[6.0,'#2a2a32'],[5.81,'#202027'],[5.59,'#32323b'],[5.48,'#1a1b22'],[5.36,'#212229'],[4.46,'#15151d'],[4.32,'#2e2c36'],[4.16,'#11131b']])circle(c,0,0,r,col)
 if(!outer)return
 for(let i=0;i<44;i++){c.rotate(PI/22);rect(c,-.034,5.81,.08,.23,'#161921')}
 for(const [r,col] of [[3.93,'#d1d5d6'],[3.75,'#525661'],[3.59,'#a9a8a4'],[3.33,'#737884'],[3.17,'#bbbdbd'],[2.44,'#888b91'],[2.3,'#474955'],[2.10,'#b4b7ba']])circle(c,0,0,r,col)
 for(let i=0;i<12;i++){c.rotate(PI/6);c.save();c.translate(0,-2.86);c.scale(1.45,1);circle(c,0,0,.343,'#ecede7');circle(c,0,-.042,.29,'#1a1c24');c.restore()}
 for(let i=0;i<4;i++){c.rotate(PI/2);circle(c,0,1.62,.353,'#3a3e47');circle(c,0,1.62,.194,'#dcdcdb')}
 circle(c,0,0,1.21,'#1c212e');emblem(c,0,0,.79)
 spot(c,-1.13,-3.3,5.46,1.85,'#fffadb4d');spot(c,1.12,3.36,4.5,2.1,'#100b0a80');for(let u of ['165 / 80 R13','RADIAL']){c.save();c.rotate(-u.length*.052);for(const a of u){label(c,0,-4.97,a,.51,'#545253');c.rotate(.104)}c.restore();c.rotate(PI)}
 },outer?19:6)})
 }
}
bone('glazing')
for(const part of cubes)if(['window_surround','rear_glass','windshield'].includes(part.name))part.group='glazing'
cubes.sort((a,b)=>groups.findIndex(g=>g.name==a.group)-groups.findIndex(g=>g.name==b.group))

// Local lamp coordinates use distance out from the centreline and distance towards the bumper.
// All optics use solid per-face colour samples, never artwork or gradients.
const glassParts=[]
const optic={
 white:['#54565a','#9e9d91','#e9e7d7','#fff5ce','#e3f4f954','#eef7fb80','#a6b4b8'],
 amber:['#692006','#cc5208','#ee8c1a','#ffd070','#ff8604a4','#ffc056ac','#b44809'],
 red:['#560617','#ad091a','#e32428','#ff574a','#bd071694','#f5474ba8','#750417'],
 deep:['#360811','#81111a','#be1822','#fa3832','#9b00169c','#ee233e92','#650613']
}
for(const e of [-1,1])for(const s of [-1,1]){
 const front=e<0,face=front?'north':'south',side=s<0?'west':'east'
 const id=(front?'headlamp_':'taillamp_')+(s<0?'L':'R')
 bone(id,[s*(front?13.9:12),14.5,e*46.2],front?'front':'rear')
 const solid=(name,l,r,b,t,z0,z1,p,rot=[0,0,0],faces={})=>{
   const part=box(name,[min(l*s,r*s),b,min(z0*e,z1*e)],[max(l*s,r*s),t,max(z0*e,z1*e)],p,faces,rot)
   if(name.startsWith('glass_'))glassParts.push(part)
   return part
 }
 function surround(key,l,r,b,t,d,z0,z1,p,light,dark){
   solid(key+'_top',l,r,t-d,t,z0,z1,p,[0,0,0],{up:light,[face]:light})
   solid(key+'_bottom',l,r,b,b+d,z0,z1,p,[0,0,0],{down:dark,[face]:dark})
   for(let x of [l,r-d])solid(key+'_end',x,x+d,b+d,t-d,z0,z1,p)
 }
 function cell(label,l,r,b,t,base,tip,col,ribs=4){
   const [shadow,mid,bright,bulb,tint,flute,edge]=optic[col]
   const w=r-l,h=t-b,cx=(l+r)/2,cy=(b+t)/2
   const scale=min(h,w),d=tip-base
   // back plate, stepped socket and four angled facets
   solid(label+'_back',l,r,b,t,base,base+.095,shadow)
   solid(label+'_bowl',l+w*.053,r-w*.053,b+.065*h,t-.065*h,base+.09,base+.165,mid)
   const a=min(.22*h,.39),m=min(.14*w,.49),depth=d*.60
   const ht=hypot(depth,a),wt=hypot(depth,m)
   for(const k of [-1,1]){
     let y=cy+k*(h*.5-a/2-.046),x=cx+k*(w*.5-m/2-.05)
     const za=base+.122+depth*.5
     solid(label+'_reflector_h',l+.061,r-.061,y-.049,y+.049,za-ht/2,za+ht/2,k>0?mid:bright,[-e*k*atan2(a,depth)/rad,0,0])
     solid(label+'_reflector_v',x-.052,x+.052,b+.081,t-.081,za-wt/2,za+wt/2,k*s>0?mid:bright,[0,e*s*k*atan2(m,depth)/rad,0])
   }
   const radius=scale*.142
   solid(label+'_socket',cx-radius*1.4,cx+radius*1.4,cy-radius*1.4,cy+radius*1.4,base+.14,base+d*.47,shadow,[0,0,45])
   solid(label+'_bulb',cx-radius,cx+radius,cy-radius,cy+radius,base+d*.44,base+d*.74,bulb,[0,0,0],{up:bright,down:mid})
   solid(label+'_tip',cx-radius*.63,cx+radius*.63,cy-radius*.63,cy+radius*.63,base+d*.72,base+d*.8,bright,[0,0,45])
   // Proud bevel and translucent cover. Individual raised prisms catch light in profile.
   const bevel=min(.114,h*.095)
   surround(label+'_lip',l,r,b,t,bevel,base+d*.62,tip-.028,edge,bright,mid)
   solid('glass_'+label,l+bevel*.53,r-bevel*.53,b+bevel*.55,t-bevel*.55,tip-.079,tip,tint,[0,0,0],{up:bright,down:edge,west:edge,east:edge})
   if(front){
     for(let j=1;j<=ribs;j++){
       const x=l+(r-l)*j/(ribs+1)
       solid('glass_prism',x-.041,x+.041,b+bevel,t-bevel,tip-.016,tip+.064,flute,[0,45,0])
     }
   }else{
     for(let j=1;j<=ribs;j++){
       const y=b+h*j/(ribs+1)
       solid('glass_prism',l+bevel,r-bevel,y-.047,y+.047,tip-.021,tip+.071,flute,[45,0,0])
     }
   }
 }
 if(front){
   solid('headlamp_housing',10.02,17.76,11.93,17.14,45.72,46.31,'#101216')
   surround('headlamp_seal',10.01,17.81,11.91,17.16,.146,46.28,46.97,'#25272b','#444649','#101116')
   surround('brightwork',10.17,17.65,13.29,17.01,.102,46.46,47.09,'#939da0','#d8ddd9','#63696d')
   solid('lower_divider',10.14,17.66,13.17,13.33,46.14,47.07,'#272729',[0,0,0],{up:'#bbb9ae'})
   cell('main',10.29,17.53,13.415,16.905,46.30,47.19,'white',12)
   cell('position',10.22,15.09,12.10,13.105,46.32,47.12,'white',7)
   cell('indicator',15.19,17.62,12.10,13.105,46.32,47.15,'amber',4)
   solid('indicator_return',17.725,17.882,12.12,13.10,45.46,46.79,'#b5520e',[0,0,0],{[side]:'#e97816',up:'#f2a541'})
   for(let i=0;i<3;i++)solid('side_prism',17.865,17.893,12.18,13.05,45.62+.39*i,45.69+.39*i,'#ffae48')
 }else{
   solid('tail_housing',6.19,17.79,11.52,17.02,46.13,46.415,'#151619')
   surround('tail_seal',6.17,17.815,11.54,17.01,.133,46.39,46.94,'#212024','#464649','#111216')
   solid('divider',6.3,17.72,14.35,14.49,46.3,47.036,'#280d16')
   cell('reverse',6.38,8.26,14.505,16.85,46.4,47.18,'white',4)
   cell('brake',8.36,13.87,14.505,16.85,46.4,47.28,'red',4)
   cell('turn',13.96,17.62,14.505,16.85,46.4,47.23,'amber',4)
   cell('rear_fog',6.38,9.69,11.71,14.315,46.4,47.19,'deep',5)
   cell('tail',9.76,14.18,11.71,14.315,46.4,47.28,'red',5)
   cell('reflector',14.24,17.62,11.71,14.315,46.4,47.24,'deep',5)
   for(const [b,t,p,q] of [[11.75,14.31,'#a91320','#de3938'],[14.53,16.8,'#db5506','#f48c20']]){
     solid('tail_wrap',17.733,17.88,b,t,44.88,46.88,p)
     for(let j=1;j<5;j++)solid('return_prism',17.867,17.894,b+(t-b)*j/5-.053,b+(t-b)*j/5+.053,44.98,46.84,q)
   }
 }
}


// Divide the pressings along the two hinge lines. Preserve the full-length artwork
// on each panel by reprojecting just its original portion into its own UV island.
function splitZ(part,a,b,grp,label,mask){
 const src=tiles.filter(t=>t.o===part)
 const faces={}
 for(const t of src){
 const rev=t.side==='east'||t.side==='down', dz=rev?part.to[2]-b:a-part.from[2]
 if(!t.p.fn||['north','south'].includes(t.side))faces[t.side]=t.p
 else faces[t.side]=spec((c,w,h)=>{
   c.save()
   if(['up','down'].includes(t.side))c.translate(0,-dz)
   else c.translate(-dz,0)
   t.p.fn(c,t.w,t.h)
   c.restore()
   if(mask)mask(c,w,h,rev,a,b)
 },t.p.d)
 }
 const from=[part.from[0],part.from[1],a],to=[part.to[0],part.to[1],b]
 group=grp
 box(label,from,to,null,faces,part.rotation,part.origin)
}
function discard(part){
 cubes.splice(cubes.indexOf(part),1)
 for(let k=tiles.length-1;k>=0;k--)if(tiles[k].o===part)tiles.splice(k,1)
}
for(const s of [-1,1]){
 let suffix=s<0?'l':'r',front='door_front_'+suffix,rear='door_rear_'+suffix
 const hinge=-19.55,post=2.53
 bone(front,[s*17.42,12.12,hinge],'body')
 bone(rear,[s*17.42,12.12,post],'body')
 for(const part of cubes.slice()){
 const x=(part.from[0]+part.to[0])/2
 if(s*x<10)continue
 const n=part.name,a=part.from[2],b=part.to[2]
 if(['door_handle','lift','recess','arm_rest'].includes(n)){part.group=a<post?front:rear;continue}
 if(['mirror_foot','mirror_stem','mirror_shell','mirror_cap','mirror'].includes(n)){part.group=front;continue}
 if(n=='window_surround'){
 // Static A and C pillars on the shell. Window frames stay on the door leaves.
 const mask=type=>(c,w,h,rev,l,r)=>{
  if(rev){c.translate(w,0);c.scale(-1,1)}
  c.globalCompositeOperation='destination-out'
  if(type==='front'||type==='a'){
    let ztop=-4.19-l,zbottom=-17.6-l,v=type==='a'?w+3:-3
    poly(c,[[v,-.05],[ztop,-.05],[zbottom,h+.05],[v,h+.05]],'#000')
  }else{
    let ztop=15.84-l,zbottom=24.25-l,v=type==='c'?-4:w+5
    poly(c,[[v,-.05],[ztop,-.05],[zbottom,h+.05],[v,h+.05]],'#000')
  }
 }
 splitZ(part,a,-4.05,'glazing','a_pillar',mask('a'))
 splitZ(part,a,post,front,'front_window',mask('front'))
 splitZ(part,post,24.4,rear,'rear_window',mask('rear'))
 splitZ(part,15.65,b,'glazing','window_surround',mask('c'))
 discard(part);continue
 }
 if(n=='sill_inner'){part.to[1]=6.48;continue}
 if(!['fender_skin','rub_strip','door_cap','door_card','window_sill','upper_door','door_bevel'].includes(n))continue
 if(b<hinge||a>post)continue
 let end=n=='window_sill'?24.23:(n=='upper_door'||n=='door_bevel')?23.55:n=='fender_skin'&&part.from[1]>=15?23.52:n=='door_cap'?21.3:18.42
 let start=max(a,hinge)
 if(n=='fender_skin'&&part.to[1]<5.61)continue
 if(start>a+.01)splitZ(part,a,start,part.group,n+'_fixed_front')
 splitZ(part,start,post,front,n+'_front')
 if(n=='fender_skin'&&part.from[1]==11.54){
 const splitMask=fix=>(c,w,h,rev,l,r)=>{if(rev){c.translate(w,0);c.scale(-1,1)}
 c.globalCompositeOperation='destination-out';let u=fix?-1:w+1
 poly(c,[[u,-.03],[23.52-l,-.03],[18.42-l,h+.03],[u,h+.03]],'#000')}
 splitZ(part,post,23.63,rear,'upper_rear_door',splitMask(false));splitZ(part,18.29,b,part.group,'quarter_panel',splitMask(true));discard(part);continue
 }
 splitZ(part,post,min(end,b),rear,n+'_rear')
 if(b>end+.01)splitZ(part,end,b,part.group,n+'_fixed_rear')
 discard(part)
 }
 const slab=(name,x1,x2,y1,y2,z1,z2,p)=>box(name,[min(x1*s,x2*s),y1,z1],[max(x1*s,x2*s),y2,z2],p)
 group='cabin'
 slab('lower_B_pillar',14.59,15.4,6.42,19.45,1.91,3.16,vinyl)
 slab('front_jamb',13.3,17.26,6.2,17.42,-20.72,-19.58,skirt)
 slab('rear_jamb',13.4,15.4,6.37,14.4,18.43,20.6,vinyl)
 for(let [door,start,end] of [[front,hinge,post],[rear,post,18.4]]){
 group=door
 slab('lower_hem',15.46,17.29,5.54,6.33,start+.01,end-.02,skirt)
 slab('door_inner_edge',15.42,17.52,6.32,15.05,start+.04,start+.19,skirt)
 slab('door_latch_edge',15.43,17.54,6.32,15.04,end-.21,end-.04,skirt)
 slab('latch',15.94,16.85,11.58,12.33,end-.06,end-.011,steel)
 for(let h of [7.4,13.68])slab('hinge',16.45,17.32,h,h+1.12,start+.09,start+.71,steel)
 }
}
for(let [name,x] of [['speedometer',-10.84],['tachometer',-5.58]]){
 const y=18.25,pivot=[x,y,-11.213]
 bone(name,pivot,'dashboard')
 box('pointer',[x-.19,y-.044,-11.285],[x+1.494,y+.044,-11.164],'#ff6329',{},[0,0,-141],pivot)
 box('needle_cap',[x-.174,y-.174,-11.176],[x+.174,y+.174,-11.095],steel,{},[0,0,45],pivot)
}
bone('fuel_gauge',[-8.21,18.92,-11.213],'dashboard')
box('fuel_pointer',[-8.32,18.882,-11.285],[-7.334,18.958,-11.164],'#ff6e28',{},[0,0,50],[-8.21,18.92,-11.213])
box('fuel_hub',[-8.309,18.821,-11.176],[-8.111,19.019,-11.095],steel,{},[0,0,45],[-8.21,18.92,-11.213])
const pedals=['clutch','brake','accelerator']
for(const [i,p] of cubes.filter(p=>p.name=='pedal').entries()){
 let xc=(p.from[0]+p.to[0])/2
 bone(pedals[i],[xc,12.53,-15.74],'dashboard')
 p.group=group
 box('pedal_arm',[xc-.165,9.02,-15.54],[xc+.165,12.61,-15.18],steel,{},[-10,0,0])
}
bone('gear_lever',[0,10.12,-5.74],'cabin')
for(const p of cubes)if(['gearshift','knob'].includes(p.name))p.group=group
bone('parking_brake',[-.85,9.22,3.22],'cabin')
cubes.find(p=>p.name==='handbrake').group=group
cubes.sort((a,b)=>groups.findIndex(g=>g.name===a.group)-groups.findIndex(g=>g.name===b.group))


bone('seals',[0,0,0],'body')
box('cowl_seal',[-16.58,18.41,-19.12],[16.58,19.34,-18.05],trim)
box('dash_firewall',[-15.43,6.28,-19.66],[15.43,18.21,-17.78],felt)
box('rear_firewall',[-15.47,6.3,19.52],[15.47,18.23,21.5],felt)
box('rear_screen_seal',[-16.53,18.26,30.19],[16.53,19.37,30.64],trim)
box('roof_header',[-13.72,28.43,-4.74],[13.72,28.92,-4.07],trim)
box('roof_rear_header',[-13.72,28.43,16.46],[13.72,28.91,17.23],trim)
box('under_nose',[-16.93,4.06,-45.92],[16.93,6.78,-43.77],skirt)
box('under_tail',[-16.93,4.06,43.77],[16.93,6.78,45.97],skirt)
for(let s of [-1,1]){
 const slab=(name,x1,x2,y1,y2,z1,z2,p)=>box(name,[min(x1*s,x2*s),y1,z1],[max(x1*s,x2*s),y2,z2],p)
 const side=s<0?'l':'r'
 group='seals'
 slab('inner_rocker',15.22,17.14,4.21,5.91,-20.9,18.97,trim)
 slab('step_plate',13.0,16.38,6.15,6.88,-19.69,18.75,black)
 slab('pillar_base',15.05,15.4,6.4,18.86,1.84,3.28,black)
 slab('front_wing_return',15.04,17.31,13.63,17.29,-22.51,-19.56,skirt)
 slab('front_door_jamb',14.8,16.87,6.09,18.68,-19.73,-18.65,vinyl)
 slab('rear_door_jamb',14.78,15.41,6.16,18.96,18.32,22.6,vinyl)
 slab('parcel_return',15.02,16.75,16.42,19.22,20.53,30.62,vinyl)
 slab('roof_side_seal',13.18,13.81,28.46,28.98,-4.64,17.04,trim)
 // Internal rails follow the three dimensional rake of each pillar.
 for(let [y,z,yy,zz,n] of [[19.16,-18.23,28.81,-4.24,'A_inner'],[28.81,16.73,19.19,30.17,'C_inner']]){
 const a=y<yy?16.39:13.44,b=y<yy?13.44:16.39,dx=s*(b-a),dz=zz-z,dy=yy-y
 const len=hypot(dx,dy,dz),c=[s*(a+b)/2,(yy+y)/2,(z+zz)/2]
 box(n,[c[0]-.34,c[1]-.34,c[2]-len/2-.12],[c[0]+.34,c[1]+.34,c[2]+len/2+.12],trim,{},[-atan2(dy,hypot(dx,dz))/rad,atan2(dx,dz)/rad,0],c)
 }
 for(const axle of [F,R]){
 slab('arch_inner',12.91,13.59,3.99,13.78,axle-7.24,axle+7.24,'#17171a')
 slab('arch_bridge',13.19,17.34,13.29,13.79,axle-7.16,axle+7.16,'#33141c')
 for(const k of [-1,1]){
 let z=axle+k*7.12
 slab('arch_edge',13.26,17.31,4.14,13.71,z-.235,z+.235,'#201a1f')
 }
 }
 for(const [door,start,end] of [['door_front_',-19.53,2.52],['door_rear_',2.55,18.41]]){
 group=door+side
 slab('lower_return',16.78,17.33,5.58,6.68,start,end,skirt)
 slab('inner_door_skin',16.71,17.39,6.07,15.53,start,end,skirt)
 slab('waist_return',16.01,17.14,15.46,18.86,start,end,skirt)
 slab('upper_hem',15.49,16.71,18.8,19.35,start,end,trim)
 for(let p of [start+.028,end-.028])slab('edge_seal',15.58,17.2,6.05,17.68,p-.021,p+.021,trim)
 }
 group='door_rear_'+side
 slab('rear_door_shoulder',16.15,17.22,14.99,17.36,18.3,23.45,skirt)
 slab('rear_door_top_return',16.04,16.72,17.31,19.32,18.3,23.51,trim)
}

cubes.sort((a,b)=>groups.findIndex(g=>g.name==a.group)-groups.findIndex(g=>g.name==b.group))

group='seals'
box('nose_backing',[-17.68,7.71,-46.21],[17.68,16.98,-45.52],'#1a171b')
box('radiator_support',[-16.81,16.73,-46.16],[16.81,17.31,-45.61],skirt)
box('tail_backing',[-17.64,7.91,45.22],[17.64,16.99,46.12],'#26141b')

for(let s of [-1,1]){
 const pad=(n,a,b,y,t,z,v,p)=>box(n,[min(s*a,s*b),y,z],[max(s*a,s*b),t,v],p)
 for(let e of [-1,1]){
 const z=e<0?-45.52:45.64,by=e<0?8:8.13
 pad('valance_end',16.71,17.45,4.19,by+.45,z-.34,z+.34,skirt)
 pad('valance_return',15.84,17.23,4.18,by+.49,z-(e<0?.48:1.57),z+(e<0?1.57:.45),skirt)
 pad('bumper_core',15.39,17.74,by+.019,by+3.596,z-1.08,z+1.08,trim)
 pad('bumper_side_join',16.76,17.86,by+.032,by+3.565,z-1.12,z+1.12,trim)
 }
 pad('indicator_gasket',17.44,17.775,11.51,13.46,-46.35,-45.79,trim)
 pad('nose_end',17.25,17.74,13.38,16.91,-46.11,-45.74,skirt)
 pad('tail_lamp_gasket',17.18,17.769,11.36,17.08,44.93,46.24,trim)
 pad('rear_cap',16.38,17.53,16.85,18.08,45.43,46.07,skirt)
}

// Load bay behind the rear seat, separate from the opening deck lid.
bone('luggage_bay',[0,7.3,33],'body')
const carpetGrey=['#383636','#615e58','#4e4b49','#312f31']
const deckTone=['#6e1723','#91232d','#b53738','#8c1e2b']
const steelLip=['#52131d','#9b242b','#76202b','#411321']
const floorLiner=spec((c,w,h)=>{
 rect(c,0,0,w,h,['#252529','#504c4c','#69635e','#585451','#393537'])
 for(let a of [1,w-1])line(c,[[a,0],[a,h]],'#28282c',.13)
 for(let y=.45;y<h;y+=.32)rect(c,.39,y,w-.78,.063,'#a8a79e22')
 for(let s of [-1,1]){
   let t=w*.5+s*9.78
   spot(c,t,6.11,5.7,7.21,'#17182189')
   for(let z of [3,h-2])rivet(c,t,z,.21)
 }
 const x0=w/2-6.87,y0=h-14.86
 rect(c,x0,y0,13.74,13.95,'#242428')
 rect(c,x0+.16,y0+.16,13.42,13.57,['#545050','#67635f','#595555'])
 rect(c,x0+.24,y0+.21,13.28,.11,'#979089')
 for(let x of [x0+.36,x0+13.36]){
   for(let y=y0+.42;y<h-1.37;y+=.43)rect(c,x,y,.07,.21,'#a09b91')
 }
 rect(c,w/2-1.53,h-4.46,3.06,1.44,'#353538')
 rect(c,w/2-1.37,h-4.27,2.74,1.07,'#232428')
 for(let x of [w/2-1.18,w/2+1.18])rivet(c,x,h-3.69,.16)
},9)
box('cargo_floor_carpet',[-15.85,6.19,33.17],[15.85,7.14,45.45],felt)
box('cargo_deck_carpet',[-12.08,6.18,21.42],[12.08,7.26,44.36],carpetGrey,{up:floorLiner})
box('cargo_pull_strap',[-.994,7.23,40.31],[.994,7.41,40.99],black,{up:spec((c,w,h)=>{rect(c,0,0,w,h,black);for(let i=.13;i<w;i+=.15)rect(c,i,.055,.061,h-.13,'#707074')},15)})
box('cargo_back_carpet',[-12.4,6.42,21.29],[12.4,16.91,22.22],felt,{south:spec((c,w,h)=>{
 rect(c,0,0,w,h,['#17171e','#38383a','#4d4a48','#25252a'])
 for(let x of [1.6,w/2,w-1.6]){rect(c,x,0,.16,h,'#27292d');for(let y of [1.79,h-1.46])rivet(c,x,y,.23)}
},6)})
for(let s of [-1,1]){
 const a=s*9.731
 box('cargo_tie_down_plate',[a-.693,7.246,37.372],[a+.693,7.421,38.617],steel,{up:spec((c,w,h)=>{
  rect(c,0,0,w,h,['#727474','#3f4040','#292c2e'])
  rect(c,.18,.13,w-.36,h-.26,'#201f21')
  for(let y of [.238,h-.238])rivet(c,w/2,y,.139)
 },15)})
 for(let dx of [-.465,.465])box('cargo_loop',[a+dx-.068,7.362,37.861],[a+dx+.068,7.832,38.06],steel)
 box('cargo_loop_bar',[a-.537,7.752,37.847],[a+.537,7.908,38.074],silver)
}
box('cargo_step_carpet',[-12.12,7.16,21.95],[12.12,9.48,24.68],carpetGrey)
box('cargo_sill',[-14.83,7.02,44.28],[14.83,17.045,45.72],trim,{north:spec((c,w,h)=>{
 rect(c,0,0,w,h,['#232429','#343439','#1a1a22'])
 for(let x of [1.6,w-8.6]){
 rect(c,x,1.23,7,4.64,'#17191f');rect(c,x+.14,1.37,6.72,4.36,'#39383b')
 rivet(c,x+3.5,1.99,.22)
 }
},5)})
box('cargo_sill_gasket',[-14.47,16.97,44.085],[14.47,17.34,45.61],black,{up:spec((c,w,h)=>{
 rect(c,0,0,w,h,['#15171a','#474549','#2a292e','#19191b'])
 for(let i=.25;i<w-.13;i+=.29)rect(c,i,.21,.13,h-.37,'#141519')
 for(let x of [.91,w*.25,w*.75,w-.91])rivet(c,x,h*.52,.168)
},10)})
box('cargo_sill_edge',[-14.42,16.64,45.42],[14.42,17.06,46.228],trim)
box('striker_plate',[-1.13,17.29,44.45],[1.13,17.42,45.375],steel)
box('striker_socket',[-.54,17.38,44.61],[.54,17.46,45.152],coal)
box('deck_crossmember',[-15.37,16.34,30.045],[15.37,18.624,31.64],steelLip)
box('deck_pivot_seal',[-14.5,18.56,30.54],[14.5,18.808,31.39],black)
const wingHeight=z=>19.30-(z-30.45)*.48/15.61
for(let side of [-1,1]){
 const innerFace=side==1?'west':'east'
 const [ab,bc]=(side<0?[-16.21,-14.48]:[14.48,16.21])
 const slab=(n,x0,x1,y0,y1,z0,z1,col,face={})=>box(n,[min(x0*side,x1*side),y0,z0],[max(x0*side,x1*side),y1,z1],col,face)
 const rail=(n,x0,x1,a,b,d,t,col,face={})=>run(n,min(x0*side,x1*side),max(x0*side,x1*side),wingHeight(a)+d,a,wingHeight(b)+d,b,t,col,face)
 // Leave the original tyre wells intact. The soft wheel housings sit inboard.
 slab('cargo_arch_carpet',11.47,13.74,6.11,14.09,21.31,32.48,carpetGrey)
 slab('cargo_arch_pad_carpet',12.4,16.28,13.87,15.62,21.63,32.24,carpetGrey)
 slab('cargo_arch_end_carpet',11.56,14.9,6.44,13.916,32.34,33.56,carpetGrey)
 slab('cargo_side_carpet',14.25,16.96,6.45,17.75,32.77,45.51,carpetGrey,{[innerFace]:spec((c,w,h)=>{
    rect(c,0,0,w,h,['#242327','#555253','#494644','#302f32'])
    rect(c,w*.29,2.17,w*.56,5.2,'#16171a')
    rect(c,w*.29+.19,2.34,w*.56-.38,4.87,'#4c4845')
    for(let x of [w*.38,w*.76])rivet(c,x,3.1,.21)
    for(let i=0;i<4;i++)rect(c,w*.41,4.17+i*.45,w*.32,.167,'#1e1f24')
 },7)})
 run('cargo_arch_ramp_carpet',min(side*11.508,side*14.63),max(side*11.508,side*14.63),15.613,32.11,12.54,34.561,1.747,carpetGrey,{up:spec((c,w,h)=>{
   rect(c,0,0,w,h,['#4f4d4b','#645f5c','#4f4c4b'])
   for(let x of [.109,w-.109]){rect(c,x,0,.086,h,'#343433');for(let y=.173;y<h;y+=.357)rect(c,x+.043,y,.053,.154,'#a09d94')}
 },8)})
 slab('cargo_arch_corner_carpet',11.581,14.738,7.058,12.434,33.518,34.493,carpetGrey)
 slab('cargo_inner_carpet',13.93,17.26,13.593,17.811,20.71,33.28,carpetGrey)
 slab('cargo_tray_carpet',11.83,14.65,6.84,7.61,33.397,44.37,carpetGrey)
 slab('cargo_tray_lip',11.96,12.21,7.04,8.32,33.42,44.53,black)
 slab('deck_end',14.48,17.49,16.34,18.31,45.13,46.172,skirt)
 slab('deck_flange',14.51,17.01,14.96,17.719,30.39,45.34,skirt)
 run('deck_shoulder',ab,bc,19.3,30.45,18.82,46.06,1.43,paint,{up:spec((c,w,h)=>{rect(c,0,0,w,h,deckTone);rect(c,side>0?0:w-.07,0,.07,h,'#641120')},9)})
 rail('deck_gutter',13.57,15.02,30.654,45.313,-.61,.95,steelLip)
 rail('deck_gasket',13.673,14.337,30.679,45.42,-.482,.276,black)
 rail('deck_seam',14.415,14.56,30.71,45.92,-.077,.73,'#40151c')
 slab('deck_pivot',11.14,12.64,17.22,18.781,30.81,31.725,steelLip)
 slab('deck_pivot_pin',10.94,12.82,18.398,18.756,31.06,31.475,steel)
}
// Deck lid and pressed inner skin share one hinge line. X rotation in Blockbench
// animation data has the opposite sign of the underlying Three.js mesh.
const zp=30.81,yp=wingHeight(zp),xd=14.39,zEnd=46.06
bone('trunk_lid',[0,yp,zp],'body')
const innerPress=spec((c,w,h)=>{
 rect(c,0,0,w,h,['#651822','#84212a','#691b24','#4a141f'])
 for(let i of [0,1]){
    c.save();flip(c,w,i)
    const a=[[1.42,1.42],[w*.5-1.68,1.42],[w*.5-1.2,1.92],[w*.5-1.2,3.8],[2.64,h-2.34],[1.42,h-2.34]]
    const b=[[6.72,h-2.04],[w*.5-1.28,6.02],[w*.5-.84,6.54],[w*.5-.84,h-2.04]]
    for(let shape of [a,b]){
      poly(c,shape.map(([x,y])=>[x,y+.23]),'#b24942')
      poly(c,shape,'#380e17')
      let mid=shape.reduce(([x,y],[u,v])=>[x+u/shape.length,y+v/shape.length],[0,0])
      poly(c,shape.map(([x,y])=>[x*.89+mid[0]*.11,y*.87+mid[1]*.13]),'#541823')
    }
    for(let x of [2.1,5.47,9.316]){
       circle(c,x,.79,.218,'#41151d');circle(c,x,.74,.14,'#ca7059')
    }
    for(let x of [4.2,8.24,11.696]){circle(c,x,h-1.03,.27,'#c25952');circle(c,x,h-1.12,.26,'#23161e')}
    c.restore()
 }
},9)
run('trunk',-xd,xd,yp,zp,18.82,zEnd,.426,paint,{up:spec((c,w,h)=>{
 rect(c,0,0,w,h,deckTone)
 rect(c,0,0,w,.078,'#390d17')
 for(let x of [0,w-.075])rect(c,x,0,.075,h,'#641827')
},9),down:innerPress})
box('trunk_lip',[-14.377,17.103,45.66],[14.377,18.52,46.231],skirt)
box('trunk_badges',[-14.34,17.162,46.221],[14.34,18.469,46.27],null,{south:spec((c,w,h)=>{
  rect(c,0,0,w,h,['#a42832','#98262b','#86222b'])
  label(c,3.64,.688,'VOLKSWAGEN',.86,chrome)
  label(c,w-2.94,.68,'SANTANA',.97,chrome)
  circle(c,w/2,.74,.385,trim);circle(c,w/2,.74,.208,chrome)
  rect(c,w/2-.038,.625,.076,.216,'#272832')
},22)})
const lidBeam=(name,x0,x1,a,b,d,col)=>run(name,x0,x1,wingHeight(a)-.38,a,wingHeight(b)-.38,b,d,col)
lidBeam('trunk_inner_hem',-13.48,13.48,44.644,45.565,.52,steelLip)
lidBeam('trunk_pivot_rail',-13.47,13.47,32.1,32.855,.4,steelLip)
lidBeam('trunk_central_rib',-.382,.382,32.68,44.77,.33,steelLip)
for(let s of [-1,1]){
 const x=s*13.055
 lidBeam('trunk_rolled_edge',x-.346,x+.346,32.705,44.85,.462,steelLip)
 const hx=s*11.9
 lidBeam('trunk_hinge',hx-.377,hx+.377,31.773,34.482,.672,steelLip)
 for(let z of [32.712,33.868]){
   let h=wingHeight(z)-1.121
   box('trunk_hinge_bolt',[hx-.18,h,z-.176],[hx+.18,h+.16,z+.176],steel)
 }
 const dx=8.64,dz=7.83,ox=s*10.94,az=33.32,by=wingHeight(az)-.435,dxz=hypot(dx,dz)
 const ax=-atan2(wingHeight(az+dz)-wingHeight(az),dxz)/rad
 box('trunk_brace',[ox-.256,by-.237,az],[ox+.256,by+.078,az+dxz],steelLip,{},[ax,atan2(-s*dx,dz)/rad,0],[ox,by,az])
 box('trunk_stop',[x-.275,17.476,44.894],[x+.275,18.063,45.411],black)
}
box('trunk_lock',[-1.33,17.652,44.673],[1.33,18.327,45.64],steel,{down:spec((c,w,h)=>{
  rect(c,0,0,w,h,steel);for(let x of [.376,w-.376])rivet(c,x,h*.5,.175);rect(c,w/2-.426,.156,.852,h-.312,coal)
},14)})
box('trunk_latch',[-.364,17.474,44.762],[.364,17.93,45.078],silver)
group='seals'

group='seals'
box('deck_screen_gasket',[-14.532,18.512,30.418],[14.532,19.233,30.795],black)

function planeCheck(resolve=true){
 let active={};const axes={up:[1,1],down:[1,-1],north:[2,-1],south:[2,1],east:[0,1],west:[0,-1]}
 function vsub(a,b){return a.map((x,i)=>x-b[i])}
 function dot(a,b){return a.reduce((t,x,i)=>t+x*b[i],0)}
 function rot(p,angles){p=p.slice()
 for(let j=0;j<3;j++){const t=angles[j]*rad;if(!t)continue
 const a=(j+1)%3,b=(j+2)%3,x=p[a],y=p[b];p[a]=x*cos(t)-y*sin(t);p[b]=x*sin(t)+y*cos(t)}
 return p}
 function unit(i){return [0,1,2].map(j=>i==j?1:0)}
 function faces(){
 const out=[]
 for(let {o,side} of tiles){
 let [i,k]=axes[side],u=(i+1)%3,v=(i+2)%3
 let c=o.from.map((x,j)=>j==i?(k>0?o.to:o.from)[i]:(x+o.to[j])/2)
 let n=rot(unit(i).map(v=>v*k),o.rotation),a=rot(unit(u),o.rotation),b=rot(unit(v),o.rotation)
 c=rot(vsub(c,o.origin),o.rotation).map((x,i)=>x+o.origin[i])
 if(o.group=='steering_wheel'){let pivot=[-8.2,17.24,-8.51],angles=[-24,0,0];n=rot(n,angles);a=rot(a,angles);b=rot(b,angles);c=rot(vsub(c,pivot),angles).map((x,i)=>x+pivot[i])}
 let groupName=o.group
 while(groupName){
 let g=groups.find(g=>g.name===groupName),ang=active[groupName]
 if(ang&&ang.some(Boolean)&&groupName!='column_angle'){
 n=rot(n,ang);a=rot(a,ang);b=rot(b,ang);c=rot(vsub(c,g.origin),ang).map((x,i)=>x+g.origin[i])}
 groupName=g.parent
 }
 let w=(o.to[u]-o.from[u])/2,h=(o.to[v]-o.from[v])/2
 out.push({o,side,c,n,a,b,w,h,i,k,dist:dot(c,n)})}
 return out}
 function crossings(){
 let bins=new Map(),hits=[]
 for(const f of faces()){
 let m=f.n.find(q=>abs(q)>.00001)<0?-1:1
 let hash=f.n.map(q=>round(q*m*1e5)).join('/')+'/'
 const id=round(f.dist*m*100)
 for(let d=-1;d<=1;d++)for(const g of bins.get(hash+(id+d))||[]){
 if(g.o===f.o)continue
 let delta=vsub(f.c,g.c)
 if(abs(dot(delta,f.n))>.006)continue
 let separation=false
 for(let v of [f.a,f.b,g.a,g.b]){
 let a=f.w*abs(dot(v,f.a))+f.h*abs(dot(v,f.b)),b=g.w*abs(dot(v,g.a))+g.h*abs(dot(v,g.b))
 if(a+b-abs(dot(delta,v))<.003){separation=true;break}}
 if(!separation)hits.push([f,g])
 }
 let key=hash+id;if(!bins.has(key))bins.set(key,[]);bins.get(key).push(f)
 }
 return hits}
 const describe=([a,b])=>[a.o.name,a.side,b.o.name,b.side,round(a.dist*1000)/1000].join(' ')
 let initial=crossings()
 
 const samples=JSON.parse(fs.readFileSync('source/tracks.json'))
 let sets=[{},samples['1.5'],samples['4'],samples['5.6'],samples['6.3'],samples['7.9'],...[9.16,9.48,9.8,10.6,11.62,12.2].map(t=>samples[t]||{})]
 const report=[],chosen=new Map()
 for(let pass=0;pass<26;pass++){
 let hits=crossings()
 if(pass==0)console.log("parallel",hits.filter(([a,b])=>dot(a.n,b.n)>0).length,[...new Set(hits.filter(([a,b])=>dot(a.n,b.n)>0).map(describe))].slice(0,10))
 if(!hits.length)break
 const done=new Set()
 for(let [a,b] of hits){
 if(done.has(a)||done.has(b))continue
 const protect=f=>f.o.group.startsWith('wheel_')||f.o.name=='display_plate'||f.o.name=='roof'||f.o.name=='bumper'
 const same=dot(a.n,b.n)>0
 if(protect(a)||(!protect(b)&&a.o.to[a.i]-a.o.from[a.i]<.06))[a,b]=[b,a]
 if(protect(a))continue
 let amount=same?-.0145:.0145
 if(a.o.name=='bumper_end'&&a.i==0&&same){[a,b]=[b,a]}
 if(a.o.to[a.i]-a.o.from[a.i]<.02&&same)amount=.013
 if(!chosen.has(a.o))chosen.set(a.o,{});const q=chosen.get(a.o);if(q[a.side])amount=q[a.side];else q[a.side]=amount;a.o[a.k>0?'to':'from'][a.i]+=a.k*amount
 done.add(a)
 }
 }
 let rest=crossings()
 console.log("remaining",rest.length,[...new Set(rest.map(describe))].slice(0,20))
 for(let pose of sets){
 active=pose
 const h=crossings()
 report.push({pairs:h.length,same_normal:h.filter(([a,b])=>dot(a.n,b.n)>0).length,examples:h.slice(0,7).map(describe)})
 }
 fs.writeFileSync('source/plane-check.json',JSON.stringify({before:initial.length,after:report},null,2))
 console.log(report.map(t=>[t.pairs,t.same_normal]))
}
planeCheck()

const S=2048,atlas=createCanvas(S,S),ctx=atlas.getContext('2d'),gap=2
const {detail,stats}=require('./materials.cjs')(tiles,S,gap)
for(const t of tiles){
 const {o,side,w,h,tw,th,p,x:tx,y:ty}=t
 o.faces[side]=[tx,ty,tx+tw,ty+th]
 const tile=createCanvas(tw,th),c=tile.getContext('2d')
 if(p.fn){c.scale(tw/w,th/h);p.fn(c,w,h)}else rect(c,0,0,tw,th,p)
 
 detail(t,c)
 ctx.imageSmoothingEnabled=false;ctx.drawImage(tile,tx,ty)
 for(let k=1;k<=gap;k++){ctx.drawImage(tile,0,0,1,th,tx-k,ty,1,th);ctx.drawImage(tile,tw-1,0,1,th,tx+tw-1+k,ty,1,th);ctx.drawImage(tile,0,0,tw,1,tx,ty-k,tw,1);ctx.drawImage(tile,0,th-1,tw,1,tx,ty+th-1+k,tw,1)}
 
}
console.log({cubes:cubes.length,faces:tiles.length,used:stats.used})
fs.writeFileSync('source/material-check.json',JSON.stringify(stats,null,2))
fs.writeFileSync('santana.png',atlas.toBuffer('image/png'))
fs.writeFileSync('source/parts.json',JSON.stringify({S,groups,cubes},(_,v)=>typeof v==='number'?round(v*1e6)/1e6:v))


