import { WHEEL_ANCHORS, EXHAUST_TIP, HAZARD_TARGET, HEAD_TARGETS, FOLLOW_TARGETS } from './pack-data.js';
export const CAR_TYPES = Object.freeze(['xiyi_santana:santana','xiyi_jetta:gli_2025']);
export const CAR_BADGES = Object.freeze({'xiyi_santana:santana_badge':'xiyi_santana:santana','xiyi_jetta:gli_badge':'xiyi_jetta:gli_2025'});
export function isVehicle(entity){return !!entity && CAR_TYPES.includes(entity.typeId);}
const base={maxSpeedKph:170,halfLength:2.93,halfWidth:1.01,front:2.93,rear:2.91,wheels:WHEEL_ANCHORS,exhaust:EXHAUST_TIP,hazard:HAZARD_TARGET,head:HEAD_TARGETS.headlight_switch,stalk:HEAD_TARGETS.beam_stalk,turnCancel:FOLLOW_TARGETS['xiyi_santana:follow_beam_stalk'].point,turnUpper:FOLLOW_TARGETS['xiyi_santana:follow_turn_stalk_upper'].point,turnLower:FOLLOW_TARGETS['xiyi_santana:follow_turn_stalk_lower'].point,wiper:FOLLOW_TARGETS['xiyi_santana:follow_wiper_stalk'].point,shifter:[0,.530,.39],ignition:[.5125,1.0125,.531875],ignitionLock:[.375,.941,.665],fuelDoor:[-1.11,.94,-2.125]};
// Current Santana authored model projection; not shared with the GLI.
Object.assign(base,{
  "wheelPlaques": {
    "left": {
      "face": [
        0.68359375,
        1.0775,
        0.51340625
      ],
      "tilt": 0,
      "width": 0.1021875000000001,
      "height": 0.057499999999999885
    },
    "right": {
      "face": [
        0.34140625,
        1.0775,
        0.51340625
      ],
      "tilt": 0,
      "width": 0.10218750000000004,
      "height": 0.057499999999999885
    }
  },
  "wheelControls": {
    "xiyi_santana:turn_stalk_lower": {
      "point": [
        0.68359375,
        1.076666666,
        0.51340625
      ],
      "width": 0.04,
      "height": 0.04,
      "offsets": [
        -0.040875,
        -0.0204375,
        0,
        0.0204375,
        0.040875
      ],
      "fixed": false,
      "localTilt": 0
    },
    "xiyi_santana:turn_stalk_upper": {
      "point": [
        0.68359375,
        1.038333334,
        0.51340625
      ],
      "width": 0.04,
      "height": 0.04,
      "offsets": [
        -0.040875,
        -0.0204375,
        0,
        0.0204375,
        0.040875
      ],
      "fixed": false,
      "localTilt": 0
    },
    "xiyi_santana:beam_stalk": {
      "point": [
        0.68359375,
        1.057500001,
        0.51340625
      ],
      "width": 0.04,
      "height": 0.04,
      "offsets": [
        -0.040875,
        -0.0204375,
        0,
        0.0204375,
        0.040875
      ],
      "fixed": false,
      "localTilt": 0
    },
    "xiyi_santana:wiper_stalk": {
      "point": [
        0.34140625,
        1.0575,
        0.51340625
      ],
      "width": 0.04,
      "height": 0.04,
      "offsets": [
        -0.040875,
        -0.0204375,
        0,
        0.0204375,
        0.040875
      ],
      "fixed": false,
      "localTilt": 0,
      "verticalOffsets": [
        -0.019166667,
        0,
        0.019166667
      ]
    },
    "xiyi_santana:ignition_lock": {
      "point": [
        0.37375,
        0.9758125,
        0.6659375
      ],
      "width": 0.068,
      "height": 0.064,
      "offsets": [
        0
      ],
      "fixed": true,
      "localTilt": 0
    }
  },
  "wheelPivot": [
    0.5125,
    1.0775,
    0.531875
  ],
  "wheelTilt": -24,
  "wheelInputSign": -1,
  "headSize": {
    "width": 0.052,
    "height": 0.052
  },
  "headPoint": [
    0.83125,
    1.155875,
    0.7246875
  ],
  "head": [
    0.83125,
    1.155875,
    0.7246875
  ],
  "hazardSize": {
    "width": 0.063125,
    "height": 0.05625
  },
  "hazard": [
    0,
    1.0025,
    0.73175
  ],
  "hazardPress": [
    0,
    0,
    0.00375
  ],
  "hornSize": {
    "width": 0.19,
    "height": 0.103
  },
  "ignition": [
    0.5125,
    1.043032097,
    0.493620284
  ],
  "ignitionLock": [
    0.37375,
    0.9758125,
    0.6659375
  ],
  "turnUpper": [
    0.68359375,
    1.038333334,
    0.51340625
  ],
  "turnLower": [
    0.68359375,
    1.076666666,
    0.51340625
  ],
  "turnCancel": [
    0.68359375,
    1.057500001,
    0.51340625
  ],
  "wiper": [
    0.34140625,
    1.0575,
    0.51340625
  ],
  "santanaGearPivot": [
    0,
    0.6325,
    0.35875
  ],
  "santanaGearKnobCorners": [
    [
      -0.04125,
      0.836875,
      0.429375
    ],
    [
      0.04125,
      0.836875,
      0.429375
    ],
    [
      -0.04125,
      0.90875,
      0.429375
    ],
    [
      0.04125,
      0.90875,
      0.429375
    ],
    [
      -0.04125,
      0.836875,
      0.343125
    ],
    [
      0.04125,
      0.836875,
      0.343125
    ],
    [
      -0.04125,
      0.90875,
      0.343125
    ],
    [
      0.04125,
      0.90875,
      0.343125
    ]
  ],
  "gearHitSize": {
    "width": 0.151,
    "height": 0.13
  },
  "shifter": [
    0,
    0.8728125,
    0.38625
  ],
  "innerDoorPoints": [
    [
      0.893125,
      0.8225,
      -0.22343749999999996
    ],
    [
      -0.893125,
      0.8225,
      -0.22343749999999996
    ],
    [
      0.893125,
      0.8225,
      0.7515625
    ],
    [
      -0.893125,
      0.8225,
      0.7515625
    ]
  ],
  "wheelMaxAngle": 559.8,
  "hazardFace": {
    "point": [
      0,
      1.030625,
      0.73175
    ],
    "width": 0.043125,
    "height": 0.03425,
    "tilt": 0
  }
});
const gli = {"maxSpeedKph":203,"hasFog":false,"halfLength":3.14,"halfWidth":1.18,"front":3.14,"rear":3.14,"wheels":[{"key":"front_l","right":-1.025,"forward":1.919},{"key":"front_r","right":1.025,"forward":1.919},{"key":"rear_l","right":-1.017,"forward":-1.618},{"key":"rear_r","right":1.017,"forward":-1.618}],"seats":[[0.48,0.55,0.24],[-0.48,0.55,0.24],[0.49,0.58,-1.04],[-0.49,0.58,-1.04]],"latches":[[1.18,1.15,0.12],[-1.18,1.15,0.12],[1.13,1.15,-1.15],[-1.13,1.15,-1.15],[0,1.08,-3.04]],"shifter":[0,0.71,0.48],"hazard":[0,1.24,0.86],"head":[-0.88,1.16,0.91],"stalk":[-0.7,1.14,0.68],"turnUpper":[.83,1.21,.72],"turnLower":[.83,1.134,.72],"wiper":[.18,1.1425,.72],"ignition":[0.46,1.215,0.63],"ignitionLock":[0.44,1.18,0.87],"fuelDoor":[-1.14,1.09,-2.01],"exhaust":{"right":-0.72,"up":0.42,"back":3.07}};

