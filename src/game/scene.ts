import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { CAR, type Car } from './car';
import { CarModel } from './carModel';
import { clearance, Coast } from './coast';
import type { Race } from './race';
import { RaceView } from './raceView';
import { wind } from './plants';
import { heightAt, Road } from './road';
import { createMountains, createSea, createSky, installHaze, SUN } from './sky';
import { Effects, type Motion } from './effects';
import { Sharpness } from './sharpness';
import { softDot } from './textures';

/** Most pixels to draw per frame. Beyond this, extra sharpness costs more than it shows. */
const MAX_PIXELS = 3.1e6;

/** Draws the 3D scene with smooth edges, then passes on a plain picture for the cheap effects. */
class ScenePass extends Pass {
  private readonly smooth = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  private readonly copy = new FullScreenQuad(new THREE.MeshBasicMaterial({ map: this.smooth.texture, toneMapped: false, fog: false, depthTest: false, depthWrite: false }));
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.Camera;

  constructor(scene: THREE.Scene, camera: THREE.Camera) {
    super();
    this.scene = scene;
    this.camera = camera;
    this.needsSwap = false;
  }

  setSize(width: number, height: number) {
    this.smooth.setSize(width, height);
  }

  render(renderer: THREE.WebGLRenderer, _write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget) {
    renderer.setRenderTarget(this.smooth);
    renderer.clear();
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(read);
    this.copy.render(renderer);
  }
}

