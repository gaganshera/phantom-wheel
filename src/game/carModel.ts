import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { plate, softDot } from './textures';

type Keys = [number, number][];
type Outline = [number, number][];

/** Smooth curve through a list of [position, value] pairs. */
function curve(keys: Keys) {
  return (z: number) => {
    if (z <= keys[0][0]) return keys[0][1];
    const last = keys.length - 1;
    if (z >= keys[last][0]) return keys[last][1];
    let i = 0;
    while (z > keys[i + 1][0]) i++;
    const slope = (k: number) => {
      const a = keys[Math.max(0, k - 1)], b = keys[Math.min(last, k + 1)];
      return (b[1] - a[1]) / (b[0] - a[0]);
    };
    const [x0, y0] = keys[i], [x1, y1] = keys[i + 1];
    const w = x1 - x0, t = (z - x0) / w;
    return y0 * (1 + 2 * t) * (1 - t) ** 2 + slope(i) * w * t * (1 - t) ** 2
      + y1 * t * t * (3 - 2 * t) + slope(i + 1) * w * t * t * (t - 1);
  };
}

interface Detail { around: number; along: number }
/** Samples from the bottom centre to the top centre, and slices from nose to tail. */
const FINE: Detail = { around: 36, along: 96 };
const COARSE: Detail = { around: 24, along: 44 };

/**
 * Skins a smooth shell over half-outlines placed along the car, mirrored left to right.
 * `paint` picks a material for each patch: t runs 0 (underside) to 1 (top centre).
 */
