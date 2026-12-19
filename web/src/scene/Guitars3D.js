import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { Hardware } from './Hardware.js';
import { metal } from './StageHardware.js';

// The origin is the picking hand. +Y points up the neck and +Z faces the
// audience. The same outline drives the carved rim, binding and face.
const outlines = {
  sunburst(s) {
    s.moveTo(-.15, .71);
    s.bezierCurveTo(-.54, .63, -.39, 1.41, -.72, 1.32);
    s.bezierCurveTo(-1.09, 1.19, -.68, .53, -.69, .24);
    s.bezierCurveTo(-.69, -.07, -1.04, -.3, -.99, -.79);
    s.bezierCurveTo(-.91, -1.58, .86, -1.5, .94, -.74);
    s.bezierCurveTo(1, -.25, .62, -.12, .66, .28);
    s.bezierCurveTo(.7, .49, .95, .8, .75, .91);
    s.bezierCurveTo(.51, 1.01, .49, .34, .15, .54);
  },
  crimson_v(s) {
    s.moveTo(-.16, .95);
    s.lineTo(-.32, .77);
    s.lineTo(-1.14, -1.42);
    s.quadraticCurveTo(-1.16, -1.57, -1, -1.47);
    s.lineTo(-.11, -.57);
    s.quadraticCurveTo(0, -.48, .11, -.57);
    s.lineTo(1, -1.47);
    s.quadraticCurveTo(1.16, -1.57, 1.14, -1.42);
    s.lineTo(.32, .77);
    s.lineTo(.16, .95);
  },
  gilded_archtop(s) {
    s.moveTo(-.15, .95);
    s.bezierCurveTo(-.45, .8, -.42, 1.31, -.66, 1.19);
    s.bezierCurveTo(-1.05, .95, -.64, .61, -.67, .28);
    s.bezierCurveTo(-.68, .04, -1.09, -.13, -1.04, -.78);
    s.bezierCurveTo(-.94, -1.74, .94, -1.74, 1.04, -.78);
    s.bezierCurveTo(1.09, -.13, .68, .04, .67, .28);
    s.bezierCurveTo(.64, .61, 1.05, .95, .66, 1.19);
    s.bezierCurveTo(.42, 1.31, .45, .8, .15, .95);
  },
  molten_obsidian(s) {
    s.moveTo(-.14, .84);
    s.bezierCurveTo(-.53, .69, -.75, 1.13, -.65, 1.59);
    s.quadraticCurveTo(-1.05, 1.24, -.89, .75);
    s.lineTo(-.72, .15);
    s.lineTo(-1.05, -.61);
    s.bezierCurveTo(-1.19, -1.68, .57, -1.35, .88, -1.14);
    s.lineTo(1, -.54);
    s.lineTo(.63, .08);
    s.bezierCurveTo(.5, .39, 1, .62, .69, 1.11);
    s.quadraticCurveTo(.35, .46, .14, .6);
  },
  overdrive_titanium(s) {
    s.moveTo(-.14, .81);
    s.quadraticCurveTo(-.69, .59, -.7, 1.49);
    s.bezierCurveTo(-1.22, 1.11, -.65, .58, -.7, .02);
    s.lineTo(-.97, -.54);
    s.quadraticCurveTo(-1.04, -1.11, -.39, -1.34);
    s.lineTo(-.21, -1.19);
    s.lineTo(.21, -1.19);
    s.lineTo(.39, -1.34);
    s.quadraticCurveTo(1.04, -1.11, .97, -.54);
    s.lineTo(.63, .08);
    s.quadraticCurveTo(.86, .73, .65, 1.08);
    s.quadraticCurveTo(.5, .35, .14, .55);
  },
};

export const guitarId = id => Object.hasOwn(outlines, id) ? id : 'sunburst';

function polygon(points, offset = 0) {
  const path = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y + offset)));
  path.closePath();
  return path;
}

