import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { softDot } from './textures';

const WHEEL_RADIUS = 0.37;
/** Brightness of the rear lights when driving and when slowing down. */
const LIGHTS = { normal: 3.5, braking: 26 };

let file: Promise<THREE.Group> | null = null;
/** The car file holds a detailed car in parts and, for the rivals, a light one in a single piece. */
const load = () => (file ??= new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(`${import.meta.env.BASE_URL}car/goblin.glb`).then((gltf) => gltf.scene));

/** What cars reflect. The picture changes with the sky. */
export interface Reflections { value: THREE.Texture }

type Finish = (from: THREE.MeshStandardMaterial) => THREE.Material;

/** Materials for one car in its own colour. `lights` sets the brightness of the rear lights. */
function finishes(paint: number, reflections: Reflections): { finish: Finish; lights: { value: number } } {
  const lights = { value: LIGHTS.normal }, made = new Map<string, THREE.Material>();
  const finish: Finish = (from) => {
    let material = made.get(from.name);
    if (!material) {
      made.set(from.name, material = from.name === 'body' ? body(from, paint, reflections, lights)
        : new THREE.MeshStandardMaterial({
          color: from.color, roughness: from.roughness, metalness: from.metalness, normalMap: from.normalMap,
          envMap: reflections.value, envMapIntensity: from.name === 'glass' ? 1.3 : 0.5,
          // The lamps sit behind clear covers.
          ...(from.name === 'cover' && { transparent: true, opacity: 0.14, depthWrite: false }),
        }));
    }
    return material;
  };
  return { finish, lights };
}

/** The marks picture says what is what: red for paint, green for rear lights, blue for front lights and indicators. */
function body(from: THREE.MeshStandardMaterial, paint: number, reflections: Reflections, lights: { value: number }) {
  const marks = from.emissiveMap!;
  marks.colorSpace = THREE.NoColorSpace;
  const material = new THREE.MeshPhysicalMaterial({
    map: from.map, roughnessMap: from.roughnessMap, metalnessMap: from.metalnessMap, aoMap: from.aoMap, metalness: 1, roughness: 1,
    emissiveMap: marks, emissive: 0xffffff, clearcoat: 1, clearcoatMap: marks, clearcoatRoughness: 0.09,
    envMap: reflections.value, envMapIntensity: 0.85, side: THREE.DoubleSide,
  });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { paint: { value: new THREE.Color(paint) }, lights });
    shader.fragmentShader = `uniform vec3 paint; uniform float lights;\n${shader.fragmentShader}`
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec4 marks = texture2D(emissiveMap, vEmissiveMapUv);
        diffuseColor.rgb += paint * marks.r;`)
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.4, marks.r);')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = diffuseColor.rgb * marks.g * lights + vec3(1.0, 0.86, 0.66) * dot(diffuseColor.rgb, vec3(1.0)) * marks.b * 5.0;')
      // A mirror-like glint of the sun would otherwise flood the picture with glow.
      .replace('#include <opaque_fragment>', 'outgoingLight = min(outgoingLight - totalEmissiveRadiance, vec3(3.0)) + totalEmissiveRadiance;\n#include <opaque_fragment>');
  };
  return material;
}

/** A copy of one named part, in this car's materials. */
function part(source: THREE.Group, name: string, finish: Finish, shadow: boolean) {
  const copy = source.getObjectByName(name)!.clone();
  copy.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.material = finish(o.material);
    o.castShadow = shadow && !o.material.transparent;
    o.receiveShadow = true;
  });
  return copy;
}

/** Soft darkness under the car, where the sun's shadow alone would leave it floating. */
function shade() {
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(3.6, 6.4).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: softDot(), color: 0x000000, transparent: true, opacity: 0.85, depthWrite: false, fog: false }),
  );
  mesh.position.y = 0.025;
  return mesh;
}

/** The player's car. The nose points to -z. It appears once its file has loaded. */
export class CarModel {
  readonly car = new THREE.Group();
  /** The body, which leans and bounces on its springs. */
  readonly sprung = new THREE.Group();
  private readonly spinning: THREE.Object3D[] = [];
  private readonly steering: THREE.Object3D[] = [];
  private readonly shade = shade();
  private lights = { value: LIGHTS.normal };

  constructor(paint: number, reflections: Reflections) {
    this.car.add(this.sprung, this.shade);
    load().then((source) => {
      const { finish, lights } = finishes(paint, reflections);
      this.lights = lights;
      this.sprung.add(part(source, 'hull', finish, true));
      for (const corner of ['FL', 'FR', 'BL', 'BR']) {
        const wheel = part(source, `wheel_${corner}`, finish, true), brake = part(source, `brake_${corner}`, finish, false);
        // Turn each wheel about its own middle.
        const hub = new THREE.Box3().setFromObject(wheel).getCenter(new THREE.Vector3());
        const steer = new THREE.Group(), spin = new THREE.Group();
        steer.position.copy(hub);
        for (const piece of [wheel, brake]) piece.position.sub(hub);
        spin.add(wheel);
        steer.add(spin, brake);
        this.car.add(steer);
        this.spinning.push(spin);
        if (corner[0] === 'F') this.steering.push(steer);
      }
    }, (error) => console.error('The car did not load', error));
  }

  roll(metres: number) {
    for (const wheel of this.spinning) wheel.rotation.x = (wheel.rotation.x - metres / WHEEL_RADIUS) % (Math.PI * 2);
  }

  /** Leaves the shade on the road while the car is this high above it. */
  hover(lift: number) {
    this.shade.position.y = 0.025 - lift;
    this.shade.scale.setScalar(1 - lift * 0.12);
    this.shade.material.opacity = 0.85 / (1 + lift * 1.6);
  }

  steer(angle: number) {
    for (const wheel of this.steering) wheel.rotation.y = angle;
  }

  brake(on: boolean, dt: number) {
    this.lights.value += ((on ? LIGHTS.braking : LIGHTS.normal) - this.lights.value) * Math.min(1, dt * 25);
  }
}

/** A rival: the same car in another colour and in one piece, so a full grid stays quick to draw. */
export function createRival(paint: number, reflections: Reflections): THREE.Group {
  const car = new THREE.Group();
  car.add(shade());
  load().then((source) => car.add(part(source, 'rival', finishes(paint, reflections).finish, true)), () => { /* already reported */ });
  return car;
}

/** The car from an earlier run: only a pale outline of light, so it never hides the road. */
export function createGhost(): { car: THREE.Group; strength: { value: number } } {
  const car = new THREE.Group(), strength = { value: 1 };
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { strength },
    vertexShader: `varying vec3 vNormal, vView;
      void main() { vec4 p = modelViewMatrix * vec4(position, 1.0); vNormal = normalMatrix * normal; vView = p.xyz; gl_Position = projectionMatrix * p; }`,
    fragmentShader: `uniform float strength; varying vec3 vNormal, vView;
      void main() { float edge = 1.0 - abs(dot(normalize(vNormal), normalize(vView))); gl_FragColor = vec4(vec3(0.42, 0.80, 1.0) * (0.07 + 0.75 * edge * edge) * strength, 1.0); }`,
  });
  load().then((source) => {
    const copy = source.getObjectByName('rival')!.clone();
    copy.traverse((o) => { if (o instanceof THREE.Mesh) o.material = material; });
    car.add(copy);
  }, () => { /* already reported */ });
  return { car, strength };
}