// GLI wheel controls projected directly from current model face centers.
gli.wheelPivot=[0.4615625,1.21625,0.6425];
gli.wheelTilt=-24.03;
gli.wheelInputSign=-1;
gli.wheelMaxAngle=378;
gli.bodyPivot=6.98807/16;
gli.wheelPlaques={"left":{"face":[0.596803562,1.2104785,0.61025],"tilt":7.031802,"width":0.088125,"height":0.0575},"right":{"face":[0.326321437,1.2104785,0.61025],"tilt":-7.031802,"width":0.088125,"height":0.0575}};
gli.wheelControls={
  "xiyi_santana:turn_stalk_lower": {
    "point": [
      0.594457174,
      1.209501002,
      0.61025
    ],
    "width": 0.04,
    "height": 0.04,
    "offsets": [
      -0.03525,
      -0.017625,
      0,
      0.017625,
      0.03525
    ],
    "fixed": false,
    "localTilt": 7.031802
  },
  "xiyi_santana:turn_stalk_upper": {
    "point": [
      0.59914995,
      1.171455999,
      0.61025
    ],
    "width": 0.04,
    "height": 0.04,
    "offsets": [
      -0.03525,
      -0.017625,
      0,
      0.017625,
      0.03525
    ],
    "fixed": false,
    "localTilt": 7.031802
  },
  "xiyi_santana:beam_stalk": {
    "point": [
      0.596803562,
      1.190478501,
      0.61025
    ],
    "width": 0.04,
    "height": 0.04,
    "offsets": [
      -0.03525,
      -0.017625,
      0,
      0.017625,
      0.03525
    ],
    "fixed": false,
    "localTilt": 7.031802
  },
  "xiyi_santana:wiper_stalk": {
    "point": [
      0.326321437,
      1.1904785,
      0.61025
    ],
    "width": 0.04,
    "height": 0.04,
    "offsets": [
      -0.03525,
      -0.017625,
      0,
      0.017625,
      0.03525
    ],
    "fixed": false,
    "localTilt": -7.031802,
    "verticalOffsets": [
      -0.019166667,
      0,
      0.019166667
    ]
  },
  "xiyi_santana:ignition_lock": {
    "point": [
      0.379691627,
      1.125420957,
      0.656724985
    ],
    "width": 0.04,
    "height": 0.04,
    "offsets": [
      0
    ],
    "fixed": true,
    "localTilt": 0
  }
};
gli.turnUpper=gli.wheelControls['xiyi_santana:turn_stalk_upper'].point;
gli.turnLower=gli.wheelControls['xiyi_santana:turn_stalk_lower'].point;
gli.turnCancel=gli.wheelControls['xiyi_santana:beam_stalk'].point;
gli.wiper=gli.wheelControls['xiyi_santana:wiper_stalk'].point;
gli.ignitionLock=gli.wheelControls['xiyi_santana:ignition_lock'].point;
// Two adjoining half-plaques: physical top keeps the original right-turn mapping,
// physical bottom keeps the original left-turn mapping. No middle cancel target.
function twoTurnBands(profile){
 const face=profile.wheelPlaques.left, h=face.height/2, tilt=face.tilt*Math.PI/180;
 for(const [suffix,sign] of [["lower",1],["upper",-1]]){
  const row=profile.wheelControls["xiyi_santana:turn_stalk_"+suffix],d=face.height/4*sign;
  row.point=[face.face[0]-Math.sin(tilt)*d,face.face[1]+Math.cos(tilt)*d-h/2,face.face[2]];
  row.height=h;
 }
 profile.turnUpper=profile.wheelControls["xiyi_santana:turn_stalk_upper"].point;
 profile.turnLower=profile.wheelControls["xiyi_santana:turn_stalk_lower"].point;
 delete profile.wheelControls["xiyi_santana:beam_stalk"];
 delete profile.turnCancel;
}
twoTurnBands(base);twoTurnBands(gli);
gli.hornSize={width:.108,height:.108};
gli.ignition=[0.4615625,1.184632315,0.604577784];
gli.shifter=[0,14.92/16-.0425,9.17/16];
gli.gearPivot=[0,0.7875,0.5625];
gli.gearKnobCorners=[[-0.0378125,0.865041635,0.606136456],[0.0378125,0.865041635,0.606136456],[-0.0378125,0.9251663,0.617823507],[0.0378125,0.9251663,0.617823507],[-0.0378125,0.8823337,0.517176493],[0.0378125,0.8823337,0.517176493],[-0.0378125,0.942458365,0.528863544],[0.0378125,0.942458365,0.528863544],[-0.0328125,0.916951547,0.610533006],[0.0328125,0.916951547,0.610533006],[-0.0328125,0.932902989,0.613633652],[0.0328125,0.932902989,0.613633652],[-0.0328125,0.932097011,0.532616348],[0.0328125,0.932097011,0.532616348],[-0.0328125,0.948048453,0.535716994],[0.0328125,0.948048453,0.535716994],[0.032,0.880457048,0.602639285],[0.04075,0.880457048,0.602639285],[0.032,0.922789721,0.610867923],[0.04075,0.922789721,0.610867923],[0.032,0.895960279,0.522882077],[0.04075,0.895960279,0.522882077],[0.032,0.938292952,0.531110715],[0.04075,0.938292952,0.531110715],[-0.04075,0.880457048,0.602639285],[-0.032,0.880457048,0.602639285],[-0.04075,0.922789721,0.610867923],[-0.032,0.922789721,0.610867923],[-0.04075,0.895960279,0.522882077],[-0.032,0.895960279,0.522882077],[-0.04075,0.938292952,0.531110715],[-0.032,0.938292952,0.531110715]];
gli.gearHitSize={"width":0.14,"height":0.112};
gli.gearCenter=[0,14.51/16,9.08/16]; // sound origin, not a hitbox
gli.shifter=gli.gearCenter;

