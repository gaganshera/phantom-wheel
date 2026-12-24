import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { groundBeside } from './coast';
import { mix, randomFrom } from './noise';
import { DECK, PLACES, SEA_LEVEL } from './places';
import { wind } from './plants';
import { RACE } from './race';
import { curvatureAt, heightAt, type Road, ROAD_HALF_WIDTH } from './road';
import { chevron, distanceBoard, facade, roofTiles, softDot, stone, sunflower } from './textures';

/** Landmarks further away than this are lost in the haze. */
const SEEN = 760;
const GONE = 90;

type Paint = 'plain' | 'stone' | 'oldStone' | 'roof' | 'glow' | 'houseA' | 'houseB' | 'houseC';

/** Collects shapes and joins those that share a material, so a whole village takes a handful of draws. */
class Builder {
  private readonly parts = new Map<Paint, THREE.BufferGeometry[]>();

  add(paint: Paint, geometry: THREE.BufferGeometry, at: THREE.Matrix4, color: THREE.ColorRepresentation = 0xffffff) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
    const { count } = g.attributes.position, c = new THREE.Color(color), colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) colors.set([c.r, c.g, c.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    g.applyMatrix4(at);
    const list = this.parts.get(paint);
    if (list) list.push(g);
    else this.parts.set(paint, [g]);
  }

  finish(materials: Record<Paint, THREE.Material>) {
    const group = new THREE.Group();
    for (const [paint, list] of this.parts) {
      const mesh = new THREE.Mesh(mergeGeometries(list), materials[paint]);
      mesh.castShadow = paint !== 'glow';
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    return group;
  }
}

const box = (w: number, h: number, l: number, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, l).translate(x, y + h / 2, z);
const tube = (top: number, bottom: number, h: number, y = 0, sides = 20) => new THREE.CylinderGeometry(top, bottom, h, sides).translate(0, y + h / 2, 0);

/** Stretches a box's texture so blocks stay the same size on every face. */
function tiled(g: THREE.BufferGeometry, metres = 4) {
  const { position, normal, uv } = g.attributes;
  for (let i = 0; i < position.count; i++) {
    const nx = Math.abs(normal.getX(i)), ny = Math.abs(normal.getY(i));
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    uv.setXY(i, (nx > 0.7 ? z : x) / metres, (ny > 0.7 ? z : y) / metres);
  }
  return g;
}

/** A pitched roof over a box `w` wide and `l` deep, with its ridge along the width. */
function gable(w: number, l: number, h: number) {
  const x = w / 2 + 0.35, z = l / 2 + 0.45, slope = Math.hypot(z, h) / 2.4;
  const p = [
    -x, 0, z, x, 0, z, x, h, 0, -x, 0, z, x, h, 0, -x, h, 0,
    x, 0, -z, -x, 0, -z, -x, h, 0, x, 0, -z, -x, h, 0, x, h, 0,
    x, 0, z, x, 0, -z, x, h, 0, -x, 0, -z, -x, 0, z, -x, h, 0,
  ];
  const u = w / 2.4, uv = [0, 0, u, 0, u, slope, 0, 0, u, slope, 0, slope, 0, 0, u, 0, u, slope, 0, 0, u, slope, 0, slope, 0, 0, 0.1, 0, 0, 0.1, 0, 0, 0.1, 0, 0, 0.1];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

/** Makes instances move on the graphics chip. `code` changes `transformed`, given `seed` and `time`. */
function lively<T extends THREE.Material>(material: T, code: string): T {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.wind = wind;
    shader.vertexShader = `uniform float wind;\n${shader.vertexShader}`.replace('#include <begin_vertex>', `#include <begin_vertex>
      float time = wind;
      #ifdef USE_INSTANCING
        float seed = fract(instanceMatrix[3].x * 0.137 + instanceMatrix[3].z * 0.219);
      #else
        float seed = 0.0;
      #endif
      ${code}`);
  };
  material.customProgramCacheKey = () => code;
  return material;
}

/** Everything you can recognise along the way: lighthouse, village, bridge, mills, gallery, castle and the crowds. */
export class Landmarks {
  readonly group = new THREE.Group();
  private readonly road: Road;
  private readonly placed: { group: THREE.Object3D; from: number; to: number }[] = [];
  private readonly sails: THREE.Object3D[] = [];
  private beam!: THREE.Group;
  /** Materials that light up after dark, with their full strength. */
  private readonly lamps: { material: THREE.MeshStandardMaterial; full: number }[] = [];
  private readonly beams = new THREE.ShaderMaterial({
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, uniforms: { strength: { value: 0 } },
    vertexShader: `varying vec3 vNormal, vView; varying float vFar;
      void main() { vec4 p = modelViewMatrix * vec4(position, 1.0); vNormal = normalMatrix * normal; vView = p.xyz; vFar = abs(position.z) / 120.0; gl_Position = projectionMatrix * p; }`,
    // Brightest through the middle, with no visible edge.
    fragmentShader: `uniform float strength; varying vec3 vNormal, vView; varying float vFar;
      void main() { float through = abs(dot(normalize(vNormal), normalize(vView))); gl_FragColor = vec4(vec3(1.0, 0.88, 0.66) * strength * through * through * pow(1.0 - vFar, 1.6), 1.0); }`,
  });
  private readonly materials: Record<Paint, THREE.Material>;
  /** Light that lamps throw on the ground. */
  private readonly pools: THREE.Matrix4[] = [];
  private readonly poolLight = new THREE.MeshBasicMaterial({ map: softDot(), color: 0xe0a868, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });

  constructor(road: Road) {
    this.road = road;
    const matt = (options: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, envMapIntensity: 0.6, ...options });
    const house = (floors: number, across: number, seed: number) => {
      const { wall, lamps } = facade(floors, across, seed);
      return this.lamp(matt({ map: wall, emissiveMap: lamps, emissive: 0xffffff }), 1.5);
    };
    this.materials = {
      plain: matt({ side: THREE.DoubleSide }), stone: matt({ map: stone() }), oldStone: matt({ map: stone(1.8), side: THREE.DoubleSide }),
      roof: matt({ map: roofTiles(), side: THREE.DoubleSide }), glow: this.lamp(matt({ emissive: 0xffd9a0 }), 4),
      houseA: house(2, 2, 3), houseB: house(3, 2, 8), houseC: house(2, 3, 15),
    };
    this.lighthouse();
    this.village();
    this.bridge();
    this.mills();
    this.gallery();
    this.castle();
    this.sunflowers();
    this.crowd(PLACES.start.from + 4, PLACES.start.to - 4, 1);
    this.crowd(PLACES.finish.from + 22, PLACES.finish.to - 14, 1);
    this.crowd(PLACES.finish.from + 40, PLACES.finish.to - 30, -1);
    this.bunting();
    this.boats();
    this.gulls();
    this.balloons();
    this.signs();
    this.pool();
    this.dark(0);
  }

  private lamp(material: THREE.MeshStandardMaterial, full: number) {
    this.lamps.push({ material, full });
    return material;
  }

  /** How dark it is, 0 by day to 1 at night: lights windows, lamps and the lighthouse. */
  dark(amount: number) {
    for (const { material, full } of this.lamps) material.emissiveIntensity = full * amount;
    this.poolLight.opacity = amount * 0.11;
    this.beams.uniforms.strength.value = Math.max(0, amount - 0.4) * 0.5;
    this.beam.visible = amount > 0.4;
  }

  update(s: number, time: number) {
    for (const { group, from, to } of this.placed) group.visible = s > from - SEEN && s < to + GONE;
    for (const [i, sail] of this.sails.entries()) sail.rotation.z = time * 0.55 + i * 0.5;
    this.beam.rotation.y = time * 0.7;
  }

  private pool() {
    const field = this.instances(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), this.poolLight, this.pools, false);
    field.receiveShadow = field.frustumCulled = false;
    field.renderOrder = 1;
    this.group.add(field);
  }

  /** Lamplight on the road or its verge. */
  private lightAt(s: number, d: number, size: number) {
    const slope = Math.atan((heightAt(s + 2) - heightAt(s - 2)) / 4);
    this.pools.push(this.spot(s, d, heightAt(s) + 0.09).multiply(new THREE.Matrix4().makeRotationX(slope)).scale(new THREE.Vector3(size, 1, size * 1.2)));
  }

  private place(group: THREE.Object3D, from: number, to = from) {
    this.group.add(group);
    this.placed.push({ group, from, to });
  }

  /** A spot beside the road, facing along it. Without `y` it stands on the ground. */
  private spot(s: number, d: number, y?: number, turn = 0) {
    const p = this.road.at(s), x = p.x + Math.cos(p.heading) * d, z = p.z + Math.sin(p.heading) * d;
    return new THREE.Matrix4().makeRotationY(turn - p.heading).setPosition(x, y ?? groundBeside(this.road, s, d), z);
  }

  private lighthouse() {
    const { s, d } = PLACES.lighthouse, b = new Builder(), at = this.spot(s, d), y = at.elements[13];
    const tower = (t: number) => mix(2.9, 1.75, t);
    for (let i = 0; i < 6; i++) b.add('plain', tube(tower((i + 1) / 6), tower(i / 6), 3.2, 0.8 + i * 3.2, 32), at, i % 2 ? 0xb5281b : 0xf4efe4);
    b.add('stone', tiled(tube(3.7, 4.2, 5, -4, 32)), at);
    b.add('plain', tube(2.7, 1.8, 0.7, 20, 32), at, 0xf4efe4);
    b.add('plain', new THREE.TorusGeometry(2.6, 0.05, 6, 40).rotateX(Math.PI / 2).translate(0, 21.7, 0), at, 0x2a2f38);
    for (let i = 0; i < 16; i++) b.add('plain', box(0.06, 1, 0.06, Math.cos(i / 8 * Math.PI) * 2.6, 20.7, Math.sin(i / 8 * Math.PI) * 2.6), at, 0x2a2f38);
    b.add('glow', tube(1.05, 1.05, 2.1, 20.8), at, 0xfff1d0);
    b.add('plain', new THREE.ConeGeometry(1.75, 1.7, 32).translate(0, 23.8, 0), at, 0xb5281b);
    b.add('plain', new THREE.SphereGeometry(0.26, 12, 8).translate(0, 24.8, 0), at, 0x2a2f38);
    const cottage = this.spot(s + 11, d + 4);
    b.add('houseA', box(7, 9, 5.5, 0, -3.8, 0), cottage, 0xf6f0e2);
    b.add('roof', gable(7, 5.5, 2).translate(0, 5.2, 0), cottage);
    const group = b.finish(this.materials);

    this.beam = new THREE.Group();
    for (const side of [0, Math.PI]) {
      const cone = new THREE.ConeGeometry(9, 120, 24, 1, true).translate(0, -60, 0).rotateX(Math.PI / 2);
      const mesh = new THREE.Mesh(cone, this.beams);
      mesh.rotation.y = side;
      this.beam.add(mesh);
    }
    this.beam.position.set(at.elements[12], y + 21.8, at.elements[14]);
    group.add(this.beam);
    this.place(group, s);
  }

  private village() {
    const { from, to } = PLACES.village, b = new Builder(), random = randomFrom(77);
    const walls = [0xfaf3e3, 0xf2dcb8, 0xe9c9a2, 0xf7e6cf, 0xe6b596, 0xfbf6ec, 0xf0d7c4];
    const kinds: { paint: Paint; w: number; h: number; l: number }[] = [
      { paint: 'houseA', w: 6.4, h: 6, l: 6.5 }, { paint: 'houseB', w: 6, h: 8.8, l: 6 }, { paint: 'houseC', w: 9.4, h: 6, l: 7 },
    ];
    // Terraces of houses that climb the hill, with gaps to look through.
    for (const [row, d] of [16.5, 28, 40, 53, 67].entries()) {
      for (let s = from + 5 + row * 6; s < to - row * 9; s += 11.2 + random() * 3.4) {
        if (random() < 0.13 || (row > 0 && Math.abs(s - 688) < 11 && row < 4)) continue;
        const { paint, w, h, l } = kinds[Math.floor(random() * 3)], turn = (random() - 0.5) * 0.24 - Math.PI / 2;
        const at = this.spot(s, d + (random() - 0.5) * 3, undefined, turn), tall = h * (0.94 + random() * 0.14);
        const body = new THREE.BoxGeometry(w, tall, l).translate(0, tall / 2, 0);
        const wall = walls[Math.floor(random() * walls.length)];
        b.add(paint, body, at, wall);
        b.add('stone', tiled(box(w + 0.3, 6, l + 0.3, 0, -5.8)), at, 0xd8cbb6);
        b.add('roof', gable(w, l, 1.7 + random() * 0.5).translate(0, tall, 0), at);
        if (random() < 0.7) b.add('plain', box(0.7, 1.5, 0.7, w * 0.25, tall + 0.9, l * 0.2), at, wall);
      }
    }
    // The church, with a bell tower you can see from the bends before it.
    const church = this.spot(688, 41, undefined, -Math.PI / 2);
    b.add('plain', box(9, 16, 17, 0, -6), church, 0xd3c8b4);
    b.add('roof', gable(17, 9, 3).rotateY(Math.PI / 2).translate(0, 10, 0), church);
    b.add('plain', box(4.6, 30, 4.6, -7, -6, 5), church, 0xd3c8b4);
    for (const y of [9, 16, 23.6]) b.add('plain', box(5.1, 0.5, 5.1, -7, y, 5), church, 0xd9c7a6);
    for (const turn of [0, 1, 2, 3]) {
      const bell = new THREE.PlaneGeometry(1.5, 3.4).translate(0, 20.2, 2.32).rotateY(turn * Math.PI / 2).translate(-7, 0, 5);
      b.add('glow', bell, church, 0x3a2c22);
    }
    b.add('roof', new THREE.ConeGeometry(3.7, 5, 4, 1).rotateY(Math.PI / 4).translate(-7, 26.6, 5), church);
    b.add('plain', box(0.14, 1.9, 0.14, -7, 29, 5), church, 0x2a2f38);
    b.add('plain', box(1.0, 0.14, 0.14, -7, 30.2, 5), church, 0x2a2f38);
    // A low wall and street lamps along the road.
    for (let s = from; s < to; s += 6) b.add('stone', tiled(box(0.5, 1.9, 6.15, 0, -1)), this.spot(s + 3, 10.4), 0xe6dac6);
    for (let s = from + 6; s < to; s += 22) this.streetLamp(b, s, 9.5, -1);
    this.place(b.finish(this.materials), from, to);
  }

  /** `side` is the way the arm points: -1 towards the sea. */
  private streetLamp(b: Builder, s: number, d: number, side: number) {
    const at = this.spot(s, d);
    b.add('plain', tube(0.07, 0.11, 5.4, -0.5, 8), at, 0x1f242c);
    b.add('plain', box(1.5, 0.09, 0.09, side * 0.75, 4.85), at, 0x1f242c);
    b.add('glow', box(0.75, 0.12, 0.3, side * 1.3, 4.74), at, 0xfff1d0);
    this.lightAt(s, d + side * 3.4, 13);
  }

  private bridge() {
    const { from, to } = PLACES.bridge, b = new Builder(), span = 22, count = Math.round((to - from) / span);
    for (let i = 0; i < count; i++) {
      const s = from + (i + 0.5) * span, y = heightAt(s) - 0.2, deep = y - SEA_LEVEL + 5, half = span / 2 + 0.35;
      const at = this.spot(s, 0, y), slope = Math.atan((heightAt(s + 9) - heightAt(s - 9)) / 18);
      at.multiply(new THREE.Matrix4().makeRotationX(slope)).multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2));
      // One arch, seen from the side, then given the width of the road.
      const wall = new THREE.Shape([new THREE.Vector2(-half, -deep), new THREE.Vector2(half, -deep), new THREE.Vector2(half, 0), new THREE.Vector2(-half, 0)]);
      const open = new THREE.Path(), r = 8.6;
      open.moveTo(-r, -deep - 1);
      open.lineTo(-r, -10.4);
      open.absarc(0, -10.4, r, Math.PI, 0, true);
      open.lineTo(r, -deep - 1);
      open.closePath();
      wall.holes.push(open);
      const g = new THREE.ExtrudeGeometry(wall, { depth: DECK * 2, bevelEnabled: false, curveSegments: 20 }).translate(0, 0, -DECK);
      b.add('stone', tiled(g), at, 0xf0e2cb);
      for (const side of [-1, 1]) {
        b.add('stone', tiled(box(span + 0.7, 0.34, 0.5, 0, -0.5, side * (DECK + 0.05))), at, 0xffffff);
        for (const x of [-half, half]) b.add('stone', tiled(box(2.4, deep - 1.4, 0.9, x, -deep, side * (DECK + 0.3))), at, 0xe7d8bf);
      }
    }
    for (let s = from - 4; s < to + 5; s += 3.9) for (const side of [-1, 1]) {
      const at = this.spot(s + 1.95, side * (DECK - 0.02), heightAt(s + 1.95) - 0.3);
      b.add('stone', tiled(box(0.42, 0.78, 4.1)), at, 0xf6ead6);
      b.add('stone', tiled(box(0.6, 0.14, 4.1, 0, 0.78)), at, 0xffffff);
    }
    for (let s = from + 6; s < to; s += 22) for (const side of [-1, 1]) this.lantern(b, s, side * (DECK - 0.02));
    this.place(b.finish(this.materials), from, to);
  }

  private lantern(b: Builder, s: number, d: number) {
    const at = this.spot(s, d, heightAt(s) + 0.5);
    b.add('plain', tube(0.05, 0.08, 2.1, 0, 8), at, 0x1f242c);
    b.add('glow', tube(0.2, 0.13, 0.42, 2.1, 6), at, 0xfff1d0);
    this.lightAt(s, d * 0.72, 10);
    b.add('plain', new THREE.ConeGeometry(0.28, 0.24, 6).translate(0, 2.64, 0), at, 0x1f242c);
  }

  private mills() {
    const { from, to } = PLACES.mills, group = new THREE.Group(), b = new Builder();
    for (const [i, d] of [34, 46, 36].entries()) {
      const s = from + 8 + i * ((to - from - 16) / 2), at = this.spot(s, d, undefined, 0.35);
      b.add('plain', tube(3.1, 3.7, 14, -5, 28), at, 0xfaf6ec);
      b.add('plain', new THREE.ConeGeometry(3.8, 3.6, 28).translate(0, 10.8, 0), at, 0x7a5a38);
      b.add('plain', box(1.2, 2.2, 0.3, 0, 0, 3.55), at, 0x35566b);
      b.add('glow', box(0.7, 0.9, 0.2, 0, 5.6, 3.25), at, 0x4a4038);
      const hub = new THREE.Group();
      hub.applyMatrix4(at.clone().multiply(new THREE.Matrix4().makeTranslation(0, 9.3, 4.4)));
      const sail = new Builder(), none = new THREE.Matrix4();
      sail.add('plain', new THREE.CylinderGeometry(0.22, 0.22, 2.4, 10).rotateX(Math.PI / 2).translate(0, 0, -0.8), none, 0x5a4330);
      for (let k = 0; k < 8; k++) {
        const turn = new THREE.Matrix4().makeRotationZ((k / 8) * Math.PI * 2);
        sail.add('plain', box(0.12, 6.6, 0.12), turn, 0x5a4330);
        const cloth = new THREE.BufferGeometry();
        cloth.setAttribute('position', new THREE.Float32BufferAttribute([0, 1.4, 0, 0, 6.4, 0, 2.7, 5.4, 0.35], 3));
        cloth.computeVertexNormals();
        sail.add('plain', cloth, turn, 0xfffaf0);
      }
      const blades = sail.finish(this.materials);
      hub.add(blades);
      this.sails.push(blades);
      group.add(hub);
    }
    group.add(b.finish(this.materials));
    this.place(group, from, to);
  }

  /** A road cut into the cliff: rock on one side, pillars and the sea on the other. */
  private gallery() {
    const { from, to } = PLACES.gallery, b = new Builder(), step = 4;
    for (let s = from; s < to; s += step) {
      const middle = s + step / 2, y = heightAt(middle) - 0.3, at = this.spot(middle, 0, y), long = step + 0.55;
      b.add('stone', tiled(box(DECK * 2 + 6.4, 1.1, long, 2.4, 6)), at, 0xd9ccb8);
      b.add('stone', tiled(box(0.8, 6.8, long, DECK + 0.3, -0.4)), at, 0xc3b49e);
      b.add('stone', tiled(box(0.5, 0.55, long, -DECK - 0.62, 7.1)), at, 0xefe3cf);
      if (Math.round((s - from) / step) % 2 === 0) {
        b.add('stone', tiled(box(1.05, 22, 1.25, -DECK, -15.8)), at, 0xf0e4d0);
        b.add('stone', tiled(box(1.6, 0.5, 1.9, -DECK, 5.6)), at, 0xf0e4d0);
      }
      if (Math.round((s - from) / step) % 3 === 1) {
        b.add('glow', box(0.5, 0.12, 1.5, DECK - 1.4, 5.86), at, 0xfff1d0);
        this.lightAt(middle, DECK - 4, 11);
      }
    }
    for (const [s, turn] of [[from - 0.4, 0], [to + 0.6, Math.PI]] as const) {
      // Heavier ends, with the name of the pass over the way in.
      const at = this.spot(s, 0, heightAt(s) - 0.3, turn), side = turn ? -1 : 1;
      b.add('stone', tiled(box(DECK * 2 + 4, 2.4, 1.3, side * 0.6, 5.7)), at, 0xf6ead6);
      b.add('stone', tiled(box(1.9, 24, 1.7, side * -DECK, -16)), at, 0xf6ead6);
      b.add('stone', tiled(box(2.4, 10, 1.7, side * (DECK + 0.9), -1.6)), at, 0xf6ead6);
    }
    this.place(b.finish(this.materials), from, to);
  }

  private castle() {
    const { s, d } = PLACES.castle, b = new Builder(), corners: [number, number, number][] = [[-15, -13, 13], [14, -14, 10], [16, 12, 15], [-13, 14, 8]];
    const top = groundBeside(this.road, s, d);
    for (const [i, [x, z, h]] of corners.entries()) {
      const at = this.spot(s - z, d + x, top - 1);
      b.add('oldStone', tiled(tube(3.5, 3.9, h + 12, -12, 22)), at, 0xe0cfb2);
      b.add('oldStone', tiled(tube(4.1, 3.6, 1, h, 22)), at, 0xf0e2c8);
      for (let k = 0; k < 9; k++) {
        // The top of one tower has partly fallen.
        if (i === 3 && k > 3) continue;
        const a = (k / 9) * Math.PI * 2;
        b.add('oldStone', tiled(box(1.1, 1.4, 0.8)).rotateY(Math.PI / 2 - a).translate(Math.cos(a) * 3.6, h + 1, Math.sin(a) * 3.6), at, 0xe8d8bc);
      }
      const [nx, nz, nh] = corners[(i + 1) % 4], long = Math.hypot(nx - x, nz - z);
      const wall = this.spot(s - (z + nz) / 2, d + (x + nx) / 2, top - 1, -Math.atan2(nz - z, nx - x)), high = Math.min(h, nh) - (i === 2 ? 4.4 : 2);
      b.add('oldStone', tiled(box(long - 6, high + 12, 1.7, 0, -12)), wall, 0xd8c6a8);
      for (let k = -4; k <= 4; k++) if (i !== 2 || k < 0) b.add('oldStone', tiled(box(1.2, 1.2, 1.7, k * 2.2, high)), wall, 0xe8d8bc);
    }
    const keep = this.spot(s, d, top - 1, 0.2);
    b.add('oldStone', tiled(box(9, 30, 9, 0, -12)), keep, 0xe6d6b9);
    for (const [x, z] of [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]]) b.add('oldStone', tiled(box(1.6, 1.5, 1.6, x * 3.7, 18, z * 3.7)), keep, 0xf0e2c8);
    for (const y of [7, 13]) for (const turn of [0, 1, 2, 3]) b.add('glow', box(0.7, 1.7, 0.1, 0, y, 4.5).rotateY(turn * Math.PI / 2), keep, 0x33291f);
    b.add('plain', tube(0.07, 0.09, 7, 18, 6), keep, 0x33291f);
    const group = b.finish(this.materials);
    group.add(this.flag(keep.clone().multiply(new THREE.Matrix4().makeTranslation(0, 23.7, 0)), 4.2, 2.1, 0xff5a36));
    this.place(group, s);
  }

  private readonly cloth = new Map<number, THREE.Material>();

  /** A flag that waves from its left edge. */
  private flag(at: THREE.Matrix4, w: number, h: number, color: number) {
    let material = this.cloth.get(color);
    if (!material) {
      this.cloth.set(color, material = lively(new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide, roughness: 0.8 }),
        'transformed.z += sin(time * 5.0 - position.x * 2.6) * position.x * 0.13;\ntransformed.y -= position.x * position.x * 0.02;'));
    }
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h, 10, 2).translate(w / 2, 0, 0), material);
    mesh.applyMatrix4(at);
    mesh.castShadow = true;
    return mesh;
  }

  private sunflowers() {
    const { from, to } = PLACES.flowers, random = randomFrom(31), spots: THREE.Matrix4[] = [];
    for (let row = 0; row < 15; row++) for (let s = from; s < to; s += 1.25 + row * 0.09) {
      const size = 0.92 + random() * 0.24;
      spots.push(this.spot(s + random() * 0.4, 11.6 + row * (1.7 + row * 0.13) + random() * 0.4, undefined, 2.5 + (random() - 0.5) * 0.7).scale(new THREE.Vector3(size, size, size)));
    }
    const card = (turn: number) => new THREE.PlaneGeometry(1.05, 2.1).translate(0, 1.0, 0).rotateY(turn);
    const g = mergeGeometries([card(0), card(Math.PI / 2)]);
    // Light them from above, so both sides of each card are equally bright.
    for (let i = 0; i < g.attributes.normal.count; i++) g.attributes.normal.setXYZ(i, 0, 0.9, 0.44);
    const material = lively(new THREE.MeshLambertMaterial({ map: sunflower(), alphaTest: 0.45, alphaToCoverage: true, side: THREE.DoubleSide }),
      'transformed.x += sin(time * 1.6 + seed * 20.0) * position.y * position.y * 0.035;');
    this.place(this.instances(g, material, spots, false), from, to);
  }

  private instances(g: THREE.BufferGeometry, material: THREE.Material, spots: THREE.Matrix4[], shadow = true, colors?: THREE.Color[]) {
    const mesh = new THREE.InstancedMesh(g, material, spots.length);
    spots.forEach((spot, i) => {
      mesh.setMatrixAt(i, spot);
      if (colors) mesh.setColorAt(i, colors[i]);
    });
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    return mesh;
  }

  /** A stand full of people who jump as the race goes by. */
  private crowd(from: number, to: number, side: 1 | -1) {
    const b = new Builder(), random = randomFrom(from + 9), rows = 6, near = side > 0 ? 12.4 : 10.9;
    const bodies: THREE.Matrix4[] = [], heads: THREE.Matrix4[] = [], clothes: THREE.Color[] = [], skins: THREE.Color[] = [];
    const wear = [0xd8402a, 0xf2b01e, 0x2a63b8, 0xf6f1e6, 0x2f8a5b, 0x22262e, 0xe47a9c, 0x5bb1d6], skin = [0xe9b996, 0xc98f68, 0x8d5a3b, 0xf0c9a8, 0x6b4430];
    for (let s = from; s < to; s += 6) {
      const middle = s + 3, y = heightAt(middle) - 0.2, at = this.spot(middle, side * near, y);
      for (let row = 0; row < rows; row++) b.add('plain', box(1.05, 0.6 + row * 0.52 + 5, 6.1, side * (row + 0.5), -5), at, row % 2 ? 0xcfc9bd : 0xe3ddd0);
      b.add('plain', box(0.12, 1.0, 6.1, side * -0.25, 0), at, s % 12 ? 0xff5a36 : 0xfbf7ec);
      b.add('plain', box(0.2, 9.5, 0.2, side * (rows + 0.2), -2, 2.9), at, 0x2a2f38);
      b.add('plain', box(rows + 2.2, 0.14, 6.1).rotateZ(side * 0.1).translate(side * (rows / 2 + 0.2), 7.1, 0), at, Math.round((s - from) / 6) % 2 ? 0xff5a36 : 0xfbf7ec);
      for (let row = 0; row < rows; row++) for (let k = 0; k < 7; k++) {
        if (random() < 0.12) continue;
        const size = 0.9 + random() * 0.2, turn = side * -Math.PI / 2 + (random() - 0.5) * 0.5;
        const seat = new THREE.Matrix4().makeRotationY(turn).setPosition(side * (row + 0.5), 0.6 + row * 0.52, -2.6 + k * 0.86 + random() * 0.2);
        const spot = at.clone().multiply(seat).scale(new THREE.Vector3(size, size, size));
        bodies.push(spot);
        heads.push(spot);
        clothes.push(new THREE.Color(wear[Math.floor(random() * wear.length)]));
        skins.push(new THREE.Color(skin[Math.floor(random() * skin.length)]));
      }
    }
    const jump = 'transformed.y += pow(abs(sin(time * (3.2 + seed * 1.6) + seed * 40.0)), 2.0) * 0.26 * step(0.25, fract(seed * 7.0));';
    const person = lively(new THREE.MeshLambertMaterial(), jump), arms = (x: number) => new THREE.CapsuleGeometry(0.055, 0.5, 2, 5).rotateZ(x * -0.45).translate(x * 0.32, 1.32, 0);
    const group = b.finish(this.materials);
    group.add(
      this.instances(mergeGeometries([new THREE.CapsuleGeometry(0.2, 0.62, 3, 8).translate(0, 0.72, 0), arms(-1), arms(1)]), person, bodies, true, clothes),
      this.instances(new THREE.SphereGeometry(0.15, 8, 6).translate(0, 1.36, 0.02), person, heads, false, skins),
    );
    for (let s = from; s <= to; s += 12) {
      const at = this.spot(s, side * (near - 0.9), heightAt(s) - 0.2);
      group.add(this.flag(at.clone().multiply(new THREE.Matrix4().makeTranslation(0, 5.2, 0)), 1.7, 1.1, [0xff5a36, 0xfbf7ec, 0x2a63b8][Math.round((s - from) / 12) % 3]));
      const pole = new THREE.Mesh(tube(0.04, 0.05, 6.8, -1, 6), this.materials.plain);
      pole.geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(pole.geometry.attributes.position.count * 3).fill(0.8), 3));
      pole.applyMatrix4(at);
      group.add(pole);
    }
    this.place(group, from, to);
  }

  /** Strings of paper flags across the road on the way to the finish. */
  private bunting() {
    const colors = [0xff5a36, 0xfbf7ec, 0xffb20f, 0x2a63b8], b = new Builder();
    for (let s = RACE.length - 62; s < RACE.length + 40; s += 20) {
      if (Math.abs(s - RACE.length) < 12) continue;
      const y = heightAt(s), at = this.spot(s, 0, y), reach = 9.6;
      for (const side of [-1, 1]) b.add('plain', tube(0.05, 0.07, 9, -1.4, 6), this.spot(s, side * reach, y), 0x2a2f38);
      for (let i = 0; i < 26; i++) {
        const x = -reach + (i + 0.5) * (reach * 2 / 26), sag = 7.4 - 1.3 * (1 - (x / reach) ** 2);
        const flag = new THREE.BufferGeometry();
        flag.setAttribute('position', new THREE.Float32BufferAttribute([x - 0.3, sag, 0, x + 0.3, sag, 0, x, sag - 0.75, 0.05], 3));
        flag.computeVertexNormals();
        b.add('plain', flag, at, colors[i % 4]);
      }
    }
    this.place(b.finish(this.materials), RACE.length - 62, RACE.length + 40);
  }

  /** Sailing boats all along the coast, rocking on the water. */
  private boats() {
    const random = randomFrom(5), b = new Builder(), none = new THREE.Matrix4();
    const hull = new THREE.SphereGeometry(1, 14, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2).scale(1.25, 1.3, 4.4).translate(0, 0.9, 0);
    b.add('plain', hull, none, 0xf6f1e6);
    b.add('plain', new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2).scale(1.22, 1, 4.3).translate(0, 0.88, 0), none, 0xa9713f);
    b.add('plain', box(1.2, 0.7, 1.9, 0, 0.9, 0.7), none, 0xf6f1e6);
    b.add('plain', tube(0.06, 0.08, 10.5, 0.8, 6).translate(0, 0, -0.6), none, 0x5a4330);
    const sail = (points: number[]) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
      g.computeVertexNormals();
      return g;
    };
    b.add('plain', sail([0, 2.1, -0.4, 0.7, 2.1, 3.9, 0, 11, -0.5]), none, 0xfffaf0);
    b.add('plain', sail([0, 1.6, -4.1, 0.45, 2, -0.9, 0, 9.6, -0.7]), none, 0xff5a36);
    const mesh = b.finish(this.materials).children[0] as THREE.Mesh;
    const spots: THREE.Matrix4[] = [];
    for (let s = 60; s < 3500; s += 56 + random() * 60) {
      const p = this.road.at(s), d = -(95 + random() ** 1.4 * 250), size = 0.9 + random() * 0.7;
      spots.push(new THREE.Matrix4().makeRotationY(random() * 6).scale(new THREE.Vector3(size, size, size))
        .setPosition(p.x + Math.cos(p.heading) * d, SEA_LEVEL - 0.35, p.z + Math.sin(p.heading) * d));
    }
    const rocking = lively(new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.7 }),
      'float roll = sin(time * 0.9 + seed * 30.0) * 0.07 + 0.05; transformed.x += transformed.y * roll; transformed.y += sin(time * 1.1 + seed * 17.0) * 0.16;');
    const fleet = this.instances(mesh.geometry, rocking, spots, false);
    fleet.frustumCulled = false;
    this.group.add(fleet);
  }

  /** Gulls that circle over the cliffs. Their wings beat on the graphics chip. */
  private gulls() {
    const random = randomFrom(12), spots: THREE.Matrix4[] = [];
    for (let s = 40; s < 3300; s += 130) {
      const p = this.road.at(s + random() * 60), d = -(20 + random() * 30), y = Math.max(p.y, -2) + 9 + random() * 8;
      for (let i = 0; i < 5; i++) spots.push(new THREE.Matrix4().setPosition(p.x + Math.cos(p.heading) * d + random() * 9, y + random() * 5, p.z + Math.sin(p.heading) * d + random() * 9));
    }
    const g = new THREE.BufferGeometry();
    // Two wings with a bend in each, and a small body.
    g.setAttribute('position', new THREE.Float32BufferAttribute([
      0, 0, -0.16, 0.55, 0, -0.12, 0, 0, 0.18, 0.55, 0, -0.12, 0.5, 0, 0.16, 0, 0, 0.18, 0.55, 0, -0.12, 1.15, 0, 0.12, 0.5, 0, 0.16,
      0, 0, -0.16, 0, 0, 0.18, -0.55, 0, -0.12, -0.55, 0, -0.12, 0, 0, 0.18, -0.5, 0, 0.16, -0.55, 0, -0.12, -0.5, 0, 0.16, -1.15, 0, 0.12,
      0, 0.03, -0.42, 0.09, 0, 0.05, -0.09, 0, 0.05, 0.09, 0, 0.05, 0.05, 0, 0.42, -0.09, 0, 0.05,
    ], 3));
    g.computeVertexNormals();
    const birds = this.instances(g, lively(new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide }), `
      float wing = abs(position.x), beat = sin(time * (6.0 + seed * 3.0) + seed * 50.0) * smoothstep(-0.2, 0.5, sin(time * 0.7 + seed * 9.0));
      transformed.y += wing * (0.12 + beat * 0.55) - smoothstep(0.5, 1.15, wing) * (0.12 + beat * 0.25);
      float turn = time * (0.42 + seed * 0.25) + seed * 40.0, wide = 9.0 + seed * 9.0;
      transformed.xy = mat2(0.94, 0.34, -0.34, 0.94) * transformed.xy;
      transformed.xz = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * (transformed.xz * 1.25 + vec2(wide, 0.0));`), spots, false);
    birds.frustumCulled = false;
    birds.receiveShadow = false;
    this.group.add(birds);
  }

  private balloons() {
    const palettes = [[0xff5a36, 0xfbf7ec], [0xffb20f, 0xd8402a], [0x2a63b8, 0xfbf7ec], [0x2f8a5b, 0xffd35c], [0xe47a9c, 0xfbf7ec]];
    const material = this.lamp(new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.7, emissive: 0xff8a3c }), 0.42);
    const lift = lively(material, 'transformed.y += sin(time * 0.35 + modelMatrix[3].x) * 1.4;');
    const at: [number, number, number][] = [[250, -150, 52], [905, 75, 58], [980, -105, 66], [1770, 95, 60], [2330, -80, 56], [2560, -130, 48], [2640, 85, 74]];
    for (const [i, [s, d, y]] of at.entries()) {
      const outline = [[0.5, -9.4], [1.5, -8], [3.6, -5], [5.4, -1.6], [6, 1.4], [5.5, 4], [3.8, 6], [1.8, 7], [0, 7.3]].map(([x, h]) => new THREE.Vector2(x, h));
      const envelope = new THREE.LatheGeometry(new THREE.SplineCurve(outline).getPoints(20), 48).toNonIndexed();
      const { count } = envelope.attributes.position, colors = new Float32Array(count * 3), [a, c] = palettes[i % 5].map((v) => new THREE.Color(v));
      for (let k = 0; k < count; k += 3) {
        const x = (envelope.attributes.position.getX(k) + envelope.attributes.position.getX(k + 1) + envelope.attributes.position.getX(k + 2));
        const z = (envelope.attributes.position.getZ(k) + envelope.attributes.position.getZ(k + 1) + envelope.attributes.position.getZ(k + 2));
        const tint = Math.floor(((Math.atan2(z, x) / Math.PI + 1) / 2) * 16) % 2 ? a : c;
        for (let v = 0; v < 3; v++) colors.set([tint.r, tint.g, tint.b], (k + v) * 3);
      }
      envelope.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      const basket = box(1.5, 1.2, 1.5, 0, -13.2).toNonIndexed(), ropes = [-1, 1].flatMap((x) => [-1, 1].map((z) => box(0.05, 3, 0.05, x * 0.65, -12, z * 0.65).toNonIndexed()));
      for (const part of [basket, ...ropes]) part.setAttribute('color', new THREE.BufferAttribute(new Float32Array(part.attributes.position.count * 3).map((_, k) => [0.3, 0.17, 0.08][k % 3]), 3));
      const mesh = new THREE.Mesh(mergeGeometries([envelope, basket, ...ropes]), lift);
      mesh.applyMatrix4(this.spot(s, d, y, i));
      this.place(mesh, s + 160);
    }
  }

  /** Arrow boards on the outside of the sharpest bends, and boards that count down to the finish. */
  private signs() {
    const left: THREE.Matrix4[] = [], right: THREE.Matrix4[] = [], posts: THREE.Matrix4[] = [];
    for (let s = 150; s < RACE.length - 40; s += 13) {
      const bend = curvatureAt(s);
      if (Math.abs(bend) < 0.0098) continue;
      const outside = -Math.sign(bend), d = outside > 0 ? ROAD_HALF_WIDTH + 3.2 : -(ROAD_HALF_WIDTH + 3.35);
      const at = this.spot(s, d, heightAt(s) - 0.2, outside * -0.35);
      (bend > 0 ? right : left).push(at.clone().multiply(new THREE.Matrix4().makeTranslation(0, 1.75, 0.06)));
      posts.push(at);
    }
    const board = new THREE.BoxGeometry(1.05, 1.05, 0.06), face = (flip: boolean) => {
      const map = chevron();
      if (flip) map.repeat.x = -1;
      return this.lamp(new THREE.MeshStandardMaterial({ map, roughness: 0.5, emissive: 0xffffff, emissiveMap: map }), 0.3);
    };
    this.group.add(this.instances(board, face(false), right), this.instances(board, face(true), left),
      this.instances(tube(0.05, 0.05, 2.6, -0.8, 8), new THREE.MeshStandardMaterial({ color: 0x8a9098, metalness: 0.6, roughness: 0.45 }), posts));
    for (const [left_, text] of [[2000, '2 km'], [1000, '1 km'], [500, '500 m'], [250, '250 m']] as const) {
      const s = RACE.length - left_, at = this.spot(s, 9.3, heightAt(s) - 0.2, -0.12), map = distanceBoard(text), group = new THREE.Group();
      const sign = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.3, 0.08).translate(0, 2.6, 0.08), this.lamp(new THREE.MeshStandardMaterial({ map, roughness: 0.45, emissive: 0xffffff, emissiveMap: map }), 0.35));
      const b = new Builder();
      for (const x of [-0.9, 0.9]) b.add('plain', tube(0.05, 0.05, 4, -0.9, 8).translate(x, 0, 0), new THREE.Matrix4(), 0x8a9098);
      group.add(sign, b.finish(this.materials));
      sign.castShadow = true;
      group.applyMatrix4(at);
      this.place(group, s);
    }
  }
}
