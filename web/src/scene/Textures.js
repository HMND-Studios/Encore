import * as THREE from 'three';
import { VENUES } from './Venues.js';
import { rng } from './Rendering.js';

export const SKINS = { rosewood: 'wood', maple: 'maple', obsidian: 'obsidian', gold: 'gold', carbon: 'carbon' };
const FILES = {
  arena: 'arena-backdrop',
  wood: 'fretboard-wood',
  rail: 'metal-rail',
  grille: 'amp-grille',
  flame: 'flame-spark',
  star: 'star-emblem',
  garage: 'stage-garage', club: 'stage-club', theater: 'venue-theater', stadium: 'venue-stadium',
  maple: 'fretboard-maple', obsidian: 'fretboard-obsidian', gold: 'fretboard-gold', carbon: 'fretboard-carbon',
};
function fallback(name) {
  const c = document.createElement('canvas'),
    g = c.getContext('2d'),
    rand = rng(47);
  const panorama = Object.hasOwn(VENUES, name);
  c.width = panorama ? 1024 : 256;
  c.height = panorama ? 512 : 256;
  const w = c.width,
    h = c.height;
  function glow(x, y, r, a, b) {
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, a);
    grad.addColorStop(1, b);
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  if (name === 'garage' || name === 'club' || name === 'theater') {
    const garage = name === 'garage', theater = name === 'theater';
    g.fillStyle = garage ? '#483327' : theater ? '#45202b' : '#362033';
    g.fillRect(0, 0, w, h);
    if (theater) {
      for (let x = 0; x < w; x += 16) {
        const fold = g.createLinearGradient(x, 0, x + 16, 0);
        fold.addColorStop(0, '#300f22');
        fold.addColorStop(.55, '#84323b');
        fold.addColorStop(1, '#441526');
        g.fillStyle = fold;
        g.fillRect(x, 0, 16, h);
      }
      for (const y of [42, 50, 114, 122]) {
        g.strokeStyle = '#bc8b56';
        g.lineWidth = 4;
        g.beginPath();
        g.moveTo(0, y);
        g.bezierCurveTo(w / 3, y + 120, 2 * w / 3, y + 120, w, y);
        g.stroke();
      }
    } else {
      for (let y = 0; y < h; y += 18)
        for (let x = (y % 36 ? -32 : 0); x < w; x += 64) {
          g.fillStyle = 'rgba(0,0,0,' + (.1 + rand() * .4) + ')';
          g.fillRect(x, y, 62, 16);
        }
      for (const x of [140, 360, 664, 884])
        glow(x, 190, 122, garage ? '#a16630' : '#9c235b', 'rgba(0,0,0,0)');
    }
  } else if (panorama) {
    const sky = g.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, name === 'stadium' ? '#070d25' : '#100c16');
    sky.addColorStop(0.4, name === 'stadium' ? '#1a3454' : '#38202a');
    sky.addColorStop(0.67, '#754234');
    sky.addColorStop(1, '#100d1a');
    g.fillStyle = sky;
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 10; i++)
      glow(
        rand() * w,
        h * (rand() * 0.5 + 0.13),
        110 + rand() * 130,
        'rgba(255,114,36,.12)',
        'rgba(173,53,22,0)',
      );
    for (let i = 0; i < 5; i++) {
      const base = 130 + i * 26;
      g.lineWidth = 5;
      g.strokeStyle = '#291b23';
      g.beginPath();
      g.moveTo(0, base);
      g.quadraticCurveTo(w / 2, base + 130, w, base);
      g.stroke();
      for (let k = 0; k < 520; k++) {
        const x = rand(),
          y = base + 260 * x * (1 - x) + rand() * 17;
        g.fillStyle = rand() > 0.85 ? '#ac7949' : '#4b3030';
        g.fillRect(x * w, y, 1 + rand() * 2, 1);
      }
    }
    for (let i = 0; i < 1000; i++) {
      const x = rand() * w,
        y = 321 + rand() * 80,
        r = 1.4 + rand() * 3;
      g.fillStyle = rand() > 0.5 ? '#1d141b' : '#28191c';
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
      g.fillRect(x - r * 1.3, y + r * 0.7, r * 2.6, r * 4);
    }
    for (let i = 0; i < 15; i++)
      glow(i * 73, 31 + 17 * Math.sin(i), 50, 'rgba(255,163,74,.45)', 'rgba(251,146,26,0)');
  } else if (name === 'carbon') {
    g.fillStyle = '#20242b';
    g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 4)
      for (let x = 0; x < w; x += 4) {
        g.fillStyle = (x + y) % 8 ? '#394049' : '#2d3035';
        g.fillRect(x, y, 3, 2);
      }
  } else if (name === 'obsidian' || name === 'gold') {
    const polished = name === 'gold';
    g.fillStyle = polished ? '#a37833' : '#262431';
    g.fillRect(0, 0, w, h);
    if (polished) {
      for (let i = 0; i < 1600; i++) {
        g.fillStyle = i % 2 ? 'rgba(255,221,146,.19)' : 'rgba(73,45,23,.18)';
        g.fillRect(rand() * w, rand() * h, .45, 3 + rand() * 38);
      }
    } else {
      for (let i = 0; i < 22; i++) {
        const x = rand() * w, drift = 7 + rand() * 24;
        g.strokeStyle = i % 3 ? '#37323e' : '#46414c';
        g.lineWidth = .4 + rand();
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x + drift, h * .33);
        g.lineTo(x + drift * .64, h * .58);
        g.lineTo(x, h);
        g.stroke();
      }
    }
  } else if (name === 'wood' || name === 'maple') {
    g.fillStyle = name === 'maple' ? '#bf9868' : '#594037';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 1600; i++) {
      const x = rand() * w,
        y = rand() * h,
        a = rand();
      g.strokeStyle = a > 0.5 ? 'rgba(218,155,100,.18)' : 'rgba(29,15,17,.34)';
      g.lineWidth = 0.35 + rand() * 1.2;
      for (let offset = -h; offset <= 0; offset += h) {
        g.beginPath();
        g.moveTo(x, y + offset);
        g.bezierCurveTo(x + 2, y + 31 + offset, x - 1, y + 62 + offset, x + 1, y + 92 + offset);
        g.stroke();
      }
    }
  } else if (name === 'rail') {
    g.fillStyle = '#87838a';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 2800; i++) {
      g.fillStyle = rand() > 0.5 ? 'rgba(242,222,204,.22)' : 'rgba(29,27,31,.24)';
      g.fillRect(rand() * w, rand() * h, rand() * 40 + 0.5, 0.55);
    }
  } else if (name === 'grille') {
    g.fillStyle = '#201e22';
    g.fillRect(0, 0, w, h);
    for (let i = -h; i < w + h; i += 5) {
      g.beginPath();
      g.moveTo(i, 0);
      g.lineTo(i + h, h);
      g.strokeStyle = '#555154';
      g.lineWidth = 1.3;
      g.stroke();
      g.beginPath();
      g.moveTo(i, 0);
      g.lineTo(i - h, h);
      g.strokeStyle = '#3f3735';
      g.stroke();
    }
  } else if (name === 'flame') {
    glow(128, 166, 88, '#fff8c4', 'rgba(255,74,4,0)');
    for (let i = 0; i < 60; i++) {
      const y = rand() * 180 + 18;
      glow(
        128 + (rand() - 0.5) * y * 0.4,
        y,
        4 + rand() * 24,
        'rgba(255,191,63,.45)',
        'rgba(247,80,8,0)',
      );
    }
  } else {
    glow(128, 128, 117, 'rgba(246,153,49,.4)', 'rgba(226,107,25,0)');
    g.strokeStyle = '#c69056';
    g.lineWidth = 3;
    g.beginPath();
    g.arc(128, 128, 98, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? 41 : 95,
        a = -Math.PI / 2 + (i * Math.PI) / 5;
      const x = 128 + r * Math.cos(a),
        y = 128 + r * Math.sin(a);
      if (!i) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.closePath();
    g.fillStyle = '#d7b582';
    g.fill();
    g.strokeStyle = '#ffe5ab';
    g.stroke();
  }
  return new THREE.CanvasTexture(c);
}