function shell(z0: number, z1: number, outline: (z: number) => Outline, paint: (t: number, z: number) => number, materials: THREE.Material[], { around: AROUND, along: ALONG }: Detail) {
  const ring = AROUND * 2 + 1;
  const position: number[] = [];
  const groups: number[][] = materials.map(() => []);
  for (let r = 0; r <= ALONG; r++) {
    // Pack more slices in at both ends, where the shape turns quickest.
    const u = r / ALONG, z = z0 + (z1 - z0) * (0.5 - 0.5 * Math.cos(u * Math.PI)) * 0.6 + (z1 - z0) * u * 0.4;
    const points = outline(z);
    const xs = curve(points.map((p, i) => [i, p[0]])), ys = curve(points.map((p, i) => [i, p[1]]));
    const half: [number, number][] = [];
    for (let k = 0; k <= AROUND; k++) {
      const at = (k / AROUND) * (points.length - 1);
      half.push([xs(at), ys(at)]);
    }
    for (let k = 0; k < ring; k++) {
      const left = k <= AROUND;
      const [x, y] = half[left ? k : ring - 1 - k];
      position.push(left ? -x : x, y, z);
    }
    if (r === ALONG) continue;
    for (let k = 0; k < ring - 1; k++) {
      const t = 1 - Math.abs(k + 0.5 - AROUND) / AROUND;
      const i = r * ring + k;
      groups[paint(t, z)].push(i, i + 1, i + ring, i + 1, i + ring + 1, i + ring);
    }
  }
  // Close both ends.
  for (const r of [0, ALONG]) {
    const cap = groups[r === 0 ? groups.length - 1 : 0];
    for (let k = 1; k < AROUND; k++) {
      const a = r * ring + k, b = a + 1, c = r * ring + ring - 1 - k, d = c - 1;
      cap.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setIndex(groups.flat());
  let from = 0;
  groups.forEach((list, i) => { g.addGroup(from, list.length, i); from += list.length; });
  g.computeVertexNormals();
  return new THREE.Mesh(g, materials);
}

const deck = curve([[-2.22, 0.44], [-2.08, 0.55], [-1.8, 0.7], [-1.35, 0.8], [-0.8, 0.82], [0, 0.87], [0.8, 0.92], [1.45, 0.98], [1.95, 0.98], [2.12, 0.95], [2.18, 0.88]]);
const width = curve([[-2.22, 0.56], [-2.1, 0.76], [-1.85, 0.9], [-1.35, 0.97], [-0.6, 0.91], [0.2, 0.91], [0.9, 0.98], [1.4, 1.02], [1.85, 0.99], [2.12, 0.93], [2.18, 0.88]]);
const floor = curve([[-2.22, 0.3], [-2.0, 0.2], [-1.5, 0.17], [1.5, 0.17], [1.8, 0.24], [2.05, 0.35], [2.18, 0.4]]);
const roof = curve([[-0.95, 0.8], [-0.6, 0.98], [-0.2, 1.15], [0.2, 1.235], [0.55, 1.235], [1.0, 1.17], [1.5, 1.05], [1.8, 0.96]]);
const cabin = curve([[-0.95, 0.66], [-0.5, 0.76], [0.3, 0.78], [1.0, 0.72], [1.8, 0.56]]);

function wheel(side: number, dark: THREE.Material, metal: THREE.Material, caliper: THREE.Material) {
  const spin = new THREE.Group();
  const profile = [[0.225, -0.13], [0.315, -0.14], [0.342, -0.11], [0.35, -0.05], [0.35, 0.05], [0.342, 0.11], [0.315, 0.14], [0.225, 0.13]];
  const tyre = new THREE.Mesh(new THREE.LatheGeometry(profile.map(([r, x]) => new THREE.Vector2(r, x)), 40), dark);
  const lip = new THREE.Mesh(new THREE.TorusGeometry(0.228, 0.013, 8, 40).rotateX(Math.PI / 2), metal);
  lip.position.y = 0.12;
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.225, 0.225, 0.2, 32, 1, true), dark);
  spin.add(tyre, lip, barrel);
  for (let i = 0; i < 10; i++) {
    const spoke = new THREE.Mesh(new RoundedBoxGeometry(0.205, 0.03, 0.026, 2, 0.01), metal);
    const a = (Math.floor(i / 2) / 5) * Math.PI * 2 + (i % 2 ? 0.13 : -0.13);
    spoke.position.set(Math.cos(a) * 0.125, 0.1, Math.sin(a) * 0.125);
    spoke.rotation.y = -a;
    spin.add(spoke);
  }
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.05, 16), metal);
  hub.position.y = 0.11;
  spin.add(hub);

  const steer = new THREE.Group();
  const axle = new THREE.Group();
  axle.rotation.z = side > 0 ? -Math.PI / 2 : Math.PI / 2;
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.02, 28), metal);
  const brake = new THREE.Mesh(new RoundedBoxGeometry(0.08, 0.05, 0.15, 2, 0.015), caliper);
  brake.position.set(0.14, 0.03, 0);
  axle.add(spin, disc, brake);
  steer.add(axle);
  return { steer, spin };
}

export interface Paint { body: number; stripe: number }

