import * as THREE from 'three';
import { fbm, mix, noise, randomFrom, smooth } from './noise';
import { createPlants, type PlantName } from './plants';
import { coveAt, DECK, headlandAt, levelAt, PLACES, plantable, raiseAt, SEA_LEVEL } from './places';
import { curvatureAt, heightAt, Road, ROAD_HALF_WIDTH } from './road';
import { asphalt, groundDetail } from './textures';

const LENGTH = 60;
const AHEAD = 8;
const BEHIND = 1;
const RAIL = ROAD_HALF_WIDTH + 2.7;
/** Sideways positions of the ground mesh: dense by the road, sparse far away. */
const COLUMNS = [-420, -300, -210, -150, -115, -90, -72, -60, -50, -42, -36, -31, -27, -23.5, -20.5, -18, -15.5, -13, -11, -9, -7,
  -3, 3, 7, 9, 11, 13, 16, 19, 23, 27, 32, 38, 45, 54, 64, 76, 90, 108, 130, 155, 185, 220, 260, 310, 370, 440];

/** Ground height. `d` is the distance from the road's centre, negative on the sea side. */
function groundAt(x: number, z: number, d: number, roadY: number, s: number): number {
  const cove = coveAt(s), land = naturalAt(x, z, d, roadY, s);
  return cove ? mix(land, SEA_LEVEL - 4, cove * smooth(190, 120, d)) : land;
}

function naturalAt(x: number, z: number, d: number, roadY: number, s: number): number {
  const base = roadY - 0.16;
  if (d < 0) {
    const width = 10 + noise(z / 23, 4) * 5 + smooth(0.7, 0.95, noise(z / 120, 9)) * 40 + headlandAt(s);
    const drop = smooth(width, width + 22, -d);
    const crag = drop * (1 - drop) * 4 * (fbm(x / 13, z / 13, 3) - 0.45) * 11;
    return mix(base + smooth(9, 14, -d) * (noise(x / 5, z / 5) - 0.4) * 0.8, SEA_LEVEL - 3, drop) + crag;
  }
  const level = 1 - levelAt(s, d);
  const hills = smooth(11, 80, d) * (fbm(x / 75, z / 75, 4) * 25 - 5);
  const ridge = smooth(70, 330, d) * 85 * (0.35 + fbm(x / 170 + 5, z / 170, 4));
  return base + (smooth(9, 15, d) * (noise(x / 7, z / 7) - 0.25) * 1.1 + hills) * level + ridge + raiseAt(s, d);
}

/** Height of the ground `dx` metres along the x axis from the road at `s`. */
function landAt(road: Road, s: number, dx: number) {
  const row = road.at(s), x = row.x + dx, z = row.z;
  let along = s, across = dx * Math.cos(row.heading);
  // Close to the road the ground follows the nearest point of it, or it would poke through on sloping bends.
  const near = smooth(60, 28, Math.abs(across));
  if (near > 0) {
    let t = s, p = row;
    for (let i = 0; i < 4; i++) {
      t += (x - p.x) * Math.sin(p.heading) - (z - p.z) * Math.cos(p.heading);
      p = road.at(t);
    }
    along = mix(s, t, near);
    across = mix(across, (x - p.x) * Math.cos(p.heading) + (z - p.z) * Math.sin(p.heading), near);
  }
  return { x, y: groundAt(x, z, across, heightAt(along), along), z };
}

/** Height of the ground `offset` metres to the side of the road. */
export function groundBeside(road: Road, s: number, offset: number): number {
  const at = road.at(s), x = at.x + Math.cos(at.heading) * offset, z = at.z + Math.sin(at.heading) * offset;
  // The ground is laid out in rows square to the map, so find the row this point is on.
  let low = s - Math.abs(offset) * 2.6 - 4, high = s + Math.abs(offset) * 2.6 + 4;
  for (let i = 0; i < 18; i++) {
    const middle = (low + high) / 2;
    if (road.at(middle).z > z) low = middle;
    else high = middle;
  }
  return landAt(road, low, x - road.at(low).x).y;
}

