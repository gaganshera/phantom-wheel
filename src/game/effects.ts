import * as THREE from 'three';
import { smokePuff } from './textures';

type Vec = { x: number; y: number; z: number };
interface Puff {
  at: Vec; velocity: Vec;
  size: number;
  /** Metres wider per second. */
  grow?: number;
  life: number; color: THREE.Color; alpha: number;
  /** Downward pull, m/s². */
  gravity?: number;
  /** Slows down by this share per second. */
  drag?: number;
  /** Drawn as a line this many seconds of travel long, or a fixed `line` in metres. */
  streak?: number;
  line?: Vec;
}

/** Many small see-through pictures drawn in one go. */
class Particles {
  readonly mesh: THREE.Mesh;
  /** How bright the surroundings are. Glowing particles ignore it. */
  readonly light = { value: 1 };
  private readonly at: THREE.InstancedBufferAttribute;
  private readonly line: THREE.InstancedBufferAttribute;
  private readonly look: THREE.InstancedBufferAttribute;
  private readonly shape: THREE.InstancedBufferAttribute;
  private readonly live: (Puff & { age: number; spin: number })[] = [];
  private readonly most: number;
  private readonly geometry = new THREE.InstancedBufferGeometry();

  constructor(most: number, glowing: boolean) {
    this.most = most;
    const plane = new THREE.PlaneGeometry(1, 1), g = this.geometry;
    g.setIndex(plane.index);
    g.setAttribute('position', plane.attributes.position);
    g.setAttribute('uv', plane.attributes.uv);
    const list = (size: number) => new THREE.InstancedBufferAttribute(new Float32Array(most * size), size).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('at', this.at = list(3));
    g.setAttribute('line', this.line = list(3));
    g.setAttribute('look', this.look = list(4));
    g.setAttribute('shape', this.shape = list(2)); // size, turn
    g.instanceCount = 0;
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: glowing ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { puff: { value: smokePuff() }, glowing: { value: glowing ? 1 : 0 }, light: this.light },
      vertexShader: `attribute vec3 at, line; attribute vec4 look; attribute vec2 shape; varying vec2 vUv; varying vec4 vLook;
        void main() {
          vUv = uv; vLook = look;
          vec3 c = (modelViewMatrix * vec4(at, 1.0)).xyz, along = (viewMatrix * vec4(line, 0.0)).xyz;
          if (dot(along, along) > 1e-5) {
            vec3 side = cross(along, c);
            c += along * position.y + side / max(length(side), 1e-4) * position.x * shape.x;
          } else {
            float s = sin(shape.y), k = cos(shape.y);
            c.xy += mat2(k, s, -s, k) * position.xy * shape.x;
          }
          gl_Position = projectionMatrix * vec4(c, 1.0);
        }`,
      fragmentShader: `uniform sampler2D puff; uniform float glowing, light; varying vec2 vUv; varying vec4 vLook;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float a = mix(texture2D(puff, vUv).a, max(1.0 - p.x * p.x, 0.0) * max(1.0 - p.y * p.y, 0.0), glowing);
          gl_FragColor = vec4(vLook.rgb * light, vLook.a * a);
        }`,
    }));
    this.mesh.frustumCulled = false;
  }

  emit(puff: Puff) {
    if (this.live.length >= this.most) this.live.shift();
    this.live.push({ ...puff, at: { ...puff.at }, velocity: { ...puff.velocity }, age: 0, spin: Math.random() * 6.3 });
  }

  update(dt: number) {
    let n = 0;
    for (const p of this.live) {
      p.age += dt;
      if (p.age >= p.life) continue;
      const { at, velocity: v } = p, keep = Math.exp(-(p.drag ?? 0) * dt);
      v.x *= keep; v.z *= keep; v.y = v.y * keep - (p.gravity ?? 0) * dt;
      at.x += v.x * dt; at.y += v.y * dt; at.z += v.z * dt;
      p.size += (p.grow ?? 0) * dt;
      at.y += (p.grow ?? 0) * dt * 0.42; // stays above the road as it widens
      const left = 1 - p.age / p.life, fade = Math.min(1, p.age / 0.05) * left;
      this.at.setXYZ(n, at.x, at.y, at.z);
      if (p.line) this.line.setXYZ(n, p.line.x, p.line.y, p.line.z);
      else this.line.setXYZ(n, v.x * (p.streak ?? 0), v.y * (p.streak ?? 0), v.z * (p.streak ?? 0));
      this.look.setXYZW(n, p.color.r, p.color.g, p.color.b, p.alpha * fade);
      this.shape.setXY(n, p.size, p.spin + p.age * 0.5);
      this.live[n++] = p;
    }
    this.live.length = this.geometry.instanceCount = n;
    this.mesh.visible = n > 0;
    if (n) for (const list of [this.at, this.line, this.look, this.shape]) list.needsUpdate = true;
  }
}