export function createCar(paint: Paint = { body: 0xb00d05, stripe: 0xd9d3c5 }, detail = FINE) {
  const body = new THREE.MeshPhysicalMaterial({
    color: paint.body, metalness: 0.45, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.14, envMapIntensity: 0.8, side: THREE.DoubleSide,
  });
  const stripe = body.clone();
  stripe.color.set(paint.stripe);
  stripe.metalness = 0;
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x07090d, roughness: 0.16, envMapIntensity: 1.5, side: THREE.DoubleSide });
  const carbon = new THREE.MeshStandardMaterial({ color: 0x0b0c0f, roughness: 0.5, metalness: 0.1, envMapIntensity: 0.6, side: THREE.DoubleSide });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x0b0c0d, roughness: 0.9, envMapIntensity: 0.5, side: THREE.DoubleSide });
  const metal = new THREE.MeshStandardMaterial({ color: 0xcfd2d6, metalness: 0.95, roughness: 0.24 });
  const caliper = new THREE.MeshStandardMaterial({ color: 0xf0b429, roughness: 0.4 });
  const tail = new THREE.MeshStandardMaterial({ color: 0x400000, emissive: 0xff0600, emissiveIntensity: 2.2 });
  const lamp = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff0d2, emissiveIntensity: 2.4 });

  const car = new THREE.Group(), sprung = new THREE.Group();
  car.add(sprung);
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number) => {
    const part = new THREE.Mesh(geometry, material);
    part.position.set(x, y, z);
    sprung.add(part);
    return part;
  };
  const box = (w: number, h: number, d: number, r = 0.02) => new RoundedBoxGeometry(w, h, d, 3, r);

  const hull = shell(-2.22, 2.18, (z) => {
    const w = width(z), top = deck(z), low = floor(z), tall = top - low;
    return [[0, low], [w * 0.8, low], [w * 0.955, low + 0.05], [w * 0.965, low + tall * 0.32], [w, low + tall * 0.62],
      [w * 0.97, low + tall * 0.86], [w * 0.88, top], [w * 0.6, top + 0.015], [w * 0.3, top + 0.028], [0, top + 0.033]];
  }, (t, z) => (t < 0.255 ? 2 : t > 0.86 && t < 0.955 && z < 2.1 ? 1 : 0), [body, stripe, carbon], detail);

  const top = shell(-0.95, 1.8, (z) => {
    const w = cabin(z), base = deck(z) - 0.02, high = Math.max(base + 0.004, roof(z)), tall = high - base;
    return [[0, base - 0.05], [w * 0.98, base - 0.05], [w, base], [w * 0.955, base + tall * 0.45], [w * 0.83, base + tall * 0.86],
      [w * 0.66, high - 0.012], [w * 0.33, high + 0.006], [0, high + 0.01]];
  }, (t, z) => {
    const side = t < 0.57, pillar = t >= 0.57 && t < 0.655;
    if (pillar) return 0;
    if (side) return z > -0.62 && z < 0.95 && Math.abs(z - 0.36) > 0.03 ? 2 : 0;
    if (z < 0.02 || (z > 0.72 && z < 1.62)) return 2;
    return t > 0.86 && t < 0.955 ? 1 : 0;
  }, [body, stripe, glass], detail);
  sprung.add(hull, top);

  // Tail: dark panel, one glowing bar, plate, diffuser and exhausts.
  add(box(1.62, 0.2, 0.05, 0.025), carbon, 0, 0.765, 2.175);
  add(box(1.54, 0.032, 0.03, 0.012), tail, 0, 0.805, 2.2);
  for (const side of [-1, 1]) {
    add(box(0.32, 0.075, 0.03, 0.012), tail, side * 0.61, 0.745, 2.2);
    for (const x of [0.36, 0.5]) {
      add(new THREE.TorusGeometry(0.055, 0.011, 10, 28), metal, side * x, 0.42, 2.235);
      add(new THREE.CircleGeometry(0.052, 24), rubber, side * x, 0.42, 2.23);
    }
    add(box(0.045, 0.2, 0.16, 0.012), carbon, side * 0.6, 1.06, 1.95);
    add(box(0.03, 0.15, 0.42, 0.012), carbon, side * 0.92, 1.15, 2.0);
    add(box(0.2, 0.105, 0.11, 0.045), body, side * 0.95, 0.985, -0.4);
    add(box(0.17, 0.075, 0.01, 0.004), glass, side * 0.95, 0.985, -0.342);
    add(box(0.16, 0.022, 0.05, 0.008), carbon, side * 0.82, 0.93, -0.4);
    const eye = add(new THREE.SphereGeometry(0.14, 20, 14), lamp, side * 0.66, 0.6, -1.93);
    eye.scale.set(1.25, 0.32, 0.8);
  }
  const number = new THREE.MeshStandardMaterial({ map: plate(), roughness: 0.5 });
  add(new THREE.PlaneGeometry(0.44, 0.11), number, 0, 0.6, 2.195);
  add(box(1.5, 0.19, 0.22, 0.04), carbon, 0, 0.41, 2.11);
  for (let i = -2; i <= 2; i++) add(box(0.02, 0.1, 0.3, 0.006), rubber, i * 0.12, 0.3, 2.06);
  // Front splitter and grille bars.
  add(box(1.12, 0.025, 0.4, 0.01), carbon, 0, 0.24, -2.08);
  for (const y of [0.33, 0.38]) add(box(0.86, 0.012, 0.02, 0.005), metal, 0, y, -2.225);

  // Rear wing with a curved section.
  const blade = new THREE.Shape();
  blade.moveTo(-0.2, 0);
  blade.quadraticCurveTo(0, 0.075, 0.2, 0.09);
  blade.lineTo(0.2, 0.055);
  blade.quadraticCurveTo(0.02, 0.01, -0.2, -0.03);
  const wing = new THREE.ExtrudeGeometry(blade, { depth: 1.86, bevelEnabled: false, curveSegments: 16 }).translate(0, 0, -0.93).rotateY(-Math.PI / 2);
  add(wing, carbon, 0, 1.15, 2.0);

  const spinning: THREE.Group[] = [], steering: THREE.Group[] = [];
  for (const [z, front] of [[-1.35, true], [1.46, false]] as const) {
    for (const side of [-1, 1]) {
      const x = width(z);
      add(new THREE.CylinderGeometry(0.4, 0.4, 0.16, 36).rotateZ(Math.PI / 2), rubber, side * (x - 0.076), 0.36, z);
      const arch = add(new THREE.TorusGeometry(0.415, 0.032, 10, 40, Math.PI * 1.16).rotateZ(-Math.PI * 0.08).rotateY(Math.PI / 2), body, side * (x - 0.004), 0.36, z);
      arch.scale.x = 0.9;
      const { steer, spin } = wheel(side, rubber, metal, caliper);
      steer.position.set(side * (x - 0.09), 0.35, z);
      car.add(steer);
      spinning.push(spin);
      if (front) steering.push(steer);
    }
  }
  car.traverse((part) => {
    part.castShadow = true;
    part.receiveShadow = part instanceof THREE.Mesh && part.material !== glass;
  });

  const shade = new THREE.Mesh(
    new THREE.PlaneGeometry(3.7, 6.6).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: softDot(), color: 0x000000, transparent: true, opacity: 0.85, depthWrite: false, fog: false }),
  );
  shade.position.y = 0.025;
  car.add(shade);
  return { car, sprung, spinning, steering, tail };
}

