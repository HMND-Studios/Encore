import * as THREE from 'three';
import { GEAR_EMBLEMS } from '../game/CampaignManager.js';
import { drawEmblem, houseBand } from '../ui/BandArt.js';

// Cabinet, cloth, piping, valve light, shell lacquer, hardware, cymbal.
const finishes = {
  tweed:    [0xd09344, 0xc6ab87, 0xffdf92, 0xff9622, 0xcf6924, 0xdce2ef, 0xffb94a],
  redline:  [0xbe1026, 0x665268, 0xff7766, 0xff1739, 0xe31227, 0x807c94, 0xe4a16c],
  mahogany: [0x842b28, 0xe1ac78, 0xffca51, 0xffbf47, 0xa62334, 0xffbf52, 0xffdd79],
  monolith: [0x262332, 0x97726c, 0xff5a12, 0xff4606, 0xe94413, 0xcb8053, 0xff8843],
  titanium: [0x8eaac8, 0x597ca7, 0x55eeff, 0x21e5ff, 0x0789e8, 0xceeaff, 0xd7f6ff],
};

// Store color multipliers on the selected instances. Trusses, footlights
// and road cases use the same draws but keep their original finishes.
export function rigFinish({ vinyl, grille, gold, goldLED, aluminium, shells, rims, cymbal }) {
  const materials = [vinyl, grille, gold, goldLED, aluminium];
  const bases = materials.map(m => m.color.clone());
  const colors = new Map(materials.map(m => [m, new THREE.Color()]));
  let current;
  return {
    colors,
    apply(id) {
      const next = Object.hasOwn(finishes, id) ? id : 'tweed';
      if (next === current) return false;
      current = next;
      const [cabinet, cloth, trim, light, wrap, chrome, alloy] = finishes[next];
      const palette = [cabinet, cloth, trim, light, chrome];
      materials.forEach((mat, i) => {
        const c = colors.get(mat).setHex(palette[i]);
        if (mat === goldLED) c.multiplyScalar(3);
        c.r /= bases[i].r;
        c.g /= bases[i].g;
        c.b /= bases[i].b;
      });
      shells.color.setHex(wrap);
      shells.emissive.copy(shells.color).multiplyScalar(.27);
      rims.color.setHex(chrome);
      rims.emissive.setHex(light).multiplyScalar(next === 'monolith' ? 1.2 : .32);
      cymbal.color.setHex(alloy);
      cymbal.emissive.copy(cymbal.color).multiplyScalar(.23);
      return true;
    },
  };
}

// A single atlas lives for the whole arena. Only repaint on an identity
// change, so swapping finishes never uploads another texture.
export function bandTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  let previousName, previousMark;
  function paint(emblem, bandName) {
    const name = bandName || houseBand;
    if (name === previousName && emblem === previousMark) return;
    previousName = name;
    previousMark = emblem;
    const color = GEAR_EMBLEMS.find(e => e.id === emblem)?.color || '#ffc363';
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#100f16';
    ctx.fillRect(512, 0, 1536, 512);
    ctx.strokeStyle = color;
    ctx.lineWidth = 9;
    ctx.strokeRect(530, 15, 1500, 482);
    drawEmblem(ctx, emblem, 256, 219, 382, color);
    drawEmblem(ctx, emblem, 742, 256, 374, color);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff1cf';
    ctx.font = '900 47px "Avenir Next Condensed", sans-serif';
    ctx.fillText(name, 256, 402, 346);
    ctx.font = 'italic 900 180px "Avenir Next Condensed", sans-serif';
    ctx.fillText(name, 1458, 322, 1040);
    map.needsUpdate = true;
  }
  return { map, paint };
}