function carve(path, depth, bevel, detail = true) {
  return new THREE.ExtrudeGeometry(path, {
    depth, bevelThickness: Math.min(.035, bevel), bevelSize: bevel,
    bevelSegments: detail ? 4 : 1, curveSegments: detail ? 14 : 5,
  });
}

function wire(points, radius, closed = false) {
  const path = new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)), closed);
  return new THREE.TubeGeometry(path, Math.max(12, points.length * 2), radius, 5, closed);
}

const grain = `
  float fleck(vec2 p) {
    vec3 a = fract(p.xyx * vec3(.1031,.103,.0973));
    a += dot(a, a.yzx+33.33);
    return fract((a.x+a.y)*a.z);
  }
  float grain(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f*f*(3.-2.*f);
    return mix(mix(fleck(i),fleck(i+vec2(1,0)),f.x),
               mix(fleck(i+vec2(0,1)),fleck(i+1.),f.x),f.y);
  }`;

// Distance between the nearest two warped cell boundaries. The network
// stays fixed to the carving while heat travels underneath the crust.
const magma = `
  float fissure(vec2 p) {
    p += .19*vec2(grain(p*2.),grain(p*2.+14.)) + .075*grain(p*9.);
    vec2 nearest = vec2(9.);
    for (int j=-1;j<=1;j++) for (int i=-1;i<=1;i++) {
      vec2 n = vec2(i,j), cell = floor(p)+n;
      vec2 r = n + .14 + .72*vec2(fleck(cell),fleck(cell+6.71))-fract(p);
      float d = dot(r,r);
      nearest = vec2(min(nearest.x,d),min(nearest.y,max(nearest.x,d)));
    }
    return sqrt(nearest.y)-sqrt(nearest.x);
  }`;

const finishes = {
  sunburst: `
    float rings = p.x*82. + 4.*sin(p.y*3.+p.x) + 9.*grain(p*2.);
    float edge = length((p+vec2(.025,.23))*vec2(1.04,.82));
    vec3 burst = mix(vec3(.98,.42,.042),vec3(.52,.061,.009),smoothstep(.18,.8,edge));
    burst = mix(burst,vec3(.049,.009,.006),smoothstep(.68,1.12,edge));
    float wear = smoothstep(.78,.93,grain(p*16.)+.14*grain(p*68.))*smoothstep(.84,1.07,edge);
    diffuseColor.rgb = mix(burst*(.87+.10*sin(rings)+.15*grain(p*vec2(125.,6.))),vec3(.41,.19,.061),wear);`,
  crimson_v: `
    diffuseColor.rgb = vec3(.54,.009,.023)*(.77+.22*grain(p*vec2(32.,340.))+.24*fleck(floor(p*190.)));`,
  gilded_archtop: `
    diffuseColor.rgb = vec3(.013,.011,.017)*(.72+.54*grain(p*vec2(112.,5.)));`,
  molten_obsidian: `
    float gap = fissure(p*2.14);
    float heat = .58+.42*sin(3.*p.y+4.*p.x+uTime*1.8);
    float lava = exp(-gap*42.)+.28*exp(-gap*9.);
    float core = 1.-smoothstep(.004,.028,gap);
    diffuseColor.rgb = vec3(.024,.021,.025)*(.35+.72*grain(p*45.)+.74*grain(p*6.));
    totalEmissiveRadiance += (vec3(1.6,.083,.003)*lava+vec3(1.,.41,.04)*core*heat)
      *(.53+heat*.54+uHeat);`,
  overdrive_titanium: `
    vec2 twill = vec2(p.x+p.y,p.y-p.x)*22.;
    float over = step(1.,mod(floor(twill.x)+floor(twill.y),2.));
    float weave = sin(mix(fract(twill.x),fract(twill.y),over)*3.1416);
    diffuseColor.rgb = vec3(.025,.033,.046)*(.4+weave*(.74+.84*over));`,
};

