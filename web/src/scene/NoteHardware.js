import * as THREE from 'three';
import { Hardware, turned } from './Hardware.js';
import { metal } from './StageHardware.js';
import { displayColor } from './Rendering.js';

const iron = 0x43434c, black = 0x14141a, silver = 0xdfe8f2, brass = 0xe4ae5e, copper = 0xe88a54;
export const noteKitId = id => ['brass_studs', 'crystal_prism', 'vinyl_45', 'vacuum_tube'].includes(id)
  ? id : 'classic';

// A single surface below the crowns carries the polished edges, luminous
// filament and soft spill. No extra glow pass or moving highlight required.
export function chordMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { power: { value: 0 } },
    vertexShader: `
      attribute vec4 otherEnd;
      varying vec2 vUv;
      varying vec3 leftTint, rightTint;
      varying float state, depth;
      void main() {
        vec4 p = instanceMatrix * vec4(position, 1.);
        vUv = uv;
        leftTint = instanceColor;
        rightTint = otherEnd.rgb;
        state = otherEnd.a;
        depth = -p.z;
        gl_Position = projectionMatrix * modelViewMatrix * p;
      }`,
    fragmentShader: `
      uniform float power;
      varying vec2 vUv;
      varying vec3 leftTint, rightTint;
      varying float state, depth;
      void main() {
        float y = abs(vUv.y * 2. - 1.);
        float aa = clamp(fwidth(y) * .55, .001, .25);
        float rail = 1. - smoothstep(.32-aa, .32+aa, y);
        float glint = 1. - smoothstep(.012, .036+aa*.65, abs(y-.27));
        float hot = 1. - smoothstep(.025, .105+aa*.75, y);
        float glow = exp(-5.5*y*y);
        vec3 lane = mix(leftTint, rightTint, smoothstep(.33,.67,vUv.x));
        vec3 metal = mix(vec3(1.,.72,.39),vec3(.25,.85,1.),max(power,state));
        float center = 1. - smoothstep(.02,.25,abs(vUv.x-.5));
        vec3 tint = mix(lane,metal,.08 + .74*center);
        vec3 c = tint * (.2 + 1.27*glow - .46*rail) + metal*.68*glint + hot*vec3(1.85,1.77,1.58);
        float opacity = max(.54*glow,rail) * (1.-smoothstep(29.,34.,depth));
        if (state < 0.) { c = c*.09 + vec3(.044); opacity *= .52; }
        gl_FragColor = vec4(c, opacity);
        ${displayColor}
      }`,
  });
}

function ring(r, thickness, y, segments = 32) {
  return new THREE.TorusGeometry(r, thickness, 6, segments).rotateX(-Math.PI/2).translate(0,y,0);
}

function studs(parts, r, y, count, color) {
  for (let i = 0; i < count; i++) {
    const a = i*2*Math.PI/count;
    parts.add(new THREE.SphereGeometry(.031, 7, 4), color, Math.sin(a)*r, y, Math.cos(a)*r);
  }
}