const COLORS = {
  grass: new THREE.Color(0x71803a), dry: new THREE.Color(0xb09a52), lush: new THREE.Color(0x47632f),
  rock: new THREE.Color(0x9a8069), wet: new THREE.Color(0x5b4d44), sand: new THREE.Color(0xc9aa7c),
};

/** Builds the coast in 60 m pieces ahead of the car and removes the ones behind it. */
export class Coast {
  readonly group = new THREE.Group();
  private readonly pieces = new Map<number, THREE.Group>();
  private readonly plants = createPlants();
  private readonly road: Road;
  private readonly ground: THREE.MeshLambertMaterial;
  private readonly tarmac = new THREE.MeshStandardMaterial({ map: asphalt(), roughness: 0.78, envMapIntensity: 0.55 });
  private readonly gravel: THREE.MeshLambertMaterial;
  private readonly kerb = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, envMapIntensity: 0.6 });
  private readonly worn = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  private readonly steel = new THREE.MeshStandardMaterial({ color: 0x7d838b, metalness: 0.7, roughness: 0.42, side: THREE.DoubleSide });
  private readonly post = new THREE.BoxGeometry(0.12, 0.95, 0.16).translate(0, 0.35, 0);

  constructor(road: Road) {
    this.road = road;
    // Rain darkens the road and gathers in puddles that mirror the sky.
    this.tarmac.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <map_fragment>', `#include <map_fragment>
          float puddle = 0.0;
          if (WET > 0.0) {
            vec2 p = vMapUv * vec2(3.0, 6.5);
            puddle = smoothstep(0.50, 0.66, 0.5 + 0.17 * (sin(p.x * 2.1 + sin(p.y * 1.3) * 1.6) + sin(p.y * 1.9 + sin(p.x * 1.7 + 2.0) * 1.4) + 0.5 * sin(p.x * 5.3 + p.y * 3.7)));
            diffuseColor.rgb *= 1.0 - WET * (0.42 + 0.22 * puddle);
          }`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          roughnessFactor = mix(roughnessFactor, mix(0.34, 0.05, puddle), WET);`);
    };
    const detail = groundDetail();
    this.ground = new THREE.MeshLambertMaterial({ map: detail, vertexColors: true });
    this.gravel = new THREE.MeshLambertMaterial({ map: detail, color: 0xa8957a });
  }

  update(s: number) {
    const now = Math.floor(s / LENGTH);
    for (const [id, piece] of this.pieces) {
      if (id >= now - BEHIND && id <= now + AHEAD) continue;
      this.group.remove(piece);
      piece.traverse((o) => {
        if (o instanceof THREE.InstancedMesh) o.dispose();
        else if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
      this.pieces.delete(id);
    }
    for (let id = now - BEHIND; id <= now + AHEAD; id++) {
      if (this.pieces.has(id)) continue;
      const piece = this.build(id);
      this.pieces.set(id, piece);
      this.group.add(piece);
      // One new piece per frame once running, so driving stays smooth.
      if (this.pieces.size > AHEAD + BEHIND) break;
    }
  }

  /** Point beside the road, measured square to it. */
  private beside(s: number, offset: number) {
    const p = this.road.at(s);
    return { x: p.x + Math.cos(p.heading) * offset, y: p.y, z: p.z + Math.sin(p.heading) * offset, heading: p.heading };
  }

  private build(id: number) {
    const piece = new THREE.Group();
    const start = id * LENGTH;
    const add = (geometry: THREE.BufferGeometry, material: THREE.Material, cast = false) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.receiveShadow = true;
      mesh.castShadow = cast;
      piece.add(mesh);
    };
    add(this.buildGround(start), this.ground);
    add(this.ribbon(start, [[-ROAD_HALF_WIDTH, 0.03], [ROAD_HALF_WIDTH, 0.03]], 24), this.tarmac);
    if (start + LENGTH > PLACES.bridge.from && start < PLACES.bridge.to) {
      // The bridge and its wall need a rail on the land side too.
      add(this.ribbon(start, [[DECK - 0.42, 0.42], [DECK - 0.5, 0.5], [DECK - 0.42, 0.58], [DECK - 0.5, 0.66], [DECK - 0.42, 0.74]], 4), this.steel, true);
    }
    for (const side of [-1, 1]) {
      const inner: [number, number] = [side * (ROAD_HALF_WIDTH - 0.05), 0.02], outer: [number, number] = [side * (ROAD_HALF_WIDTH + 2), -0.13];
      add(this.ribbon(start, side < 0 ? [outer, inner] : [inner, outer], 4), this.gravel);
      const kerb = this.buildKerb(start, side);
      if (kerb) add(kerb, this.kerb);
    }
    const worn = this.buildWorn(start);
    if (worn) add(worn, this.worn);
    // Folded steel guard rail along the drop to the sea.
    add(this.ribbon(start, [[-RAIL + 0.02, 0.42], [-RAIL + 0.1, 0.5], [-RAIL + 0.02, 0.58], [-RAIL + 0.1, 0.66], [-RAIL + 0.02, 0.74]], 4), this.steel, true);
    const posts = new THREE.InstancedMesh(this.post, this.steel, LENGTH / 4);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < LENGTH / 4; i++) {
      const p = this.beside(start + i * 4 + 1, -RAIL - 0.08);
      dummy.position.set(p.x, p.y - 0.12, p.z);
      dummy.rotation.y = -p.heading;
      dummy.updateMatrix();
      posts.setMatrixAt(i, dummy.matrix);
    }
    posts.castShadow = true;
    piece.add(posts);
    this.plant(piece, id);
    return piece;
  }

  private buildGround(start: number) {
    const rows = LENGTH / 4 + 1, cols = COLUMNS.length;
    const position = new Float32Array(rows * cols * 3), normal = new Float32Array(rows * cols * 3);
    const color = new Float32Array(rows * cols * 3), uv = new Float32Array(rows * cols * 2);
    const index: number[] = [];
    const n = new THREE.Vector3(), c = new THREE.Color();
    for (let r = 0; r < rows; r++) {
      const s = start + r * 4;
      for (let k = 0; k < cols; k++) {
        const i = r * cols + k, dx = COLUMNS[k];
        const p = landAt(this.road, s, dx);
        const across = landAt(this.road, s, dx + 1.2), along = landAt(this.road, s + 1.2, dx);
        n.set(along.x - p.x, along.y - p.y, along.z - p.z)
          .cross(new THREE.Vector3(across.x - p.x, across.y - p.y, across.z - p.z)).normalize();
        if (n.y < 0) n.negate();
        position.set([p.x, p.y, p.z], i * 3);
        normal.set([n.x, n.y, n.z], i * 3);
        uv.set([p.x / 5, p.z / 5], i * 2);

        const patch = fbm(p.x / 26, p.z / 26, 3);
        c.copy(COLORS.grass).lerp(COLORS.dry, smooth(0.42, 0.68, patch)).lerp(COLORS.lush, smooth(0.5, 0.3, patch));
        c.lerp(COLORS.rock, smooth(0.86, 0.66, n.y));
        c.lerp(COLORS.sand, smooth(SEA_LEVEL + 3.5, SEA_LEVEL + 1.5, p.y) * smooth(0.5, 0.8, n.y));
        c.lerp(COLORS.wet, smooth(SEA_LEVEL + 1.3, SEA_LEVEL + 0.2, p.y));
        color.set([c.r * 1.35, c.g * 1.35, c.b * 1.35], i * 3);
        if (r < rows - 1 && k < cols - 1) index.push(i, i + 1, i + cols, i + 1, i + cols + 1, i + cols);
      }
    }
    return mesh(position, normal, uv, index, color);
  }

  /** A strip that follows the road. `profile` lists [offset, height] from left to right. */
  private ribbon(start: number, profile: [number, number][], tile: number) {
    const rows = LENGTH / 2 + 1, cols = profile.length;
    const position = new Float32Array(rows * cols * 3), uv = new Float32Array(rows * cols * 2);
    const index: number[] = [];
    for (let r = 0; r < rows; r++) {
      const s = start + r * 2;
      profile.forEach(([offset, up], k) => {
        const i = r * cols + k, p = this.beside(s, offset);
        position.set([p.x, p.y + up, p.z], i * 3);
        uv.set([k / (cols - 1), (r * 2 + (((start % tile) + tile) % tile)) / tile], i * 2);
        if (r < rows - 1 && k < cols - 1) index.push(i, i + 1, i + cols, i + 1, i + cols + 1, i + cols);
      });
    }
    return mesh(position, null, uv, index);
  }

  /** Red and white kerb on the inside and outside of tighter bends. */
  private buildKerb(start: number, side: number) {
    const position: number[] = [], color: number[] = [], index: number[] = [];
    const red = new THREE.Color(0xc62a1c), white = new THREE.Color(0xf3efe4);
    for (let i = 0; i < LENGTH; i++) {
      const s = start + i;
      if (Math.abs(curvatureAt(s)) < 0.0045) continue;
      const tint = Math.floor(s / 2) % 2 === 0 ? red : white;
      const base = position.length / 3;
      for (const at of [s, s + 1]) {
        for (const [out, up] of [[-0.02, 0.035], [0.12, 0.11], [0.62, 0.12], [0.75, 0.0]]) {
          const p = this.beside(at, side * (ROAD_HALF_WIDTH + out));
          position.push(p.x, p.y + up, p.z);
          color.push(tint.r, tint.g, tint.b);
        }
      }
      for (let k = 0; k < 3; k++) {
        const a = base + k, b = base + k + 4;
        if (side > 0) index.push(a, a + 1, b, a + 1, b + 1, b);
        else index.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
    if (!index.length) return null;
    return mesh(new Float32Array(position), null, null, index, new Float32Array(color));
  }

  /** Rubber that earlier cars left through the bends, fading in and out with the curve. */
  private buildWorn(start: number) {
    const position: number[] = [], color: number[] = [], index: number[] = [];
    const dark = (s: number, lane: number) => smooth(0.004, 0.011, Math.abs(curvatureAt(s))) * (0.12 + 0.3 * noise(s / 9, lane * 7)) * smooth(0.3, 0.55, noise(s / 31, lane * 3 + 1));
    for (const [lane, offset] of [-2.6, -0.9, 1.3, 2.9].entries()) {
      for (let i = 0; i < LENGTH; i += 2) {
        const a = dark(start + i, lane), b = dark(start + i + 2, lane);
        if (a + b < 0.02) continue;
        for (const track of [-0.8, 0.8]) {
          const base = position.length / 3;
          for (const [s, alpha] of [[start + i, a], [start + i + 2, b]]) {
            const drift = Math.sin(s / 17 + lane) * 0.5;
            for (const w of [-0.11, 0.11]) {
              const p = this.beside(s, offset + drift + track + w);
              position.push(p.x, p.y + 0.034, p.z);
              color.push(0.012, 0.011, 0.012, alpha);
            }
          }
          index.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
        }
      }
    }
    if (!index.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(color, 4));
    g.setIndex(index);
    return g;
  }

  private plant(piece: THREE.Group, id: number) {
    const random = randomFrom(id * 7919 + 13);
    const spots: Record<PlantName, { matrix: THREE.Matrix4; color: THREE.Color }[]> = {
      pine: [], cypress: [], oak: [], bush: [], grass: [], flowers: [], rock: [],
    };
    const dummy = new THREE.Object3D();
    const put = (name: PlantName, dx: number, scale: number, color: THREE.Color, sink = 0.1) => {
      const s = (id + random()) * LENGTH;
      if (!plantable(s, dx, name === 'pine' || name === 'oak' || name === 'cypress')) return;
      const p = landAt(this.road, s, dx / Math.cos(this.road.at(s).heading));
      if (p.y < SEA_LEVEL + 2.5) return;
      dummy.position.set(p.x, p.y - sink * scale, p.z);
      dummy.rotation.set(0, random() * Math.PI * 2, 0);
      dummy.scale.set(scale, scale * (0.88 + random() * 0.24), scale);
      dummy.updateMatrix();
      spots[name].push({ matrix: dummy.matrix.clone(), color });
    };
    const tint = (hue: number, sat: number, light: number) =>
      new THREE.Color().setHSL(hue + (random() - 0.5) * 0.035, sat, light * (0.82 + random() * 0.36));
    const times = (n: number, f: () => void) => { for (let i = 0; i < n; i++) f(); };

    // Woods thicken and thin along the way, with a few big trees close to the road.
    const wooded = 0.4 + fbm(id * 0.37, 2, 2);
    times(2, () => put('pine', 15 + random() * 9, 0.95 + random() * 0.4, tint(0.25, 0.42, 0.36)));
    times(Math.round(9 * wooded), () => put('pine', 24 + random() ** 1.4 * 110, 0.9 + random() * 0.6, tint(0.25, 0.4, 0.34)));
    times(Math.round(16 * wooded), () => put('oak', 19 + random() ** 1.5 * 120, 0.8 + random() * 0.8, tint(0.2, 0.44, 0.38)));
    if (noise(id * 0.6, 7) > 0.42) times(5, () => put('cypress', 13.5 + random() * 5, 0.8 + random() * 0.45, tint(0.28, 0.4, 0.28)));
    times(6, () => put('cypress', 30 + random() * 90, 0.9 + random() * 0.6, tint(0.28, 0.38, 0.28)));
    if (random() > 0.35) put('pine', -(11.5 + random() * 3), 0.8 + random() * 0.35, tint(0.24, 0.42, 0.36));
    times(20, () => put('bush', 10.5 + random() ** 1.6 * 60, 0.6 + random() * 1.0, tint(0.21, 0.42, 0.36)));
    times(12, () => put('bush', -(9.6 + random() * 16), 0.45 + random() * 0.7, tint(0.2, 0.38, 0.38)));
    times(330, () => put('grass', 8 + random() ** 1.7 * 34, 0.6 + random() * 0.75, tint(0.15, 0.42, 0.7)));
    times(170, () => put('grass', -(8.9 + random() ** 1.4 * 13), 0.55 + random() * 0.6, tint(0.14, 0.42, 0.7)));
    times(60, () => put('flowers', 8.4 + random() ** 1.6 * 20, 0.6 + random() * 0.4, tint(0.17, 0.3, 0.8)));
    times(9, () => put('rock', 11 + random() ** 1.5 * 60, 0.35 + random() * 1.1, tint(0.08, 0.24, 0.25), 0.3));
    times(16, () => put('rock', -(13 + random() * 30), 0.5 + random() * 1.9, tint(0.07, 0.25, 0.22), 0.3));

    for (const name of Object.keys(spots) as PlantName[]) {
      const list = spots[name];
      if (!list.length) continue;
      for (const part of this.plants[name].parts) {
        const field = new THREE.InstancedMesh(part.geometry, part.material, list.length);
        list.forEach((spot, i) => {
          field.setMatrixAt(i, spot.matrix);
          if (part.tinted) field.setColorAt(i, spot.color);
        });
        field.castShadow = this.plants[name].shadow;
        field.receiveShadow = true;
        piece.add(field);
      }
    }
  }
}

/** Ground clearance for cameras that swing off the road. */
export function clearance(offset: number, s: number) {
  return heightAt(s) + (offset > 0 ? Math.max(0, offset - 9) * 0.25 : 0);
}

function mesh(position: Float32Array, normal: Float32Array | null, uv: Float32Array | null, index: number[], color?: Float32Array) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  if (uv) g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (color) g.setAttribute('color', new THREE.BufferAttribute(color, 3));
  g.setIndex(index);
  if (normal) g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  else g.computeVertexNormals();
  return g;
}