const SEGMENTS = 512;
const TREAD = 0.13;

/** Dark rubber left on the road. The oldest marks are reused once they are far behind. */
class SkidMarks {
  readonly mesh: THREE.Mesh;
  private readonly position = new THREE.BufferAttribute(new Float32Array(SEGMENTS * 12), 3).setUsage(THREE.DynamicDrawUsage);
  private readonly color = new THREE.BufferAttribute(new Float32Array(SEGMENTS * 16), 4).setUsage(THREE.DynamicDrawUsage);
  private next = 0;
  private readonly last = new Map<number, { at: Vec; dark: number }>();

  constructor() {
    const g = new THREE.BufferGeometry(), index: number[] = [];
    for (let i = 0; i < SEGMENTS; i++) index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 1, i * 4 + 3, i * 4 + 2);
    g.setIndex(index);
    g.setAttribute('position', this.position);
    g.setAttribute('color', this.color);
    this.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    }));
    this.mesh.frustumCulled = false;
  }

  /** `dark` 0 lifts the tyre off. `across` points to the car's right. */
  draw(wheel: number, at: Vec, across: { x: number; z: number }, dark: number) {
    const last = this.last.get(wheel);
    if (!last) { if (dark > 0) this.last.set(wheel, { at, dark: 0 }); return; }
    const far = Math.hypot(at.x - last.at.x, at.z - last.at.z);
    if (far < 0.35 && dark > 0) return;
    if (far < 6) {
      const i = this.next++ % SEGMENTS;
      [last, { at, dark }].forEach((end, e) => {
        for (const side of [0, 1]) {
          const k = i * 4 + e * 2 + side, w = (side - 0.5) * 2 * TREAD;
          this.position.setXYZ(k, end.at.x + across.x * w, end.at.y, end.at.z + across.z * w);
          this.color.setXYZW(k, 0.012, 0.011, 0.012, end.dark);
        }
      });
      this.position.needsUpdate = this.color.needsUpdate = true;
    }
    if (dark > 0) this.last.set(wheel, { at, dark });
    else this.last.delete(wheel);
  }
}

const SMOKE = new THREE.Color(0xcfc4bd), DUST = new THREE.Color(0xc7a679), SPLINTER = new THREE.Color(0x8a6a4c), SPRAY = new THREE.Color(0xc9d3dc);
const SPARK = new THREE.Color(9, 4.2, 1.1), AIR = new THREE.Color(1.5, 1.7, 2.1);
const between = (a: number, b: number) => a + Math.random() * (b - a);

export interface Motion {
  /** Position on the road under the middle of the car, and which way it points. */
  at: Vec & { heading: number };
  speed: number;
  /** 0 to 1: how hard the tyres are sliding. */
  sliding: number;
  /** 0 to 1: wheels spinning as the race starts. */
  launching: number;
  onRoad: boolean;
  boosting: boolean;
  /** Rubbing along the guard rail on the left. */
  scraping: boolean;
  /** 0 to 1: water on the road. */
  wet: number;
}

/** Smoke, dust, sparks, tyre marks and rushing air. */
export class Effects {
  readonly group = new THREE.Group();
  private readonly soft = new Particles(220, false);
  private readonly bright = new Particles(160, true);
  private readonly marks = new SkidMarks();
  private readonly due = { smoke: 0, dust: 0, spark: 0, air: 0, spray: 0 };

  constructor() {
    this.group.add(this.marks.mesh, this.soft.mesh, this.bright.mesh);
  }

  /** How many to make this frame at a rate per second. */
  private count(kind: keyof typeof this.due, rate: number, dt: number) {
    this.due[kind] = rate > 0 ? this.due[kind] + rate * dt : 0;
    const n = Math.floor(this.due[kind]);
    this.due[kind] -= n;
    return n;
  }

  /** A point relative to the car: right, up, forward. */
  private static from(at: Motion['at'], right: number, up: number, forward: number): Vec {
    const c = Math.cos(at.heading), s = Math.sin(at.heading);
    return { x: at.x + c * right + s * forward, y: at.y + up, z: at.z + s * right - c * forward };
  }

  private static push(at: Motion['at'], right: number, up: number, forward: number): Vec {
    return Effects.from({ x: 0, y: 0, z: 0, heading: at.heading }, right, up, forward);
  }