/** A rival: the same car in other colours, melted into one piece per material so a full grid stays quick to draw. */
export function createRival(paint: Paint): THREE.Group {
  const { car } = createCar(paint, COARSE);
  car.updateMatrixWorld(true);
  const byMaterial = new Map<THREE.Material, THREE.BufferGeometry[]>();
  car.traverse((part) => {
    if (!(part instanceof THREE.Mesh)) return;
    const source = part.geometry as THREE.BufferGeometry;
    const index = source.index ? Array.from(source.index.array) : Array.from({ length: source.attributes.position.count }, (_, i) => i);
    const materials: THREE.Material[] = Array.isArray(part.material) ? part.material : [part.material];
    const groups = Array.isArray(part.material) ? source.groups : [{ start: 0, count: index.length, materialIndex: 0 }];
    for (const { start, count, materialIndex } of groups) {
      if (!count) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', source.attributes.position.clone());
      g.setAttribute('normal', source.attributes.normal.clone());
      g.setAttribute('uv', source.attributes.uv?.clone() ?? new THREE.BufferAttribute(new Float32Array(source.attributes.position.count * 2), 2));
      g.setIndex(index.slice(start, start + count));
      g.applyMatrix4(part.matrixWorld);
      const material = materials[materialIndex ?? 0];
      byMaterial.set(material, [...(byMaterial.get(material) ?? []), g]);
    }
  });
  const rival = new THREE.Group();
  for (const [material, list] of byMaterial) {
    const mesh = new THREE.Mesh(mergeGeometries(list), material);
    mesh.castShadow = mesh.receiveShadow = !material.transparent;
    rival.add(mesh);
  }
  return rival;
}
