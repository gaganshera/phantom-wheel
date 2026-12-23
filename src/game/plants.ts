import * as THREE from 'three';
import { fbm, randomFrom } from './noise';
import { grassBlades, leaves } from './textures';

export const wind = { value: 0 };

interface Blob { x: number; y: number; z: number; rx: number; ry: number; rz: number; cards: number }

/** Leafy volume made of many small cut-out cards, lit as if it were one rounded shape. */
function foliage(blobs: Blob[], size: number, seed: number) {
  const random = randomFrom(seed);
  const position: number[] = [], normal: number[] = [], uv: number[] = [], color: number[] = [], index: number[] = [];
  const low = Math.min(...blobs.map((b) => b.y - b.ry)), high = Math.max(...blobs.map((b) => b.y + b.ry));
  const n = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), p = new THREE.Vector3();
  for (const blob of blobs) {
    for (let i = 0; i < blob.cards; i++) {
      const y = 1 - (2 * (i + 0.5)) / blob.cards, ring = Math.sqrt(1 - y * y), turn = i * 2.39996;
      n.set(Math.cos(turn) * ring, y, Math.sin(turn) * ring);
      const depth = 0.72 + random() * 0.28;
      p.set(blob.x + n.x * blob.rx * depth, blob.y + n.y * blob.ry * depth, blob.z + n.z * blob.rz * depth);
      a.set(random() - 0.5, random() - 0.5, random() - 0.5).normalize();
      b.copy(n).addScaledVector(a, 0.9).normalize();
      a.cross(b).normalize();
      b.cross(a).normalize();
      const s = size * (0.75 + random() * 0.5), base = position.length / 3;
      const shade = 0.42 + 0.58 * ((p.y - low) / (high - low)) * (0.7 + 0.3 * depth);
      for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        position.push(p.x + (a.x * u + b.x * v) * s, p.y + (a.y * u + b.y * v) * s, p.z + (a.z * u + b.z * v) * s);
        normal.push(n.x, n.y * 0.8 + 0.25, n.z);
        uv.push((u + 1) / 2, (v + 1) / 2);
        color.push(shade, shade, shade);
      }
      index.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  g.setIndex(index);
  return g;
}

/** Leaves let some sunlight through and sway a little. */
function leafMaterial(map: THREE.Texture, sway: number) {
  const material = new THREE.MeshLambertMaterial({
    map, alphaTest: 0.4, alphaToCoverage: true, side: THREE.DoubleSide, vertexColors: true,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.wind = wind;
    shader.vertexShader = `uniform float wind;\n${shader.vertexShader}`.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      #ifdef USE_INSTANCING
        float phase = wind * 1.7 + instanceMatrix[3].x * 0.35 + instanceMatrix[3].z * 0.27;
        transformed.x += (sin(phase) + 0.4 * sin(phase * 2.7 + position.y)) * position.y * ${sway.toFixed(3)};
      #endif`);
    // Both sides of a card use the rounded normal, and glow when the sun is behind them.
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <normal_fragment_begin>', `
        float faceDirection = 1.0;
        vec3 normal = normalize(vNormal);
        vec3 nonPerturbedNormal = normal;`)
      .replace('#include <opaque_fragment>', `
        #if NUM_DIR_LIGHTS > 0
          float through = pow(max(dot(normalize(-vViewPosition), directionalLights[0].direction), 0.0), 5.0);
          outgoingLight += diffuseColor.rgb * directionalLights[0].color * through * 0.16;
        #endif
        #include <opaque_fragment>`);
  };
  return material;
}

function trunk(height: number, bottom: number, top: number, bend: number) {
  const g = new THREE.CylinderGeometry(top, bottom, height, 8, 6).translate(0, height / 2, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) + bend * (p.getY(i) / height) ** 2);
  g.computeVertexNormals();
  return g;
}

