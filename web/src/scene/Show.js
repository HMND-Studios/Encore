import { MathUtils, Vector3 } from 'three';
import { isStagePreview } from './StageFinale.js';

// Keep the color of the house lights specific to the room. The cues change
// how the rig moves, which player it follows and how much haze catches it.
const verse = { lift: 0, spread: 1.2, speed: .48, focus: 0, haze: .32 };
const bridge = { lift: 0, spread: .45, speed: .26, focus: .35, haze: .14 };
const chorus = { lift: 1, spread: 3.4, speed: .96, focus: 0, haze: .83 };
const solo = { lift: .83, spread: 1.4, speed: .71, focus: 1, haze: .63 };
const finish = { lift: 1, spread: 4, speed: 1.12, focus: 0, haze: 1 };

export function cueFor(section, finale) {
  if (finale || /finale|ending/i.test(section)) return finish;
  if (/solo/i.test(section)) return solo;
  if (/chorus|hook/i.test(section)) return chorus;
  if (/bridge|break|intro|outro|opening/i.test(section)) return bridge;
  return verse;
}

export class ShowCamera {
  constructor() {
    this.target = new Vector3(0,.28,-8.6);
    this.close = new Vector3();
    this.focus = new Vector3();
    this.shot = null;
    this.stageMix = 0;
    this.closeUp = 0;
  }

  start(shot) {
    this.shot = shot;
    this.age = 0;
  }

  update(camera, menu, t, dt, still, venue, gearFocus) {
    const pos = camera.position;
    const vault = menu && gearFocus;
    if (!menu || vault) this.shot = null;
    // Shift the optical center into the open space beside the gear drawer.
    // Ease back to the Hub, but always register the very first playable frame.
    const stage = isStagePreview(vault);
    const zoom = gearFocus === 'emblem' ? 1 : 0;
    this.closeUp = still ? zoom : MathUtils.damp(this.closeUp, zoom, 10, dt);
    this.stageMix = stage ? 1 : !menu || still || vault ? 0 : Math.max(0, this.stageMix - dt * 3.2);
    const mix = MathUtils.smoothstep(this.stageMix, 0, 1);
    const shift = vault && !stage ? .21 : .222 * mix;
    const offset = -shift * camera.getFilmWidth() * camera.aspect * 2 * Math.tan(MathUtils.degToRad(camera.fov/2));
    if (camera.filmOffset !== offset) {
      camera.filmOffset = offset;
      camera.updateProjectionMatrix();
    }
    if (vault) {
      const wide = gearFocus === 'guitar';
      const x = wide ? -1.39 * camera.aspect : 0;
      pos.set(x, wide ? 4.25 : 4.82, wide ? 15.95 : 7.6);
      this.target.set(x, wide ? .73 : -1.85, -10);
    } else if (menu) {
      pos.set(-2.65 + Math.sin(t * .22) * .45, 5.3 + Math.cos(t * .18) * .16, 8.35 + Math.cos(t * .14) * .32);
      this.target.set(-2.35 + Math.sin(t * .17) * .25, .63, -11);
    } else {
      // Notes, lane labels and the strike line stay registered, even on a
      // power activation, mistake, Big Rock Ending or the very first frame.
      pos.set(0, 5.65, 7.4);
      this.target.set(0, .28, -8.6);
    }
    if (mix) {
      const distance = (25.2 - 12.7 * this.closeUp) / Math.min(1.85, camera.aspect);
      pos.lerp(this.close.set(1.25 + this.closeUp, 3.15 - this.closeUp, -31.6 + distance), mix);
      this.target.lerp(this.focus.set(0, .78 + .25 * this.closeUp, -31.6), mix);
    }
    if (this.shot) {
      const win = this.shot === 'finale';
      const duration = win ? 2.2 : 1.55;
      this.age += dt;
      const progress = this.age / duration;
      const close = still ? 0 : 1 - MathUtils.smoothstep(progress, win ? .43 : .1, 1);
      const wide = venue === 'stadium' || venue === 'arena';
      const side = venue === 'club' || venue === 'theater' ? -1 : 1;
      // Cut to a low angle on the last chord. Enter larger rooms from
      // above the pit so the lighting ring and upper tiers are in view.
      this.close.set(win ? 2 - progress * 4 : side * (4.2 - 5 * progress),
        win ? 2.3 : wide ? 6.4 : 3.7, win ? -10 - progress * 3 : wide ? -4 : -9);
      this.focus.set(0, win ? 1.5 : 1.9, -27);
      pos.lerp(this.close, close);
      this.target.lerp(this.focus, close);
      if (progress >= 1) this.shot = null;
    }
    if (camera.aspect < .9) pos.z += Math.min(7, (.9 / camera.aspect - 1) * 5);
    camera.lookAt(this.target);
  }
}

// Observe actual gameplay cadence. Menu throttling and zero-delta pause
// redraws must never reduce quality. Recover more slowly than we shed work.
export class FrameBudget {
  level = 0;
  stable = 0;
  elapsed = 0;
  frames = 0;
  late = 0;

  sample(dt) {
    if (!(dt > 0) || dt > .05) return;
    this.elapsed += dt;
    this.frames++;
    if (dt > .021) this.late++;
    if (this.elapsed < 2) return;
    const ratio = this.late / this.frames;
    if (ratio > .2) this.level = Math.min(2, this.level + 1);
    this.stable = ratio <= .035 && this.level > 0 ? this.stable + 1 : 0;
    if (this.stable >= 4) {
      this.level--;
      this.stable = 0;
    }
    this.elapsed = this.frames = this.late = 0;
  }
}