  /** Smoke from the rear tyres. Also used for rivals leaving the start. */
  smoke(at: Motion['at'], amount: number, speed: number) {
    const side = Math.random() < 0.5 ? -0.85 : 0.85;
    this.soft.emit({
      at: Effects.from(at, side, 0.25, -1.5), velocity: Effects.push(at, side * between(0.3, 1.8), between(0.3, 1.1), speed * between(0.72, 0.92)),
      size: 0.45, grow: between(2.2, 3.6), life: between(0.5, 1), color: SMOKE, alpha: 0.2 + 0.45 * amount, drag: 1.3,
    });
  }

  /** Water thrown up by the tyres. Also used for rivals. */
  spray(at: Motion['at'], amount: number, speed: number) {
    const side = Math.random() < 0.5 ? -0.85 : 0.85;
    this.soft.emit({
      at: Effects.from(at, side, 0.2, -1.7), velocity: Effects.push(at, side * between(0.1, 1), between(0.6, 2), speed * between(0.72, 0.9)),
      size: 0.35, grow: between(2, 3.4), life: between(0.3, 0.6), color: SPRAY, alpha: 0.2 * amount, drag: 1.5,
    });
  }

  /** How bright daylight is on smoke and dust, 0 to 1. */
  set daylight(amount: number) {
    this.soft.light.value = amount;
  }

  update(motion: Motion, dt: number) {
    const { at, speed, sliding, launching, onRoad, boosting, scraping, wet } = motion;
    for (let i = this.count('spray', wet > 0.5 && speed > 8 ? speed * 1.3 : 0, dt); i > 0; i--) this.spray(at, wet, speed);
    const slip = Math.max(sliding, launching);
    for (let i = this.count('smoke', onRoad && slip > 0.1 ? 30 + 60 * slip : 0, dt); i > 0; i--) this.smoke(at, slip, speed);
    const across = { x: Math.cos(at.heading), z: Math.sin(at.heading) };
    for (const side of [-1, 1]) {
      const wheel = Effects.from(at, side * 0.88, 0, -1.46);
      this.marks.draw(side, { ...wheel, y: wheel.y + 0.036 }, across, onRoad && slip > 0.15 ? 0.2 + 0.45 * slip : 0);
    }
    for (let i = this.count('dust', !onRoad && speed > 4 ? 40 : 0, dt); i > 0; i--) {
      const side = Math.random() < 0.5 ? -0.85 : 0.85;
      this.soft.emit({
        at: Effects.from(at, side, 0.25, -1.5), velocity: Effects.push(at, side * between(0.2, 1.8), between(0.6, 2), speed * between(0.6, 0.88)),
        size: 0.5, grow: between(2.2, 3.8), life: between(0.5, 1.1), color: DUST, alpha: 0.42, drag: 1.8,
      });
    }
    for (let i = this.count('spark', scraping && speed > 6 ? 90 : 0, dt); i > 0; i--) this.spark(at, -1.0, between(0.4, 0.75), between(-1.6, 1.4), speed);
    for (let i = this.count('air', boosting ? 55 : 0, dt); i > 0; i--) {
      const side = Math.random() < 0.5 ? -1 : 1;
      this.bright.emit({
        at: Effects.from(at, side * between(1.9, 5.2), between(0.3, 3), between(14, 30)), velocity: { x: 0, y: 0, z: 0 },
        line: Effects.push(at, 0, 0, between(2.5, 6)), size: 0.035, life: 0.7, color: AIR, alpha: 0.75,
      });
    }
    this.soft.update(dt);
    this.bright.update(dt);
  }

  private spark(at: Motion['at'], right: number, up: number, forward: number, speed: number) {
    this.bright.emit({
      at: Effects.from(at, right, up, forward), velocity: Effects.push(at, -Math.sign(right) * between(-0.5, 4), between(0.5, 5), speed * between(0.35, 0.85)),
      size: 0.04, life: between(0.2, 0.55), color: SPARK, alpha: 1, gravity: 14, streak: 0.035,
    });
  }

  /** A burst when the car hits something. `side` is -1 left, 1 right, 0 straight ahead. */
  hit(kind: 'barrier' | 'cone' | 'bump', at: Motion['at'], speed: number, side: number) {
    if (kind === 'cone') return;
    for (let i = 0; i < (kind === 'barrier' ? 34 : 18); i++) {
      this.spark(at, side ? side * 1.0 : between(-0.9, 0.9), between(0.3, 0.9), side ? between(-1.2, 1.2) : 2.1, speed);
    }
    if (kind !== 'barrier') return;
    for (let i = 0; i < 16; i++) {
      this.soft.emit({
        at: Effects.from(at, between(-1, 1), between(0.2, 1.1), 2.2), velocity: Effects.push(at, between(-4, 4), between(0.5, 4), speed * between(0.3, 0.9)),
        size: 0.5, grow: between(1.5, 3.5), life: between(0.4, 0.9), color: SPLINTER, alpha: 0.45, drag: 2, gravity: 1,
      });
    }
  }
}