function finish(id, time, heat, stage = false) {
  const material = new THREE.MeshPhysicalMaterial({
    metalness: id === 'crimson_v' ? .56 : .16,
    roughness: id === 'molten_obsidian' ? .72 : .33,
    clearcoat: id === 'molten_obsidian' ? .12 : .78, clearcoatRoughness: .24, envMapIntensity: 1.45,
  });
  material.vertexColors = stage;
  material.customProgramCacheKey = () => id + (stage ? '-stage' : '-vault');
  material.onBeforeCompile = shader => {
    shader.uniforms.uTime = time;
    shader.uniforms.uHeat = heat;
    shader.vertexShader = `
      ${stage ? 'attribute float finishMask;' : ''}
      varying vec3 carved;
    ` + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      carved = vec3(position.xy, ${stage ? 'finishMask' : '1.'});
    `);
    shader.fragmentShader = `
      varying vec3 carved;
      uniform float uTime, uHeat;
      ${grain}
      ${id === 'molten_obsidian' ? magma : ''}
    ` + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      if (carved.z > .5) {
        vec2 p = carved.xy;
        ${finishes[id]}
      }
    `);
  };
  return material;
}

// A pair of reflected strip lights sweeps over the metal as it turns.
// Object-space grain stays aligned across the guard, pickups and rim.
function brushedMetal() {
  const material = new THREE.MeshStandardMaterial({ metalness: .76, roughness: .3, envMapIntensity: 1.6 });
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec2 plate;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\nplate = position.xy;');
    shader.fragmentShader = `
      varying vec2 plate;
      ${grain}
    ` + shader.fragmentShader.replace('#include <opaque_fragment>', `
      vec3 reflectDir = reflect(-normalize(vViewPosition), normal);
      float ridge = plate.y + .46*plate.x + .42*reflectDir.x - .2*reflectDir.y;
      float softbox = .62*exp(-abs(ridge-.18)*7.) + .51*exp(-abs(ridge+.46)*18.);
      float brush = grain(plate*vec2(13.,145.));
      outgoingLight *= .64 + .31*brush;
      outgoingLight += diffuseColor.rgb*(.07 + softbox + .2*brush);
      #include <opaque_fragment>
    `);
  };
  return material;
}

const dark = 0x17161a, chrome = 0xe1e6ed, gold = 0xf1b757, bronze = 0xa77438;
const pearl = 0xffebbf, plasma = 0x00d8ff, ember = 0xff6a1a;

// At band distance combine both instruments in one instanced draw. Bake
// the small hardware into vertex colors and shade just the wood with GLSL.
export function stageGuitar(id) {
  id = guitarId(id);
  const parts = new Hardware(), shape = new THREE.Shape();
  outlines[id](shape);
  shape.closePath();
  const body = carve(shape, .17, .035, false);
  parts.add(body, 0xffffff, 0, 0, -.085);
  const alloy = id === 'gilded_archtop' ? gold : chrome;
  const accent = id === 'overdrive_titanium' ? plasma : id === 'molten_obsidian' ? ember : alloy;
  parts.box(0x9a6835,0,2.23,.03,.334,3.7,.19);
  parts.box(dark,0,2.28,.132,.291,3.62,.06);
  parts.box(id === 'sunburst' ? 0xdba55b : dark,0,4.45,.031,.371,.84,.18,.07);
  if (id === 'crimson_v' || id === 'sunburst') {
    const guard = polygon([[-.17,.5],[-.48,-.28],[.36,-.38],[.19,.5]]);
    parts.add(new THREE.ShapeGeometry(guard), id === 'sunburst' ? pearl : 0x82808a,0,0,.13);
  }
  for (let i=0; i<15; i++) parts.box(i%3 ? alloy : accent,0,.61+i*.24,.175,.31,i%3 ? .024 : .064,.014);
  for (const y of [-.33,-.06,.34]) parts.box(alloy,0,y,.17,.47,.115,.055);
  for (const side of [-1,1]) {
    for (let i=0; i<3; i++) parts.box(alloy,side*.22,4.19+i*.24,.05,.18,.087,.06);
    parts.box(chrome,side*.074,1.93,.204,.014,4.5,.019);
    if (id === 'gilded_archtop') parts.box(gold,side*.55,-.2,.127,.05,.59,.016,side*.32);
    if (id === 'overdrive_titanium') parts.box(plasma,side*.76,-.45,.13,.065,.49,.02,side*.36);
  }
  const geometry = parts.geometry();
  const mask = new Float32Array(geometry.attributes.position.count);
  mask.fill(1, 0, body.attributes.position.count);
  geometry.setAttribute('finishMask', new THREE.BufferAttribute(mask, 1));
  const time = { value: 0 }, heat = { value: 0 };
  return { id, geometry, material: finish(id, time, heat, true), time, heat };
}

