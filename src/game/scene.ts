import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { CAR, type Car } from './car';
import { createCar } from './carModel';
import { clearance, Coast } from './coast';
import type { Race } from './race';
import { RaceView } from './raceView';
import { wind } from './plants';
import { heightAt, Road } from './road';
import { createMountains, createSea, createSky, installHaze, SUN } from './sky';
import { softDot } from './textures';

const DUST = 48;
/** Most pixels to draw per frame. Beyond this, extra sharpness costs more than it shows. */
const MAX_PIXELS = 3.1e6;
/** The hand and object tracking needs the graphics chip too, so leave it room. */
const FRAME_BUDGET = 0.0195;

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
  private readonly model = createCar();
  private readonly raceView: RaceView;
  private readonly flames: THREE.Mesh[] = [];
  private readonly dust: THREE.Sprite[] = [];
  private shaking = 0;
  private nextDust = 0;
  private roll = 0;
  private cameraOffset = 0;
  private quality = 1;
  private pace = 1 / 60;
  private sinceChange = 0;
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
    pmrem.dispose();

    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.05;
    Object.assign(this.sun.shadow.camera, { left: -48, right: 48, top: 48, bottom: -48, near: 1, far: 260 });

    this.coast = new Coast(this.road);
    this.scene.add(this.sky, this.mountains, this.sea.mesh, this.coast.group, this.model.car,
      new THREE.HemisphereLight(0xc4c8e0, 0x8a6a42, 1.45), this.sun, this.sun.target);
    this.raceView = new RaceView((s, offset) => this.place(s, offset));
    this.scene.add(this.raceView.group);
    for (const side of [-1, 1]) {
      const flame = new THREE.Mesh(
        new THREE.ConeGeometry(0.12, 1.5, 16, 1, true).rotateX(Math.PI / 2).translate(0, 0, 0.75),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(1.2, 3.2, 9), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
      );
      flame.position.set(side * 0.43, 0.42, 2.24);
      this.model.sprung.add(flame);
      this.flames.push(flame);
    }
    const dot = softDot();
    for (let i = 0; i < DUST; i++) {
      const puff = new THREE.Sprite(new THREE.SpriteMaterial({ map: dot, color: 0xc7a679, transparent: true, opacity: 0, depthWrite: false }));
      this.dust.push(puff);
      this.scene.add(puff);
    }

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
    const ratio = Math.min(devicePixelRatio, Math.sqrt(MAX_PIXELS / (innerWidth * innerHeight))) * this.quality;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(innerWidth, innerHeight, false);
    this.composer.setPixelRatio(ratio);
    this.composer.setSize(innerWidth, innerHeight);
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
  }

  /** Lowers the resolution a step if the computer cannot keep up. */
  private keepUp(dt: number) {
    this.pace += (dt - this.pace) * 0.02;
    this.sinceChange += dt;
    if (this.pace > FRAME_BUDGET && this.sinceChange > 2.5 && this.quality > 0.55) {
      this.quality *= 0.85;
      this.sinceChange = 0;
      this.resize();
    }
  }

  private place(s: number, offset: number) {
    const p = this.road.at(s);
    return { x: p.x + Math.cos(p.heading) * offset, y: p.y, z: p.z + Math.sin(p.heading) * offset, heading: p.heading };
  }

  private kickUpDust(car: Car, at: { x: number; y: number; z: number; heading: number }, dt: number) {
    if (!car.onRoad && car.speed > 4) {
      this.nextDust -= dt;
      if (this.nextDust <= 0) {
        this.nextDust = 0.035;
        const puff = this.dust.reduce((a, b) => (b.material.opacity < a.material.opacity ? b : a));
        const side = Math.random() < 0.5 ? -0.85 : 0.85, back = 1.5;
        const c = Math.cos(at.heading), s = Math.sin(at.heading);
        puff.position.set(at.x + c * side - s * back, at.y + 0.2, at.z + s * side + c * back);
        puff.scale.setScalar(0.5);
        puff.material.opacity = 0.42;
      }
    }
    for (const puff of this.dust) {
      if (puff.material.opacity <= 0) continue;
      puff.material.opacity = Math.max(0, puff.material.opacity - dt * 0.42);
      puff.scale.addScalar(dt * 2.6);
      puff.position.y += dt * 0.7;
    }
  }

  /** Jolts the camera after a crash. */
  shake(strength: number) {
    this.shaking = Math.max(this.shaking, strength);
  }

  /** `showcase` circles the car for the menus; otherwise the camera follows behind it. */
  render(car: Car, steer: number, dt: number, showcase = false, race: Race | null = null) {
    this.keepUp(dt);
    this.time += dt;
    wind.value = this.sea.time.value = this.time;
    this.coast.update(car.s);
    this.raceView.update(race, car.s, this.time);

    const { car: model, sprung, spinning, steering } = this.model;
    const at = this.place(car.s, car.offset);
    model.position.set(at.x, at.y + 0.03, at.z);
    const slope = Math.atan((heightAt(car.s + 1.4) - heightAt(car.s - 1.4)) / 2.8);
    model.rotation.set(slope, -(at.heading + car.angle), 0, 'YXZ');
    this.roll += (steer * 0.055 * Math.min(1, car.speed / 12) - this.roll) * Math.min(1, dt * 8);
    sprung.rotation.z = this.roll;
    sprung.position.y = car.onRoad ? Math.sin(car.s * 0.9) * 0.004 : Math.sin(car.s * 2.4) * 0.03;
    for (const wheel of steering) wheel.rotation.y = -steer * 0.42;
    for (const [i, wheel] of spinning.entries()) wheel.rotation.y += (i % 2 ? -1 : 1) * (car.speed * dt) / 0.35;
    this.kickUpDust(car, at, dt);
    for (const [i, flame] of this.flames.entries()) {
      flame.visible = car.boost > 0;
      const flicker = 0.8 + 0.25 * Math.sin(this.time * 70 + i * 2);
      flame.scale.set(flicker, flicker, Math.min(1, car.boost * 2.5) * (0.85 + 0.3 * Math.sin(this.time * 53 + i)));
    }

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