function rock() {
  const g = new THREE.IcosahedronGeometry(1, 3);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const r = 0.62 + 0.75 * fbm(x * 1.4 + z + 9, y * 1.4 - z + 9, 3);
    p.setXYZ(i, x * r * 1.2, y * r * 0.8, z * r);
  }
  g.computeVertexNormals();
  return g;
}

function tuft() {
  const position: number[] = [], normal: number[] = [], uv: number[] = [], index: number[] = [];
  for (let k = 0; k < 3; k++) {
    const c = Math.cos((k * Math.PI) / 3) * 0.6, s = Math.sin((k * Math.PI) / 3) * 0.6, b = k * 4;
    position.push(-c, -0.04, -s, c, -0.04, s, c, 0.92, s, -c, 0.92, -s);
    for (let i = 0; i < 4; i++) normal.push(0, 1, 0);
    uv.push(0, 0, 1, 0, 1, 1, 0, 1);
    index.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Array(36).fill(1), 3));
  g.setIndex(index);
  return g;
}

export interface Plant {
  parts: { geometry: THREE.BufferGeometry; material: THREE.Material; tinted: boolean }[];
  shadow: boolean;
}

export type PlantName = 'pine' | 'cypress' | 'oak' | 'bush' | 'grass' | 'flowers' | 'rock';

export function createPlants(): Record<PlantName, Plant> {
  const needle = leafMaterial(leaves(true), 0.006);
  const leaf = leafMaterial(leaves(false), 0.008);
  const bark = new THREE.MeshLambertMaterial({ color: 0x4b3527 });
  const stone = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const tree = (geometry: THREE.BufferGeometry, material: THREE.Material, stem: THREE.BufferGeometry): Plant => ({
    shadow: true,
    parts: [{ geometry, material, tinted: true }, { geometry: stem, material: bark, tinted: false }],
  });
  const single = (geometry: THREE.BufferGeometry, material: THREE.Material, shadow: boolean): Plant => ({
    shadow, parts: [{ geometry, material, tinted: true }],
  });
  return {
    // Umbrella pine: tall bare trunk under a wide flat crown.
    pine: tree(foliage([
      { x: 0.7, y: 8.6, z: 0, rx: 3.4, ry: 1.25, rz: 3.2, cards: 130 },
      { x: -1.3, y: 7.9, z: 0.9, rx: 2.1, ry: 0.85, rz: 2.0, cards: 55 },
      { x: 2.3, y: 7.7, z: -1.0, rx: 1.9, ry: 0.8, rz: 1.8, cards: 45 },
    ], 0.95, 1), needle, trunk(8.2, 0.34, 0.17, 0.7)),
    cypress: tree(foliage([
      { x: 0, y: 4.6, z: 0, rx: 0.95, ry: 4.3, rz: 0.95, cards: 170 },
    ], 0.62, 2), needle, trunk(1.6, 0.2, 0.16, 0)),
    oak: tree(foliage([
      { x: 0, y: 4.9, z: 0, rx: 2.3, ry: 1.9, rz: 2.3, cards: 100 },
      { x: 1.5, y: 3.9, z: 0.8, rx: 1.6, ry: 1.3, rz: 1.6, cards: 50 },
      { x: -1.5, y: 4.1, z: -0.7, rx: 1.7, ry: 1.3, rz: 1.6, cards: 50 },
    ], 0.85, 3), leaf, trunk(4, 0.3, 0.18, 0.2)),
    bush: single(foliage([
      { x: 0, y: 0.55, z: 0, rx: 1.15, ry: 0.75, rz: 1.0, cards: 46 },
      { x: 0.95, y: 0.35, z: 0.4, rx: 0.75, ry: 0.5, rz: 0.7, cards: 22 },
    ], 0.5, 4), leaf, true),
    grass: single(tuft(), leafMaterial(grassBlades(null), 0.07), false),
    flowers: single(tuft(), leafMaterial(grassBlades('#e9e2ff'), 0.07), false),
    rock: single(rock(), stone, true),
  };
}
