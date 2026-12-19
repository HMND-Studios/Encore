import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { metal } from './StageHardware.js';

const palette = (...colors) => colors.map((c) => new THREE.Color(c));
// crop = wall width, texture V at deck, projection (hall/room/sky), gain.
// Keep source equipment below the deck. Theater's first photographed stand
// starts at row 375 of 864, so its visible texture ends at row 363.
export const VENUES = {
  garage: {
    crop: [23.3, .15, 1, .94], fog: 0x241415, density: .013, crowd: 112,
    hype: .52, eq: 0, light: .72, colors: palette(0xffbe6a, 0xff9039),
  },
  club: {
    crop: [23.3, .15, 1, .96], fog: 0x210c1e, density: .012, crowd: 258,
    hype: .88, eq: 16, light: .88, colors: palette(0xff1749, 0xeb228f, 0xffab4e),
  },
  theater: {
    crop: [54, .58, 3, .84], fog: 0x27141a, density: .011, crowd: 324,
    hype: .93, eq: 0, light: .86, colors: palette(0xec2030, 0xffb252, 0xffcd80),
  },
  arena: {
    crop: [91, .4, 0, .93], fog: 0x1d121d, density: .009, crowd: 443,
    hype: 1.1, eq: 32, light: 1, colors: palette(0xff992b, 0xff391c, 0xffc96c, 0xe41238),
  },
  stadium: {
    crop: [60, .6, 2, 1.14], fog: 0x101d37, density: .008, crowd: 546,
    hype: 1.25, eq: 32, light: 1.1, colors: palette(0xffb451, 0x368aff, 0x8abfff, 0xffd18b),
  },
};

