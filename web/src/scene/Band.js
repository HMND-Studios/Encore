import * as THREE from 'three';
import { guitarId, stageGuitar } from './Guitars3D.js';

const black = 0x18151e, leather = 0x39242a, metal = 0xd9c7ab, gold = 0xffb662;
const lead = { skin:0xd1906c, shirt:0x382844, vest:0x36527e, jeans:0x302d41, hair:0x2f161e, trim:0xe2a751 };
const bass = { skin:0x955035, shirt:0x1d1929, vest:0x9d322a, jeans:0x2d354b, hair:0x190f16, trim:0xd78b59 };
const drums = { skin:0xbb7755, shirt:0x76604b, vest:0x2d333e, hair:0x361e18, trim:0xe54932 };
const idle = {};

// One transform per piece, with cloth and plated hardware batched separately.
// Profiles run from the waist to the collar, or from the chin to the crown.
export function band(parent) {
  const fabric = new THREE.MeshStandardMaterial({ roughness:.76, envMapIntensity:.27 });
  const finish = new THREE.MeshStandardMaterial({ roughness:.28, metalness:.38, envMapIntensity:.68 });
  const shade = new THREE.Color(), pose = new THREE.Object3D();
  const up = new THREE.Vector3(0,1,0), direction = new THREE.Vector3();
  const reach = new THREE.Vector3(), elbow = new THREE.Vector3();
  const batches = [];
  let paint = true;
  function batch(geometry, limit, material = fabric) {
    const m = new THREE.InstancedMesh(geometry, material, limit);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false;
    m.count = 0;
    batches.push(m);
    parent.add(m);
    return m;
  }
  function profile(points) {
    return batch(new THREE.LatheGeometry(points.map(([x,y])=>new THREE.Vector2(x,y)),12),3);
  }
  const torso = profile([[.03,0],[.34,.02],[.339,.34],[.425,.78],[.477,1.01],[.41,1.16],[.208,1.265],[.1,1.28]]);
  const face = profile([[.02,-.295],[.12,-.277],[.21,-.162],[.247,.012],[.239,.17],[.186,.242],[.04,.266]]);
  const soft = batch(new THREE.SphereGeometry(1,9,6), 96);
  const hard = batch(new THREE.BoxGeometry(), 112, finish);
  const limb = batch(new THREE.CylinderGeometry(.87,1,1,9), 88);
  let guitar = stageGuitar('sunburst');
  const guitars = batch(guitar.geometry, 2, guitar.material);

  function place(m, color) {
    if (paint) m.setColorAt(m.count, shade.setHex(color));
    pose.updateMatrix();
    m.setMatrixAt(m.count++,pose.matrix);
  }
  function part(m, color, x,y,z, w,h,d, angle = 0) {
    pose.position.set(x,y,z);
    pose.scale.set(w,h,d);
    pose.rotation.set(0,0,angle);
    place(m,color);
  }
  function bone(color,x,y,z, bx,by,bz, radius) {
    direction.set(bx-x,by-y,bz-z);
    pose.scale.set(radius,direction.length(),radius);
    pose.position.set((x+bx)/2,(y+by)/2,(z+bz)/2);
    pose.quaternion.setFromUnitVectors(up,direction.normalize());
    place(limb,color);
  }

  function upper(player,x,y,z,lean,nod) {
    const head=x+lean, chin=y+1.602+nod, turn=-lean*.9;
    part(torso,player.vest,x,y,z,1,.98,.661,turn);
    // Open jacket with a T-shirt, lapels, shoulder seams and brass snap.
    part(soft,player.shirt,x+lean*.55,y+.674,z+.22,.201,.56,.091,turn);
    for(let s=-1;s<=1;s+=2) {
      bone(leather,head+s*.215,y+1.192,z+.19,x+lean*.52+s*.135,y+.53,z+.265,.034);
      part(soft,player.vest,head+s*.41,y+1.015,z,.184,.191,.196,turn);
    }
    part(hard,player.trim,head+.236,y+.953,z+.256,.094,.069,.033,turn);
    bone(player.skin,head,y+1.14,z,head,chin,z+.074,.139);
    part(face,player.skin,head,chin,z+.077,1,1,1.09,turn);
    part(soft,player.skin,head,chin-.066,z+.334,.046,.068,.055);
    part(soft,player.hair,head,chin+.118,z-.031,.27,.245,.261,turn);
    for(let side=-1;side<=1;side+=2) {
      part(soft,player.skin,head+side*.236,chin-.022,z+.064,.047,.087,.06);
      part(hard,black,head+side*.103,chin+.019+side*turn*.087,z+.323,.158,.069,.039,turn);
    }
    part(hard,metal,head,chin+.034,z+.342,.068,.018,.019,turn);
    if(player===lead) {
      for (let s=-1;s<=1;s+=2) {
        part(soft,lead.hair,head+s*.243,chin-.13,z,.126,.47,.17,s*.154+turn);
        part(soft,0x602737,head+s*.287,chin-.355,z+.068,.093,.276,.11,s*.25+turn);
      }
      part(soft,lead.hair,head-.129,chin+.238,z+.168,.237,.172,.162,.41+turn);
    } else if(player===bass) {
      part(soft,bass.hair,head+.062,chin+.257,z+.024,.292,.199,.283,turn+.3);
      part(soft,bass.hair,head,chin-.213,z+.175,.197,.145,.156,turn);
    } else {
      part(soft,drums.trim,head,chin+.126,z+.026,.295,.063,.313,turn);
    }
  }

  // Solve a two-link arm from shoulder to the exact instrument contact.
  // The elbow bends in the plane containing the wrist and an outward pole.
  function arm(player,side,x,y,z,hx,hy,hz) {
    reach.set(hx-x,hy-y,hz-z);
    const half=reach.length()*.5;
    reach.normalize();
    elbow.set(side*.69,-1,-.18);
    elbow.addScaledVector(reach,-elbow.dot(reach)).setLength(Math.sqrt(Math.max(0,.655**2-half**2)));
    const ex=(x+hx)*.5+elbow.x, ey=(y+hy)*.5+elbow.y, ez=(z+hz)*.5+elbow.z;
    bone(player.vest,x,y,z,ex,ey,ez,.142);
    part(soft,player.vest,ex,ey,ez,.123,.121,.127);
    bone(player.skin,ex,ey,ez,hx,hy,hz,.096);
    bone(leather,hx+(ex-hx)*.29,hy+(ey-hy)*.29,hz+(ez-hz)*.29,hx,hy,hz,.095);
    part(soft,player.skin,hx,hy,hz,.112,.117,.083,-side*.29);
  }

  function guitarist(s,t,beat,drive,fret,pick,bend,salute) {
    const player = s<0 ? lead : bass;
    const x = s*5.44, z = -25.77;
    const sway=Math.sin(t*1.7+s*.8), strike=Math.sin(beat*Math.PI*2+s*.23);
    const lean=-.14*s+(sway*.143+.045*strike)*drive;
    const y=.67+drive*(.051*strike-.061)-.08*salute;
    for (let i=-1;i<=1;i+=2) {
      const foot=x+i*(s===1?.56:.72);
      const knee=x+i*(.454+.041*strike*drive), kneeZ=z+.14+i*s*.18;
      bone(player.jeans,x+i*.186,y,z,knee,-.094,kneeZ,.199);
      part(soft,player.jeans,knee,-.094,kneeZ,.178,.199,.17);
      bone(player.jeans,knee,-.094,kneeZ,foot,-.85,z,.159);
      bone(black,foot,-.842,z,foot*.67+knee*.33,-.587,z*.67+kneeZ*.33,.163);
      part(soft,leather,foot,-.86,z+.114,.195,.124,.338);
      part(hard,black,foot,-.966,z+.106,.354,.061,.596);
    }
    part(soft,player.jeans,x,y,z,.391,.249,.262);
    part(soft,leather,x,y+.146,z,.394,.083,.278);
    upper(player,x,y,z,lean,.069*strike*drive);

    const angle=s*(.41+drive*.089*sway+(s>0?.07:0)+.49*salute+.12*bend);
    const gx=x-.23*s+lean*.57, gy=y+.124+.042*strike*drive, gz=z+.424;
    const dx=s*Math.cos(angle),dy=s*Math.sin(angle);
    bone(leather,x+s*.37+lean,y+1.19,z+.17,gx-.32*dx,gy-.32*dy,gz,.071);
    pose.position.set(gx, gy, gz+.073);
    pose.rotation.set(0, 0, angle - s*Math.PI/2);
    pose.scale.set(.455, s > 0 ? .505 : .45, .5);
    place(guitars, 0xffffff);
    for(let i=-1;i<=1;i+=2) {
      const hand=i===1 ? 1.223+(.5-fret)*.551*drive : -.074;
      const stroke=i<0 ? (.136*strike*drive-.147*pick) : .025*bend*Math.sin(beat*18.85);
      const hx=gx+dx*hand-stroke*dy*s, hy=gy+dy*hand+stroke*dx*s;
      const shoulder=x+i*s*.425+lean;
      const raise=i===1?0:salute;
      arm(player,i*s,shoulder,y+1.03,z,
        THREE.MathUtils.lerp(hx,shoulder-s*.398,raise),
        THREE.MathUtils.lerp(hy,y+2.198,raise),gz+.219-.351*raise);
    }
  }

  return (t,beat,drive,controls=idle) => {
    const { fret=.5, pick=0, bend=0, salute=0, instrument='guitar' } = controls;
    const id = guitarId(controls.guitar);
    if (guitar.id !== id) {
      guitar.geometry.dispose();
      guitar.material.dispose();
      guitar = stageGuitar(id);
      guitars.geometry = guitar.geometry;
      guitars.material = guitar.material;
    }
    guitar.time.value = t;
    guitar.heat.value = .63*(controls.pulse || 0) + .55*(controls.energy || 0);
    for (const m of batches) m.count=0;
    const playLead = instrument==='guitar' || instrument==='full';
    const playBass = instrument==='bass' || instrument==='full';
    guitarist(-1,t,beat,drive,playLead?fret:.5+.49*Math.sin(t*3.1),playLead?pick:0,playLead?bend:0,salute);
    guitarist(1,t,beat,drive,playBass?fret:.5+.48*Math.sin(t*2.5),playBass?pick:0,playBass?bend:0,salute);
    const stroke=Math.cos(beat*Math.PI*2)*drive;
    upper(drums,0,1.37,-33.46,.079*stroke,.064*stroke);
    for(let s=-1;s<=1;s+=2) {
      // Alternating eighth notes. The tips land on the snare and ride.
      const accent=instrument==='drums' || instrument==='full' ? Math.min(1,pick) : 0;
      const lift=.5*(drive+s*stroke)*(1-salute)*(1-accent);
      const hx=s*((s<0?.793:.924)-.387*salute);
      const hy=(s<0?2.01:3.21)+.29*lift+salute*(s<0?1.24:.08);
      const hz=s<0?-33.032:-33.188;
      arm(drums,s,.43*s+.079*stroke,2.4,-33.46,hx,hy,hz);
      const angle=(s<0?-.447:-.36)+lift*1.15+salute*1.52;
      const span=.731*Math.cos(angle);
      bone(gold,hx,hy,hz,hx+s*span*(s<0?.687:.92),hy+.731*Math.sin(angle),hz+span*(s<0?.727:.392),.027);
    }
    for(const m of batches) m.instanceMatrix.needsUpdate=true;
    paint=false;
  };
}
