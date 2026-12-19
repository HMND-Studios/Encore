import * as THREE from 'three';
import { displayColor } from './Rendering.js';

// One batch for all five symbols. A dark keyline keeps the same mark legible
// over the brightest yellow plunger and the darkest blue note.
export class LaneMarks extends THREE.InstancedMesh {
  constructor(capacity, radius, tilt = 0) {
    const geometry = new THREE.PlaneGeometry(2 * radius, 2 * radius).rotateX(tilt - Math.PI / 2);
    const symbols = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 2), 2);
    geometry.setAttribute('symbol', symbols.setUsage(THREE.DynamicDrawUsage));
    super(geometry, new THREE.ShaderMaterial({
      vertexShader: `
        attribute vec2 symbol;
        varying vec2 mark, p;
        void main(){
          mark=symbol;
          p=uv*2.-1.;
          gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
        }`,
      fragmentShader: `
        varying vec2 mark, p;
        void main(){
          vec2 a=abs(p);
          float d;
          if(mark.x<.5) d=length(a)-.62;
          else if(mark.x<1.5) d=max(a.x*.866+p.y*.5-.38,-p.y-.44);
          else if(mark.x<2.5) d=max(a.x,a.y)-.55;
          else if(mark.x<3.5) d=(a.x+a.y-.8)*.707;
          else d=max(max(a.x,a.y)-.68,min(a.x,a.y)-.2);
          float aa=min(.15,fwidth(d)*.55);
          if(d>.14) discard;
          float ink=smoothstep(-aa,aa,d);
          if(mark.x<3.5) ink=max(ink,1.-smoothstep(-.22-aa,-.22+aa,d));
          gl_FragColor=vec4(mix(vec3(.89,.83,.7)*mark.y,vec3(.009,.006,.012),ink),1.);
          ${displayColor}
        }`,
    }), capacity);
    this.symbols = symbols;
    this.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.frustumCulled = false;
    this.enabled = true;
    this.count = 0;
    this.translation = new THREE.Matrix4();
  }

  put(lane, x, y, z, brightness = 1) {
    if (!this.enabled) return;
    this.setMatrixAt(this.count, this.translation.makeTranslation(x, y, z));
    this.symbols.setXY(this.count++, lane, brightness);
  }

  finish() {
    this.visible = this.count > 0;
    if (!this.visible) return;
    this.symbols.needsUpdate = this.instanceMatrix.needsUpdate = true;
  }
}