gli.nativeSeats=[[.45,.337804,.205264],[-.45,.337804,.205264],[.4375,.310202,-1.074038],[-.4375,.310202,-1.074038]];
gli.seats=[[.45,.677804,.299014],[-.45,.677804,.299014],[.4375,.695202,-.949038],[-.4375,.695202,-.949038]];
gli.latches=[[18.793087/16,18.074915/16-.20,.65/16],[-18.793087/16,18.074915/16-.20,.65/16],[18.588807/16,18.403396/16-.20,-18.27/16],[-18.588807/16,18.403396/16-.20,-18.27/16],[0,18.91/16-.14,-47.33/16]];
gli.innerDoorPoints=[[15.53/16,17.81/16,-12.83/16],[-15.53/16,17.81/16,-12.83/16],[15.53/16,17.81/16,8.42/16],[-15.53/16,17.81/16,8.42/16]];
gli.hazardSize={"width":0.074375,"height":0.073875};
gli.hazard=[0.0159537,0.97356689,0.81676276];
gli.hazardFace={"point":[0.0159537,1.01050439,0.81676276],"width":0.054375,"height":0.051875,"tilt":-15,"yaw":13.89558};
gli.headSize={"width":0.145,"height":0.084};
gli.headPoint=[0.818125,0.98675,0.84375];
gli.head=[-gli.headPoint[0],gli.headPoint[1],gli.headPoint[2]];
gli.headFaces=[{"point":[0.835625,1.02875,0.825],"width":0.078125,"height":0.07625},{"point":[0.7753125,1.028125,0.8675],"width":0.045625,"height":0.02625}];
gli.hazardPress=[-0.00260966,-0.00291171,0.01054865];
gli.fuelDoor=[-17/16,18/16,-34.3/16];
gli.exhaust={right:-11/16,up:7.45/16,back:47.5/16};
// Tail outlet centers reconstructed from both 11-segment rims using actual BB ZYX rotation.
gli.exhaustTips=[{"right":-0.6882260387563505,"up":0.46588993044511345,"back":2.976142677539787,"direction":[-0.018245352907760682,0.009861990079544646,0.9997849009906793]},{"right":0.6882260849594435,"up":0.46588991562928045,"back":2.976142688698965,"direction":[0.018245427762527768,0.009861687351973491,0.9997849026107237]}];
gli.front=50.11/16;gli.rear=50.21/16;gli.halfLength=(gli.front+gli.rear)/2;


