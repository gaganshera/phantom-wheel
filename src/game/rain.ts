import * as THREE from 'three';

const DROPS = 2600, WIDE = 34, TALL = 18;
const FALL = new THREE.Vector3(1.6, -17, 0.8);

/** Rain in a box that travels with the camera. Each drop is drawn as the streak it makes in one picture. */
export class Rain {
  readonly mesh: THREE.Mesh;
  private readonly uniforms = { eye: { value: new THREE.Vector3() }, streak: { value: new THREE.Vector3() }, fallen: { value: new THREE.Vector3() }, amount: { value: 0 }, light: { value: 1 } };
  private readonly lastEye = new THREE.Vector3();

  constructor() {
    const plane = new THREE.PlaneGeometry(1, 1), g = new THREE.InstancedBufferGeometry(), at = new Float32Array(DROPS * 3);
    for (let i = 0; i < at.length; i++) at[i] = Math.random();
    g.setIndex(plane.index);
    g.setAttribute('position', plane.attributes.position);
    g.setAttribute('at', new THREE.InstancedBufferAttribute(at, 3));
    g.instanceCount = DROPS;
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: this.uniforms,
      vertexShader: `attribute vec3 at; uniform vec3 eye, streak, fallen; varying vec2 vUv; varying float vNear;
        const vec3 room = vec3(${WIDE.toFixed(1)}, ${TALL.toFixed(1)}, ${WIDE.toFixed(1)});
        void main() {
          vUv = position.xy + 0.5;
          vec3 p = mod(at * room + fallen - eye, room) - room * vec3(0.5, 0.42, 0.5);
          vec3 along = (viewMatrix * vec4(streak, 0.0)).xyz, c = (viewMatrix * vec4(p + eye, 1.0)).xyz;
          vNear = smoothstep(1.2, 4.0, -c.z) * smoothstep(17.0, 9.0, length(p));
          vec3 side = cross(along, c);
          c += along * position.y + side / max(length(side), 1e-4) * position.x * 0.016;
          gl_Position = projectionMatrix * vec4(c, 1.0);
        }`,
      fragmentShader: `uniform float amount, light; varying vec2 vUv; varying float vNear;
        void main() { gl_FragColor = vec4(vec3(0.72, 0.80, 0.90) * light, amount * vNear * 0.34 * (1.0 - abs(vUv.x * 2.0 - 1.0)) * smoothstep(0.0, 0.4, vUv.y) * smoothstep(1.0, 0.6, vUv.y)); }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  /** `cover` is 1 under a roof, where no rain falls. */
  update(eye: THREE.Vector3, dt: number, amount: number, cover: number) {
    const { uniforms } = this;
    this.mesh.visible = amount * (1 - cover) > 0.02;
    uniforms.amount.value = amount * (1 - cover);
    uniforms.fallen.value.addScaledVector(FALL, dt);
    // The streak follows the drop as seen from the moving camera.
    if (dt > 0) {
      const moved = eye.clone().sub(this.lastEye).divideScalar(dt);
      if (moved.length() > 80) moved.setLength(0);
      uniforms.streak.value.copy(FALL).sub(moved).multiplyScalar(0.026);
    }
    this.lastEye.copy(eye);
    uniforms.eye.value.copy(eye);
  }
}
