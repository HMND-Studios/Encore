import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Bake small, differently plated parts into a single vertex-colored draw.
// All input geometry is local to the build. Only the result reaches WebGL.
export class Hardware {
  parts = [];

  add(geometry, color, x = 0, y = 0, z = 0) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    g.translate(x, y, z);
    const shade = new THREE.Color(color);
    const rgb = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < rgb.length; i += 3) shade.toArray(rgb, i);
    g.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
    this.parts.push(g);
  }

  box(color, x, y, z, w, h, d, angle = 0) {
    this.add(new THREE.BoxGeometry(w, h, d).rotateZ(angle), color, x, y, z);
  }

  geometry() {
    return mergeGeometries(this.parts);
  }

  mount(parent, material) {
    material.vertexColors = true;
    const mesh = new THREE.Mesh(this.geometry(), material);
    parent.add(mesh);
    return mesh;
  }
}

export function turned(profile, segments = 32) {
  return new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segments);
}