/** Darkens the corners and warms the picture slightly. */
const GRADE = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv;
    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      vec2 p = vUv - 0.5;
      c *= 1.0 - smoothstep(0.18, 0.75, dot(p, p) * 1.6) * 0.55;
      float grey = dot(c, vec3(0.2126, 0.7152, 0.0722));
      gl_FragColor = vec4(max(mix(vec3(grey), c, 1.12), 0.0), 1.0);
    }`,
};

export class Scene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly composer: EffectComposer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(56, 1, 0.2, 1200);
  private readonly road = new Road();
  private readonly coast: Coast;
  private readonly sky: THREE.Mesh;
  private readonly mountains: THREE.Group;
  private readonly sea: ReturnType<typeof createSea>;
  private readonly sun = new THREE.DirectionalLight(0xffb877, 5.4);
  private readonly model: CarModel;
  private readonly raceView: RaceView;
  private readonly flames: THREE.Group[] = [];
  private readonly glow: THREE.Mesh;
  private readonly effects = new Effects();
  private shaking = 0;
  private lastSpeed = 0;
  /** Smoothed gain in speed, m/s². Below 0 is slowing. */
  private push = 0;
  private lastAt: Motion['at'] = { x: 0, y: 0, z: 0, heading: 0 };
  private roll = 0;
  private cameraOffset = 0;
  private readonly sharpness = new Sharpness();
  private time = 0;

  constructor(canvas: HTMLCanvasElement) {
    installHaze();
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.95;
    this.renderer.shadowMap.enabled = true;
    this.scene.fog = new THREE.FogExp2(0xffffff, 0.0026);

    this.sky = createSky();
    this.mountains = createMountains();
    this.sea = createSea();
    const skyOnly = new THREE.Scene();
    skyOnly.add(this.sky);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(skyOnly, 0.01, 0.1, 1000).texture;
    // Cars also reflect the dark road below them and the trees along the horizon, which gives the paint its shape.
    skyOnly.add(...surroundings());
    const reflections = pmrem.fromScene(skyOnly, 0.004, 0.1, 1000).texture;
    this.model = new CarModel(0xb00d05, reflections);
    pmrem.dispose();

    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.05;
    Object.assign(this.sun.shadow.camera, { left: -48, right: 48, top: 48, bottom: -48, near: 1, far: 260 });

    this.coast = new Coast(this.road);
    this.scene.add(this.sky, this.mountains, this.sea.mesh, this.coast.group, this.model.car,
      new THREE.HemisphereLight(0xc4c8e0, 0x8a6a42, 1.45), this.sun, this.sun.target);
    this.raceView = new RaceView((s, offset) => this.place(s, offset), reflections);
    this.scene.add(this.raceView.group);
    for (const side of [-1, 1]) {
      const flame = new THREE.Group();
      flame.add(flameLayer(0.13, 1.9, new THREE.Color(0.35, 1.5, 7)), flameLayer(0.07, 1.0, new THREE.Color(5, 8, 14)));
      flame.position.set(side * 0.3, 0.6, 2.16);
      this.model.sprung.add(flame);
      this.flames.push(flame);
    }
    // Blue light thrown on the road by the flames.
    this.glow = new THREE.Mesh(
      new THREE.PlaneGeometry(2.6, 3.4).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: softDot(), color: new THREE.Color(0.03, 0.12, 0.42), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }),
    );
    this.glow.position.set(0, 0.05, 2.9);
    this.model.car.add(this.glow);
    this.scene.add(this.effects.group);

    this.composer = new EffectComposer(this.renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false }));
    this.composer.addPass(new ScenePass(this.scene, this.camera));
    const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.2, 0.55, 1.0);
    const setBloomSize = bloom.setSize.bind(bloom);
    bloom.setSize = (w, h) => setBloomSize(w / 2, h / 2); // a glow is soft anyway
    this.composer.addPass(bloom);
    this.composer.addPass(new ShaderPass(GRADE));
    this.composer.addPass(new OutputPass());
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  private resize() {
    const ratio = Math.min(devicePixelRatio, Math.sqrt(MAX_PIXELS / (innerWidth * innerHeight))) * this.sharpness.value;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(innerWidth, innerHeight, false);
    this.composer.setPixelRatio(ratio);
    this.composer.setSize(innerWidth, innerHeight);
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
  }

  private place(s: number, offset: number) {
    const p = this.road.at(s);
    return { x: p.x + Math.cos(p.heading) * offset, y: p.y, z: p.z + Math.sin(p.heading) * offset, heading: p.heading };
  }

  /** Shows a collision: jolts the camera and throws sparks. `side` is -1 left, 1 right, 0 straight ahead. */
  hit(kind: 'barrier' | 'cone' | 'bump', car: Car, side = 0) {
    if (kind !== 'cone' || car.boost <= 0) this.shaking = Math.max(this.shaking, { barrier: 1, cone: 0.45, bump: 0.35 }[kind]);
    this.effects.hit(kind, this.lastAt, car.speed, side);
  }

  private showEffects(car: Car, steer: number, at: Motion['at'], race: Race | null, dt: number, showcase: boolean) {
    const gain = dt > 0 ? (car.speed - this.lastSpeed) / dt : 0;
    this.lastSpeed = car.speed;
    this.push += (Math.max(-30, Math.min(30, gain)) - this.push) * Math.min(1, dt * 10);
    this.lastAt = { ...at, heading: at.heading + car.angle };
    const start = race && race.time < 1.5 && !showcase ? 1 - race.time / 1.5 : 0;
    this.effects.update({
      at: this.lastAt, speed: car.speed, onRoad: car.onRoad, boosting: car.boost > 0,
      sliding: showcase || !car.onRoad ? 0 : Math.max(0, Math.abs(steer) - 0.6) / 0.4 * Math.min(1, car.speed / 25),
      launching: car.speed > 0.5 ? start : 0,
      scraping: car.offset <= -CAR.railLimit + 0.03,
    }, dt);
    if (start > 0 && race) for (const rival of race.rivals) {
      if (rival.speed > 0.5 && Math.random() < dt * 30) this.effects.smoke(this.place(rival.s, rival.offset), start, rival.speed);
    }
    this.model.brake(!showcase && this.push < -4, dt);
    // Leans back when pulling away and dips when slowing.
    this.model.sprung.rotation.x = Math.max(-0.02, Math.min(0.022, this.push * 0.0011));
  }

  /** `showcase` circles the car for the menus; otherwise the camera follows behind it. */
  render(car: Car, steer: number, dt: number, showcase = false, race: Race | null = null) {
    if (this.sharpness.update(dt)) this.resize();
    this.time += dt;
    wind.value = this.sea.time.value = this.time;
    this.coast.update(car.s);
    this.raceView.update(race, car.s, this.time);

    const { car: model, sprung } = this.model;
    const at = this.place(car.s, car.offset);
    model.position.set(at.x, at.y + 0.03, at.z);
    const slope = Math.atan((heightAt(car.s + 1.4) - heightAt(car.s - 1.4)) / 2.8);
    model.rotation.set(slope, -(at.heading + car.angle), 0, 'YXZ');
    this.roll += (steer * 0.055 * Math.min(1, car.speed / 12) - this.roll) * Math.min(1, dt * 8);
    sprung.rotation.z = this.roll;
    sprung.position.y = car.onRoad ? Math.sin(car.s * 0.9) * 0.004 : Math.sin(car.s * 2.4) * 0.03;
    this.model.steer(-steer * 0.42);
    this.model.roll(car.speed * dt);
    this.showEffects(car, steer, at, race, dt, showcase);
    for (const [i, flame] of this.flames.entries()) {
      flame.visible = car.boost > 0;
      const flicker = 0.8 + 0.25 * Math.sin(this.time * 70 + i * 2);
      flame.scale.set(flicker, flicker, Math.min(1, car.boost * 2.5) * (0.85 + 0.3 * Math.sin(this.time * 53 + i)));
    }
    this.glow.visible = car.boost > 0;
    (this.glow.material as THREE.MeshBasicMaterial).opacity = Math.min(1, car.boost * 2) * (0.75 + 0.25 * Math.sin(this.time * 61));

    this.cameraOffset += (car.offset * 0.88 - this.cameraOffset) * Math.min(1, dt * 5);
    if (showcase) {
      const turn = at.heading + 0.62 + Math.sin(this.time * 0.12) * 0.35;
      this.camera.position.set(at.x + Math.sin(turn) * 6.6, at.y + 1.55, at.z - Math.cos(turn) * 6.6);
      this.camera.lookAt(at.x + Math.cos(turn) * 1.5, at.y + 0.85, at.z + Math.sin(turn) * 1.5);
    } else {
      const eye = this.place(car.s - 6.9, this.cameraOffset), look = this.place(car.s + 12, this.cameraOffset * 0.9);
      const ground = Math.max(clearance(this.cameraOffset, car.s - 6.9), at.y - 0.4);
      this.camera.position.set(eye.x, ground + 2.35, eye.z);
      this.camera.lookAt(look.x, look.y + 1.0, look.z);
      this.camera.rotateZ(-this.roll * 0.35);
    }
    if (this.shaking > 0.01 && !showcase) {
      this.camera.position.x += Math.sin(this.time * 71) * this.shaking * 0.22;
      this.camera.position.y += Math.sin(this.time * 93) * this.shaking * 0.16;
      this.shaking *= Math.exp(-dt * 6);
    }
    const fov = showcase ? 42 : 54 + (car.speed / CAR.topSpeed) * 11 + (car.boost > 0 ? 6 : 0);
    this.camera.fov += (fov - this.camera.fov) * Math.min(1, dt * 3);
    this.camera.updateProjectionMatrix();

    // Scenery that never gets closer.
    const eye = this.camera.position;
    this.sky.position.copy(eye);
    this.mountains.position.set(eye.x, 0, eye.z);
    this.sea.mesh.position.x = eye.x;
    this.sea.mesh.position.z = eye.z;
    const ahead = this.place(car.s + 22, 0);
    this.sun.target.position.set(ahead.x, ahead.y, ahead.z);
    this.sun.position.copy(this.sun.target.position).addScaledVector(SUN, 130);
    this.composer.render(dt);
  }
}

/** One layer of an exhaust flame: a tapering tube that fades towards its tip. */
function flameLayer(radius: number, length: number, color: THREE.Color) {
  const geometry = new THREE.CylinderGeometry(radius * 0.12, radius, length, 16, 8, true).rotateX(Math.PI / 2).translate(0, 0, length / 2);
  const { position } = geometry.attributes, tint = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const along = position.getZ(i) / length, left = (1 - along) ** 1.6;
    tint.set([color.r * left, color.g * left, color.b * left], i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(tint, 3));
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
}

/** Rough shapes around the car, only ever seen as reflections. */
function surroundings() {
  const flat = (color: number) => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, fog: false });
  const road = new THREE.Mesh(new THREE.CircleGeometry(400, 48).rotateX(-Math.PI / 2), flat(0x2b2a2e));
  road.position.y = -1.2;
  // Woods on the landward side, uneven along the top; open sea on the other.
  const parts: THREE.Mesh[] = [road];
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 1.15 - Math.PI * 0.58, tall = 9 + 8 * Math.abs(Math.sin(i * 2.7) * Math.cos(i * 1.3));
    const tree = new THREE.Mesh(new THREE.PlaneGeometry(5.6, tall), flat(i % 3 ? 0x2e3a1c : 0x3e4a24));
    tree.position.set(Math.cos(a) * 42, tall / 2 - 1.5, Math.sin(a) * 42);
    tree.lookAt(0, tree.position.y, 0);
    parts.push(tree);
  }
  return parts;
}