export function buildGuitar(id) {
  id = guitarId(id);
  const sun = id === 'sunburst', v = id === 'crimson_v', arch = id === 'gilded_archtop';
  const titan = id === 'overdrive_titanium', hot = id === 'molten_obsidian';
  const group = new THREE.Group();
  group.name = id;
  const time = { value: 0 }, heat = { value: 0 };
  const plate = new Hardware(), trim = new Hardware(), glow = new Hardware();
  const alloy = arch ? gold : hot ? 0x948884 : chrome;
  const binding = arch ? gold : v ? 0xff9d46 : titan ? chrome : 0xbc7139;
  const wood = sun || v ? 0x54271e : 0x211e24;
  function pin(parts, color, x, y, z, radius, height = .028) {
    parts.add(new THREE.CylinderGeometry(radius * .87, radius, height, 14)
      .rotateX(Math.PI/2), color, x, y, z);
  }
  function rim(path, color, radius, z) {
    const points = path.getSpacedPoints(96).slice(0, -1).map(p => [p.x, p.y, z]);
    plate.add(wire(points, radius, true), color);
  }

  const outline = new THREE.Shape();
  outlines[id](outline);
  outline.closePath();
  if (arch) {
    // A real aperture through the top with a dark cavity beneath.
    for (const side of [-1, 1]) {
      const f = new THREE.Shape();
      f.moveTo(side*.44, .2);
      f.bezierCurveTo(side*.31,.27, side*.5,.43, side*.54,.18);
      f.bezierCurveTo(side*.6,-.08, side*.51,-.28, side*.78,-.49);
      f.bezierCurveTo(side*.88,-.43, side*.87,-.67, side*.7,-.57);
      f.bezierCurveTo(side*.51,-.36, side*.49,-.25, side*.44,.2);
      f.closePath();
      outline.holes.push(f);
      rim(f, gold, .009, .123);
    }
    trim.add(new THREE.ShapeGeometry(new THREE.Shape(outline.getPoints(12))), 0x060406, 0, 0, -.092);
  }
  if (titan) plate.add(carve(outline, .09, .095), 0xb8c6d1, 0, 0, -.096);
  const body = new THREE.Mesh(carve(outline, .17, .035), finish(id, time, heat));
  body.position.z = -.085;
  group.add(body);
  if (!hot) rim(outline, binding, arch ? .021 : .012, .119);
  if (sun || v || arch) {
    const guard = polygon(sun ? [[-.17,.6],[-.38,.43],[-.32,-.19],[-.17,-.4],[.23,-.56],
      [.71,-.53],[.52,.14],[.63,.64],[.37,.43],[.17,.44]] : v ?
      [[-.24,.67],[-.72,-.72],[-.29,-.3],[.23,-.3],[.9,-1.06],[.23,.67]] :
      [[.15,.64],[.37,.61],[.52,.35],[.58,-.04],[.23,.01]]);
    const guardGeo = carve(guard, .016, .009);
    if (sun) trim.add(guardGeo, pearl, 0, 0, .128);
    else plate.add(guardGeo, v ? 0x82808a : 0x231f1e, 0, 0, .128);
    rim(guard, arch ? gold : chrome, .008, .151);
    for (const p of guard.getPoints().slice(0,-1)) pin(plate, alloy, p.x*.93, p.y*.9, .157, .019);
  }
  if (titan) {
    for (const side of [-1,1]) {
      for (const arc of [[[.74,-.26],[.92,-.67],[.76,-1],[.56,-1.17]], [[.66,.21],[.72,.56],[.69,.82]]]) {
        glow.add(wire(arc.map(([x,y]) => [side*x, y, .123]), .024), plasma);
      }
    }
    plate.add(carve(polygon([[-.24,-.4],[-.2,-1.18],[.2,-1.18],[.24,-.4]]),.02,.01),0x9cabb8,0,0,.132);
  }

  // Tapered neck, binding, nut and individual frets spaced by semitone.
  const nut = 4.05, strings = 6;
  const neck = polygon([[-.16,.51],[-.11,nut],[.11,nut],[.16,.51]]);
  trim.add(carve(neck,.135,.017), wood, 0, 0, -.026);
  trim.add(carve(neck,.043,.005), sun || v ? 0x462619 : 0x191618, 0, 0, .123);
  for (const side of [-1, 1]) {
    plate.box(arch ? gold : 0xbda07e, side*.135, (nut+.51)/2, .162, .016, nut-.51, .018, side*.014);
  }
  plate.box(pearl, 0, nut, .186, .24, .042, .046);
  const count = hot || titan ? 24 : 22;
  const fretY = n => nut - (nut - .54) * (1 - 2 ** (-n/12)) / (1 - 2 ** (-count/12));
  for (let i = 1; i <= count; i++) {
    const y = fretY(i), center = (y + fretY(i-1)) / 2;
    plate.box(alloy, 0, y, .172, .22+.1*(nut-y)/(nut-.54), .011, .014);
    if (![1,3,5,7,9,12,15,17,19,21,24].includes(i)) continue;
    if (arch) {
      plate.box(pearl, 0, center, .172, .149, Math.min(.1,center-y), .01);
      plate.box(bronze, 0, center, .179, .166, .009, .005, -.4);
    } else if (titan) {
      for (const s of [-1,1]) glow.box(plasma, s*.04, center, .177, .095, .043, .01, s*.38);
    } else {
      for (const x of i%12 ? [0] : [-.067,.067]) pin(hot ? glow : trim, hot ? ember : pearl, x, center, .173, .019, .009);
    }
  }

  const head = polygon(sun ? [[-.1,0],[-.17,.13],[-.17,.73],[-.1,.86],[.11,.85],[.19,.72],[.12,.54],[.1,0]]
    : arch ? [[-.105,0],[-.208,.17],[-.23,.75],[0,.81],[.23,.75],[.208,.17],[.105,0]]
    : v ? [[-.11,0],[-.26,.16],[-.06,.8],[.06,.8],[.26,.16],[.11,0]]
    : [[-.11,0],[-.217,.16],[-.21,.67],[.205,.91],[.163,.14],[.11,0]], nut);
  trim.add(carve(head,.116,.021), v ? 0x9d1126 : sun ? 0xd9a164 : dark, 0, 0, -.01);
  rim(head, binding, .012, .127);
  (titan ? glow : plate).box(titan ? plasma : alloy, 0, nut+.47, .131, .076, .076, .02, Math.PI/4);

  // Pole pieces, surrounds and saddles sit below the string plane.
  const bridgeY = -.32;
  for (const y of sun ? [.38,.14,-.103] : [.35,-.084]) {
    const h = sun ? .103 : .207;
    plate.box(dark, 0, y, .164, .47, h+.05, .043);
    plate.add(new RoundedBoxGeometry(.422,h,.044,1,.018), alloy, 0,y,.186);
    for (const side of [-1,1]) pin(plate, chrome, side*.223, y, .191, .011, .015);
    if (titan) glow.box(plasma, 0, y, .207, .36, .023, .009);
    for (let i = 0; i < strings; i++) {
      pin(plate, dark, (i/(strings-1)-.5)*.315, y+(sun?0:.052), .205, .017, .007);
    }
  }
  plate.box(dark, 0, bridgeY, .161, .51, .14, .05);
  plate.add(new RoundedBoxGeometry(.48,.093,.048,1,.02), alloy, 0,bridgeY,.184);
  if (v || arch) plate.box(alloy, 0, arch ? -.77 : -.44, .17, .447, .089, .075);
  if (arch) {
    plate.box(gold, 0, -1.4, .157, .205, .092, .08);
    // Inlaid scrolls at the shoulders mirror the brass trapeze tail.
    for (const side of [-1,1]) {
      const scroll = [[.56,1.06],[.68,1.08],[.71,.96],[.62,.89],[.57,.95],[.61,1.0],[.64,.97]];
      plate.add(wire(scroll.map(([x,y])=>[side*x,y,.124]),.009),gold);
    }
    for (const side of [-1,1]) {
      plate.add(wire([[side*.207,-.79,.157],[side*.112,-1.35,.16],[0,-1.4,.16]], .013), gold);
      plate.add(wire([[side*.03,-.8,.16],[side*.13,-.94,.16],[side*.045,-1.24,.16],[0,-1,.16]],.012,true),gold);
    }
  }
  if (hot || titan) {
    plate.box(dark, 0, -.52, .18, .45, .22, .093);
    plate.add(wire([[.19,-.39,.2],[.26,-.51,.26],[.34,.06,.31]], .016), alloy);
    trim.box(dark, .34, .06, .31, .045, .16, .037, -.15);
  }
  for (let i = 0; i < strings; i++) {
    const index = i/(strings-1)-.5, x = index*.287;
    const side = sun || index < 0 ? -1 : 1;
    const row = sun ? i : Math.min(i,strings-i-1);
    const y = nut + .18 + row*(sun ? .113 : .207);
    const width = v ? .197-row*.056 : sun ? .109 : .147;
    pin(plate, alloy, side*width, y, .15, .036, .074);
    plate.box(alloy, side*(width+.08), y, .04, .148, .029, .027);
    pin(plate, alloy, side*(width+.157), y, .044, .053, .07);
    plate.box(alloy, x, bridgeY, .212, .041, .116, .033);
    const gauge = .008 - i*.0007;
    const start = arch ? -.77 : v ? -.44 : hot || titan ? -.56 : -.38;
    plate.box(chrome, x*.79, (nut+start)/2, .224, gauge, nut-start, gauge, .42*x/(nut-start));
    plate.add(wire([[x*.58,nut,.224],[side*width,y,.178]], gauge/2), chrome);
  }
  const knobs = v ? [[.37,-.28],[.47,-.42],[.58,-.56]] : arch ?
    [[.53,-.65],[.78,-.79],[.42,-.91],[.64,-1.03]] : [[.43,-.25],[.63,-.45],[.54,-.7]];
  for (const [x,y] of knobs) {
    pin(trim, dark, x, y, .178, .082, .088);
    pin(plate, alloy, x, y, .219, .066, .043);
    plate.box(dark, x+.012, y+.024, .243, .009, .045, .007, -.49);
  }
  plate.mount(group, brushedMetal());
  trim.mount(group, metal(0xffffff, .1, .54));
  if (glow.parts.length) glow.mount(group, new THREE.MeshBasicMaterial({ color: new THREE.Color(2.1,2.1,2.1) }));
  return {
    group,
    update(t, pulse, energy) {
      time.value = t;
      heat.value = .63*pulse + .55*energy;
    },
  };
}

// Lazily build each model once per mounting point. Keep inactive variants
// attached but invisible so the arena's normal disposal walk owns everything.
export class GuitarRack extends THREE.Group {
  constructor() {
    super();
    this.models = new Map();
  }

  select(id) {
    id = guitarId(id);
    if (id === this.current?.group.name) return;
    if (this.current) this.current.group.visible = false;
    if (!this.models.has(id)) {
      const model = buildGuitar(id);
      this.models.set(id, model);
      this.add(model.group);
    }
    this.current = this.models.get(id);
    this.current.group.visible = true;
  }
}
