import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export function metal(color, metalness = 0.58, roughness = 0.34) {
  return new THREE.MeshStandardMaterial({ color, metalness, roughness });
}

export function add(parent, geo, mat, x, y, z) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

// One GPU draw per material/geometry pair for all fixed stage hardware.
export class StageHardware {
  constructor(parent) {
    this.parent = parent;
    this.section = parent;
    this.groups = new Map();
    this.pose = new THREE.Object3D();
    this.axis = new THREE.Vector3(0, 1, 0);
    this.dir = new THREE.Vector3();
    this.tube = new THREE.CylinderGeometry(1, 1, 1, 6);
    this.box = new THREE.BoxGeometry();
    this.round = new RoundedBoxGeometry(1, 1, 1, 1, 0.055);
  }
  push(geo, mat, frame) {
    const key = geo.uuid + mat.uuid;
    if (!this.groups.has(key)) this.groups.set(key, { geo, mat, parts: [] });
    this.pose.updateMatrix();
    const matrix = this.pose.matrix.clone();
    if (frame) matrix.premultiply(frame);
    this.groups.get(key).parts.push({ matrix, section: this.section, color: this.colors?.get(mat) });
  }
  slab(mat, x, y, z, w, h, d, frame = null, geo = this.box, tilt = 0) {
    this.pose.position.set(x, y, z);
    this.pose.rotation.set(tilt, 0, 0);
    this.pose.scale.set(w, h, d);
    this.push(geo, mat, frame);
  }
  rod(mat, ax, ay, az, bx, by, bz, r) {
    this.dir.set(bx - ax, by - ay, bz - az);
    this.pose.scale.set(r, this.dir.length(), r);
    this.pose.quaternion.setFromUnitVectors(this.axis, this.dir.normalize());
    this.pose.position.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
    this.push(this.tube, mat);
  }
  finish() {
    for (const batch of this.groups.values()) {
      batch.mesh = new THREE.InstancedMesh(batch.geo, batch.mat, batch.parts.length);
      if (batch.parts.some(p => p.color)) batch.mesh.setColorAt(0, new THREE.Color());
      this.parent.add(batch.mesh);
    }
  }

  // Repack only on venue or rig changes. All visible stacks and trusses still share the same draws.
  updateSections() {
    const transforms = new Map();
    const identity = new THREE.Matrix4();
    transforms.set(this.parent, identity);
    function transform(group) {
      if (transforms.has(group)) return transforms.get(group);
      const parent = group.visible && transform(group.parent);
      group.updateMatrix();
      const combined = parent ? parent.clone().multiply(group.matrix) : null;
      transforms.set(group, combined);
      return combined;
    }
    const result = new THREE.Matrix4(), white = new THREE.Color();
    for (const { mesh, parts } of this.groups.values()) {
      let count = 0;
      for (const { matrix, section, color } of parts) {
        const placement = transform(section);
        if (!placement) continue;
        if (mesh.instanceColor) mesh.setColorAt(count, color || white);
        mesh.setMatrixAt(count++, result.multiplyMatrices(placement, matrix));
      }
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.count = count;
      mesh.visible = count > 0;
      mesh.instanceMatrix.needsUpdate = true;
      if (count) mesh.computeBoundingSphere();
    }
  }
}