// Stagger the crown and pavilion cuts halfway between girdle vertices.
// Individual triangle normals keep glints distinct at highway distance.
function facets(profile, cuts) {
  const points = [];
  const vertex = (level, i) => {
    const [r,y] = profile[level];
    const a = 2*Math.PI*(i + (level%2)*.5)/cuts;
    return [Math.sin(a)*r, y, Math.cos(a)*r];
  };
  for (let l = 0; l < profile.length-1; l++) {
    for (let i = 0; i < cuts; i++) {
      const j = i + (l%2);
      const a = vertex(l,i), b = vertex(l,i+1);
      const c = vertex(l+1,j), d = vertex(l+1,j-1);
      points.push(...a,...b,...c, ...a,...c,...d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  g.computeVertexNormals();
  return g;
}

function prism() {
  const crystal = new THREE.MeshStandardMaterial({ roughness: .13, metalness: .28, envMapIntensity: 1.5 });
  crystal.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
      vec3 ray = refract(-normalize(vViewPosition),normal,.61);
      float flash = pow(abs(sin(dot(ray,vec3(14.,9.,8.)))),5.);
      outgoingLight = .37*outgoingLight + diffuseColor.rgb*(.61+flash*1.3)
        + vec3(.43)*flash*max(max(diffuseColor.r,diffuseColor.g),diffuseColor.b);
      #include <opaque_fragment>
    `);
  };
  return crystal;
}

function capsule() {
  const glass = new THREE.MeshStandardMaterial({
    transparent: true, depthWrite: false, roughness: .17, envMapIntensity: 1.4,
  });
  glass.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
      float rim = pow(1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.),2.);
      diffuseColor.a = .09 + .78*rim;
      outgoingLight = .3*outgoingLight + diffuseColor.rgb*(.53+rim) + vec3(rim*.48);
      #include <opaque_fragment>
    `);
  };
  return glass;
}

// Return static hardware, lane-tinted components and symbol height measured
// from the base of the note. HOPOs use the same model plus a white halo.
export function noteParts(id, { lacquer, luminous, alloy }) {
  const parts = new Hardware();
  const metalwork = () => {
    const material = metal(0xffffff, .64, .29);
    material.vertexColors = true;
    return [parts.geometry(), material, 'white', 0];
  };
  const light = geometry => [geometry, luminous, 'gem', 0];
  if (id === 'brass_studs') {
    parts.add(turned([[.001,0],[.397,0],[.404,.047],[.393,.076],[.382,.143],[.314,.221],[.28,.22],[.256,.185]]), 0xa7b2bc);
    parts.add(ring(.279,.014,.216), brass);
    studs(parts,.346,.189,10,iron);
    return { height: .247, parts: [
      metalwork(), light(ring(.393,.033,.061)),
      [turned([[.267,.16],[.267,.194],[.219,.214],[.001,.218]]),lacquer,'gem',0],
    ] };
  }
  if (id === 'crystal_prism') {
    return { height: .321, parts: [
      [facets([[.13,.01],[.407,.117],[.355,.213],[.216,.286]],10),prism(),'gem',0],
      light(turned([[.214,.277],[.213,.286],[.001,.287]],10)),
      light(ring(.386,.014,.125,10)),
    ] };
  }
  if (id === 'vinyl_45') {
    parts.add(turned([[.001,0],[.395,0],[.407,.021],[.407,.101],[.389,.12],[.001,.12]],40),black);
    for (const r of [.249,.282,.315,.348,.381]) parts.add(turned([[r+.006,.121],[r,.128],[r-.006,.121]],28),iron);
    parts.add(new THREE.CylinderGeometry(.022,.036,.083,12),silver,0,.16,0);
    return { height: .207, parts: [
      metalwork(), light(ring(.398,.026,.057,40)),
      light(turned([[.224,.12],[.224,.133],[.001,.134]])),
    ] };
  }
  if (id === 'vacuum_tube') {
    parts.add(turned([[.001,0],[.339,0],[.374,.042],[.362,.13],[.308,.179],[.001,.18]]),iron);
    for (const y of [.064,.116,.16]) parts.add(ring(.369-y*.23,.019,y,20),copper);
    for (const side of [-1,1]) parts.box(brass, side*.132,.318,0,.02,.28,.02);
    const spiral = [];
    for (let i = 0; i <= 64; i++) {
      const a = i*Math.PI/8;
      spiral.push(new THREE.Vector3(.166*Math.cos(a), .205+i*.005, .166*Math.sin(a)));
    }
    return { height: .714, parts: [
      metalwork(), light(ring(.351,.025,.035)),
      [new THREE.TubeGeometry(new THREE.CatmullRomCurve3(spiral),64,.021,5),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(2.25,2.25,2.25) }), 'gem',0],
      [turned([[.294,.17],[.291,.465],[.266,.542],[.213,.591],[.123,.624],[.048,.631],[.021,.691],[.001,.696]]),
        capsule(),'gem',0],
    ] };
  }
  return { height: .257, parts: [
    [turned([[.002,0],[.343,0],[.394,.028],[.396,.073],[.363,.105],[.292,.106],[.002,.106]]),alloy,'metal',0],
    [turned([[.334,0],[.336,.036],[.309,.085],[.274,.12],[.218,.15],[.13,.167],[.002,.174]]),lacquer,'gem',.071],
    light(ring(.217,.016,.22)),
  ] };
}

// All sockets share the original plunger, neon lane ring and spring travel.
// The replaceable bezel is one instanced draw, including the fasteners.
export function strikeSocket(id) {
  const parts = new Hardware();
  if (id === 'brass_studs') {
    parts.add(turned([[.38,-.06],[.48,-.04],[.478,.064],[.439,.109],[.38,.108],[.363,.08]]),brass);
    studs(parts,.42,.108,12,silver);
  } else if (id === 'crystal_prism') {
    parts.add(facets([[.416,-.06],[.486,.036],[.447,.098],[.36,.114]],12),silver);
  } else if (id === 'vinyl_45') {
    parts.add(new THREE.CylinderGeometry(.475,.459,.136,40),black);
    parts.add(ring(.462,.015,.077),brass);
    for (const r of [.399,.422,.443]) parts.add(ring(r,.006,.078),iron);
    parts.add(new THREE.CylinderGeometry(.056,.063,.099,12),brass,.327,.115,-.267);
    const arm = new THREE.CatmullRomCurve3([new THREE.Vector3(.327,.17,-.267),
      new THREE.Vector3(.419,.174,-.08),new THREE.Vector3(.377,.176,.146),new THREE.Vector3(.276,.18,.269)]);
    parts.add(new THREE.TubeGeometry(arm,12,.021,6),brass);
    parts.add(new THREE.BoxGeometry(.071,.052,.105).rotateY(-.84),silver,.275,.177,.266);
  } else if (id === 'vacuum_tube') {
    parts.add(turned([[.384,-.061],[.476,-.058],[.482,.034],[.454,.093],[.374,.108],[.36,.068]]),copper);
    for (let i = 0; i < 8; i++) {
      for (const offset of [-.069,0,.069]) {
        const a = i*Math.PI/4 + offset;
        parts.add(new THREE.BoxGeometry(.016,.012,.061).rotateY(a),black,.418*Math.sin(a),.104,.418*Math.cos(a));
      }
    }
  }
  const material = metal(0xffffff, .58, .29);
  material.envMapIntensity = 1.6;
  material.vertexColors = true;
  return new THREE.InstancedMesh(parts.geometry(), material, 5);
}
