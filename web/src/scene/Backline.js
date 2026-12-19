import * as THREE from 'three';
import { add, metal, StageHardware } from './StageHardware.js';
import { stageFloor, scenery, seatingBowl } from './Surfaces.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { bandTexture, rigFinish } from './StageRigs.js';
import { VENUES, architecture, bandSign } from './Venues.js';

export function stage(parent, textures) {
  const rig = new StageHardware(parent);
  function section(parentGroup = parent) {
    const group = new THREE.Group();
    parentGroup.add(group);
    return group;
  }
  const stacks = [];
  const aluminium = metal(0xa29591, 0.8, 0.26);
  const steel = metal(0x5b5966, 0.63, 0.39);
  const cone = new THREE.CylinderGeometry(0.5, 0.5, 1, 28).rotateX(Math.PI / 2);
  const speaker = metal(0x201d23, 0.09, 0.82);
  const gasket = metal(0x4a4545, 0.22, 0.74);
  speaker.envMapIntensity = gasket.envMapIntensity = 0.12;
  const vinyl = metal(0x24232b, 0.12, 0.66);
  vinyl.bumpMap = textures.rail;
  vinyl.bumpScale = .038;
  const gold = metal(0xb9995d, 0.63, 0.29);
  const goldLED = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.7, 0.72, 0.12) });
  const grille = metal(0xaba4a0, 0.24, 0.62);
  grille.map = grille.bumpMap = textures.grille;
  grille.bumpScale = .021;
  const shells = metal(0xc61f24, .46, .22);
  const rims = aluminium.clone();
  const cymbal = metal(0xffcc61, .67, .23);
  const finish = rigFinish({ vinyl, grille, gold, goldLED, aluminium, shells, rims, cymbal });
  const cables = [];
  const deck = metal(0x191821, .13, .67);
  const venues = {};
  for (const name of Object.keys(VENUES)) venues[name] = section();
  const deckTop = stageFloor(parent, textures);
  const backdrop = scenery(parent);
  for (const name of ['arena','stadium']) {
    const bowl = seatingBowl(venues[name], name === 'stadium');
    bowl.uniforms.illumination = backdrop.uniforms.illumination;
  }
  for (const name of ['garage','club']) {
    for (const sign of [-1, 1]) {
      const wall = add(venues[name], new THREE.PlaneGeometry(19, 18), backdrop, sign*18.25, 6, -29.8);
      wall.rotation.y = -sign * Math.PI / 4;
    }
  }
  const fixtures = architecture(rig, venues, { aluminium, steel, vinyl, gold, goldLED, grille, grain: textures.rail });
  rig.section = parent;
  // Riser, trim, floor monitors, pedalboards and the backline share hardware batches.
  rig.slab(deck, 0, -1.78, -29, 40, 1.54, 15);
  for (const sign of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      const x = sign * (4.25 + i * 2.85);
      rig.slab(vinyl, x, -1.69, -21.48, 2.79, 1.22, .09);
      rig.slab(steel, x, -1.10, -21.43, 2.79, .055, .055);
      rig.slab(steel, x, -2.33, -21.43, 2.79, .055, .055);
      for (const side of [-1,1]) {
        rig.slab(steel, x+side*1.35, -1.73, -21.43, .044, 1.22, .06);
        rig.slab(goldLED, x+side*.83, -1.16, -21.42, .36, .032, .07);
      }
    }
    rig.colors = finish.colors;
    // Twin full stacks. Each cabinet has a separate baffle, brass piping and steel corner caps.
    for (let stack = 0; stack < 2; stack++) {
      const group = section(), upper = section(group), head = section(group);
      stacks.push({ group, upper, head, sign, outer: stack === 1 });
      const frame = new THREE.Matrix4().makeRotationY(-sign * (0.24 + 0.08 * stack));
      frame.setPosition(sign * (9.35 + 2.37 * stack), -1, -28.6 - stack * .66);
      for (let row = 0; row < 2; row++) {
        rig.section = row ? upper : group;
        const y = 0.95 + row * 1.92;
        rig.slab(vinyl, 0, y, 0, 2.37, 1.88, 1.1, frame, rig.round);
        rig.slab(gold, 0, y, 0.558, 2.18, 1.69, 0.03, frame);
        rig.slab(grille, 0, y, 0.581, 2.12, 1.63, 0.032, frame);
        for (const dx of [-1, 1])
          for (const dy of [-1, 1]) {
            rig.slab(gasket, dx * 0.47, y + dy * 0.385, 0.604, 0.71, 0.71, 0.02, frame, cone);
            rig.slab(speaker, dx * 0.47, y + dy * 0.385, 0.618, 0.65, 0.65, 0.014, frame, cone);
            rig.slab(grille, dx * 0.47, y + dy * 0.385, 0.63, 0.24, 0.24, 0.018, frame, cone);
            rig.slab(
              aluminium,
              dx * 1.093,
              y + dy * 0.854,
              0.569,
              0.169,
              0.155,
              0.071,
              frame,
              rig.round,
            );
          }
        rig.slab(gold, 0, y + 0.44, 0.616, 0.46, 0.055, 0.01, frame);
      }
      rig.section = head;
      rig.slab(vinyl, 0, 4.12, 0, 2.2, 0.53, 1.04, frame, rig.round);
      rig.slab(gold, 0, 4.09, 0.538, 2.03, 0.238, 0.03, frame);
      for (let k = 0; k < 8; k++)
        rig.slab(steel, -0.77 + k * 0.175, 4.1, 0.567, 0.071, 0.085, 0.08, frame);
      for (let k = 0; k < 3; k++) {
        rig.slab(goldLED, .57 + k*.14, 4.1, .564, .075, .149, .042, frame);
      }
      rig.slab(vinyl, 0, 4.44, -0.03, 0.65, 0.1, 0.15, frame, rig.round);
    }
    rig.colors = null;
    rig.section = parent;
    const frame = new THREE.Matrix4().makeRotationY(-sign * 0.28);
    frame.setPosition(sign * 5.52, -1, -22.38);
    rig.slab(vinyl, 0, 0.37, 0, 2.05, 0.73, 1.13, frame, rig.round);
    rig.slab(grille, 0, 0.62, 0.26, 1.82, 0.58, 0.073, frame, rig.box, -0.88);
    rig.slab(vinyl, sign * 7.1, -.92, -22.32, .62, .16, .55);
    rig.slab(steel, sign * 7.1, -.83, -22.32, .44, .03, .3);
    rig.slab(vinyl, sign * 4.7, -.94, -24.12, 1.1, .13, .56);
    for (let k = -1; k <= 1; k++) {
      rig.slab(steel, sign * 4.7 + k*.34, -.84, -24.13, .25, .12, .41);
      rig.slab(goldLED, sign * 4.7 + k*.34, -.77, -24, .055, .022, .066);
    }
    const cable = new THREE.CatmullRomCurve3([
      [4.2,-24.4], [4.6,-23.5], [6,-23.52], [6.7,-25], [7.5,-25.1], [7.6,-24],
      [6.8,-24.25], [7.3,-25.1], [9,-26.3], [9.6,-28.4],
    ].map(([x,z]) => new THREE.Vector3(x*sign, -.968, z)));
    cables.push(new THREE.TubeGeometry(cable, 58, .033, 5, false));
  }
  // One cable batch leaves a draw for an active finale.
  add(parent, mergeGeometries(cables), deck, 0, 0, 0);
  const skin = metal(0x191920, 0.11, 0.69);
  rig.colors = finish.colors;
  const drum = new THREE.CylinderGeometry(0.5, 0.5, 1, 24).rotateX(Math.PI / 2);
  const rim = new THREE.TorusGeometry(0.476, 0.024, 6, 24);
  // Cylindrical highlights read as lacquer at Vault distance, even in
  // Performance mode where bloom is disabled. Share the existing batch.
  const lacquer = new THREE.Float32BufferAttribute(new Float32Array(drum.attributes.position.count * 3), 3);
  for (let i = 0; i < lacquer.count; i++) {
    const x = drum.attributes.normal.getX(i);
    const glint = Math.exp(-((x + .36) ** 2) * 72) + .45 * Math.exp(-((x - .58) ** 2) * 48);
    const level = .45 + .92 * glint;
    lacquer.setXYZ(i, level, level, level);
  }
  drum.setAttribute('color', lacquer);
  shells.vertexColors = true;
  const kit = section();
  kit.position.z = 2.23;
  rig.section = kit;
  rig.slab(deck, 0, -.345, -34.85, 6.4, 1.31, 3.35, null, rig.round);
  rig.slab(steel, 0, .24, -33.16, 6.1, .045, .04);
  rig.slab(steel, 0, -.86, -33.16, 6.1, .06, .04);
  for (let k = -3; k <= 3; k++) rig.slab(goldLED, k * 0.84, 0.14, -33.16, 0.21, 0.048, 0.025);
  function shell(cx, cy, cz, r, d, tilt = 0) {
    const frame = section(kit);
    frame.position.set(cx,cy,cz);
    frame.rotation.x = tilt;
    rig.section = frame;
    rig.slab(shells, 0, 0, 0, r, r, d, null, drum);
    rig.slab(skin, 0, 0, d * .5, r * .94, r * .94, .035, null, drum);
    for (const side of [-1, 1])
      rig.slab(rims, 0, 0, side * (d * 0.5 + 0.022), r, r, 0.85, null, rim);
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4,
        dx = Math.cos(a) * r * 0.5,
        dy = Math.sin(a) * r * 0.5;
      rig.rod(aluminium, dx, dy, -d*.43, dx, dy, d*.43, .023);
      for (const side of [-1,1]) rig.slab(aluminium, dx,dy,side*d*.365,.061,.061,.123);
    }
    rig.section = kit;
  }
  shell(0, 1.14, -34.35, 1.52, 0.91);
  const identity = typeof document !== 'undefined' ? bandTexture() : null;
  const badge = new THREE.MeshBasicMaterial({ map: identity?.map || textures.star, transparent: true, depthWrite: false });
  const showSign = bandSign(parent, badge);
  for (const sign of [-1,1]) {
    rig.rod(aluminium, sign*.6, .98,-34.03,sign*.89,.32,-33.7,.035);
    rig.rod(aluminium, sign*.19, 1.55,-34.69,sign*.52,2.2,-34.64,.034);
    rig.rod(steel, 1.36+sign*.39, 1.28,-34.94,1.36+sign*.49,.31,-34.86,.029);
  }
  shell(-.58, 2.11, -34.68, .87, .67, -1.42);
  shell(.43, 2.1, -34.74, .94, .71, -1.44);
  shell(1.37, 1.31, -34.97, 1.14, .87, -Math.PI/2);
  shell(-1.23, 1.49, -34.78, .84, .41, -Math.PI/2);
  rig.rod(aluminium,-1.23,.31,-34.78,-1.23,1.35,-34.78,.042);
  for (const [x, y, z, r] of [
    [-1.9, 2.5, -34.44, 0.92],
    [-1.3, 2.99, -35.35, 1.25],
    [1.65, 2.91, -35.44, 1.48],
    [2.03, 2.1, -34.39, .9],
  ]) {
    rig.rod(aluminium, x, 0.33, z, x, y + 0.1, z, 0.023);
    for (let k = 0; k < 3; k++) {
      const a = (k * Math.PI * 2) / 3;
      rig.rod(steel, x, 0.61, z, x + 0.38 * Math.cos(a), 0.32, z + 0.38 * Math.sin(a), 0.021);
    }
    rig.slab(cymbal, x, y, z, r, r, 0.037, null, drum, Math.PI * .5 + .17);
    rig.slab(cymbal, x, y + 0.025, z, r * 0.23, r * 0.23, 0.073, null, drum, Math.PI * .5 + .17);
  }
  rig.colors = null;
  rig.section = parent;
  for (const sign of [-1,1]) {
    const x = sign * 4.25, z = -24.9;
    rig.rod(steel, x, -.98, z, x, 1.83, z, .031);
    rig.rod(aluminium, x, 1.8, z, x + sign * .56, 2.36, z, .024);
    rig.rod(vinyl, x + sign * .51, 2.3, z, x + sign * .77, 2.39, z, .061);
    for (let i = 0; i < 3; i++) {
      const a = i * Math.PI * 2 / 3;
      rig.rod(steel, x, -.72, z, x + .39 * Math.cos(a), -.98, z + .39 * Math.sin(a), .025);
    }
  }
  rig.finish();
  const bulbs = new Map();
  for (const { mat } of rig.groups.values()) {
    if (mat.isMeshBasicMaterial) bulbs.set(mat,mat.color.clone());
  }
  let room, preview = null, currentRig = 'tweed';
  function arrange() {
    if (!room) return;
    const half = currentRig === 'redline' || (currentRig === 'tweed' && (room === 'garage' || room === 'club'));
    const frameStacks = preview && preview !== 'emblem';
    for (const { group, head, upper, outer, sign } of stacks) {
      group.visible = !outer || (!preview && (room === 'club' || room === 'stadium'));
      group.position.set(frameStacks ? -sign * 5.38 : 0, 0, frameStacks ? -3.7 : 0);
      head.position.y = half ? -1.92 : 0;
      upper.visible = !half;
    }
    showSign(room, preview);
    rig.updateSections();
  }
  return {
    backdrop, badge, deckTop, fixtures,
    setGear(stageRig, emblem, bandName) {
      identity?.paint(emblem, bandName);
      if (!finish.apply(stageRig)) return;
      currentRig = stageRig;
      arrange();
    },
    setPreview(focus) {
      if (preview === focus) return;
      preview = focus;
      arrange();
    },
    dispose() { identity?.map.dispose(); },
    setIllumination(level) {
      if (level === backdrop.uniforms.illumination.value) return;
      for (const [bulb,color] of bulbs) bulb.color.copy(color).multiplyScalar(level);
      deckTop.uniforms.illumination.value = backdrop.uniforms.illumination.value = level;
      rims.emissiveIntensity = cymbal.emissiveIntensity = shells.emissiveIntensity = level;
    },
    setVenue(name, texture) {
      for (const [key, group] of Object.entries(venues)) group.visible = name === key;
      const garage = name === 'garage', club = name === 'club';
      room = name;
      arrange();
      deckTop.uniforms.wooden.value = garage || name === 'theater' ? 1 : 0;
      deckTop.uniforms.outer.value = club || name === 'stadium' ? 1 : 0;
      backdrop.uniforms.panorama.value = texture;
      backdrop.uniforms.crop.value.fromArray(VENUES[name].crop);
    },
  };
}