export function profileFor(entity){return entity?.typeId==='xiyi_jetta:gli_2025'?gli:base;}
export function followerDef(entity,type){
 const def=FOLLOW_TARGETS[type];if(!def)return def;
 if(entity?.typeId==='xiyi_santana:santana'){const pt=({follow_shifter:base.shifter,follow_hazard_switch:base.hazard,follow_headlight_switch:base.headPoint,follow_beam_stalk:base.turnCancel,follow_turn_stalk_upper:base.turnUpper,follow_turn_stalk_lower:base.turnLower,follow_wiper_stalk:base.wiper,follow_ignition_switch:base.ignition,follow_ignition_lock:base.ignitionLock})[type.split(':')[1]];return pt?{...def,point:pt}:def;}
 if(entity?.typeId!=='xiyi_jetta:gli_2025')return def;
 const id=type.split(':')[1];
 const names=['front_l','front_r','rear_l','rear_r'];
 for(let i=0;i<names.length;i++){
  if(id==='follow_seat_'+names[i])return {...def,point:gli.seats[i]};
  if(id==='follow_latch_door_'+names[i]){
   const side=i%2?-1:1,front=i<2,pivot=[side*(front?16.9:16.7)/16,(front?13.7:15.4)/16,(front?-18.8:3.9)/16],center=[side*(front?18.793087:18.588807)/16,(front?18.074915:18.403396)/16,(front?-.65:18.27)/16];
   return {...def,point:gli.latches[i],handle:{pivot,center,angle:side*(front?52:47)}};
  }
 }
 const point=({follow_latch_trunk:gli.latches[4],follow_shifter:gli.shifter,follow_hazard_switch:gli.hazard,follow_headlight_switch:gli.headPoint,follow_beam_stalk:gli.turnCancel,follow_turn_stalk_upper:gli.turnUpper,follow_turn_stalk_lower:gli.turnLower,follow_wiper_stalk:gli.wiper,follow_ignition_switch:gli.ignition,follow_ignition_lock:gli.ignitionLock})[id];
 return point?{...def,point}:def;
}
export function seatAnchor(entity,id,fallback){if(entity?.typeId!=='xiyi_jetta:gli_2025')return fallback;const i=['seat_front_l','seat_front_r','seat_rear_l','seat_rear_r'].indexOf(id.split(':')[1]);return i<0?fallback:gli.seats[i];}