// Each sampler starts with a synchronous procedural fallback. Decode heavy
// plates and fretboards on selection. Retain one previous choice per category
// to keep quick menu comparisons responsive without pinning every full image.
export function texturesFor(arena) {
  const loader = new THREE.TextureLoader();
  const cache = new Map();
  const anisotropy = Math.min(8, arena.renderer.capabilities.getMaxAnisotropy());
  function load(key) {
    const hit = cache.get(key);
    if (hit) {
      cache.delete(key);
      cache.set(key, hit);
      return hit;
    }
    const panorama = Object.hasOwn(VENUES, key);
    const skin = Object.values(SKINS).includes(key);
    if (panorama || skin) {
      const keys = [...cache.keys()].filter((k) => panorama ? Object.hasOwn(VENUES, k) : Object.values(SKINS).includes(k));
      if (keys.length >= 2) {
        cache.get(keys[0]).dispose();
        cache.delete(keys[0]);
      }
    }
    const t = fallback(key);
    cache.set(key, t);
    t.name = FILES[key];
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = panorama ? 1 : anisotropy;
    if (key === 'rail' || key === 'grille' || skin) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    const extension = key === 'garage' || key === 'club' ? '.jpg' : '.png';
    loader.load(arena.base + '/' + t.name + extension, (loaded) => {
      if (!arena.disposed && cache.get(key) === t) {
        t.dispose();
        t.image = loaded.image;
        t.needsUpdate = true;
      }
      loaded.dispose();
    });
    return t;
  }
  return {
    load, rail: load('rail'), grille: load('grille'), star: load('star'), flame: load('flame'),
    dispose() {
      for (const t of cache.values()) t.dispose();
      cache.clear();
    },
  };
}
