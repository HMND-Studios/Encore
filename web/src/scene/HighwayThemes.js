import * as THREE from 'three';

// Scene-linear RGB ceilings apply after texture, Blackout spill and Overdrive.
// The recessed binding outside the playable lanes is the only exception.
export const HIGHWAY_THEMES = {
  rosewood: { rail: 0x8492a0, binding: 0xc3cbd3, channel: 0xff9b42, wire: 0x837d77,
    inlay: 'pearl', shell: 0xc1bbb0, ceiling: [.059, .032, .028] },
  maple: { rail: 0xbb804c, binding: 0xf0bd7a, channel: 0xffc36b, wire: 0x92724f,
    inlay: 'trapezoid', shell: 0xc7ae8d, ceiling: [.084, .042, .021] },
  obsidian: { rail: 0x433d48, binding: 0xb96a49, channel: 0xff4915, wire: 0x835649,
    inlay: 'shard', shell: 0xc3724c, ceiling: [.050, .024, .026] },
  gold: { rail: 0xe4ad4d, binding: 0xffdf91, channel: 0xffbc32, wire: 0xaa8853,
    inlay: 'crest', shell: 0xe0b465, ceiling: [.052, .039, .025] },
  carbon: { rail: 0x7d99b5, binding: 0xc4e4ee, channel: 0x12dfff, wire: 0x627f96,
    inlay: 'circuit', shell: 0x74b4cb, ceiling: [.023, .040, .055] },
};

// Flush markers share a single instance batch. Coordinates are in lane widths.
export function inlayGeometry(style) {
  const shapes = [];
  const polygon = points => shapes.push(new THREE.Shape(points.map(([x,y]) => new THREE.Vector2(x,y))));
  if (style === 'pearl') return new THREE.CircleGeometry(.089, 20).rotateX(-Math.PI / 2);
  if (style === 'trapezoid') polygon([[-.18,-.14],[.18,-.14],[.11,.14],[-.11,.14]]);
  if (style === 'shard') {
    polygon([[0,.27],[.10,0],[0,-.23],[-.10,0]]);
    for (const side of [-1,1]) polygon([[.12*side,.03],[.22*side,.12],[.08*side,-.17]]);
  }
  if (style === 'crest') {
    polygon([[0,.19],[.09,0],[0,-.19],[-.09,0]]);
    for (const side of [-1,1]) polygon([[.10*side,.05],[.27*side,.105],[.22*side,-.03],[.10*side,-.06]]);
  }
  if (style === 'circuit') {
    for (const y of [-.12,.045]) polygon([[-.18,y],[0,y+.13],[.18,y],[.18,y-.078],[0,y+.046],[-.18,y-.078]]);
  }
  return new THREE.ShapeGeometry(shapes).rotateX(-Math.PI / 2);
}

// These uniforms are shared by the live arena and the Vault's demonstration.
// A pack changes the ribbon pattern only. Its color always comes from the note.
export const FX_THEMES = {
  classic: { pattern: 0, hit: 0xff8f19, surge: 0x27caff, smoke: 0x745d52 },
  crimson: { pattern: 1, hit: 0xff233c, surge: 0xff193f, smoke: 0x86423b },
  plasma:  { pattern: 2, hit: 0x2ae7ff, surge: 0x23fff2, smoke: 0x406795 },
  emerald: { pattern: 3, hit: 0x24ff6a, surge: 0x78ff2e, smoke: 0x43764f },
  violet:  { pattern: 4, hit: 0xc84bff, surge: 0xad48ff, smoke: 0x725592 },
};

export const fxTheme = id => Object.hasOwn(FX_THEMES, id) ? FX_THEMES[id] : FX_THEMES.classic;