export function architecture(rig, rooms, { steel, aluminium, vinyl, gold, goldLED, grille, grain }) {
  const timber = metal(0x874221, .05, .78);
  timber.map = grain;
  const velvet = metal(0x9c0a21, .1, .84);
  velvet.map = grain;
  const crimson = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.3,.012,.049) });
  const blue = new THREE.MeshBasicMaterial({ color: new THREE.Color(.038,.31,1.24) });
  const bulb = new THREE.SphereGeometry(.5, 10, 6);
  const fixtures = Object.fromEntries(Object.keys(rooms).map(k => [k, []]));
  const sides = [-1,1];
  function lamp(name, x, y, z) {
    // The gimbal pivots just below the clamp, so its housing stays on the rail.
    rig.slab(vinyl, x, y, z, .39, .37, .43);
    rig.rod(steel, x, y, z, x, y-.41, z, .095);
    fixtures[name].push(new THREE.Vector3(x, y-.37, z));
  }
  function array(x, y, z) {
    for (const dx of [-.6,.6]) rig.rod(steel, x+dx, y, z, x+dx, y-.45, z, .041);
    for (let i = 0; i < 6; i++) {
      const tilt = i*i*.013, depth = z - tilt;
      rig.slab(vinyl, x, y-.69-i*.47, depth, 1.52,.45,.87, null,rig.box,tilt);
      rig.slab(grille,x,y-.69-i*.47, depth+.44,1.37,.38,.03,null,rig.box,tilt);
      rig.slab(gold,x+.61,y-.69-i*.47, depth+.47,.085,.059,.036);
    }
  }
  function barricade(x, span, z) {
    rig.rod(steel,x,-.97,z,x+span,-.97,z,.068);
    rig.rod(steel,x,-2.41,z,x+span,-2.41,z,.058);
    for (let i = 0; i <= 24; i++) {
      const px = x+span*i/24;
      rig.rod(steel,px,-2.55,z,px,-.97,z,i%6===0?.063:.028);
    }
  }

  rig.section = rooms.garage;
  rig.slab(timber,0,6.46,-28,32,.59,.57);
  rig.rod(steel,-15,5.94,-28,15,5.94,-28,.085);
  for (let i = -4; i <= 4; i++) {
    const x = i*3.65;
    rig.slab(timber,x,6.89,-29,.39,.42,16);
    rig.slab(vinyl,x,6.24,-28,.23,.81,.64);
  }
  for (const s of sides) {
    lamp('garage',s*5.94,5.94,-28);
    // The close pit is bounded by short return rails rather than an open void.
    for (const y of [-1.51,-2.13]) rig.rod(steel,s*3.31,y,-21.52,s*3.31,y,-10.55,.047);
    for (let i = 0; i < 5; i++) rig.rod(steel,s*3.31,-2.53,-21.43+i*2.72,s*3.31,-1.5,-21.43+i*2.72,.051);
    for (const [x,z] of [[12.3,-35.7],[15.2,-32.6],[18.5,-29.3]]) {
      rig.slab(timber,s*x,3.12,z,.59,8.24,.72);
      rig.rod(timber,s*x,4.42,z,s*(x-1.92),6.7,z,.18);
      rig.slab(steel,s*x,-.68,z,.67,.7,.76);
    }
    // Caged practicals on the posts and lamp cords under the rafters.
    for (const x of [3.65,10.95,14.6]) {
      const y = x === 10.95 ? 3.41 : 4.7;
      rig.rod(vinyl,s*x,6.33,-28,s*x,y,-28,.022);
      rig.slab(steel,s*x,y+.2,-28,.27,.27,.26);
      rig.slab(goldLED,s*x,y,-28,.26,.42,.26,null,bulb);
      for (const dx of [-.16,.16]) rig.rod(steel,s*x+dx,y+.17,-28,s*x+dx,y-.26,-28,.02);
    }
    // Road cases stored beside the returns.
    for (let i = 0; i < 3; i++) {
      const x = (14.5 + (i%2)*2.34)*s, y = -.32 + (i===2?1.37:0);
      rig.slab(vinyl,x,y,-28.87,2.29,1.33,1.7);
      for (const h of [.59,.23,-.61]) rig.slab(steel,x,y+h,-28,2.29,.06,.1);
      for (const dx of [-.86,.86]) {
        rig.slab(aluminium,x+dx,y+.23,-27.9,.13,.31,.05);
        rig.slab(steel,x+dx*1.24,y,-28,.06,1.31,.09);
      }
    }
  }

  rig.section = rooms.club;
  for (const z of [-26.7,-32.5]) {
    rig.rod(steel,-20,5.31,z,20,5.31,z,.19);
    rig.rod(vinyl,-20,5.65,z,20,5.65,z,.08);
    for (let x = -18; x <= 18; x += 3) rig.slab(vinyl,x,5.4,z,.21,.76,.52);
  }
  for (const s of sides) {
    lamp('club',s*4.85,5.31,-26.7);
    lamp('club',s*10.45,5.31,-26.7);
    barricade(s*3.1,s*12.9,-20.66);
    for (const y of [-1.16,-2.11]) rig.rod(steel,s*3.22,y,-20.66,s*3.22,y,-9.78,.057);
    for (let i = 0; i < 5; i++) rig.rod(steel,s*3.22,-2.53,-20.66+i*2.72,s*3.22,-1.11,-20.66+i*2.72,.06);
    for (const x of [12.5,16.4,19.6]) {
      rig.slab(vinyl,x*s,2.9,-27,.94,7.83,1.12);
      rig.rod(crimson,x*s,-.64,-26.41,x*s,4.69,-26.41,.055);
      rig.rod(steel,x*s,6.1,-35,x*s,6.1,-17,.29);
      rig.rod(crimson,x*s,5.89,-35,x*s,5.89,-17,.059);
      rig.slab(steel,x*s,-.94,-27,1.22,.24,1.24);
    }
    array(s*14.45,5.31,-26.7);
  }

  rig.section = rooms.theater;
  // A stepped gilded arch backed by folded cloth and curved balcony fronts.
  for (const s of sides) {
    for (let i = 0; i < 8; i++) {
      const x = (11.05 + i*.34)*s;
      rig.rod(velvet,x,-1,-32+(i%2)*.31,x-s*.63,6.8,-32.5+(i%2)*.31,.39);
    }
    for (const x of [13.99,14.84]) {
      rig.rod(gold,x*s,-1,-31,x*s,5.52,-31,.29);
      for (const y of [-.88,-.21,4.93,5.27]) rig.slab(gold,x*s,y,-31,.94,.28,1.01);
      for (const dx of [-.14,.14]) rig.rod(aluminium,x*s+dx,-.18,-30.74,x*s+dx,4.87,-30.74,.025);
    }
    // Follow the sloping front lips in the theater plate.
    for (const base of [-.21,4.96]) {
      for (let i=0; i<11; i++) {
        const x=(15.7+i)*s, y=base+i*.439, z=-35.8+.032*i*i;
        const nz = -35.8+.032*(i+1)*(i+1);
        rig.rod(gold,x,y,z,x+s,y+.439,nz,.096);
        rig.rod(gold,x,y-.18,z,x+s,y+.259,nz,.044);
        if (i%3===2) {
          rig.rod(gold,x,y,z,x,y+.46,z,.038);
          rig.slab(goldLED,x,y+.51,z,.14,.23,.14,null,bulb);
        }
      }
    }
    for (let i = 0; i < 11; i++) {
      const x = s*(3.83+i*.97);
      rig.slab(gold,x,-.95,-21.76,.4,.13,.29);
      rig.slab(goldLED,x,-.86,-21.76,.22,.1,.17,null,bulb);
    }
    rig.rod(steel,s*2.9,5.2,-33,s*11.5,5.2,-33,.11);
    for (const x of [4.42,8.67]) {
      lamp('theater',s*x,5.2,-33);
      rig.rod(steel,s*x,5.2,-33,s*x,7.6,-31,.045);
    }
  }
  for (let i = 0; i < 48; i++) {
    const a = i*Math.PI/48, b = (i+1)*Math.PI/48;
    for (const [r,z,w] of [[14.9,-31,.32],[14.42,-30.87,.13],[14.1,-30.81,.07]]) {
      const h = 2.65 + r - 14.9;
      rig.rod(gold,r*Math.cos(a),5.24+h*Math.sin(a),z,r*Math.cos(b),5.24+h*Math.sin(b),z,w);
    }
    rig.slab(goldLED,14.7*Math.cos(a),5.24+2.49*Math.sin(a),-30.65,.094,.094,.094,null,bulb);
  }

  rig.section = rooms.arena;
  // A raked oval, hung on cables. Rear lamps on the high arc flare above
  // foreground lights instead of projecting onto exactly the same height.
  const ring = (a) => new THREE.Vector3(14*Math.cos(a),6.2-1.51*Math.sin(a),-29+6*Math.sin(a));
  for (let i = 0; i < 48; i++) {
    const p=ring(i*Math.PI/24), q=ring((i+1)*Math.PI/24);
    rig.rod(steel,p.x,p.y,p.z,q.x,q.y,q.z,.156);
    rig.rod(goldLED,p.x,p.y-.11,p.z+.096,q.x,q.y-.11,q.z+.096,.046);
    rig.rod(aluminium,p.x,p.y+.49,p.z,q.x,q.y+.49,q.z,.067);
    rig.rod(steel,p.x,p.y,p.z,q.x,q.y+.49,q.z,.044);
    if (i%6===0) rig.rod(steel,p.x,p.y,p.z,p.x,17,p.z,.054);
    if ([3,9,15,21,27,33,39,45].includes(i)) lamp('arena',p.x,p.y,p.z);
  }
  for (const s of sides) {
    array(s*14,6.2,-29);
    for (let i = 0; i < 4; i++) {
      const x = s*(15.7+i*1.18), z = -30+i*.77, h = 6.8-i*.95;
      rig.slab(vinyl,x,h/2-1,z,1.07,h,.65);
      for (let j = 0; j < 14; j++) {
        rig.slab(j%4===0?goldLED:crimson,x,-.85+j*h/14,z+.34,.88,h/24,.037);
      }
    }
  }

  rig.section = rooms.stadium;
  for (const s of sides) {
    const x = s*14.6;
    for (const dx of [-.53,.53]) {
      for (const dz of [-.51,.51]) rig.rod(steel,x+dx,-1,-29+dz,x+dx,7.8,-29+dz,.116);
      for (let i = 0; i < 8; i++) {
        rig.rod(aluminium,x+dx,-.9+i,-28.5,x-dx,.1+i,-28.5,.046);
      }
      rig.rod(blue,x+dx,-.81,-28.35,x+dx,7.31,-28.35,.047);
    }
    rig.rod(steel,x-s*2.84,6.59,-29,x+s*2.74,6.59,-29,.162);
    rig.rod(steel,x,5.08,-29,x+s*2.71,6.59,-29,.084);
    array(s*16.44,6.59,-29);
    lamp('stadium',s*12.14,6.59,-29);
    rig.slab(vinyl,x,7.63,-29,2.93,.99,1.34);
    for (let i = -3; i <= 3; i++) for (const y of [7.46,7.82]) {
      rig.slab(goldLED,x+i*.367,y,-28.3,.25,.24,.09,null,bulb);
    }
    for (const y of [4.33,6.16]) {
      rig.rod(steel,s*14.6,y,-29,s*8,y,-33,.087);
      lamp('stadium',s*8,y,-33);
    }
    rig.rod(steel,s*8,4.33,-33,s*8,6.16,-33,.085);
    rig.rod(steel,s*8,6.16,-33,s*14.6,7.26,-29,.048);
  }

  for (const name of ['arena','stadium']) {
    rig.section = rooms[name];
    for (const s of sides) {
      for (let i=0; i<30; i++) {
        const x=i*s, nx=x+s;
        const y=5.12*(x/30)**2, z=-36.11+x*x*.0105;
        const ny=5.12*(nx/30)**2, nz=-36.11+nx*nx*.0105;
        for (const h of [.42,1.84,3.26]) {
          rig.rod(vinyl,x,y+h,z,nx,ny+h,nz,.099);
          rig.rod(name==='arena'?crimson:blue,x,y+h,z+.11,nx,ny+h,nz+.11,.031);
        }
      }
    }
  }
  return fixtures;
}

// Share the kick decal draw with the overhead LED board in large rooms.
export function bandSign(parent, material) {
  const head = new THREE.PlaneGeometry(1.38, 1.38).translate(0, 1.14, -31.615);
  const board = new THREE.PlaneGeometry(8.2, 1.88).translate(0, 4.87, -34.2);
  for (const [plane, x, width] of [[head, 0, .25], [board, .25, .75]]) {
    const uv = plane.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setX(i, x + uv.getX(i) * width);
  }
  const geometry = mergeGeometries([head, board]);
  parent.add(new THREE.Mesh(geometry, material));
  return (venue, preview) => {
    const jumbo = preview ? preview === 'stageRig' : venue === 'arena' || venue === 'stadium';
    geometry.setDrawRange(0, jumbo ? 12 : 6);
  };
}
