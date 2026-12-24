import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { createRival, type Reflections } from './carModel';
import { GRID, RACE, RIVALS, type Item, type ItemKind, type Race } from './race';
import { heightAt, ROAD_HALF_WIDTH } from './road';
import { banner, checks, softDot, stripes } from './textures';

type Place = (s: number, offset: number) => { x: number; y: number; z: number; heading: number };

const MOST = 48; // of each kind on screen
const VIEW = 330;
/** Seconds a knocked-over object stays in the air. */
const FLIGHT = 1.1;

interface Look { parts: { mesh: THREE.InstancedMesh }[]; }

/** Draws rivals, obstacles, pickups, and the start and finish. */
export class RaceView {
  readonly group = new THREE.Group();
  private readonly looks: Record<ItemKind, Look>;
  private readonly rivals: THREE.Group[];
  private readonly lamps: THREE.MeshStandardMaterial[] = [];
  private readonly boards: THREE.MeshStandardMaterial[] = [];
  /** Light on the road ahead of each rival. */
  private readonly beam = new THREE.MeshBasicMaterial({ map: softDot(), color: 0xffdca8, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  private readonly place: Place;
  private readonly dummy = new THREE.Object3D();

  constructor(place: Place, reflections: Reflections) {
    this.place = place;
    this.rivals = RIVALS.map(({ paint }) => createRival(paint, reflections));
    const pool = new THREE.PlaneGeometry(4.6, 15).rotateX(-Math.PI / 2).translate(0, 0.05, -8.5);
    for (const rival of this.rivals) rival.add(new THREE.Mesh(pool, this.beam));
    const metal = (color: number, glow = 0) => new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: glow, metalness: 0.55, roughness: 0.28 });
    const matt = (color: number) => new THREE.MeshStandardMaterial({ color, roughness: 0.65 });

    const outline = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2, r = i % 2 ? 0.25 : 0.56;
      if (i) outline.lineTo(Math.sin(a) * r, Math.cos(a) * r);
      else outline.moveTo(0, r);
    }
    const star = new THREE.ExtrudeGeometry(outline, { depth: 0.12, bevelSize: 0.06, bevelThickness: 0.07, bevelSegments: 3 }).translate(0, 1.0, -0.06);
    const boards = new THREE.MeshStandardMaterial({ map: stripes(), roughness: 0.55 });
    const lamp = new THREE.MeshStandardMaterial({ color: 0xff9a1f, emissive: 0xff7a00, emissiveIntensity: 2.4 });
    const white = matt(0xf1ede2), orange = matt(0xf0480c), dark = matt(0x1b1d22), blue = metal(0x0b6cff, 0.7);

    this.looks = {
      star: this.look([[star, metal(0xffb20f, 0.55)]]),
      nitro: this.look([
        [new THREE.CapsuleGeometry(0.29, 0.62, 8, 24).translate(0, 0.98, 0), blue],
        [new THREE.CylinderGeometry(0.302, 0.302, 0.2, 28, 1, true).translate(0, 0.98, 0), white],
        [new THREE.CylinderGeometry(0.1, 0.13, 0.2, 16).translate(0, 1.66, 0), metal(0xc9ced6)],
        [new THREE.TorusGeometry(0.62, 0.03, 10, 40).rotateX(Math.PI / 2).translate(0, 0.98, 0), metal(0x55b4ff, 1.6)],
      ]),
      cone: this.look([
        [new THREE.CylinderGeometry(0.055, 0.27, 0.78, 24).translate(0, 0.44, 0), orange],
        [new THREE.CylinderGeometry(0.128, 0.184, 0.2, 24, 1, true).translate(0, 0.5, 0), white],
        [new RoundedBoxGeometry(0.68, 0.06, 0.68, 2, 0.02).translate(0, 0.03, 0), dark],
      ]),
      barrier: this.look([
        [new RoundedBoxGeometry(2.1, 0.32, 0.07, 2, 0.02).translate(0, 0.98, 0), boards],
        [new RoundedBoxGeometry(2.1, 0.26, 0.07, 2, 0.02).translate(0, 0.52, 0), boards],
        [new RoundedBoxGeometry(0.09, 1.2, 0.1, 2, 0.02).translate(-0.86, 0.6, 0.06), dark],
        [new RoundedBoxGeometry(0.09, 1.2, 0.1, 2, 0.02).translate(0.86, 0.6, 0.06), dark],
        [new RoundedBoxGeometry(0.12, 0.08, 0.8, 2, 0.02).translate(-0.86, 0.04, 0), dark],
        [new RoundedBoxGeometry(0.12, 0.08, 0.8, 2, 0.02).translate(0.86, 0.04, 0), dark],
        [new THREE.SphereGeometry(0.11, 16, 12).translate(-0.86, 1.28, 0.03), lamp],
        [new THREE.SphereGeometry(0.11, 16, 12).translate(0.86, 1.28, 0.03), lamp],
      ]),
    };
    this.group.add(...this.rivals, this.startGate(), this.gate(RACE.length, 'FINISH'), this.slots());
    this.group.visible = false;
  }

  private look(parts: [THREE.BufferGeometry, THREE.Material][]): Look {
    return {
      parts: parts.map(([geometry, material]) => {
        const mesh = new THREE.InstancedMesh(geometry, material, MOST);
        mesh.castShadow = true;
        mesh.frustumCulled = false;
        this.group.add(mesh);
        return { mesh };
      }),
    };
  }

  /** Lights up this many red lamps on the start gate, or all of them green. */
  startLights(lit: number, go: boolean) {
    this.lamps.forEach((lamp, i) => {
      lamp.emissive.set(go ? 0x19ff5a : 0xff1c08);
      lamp.emissiveIntensity = go || i < lit ? 5 : 0.04;
    });
  }

  private startGate() {
    const gate = this.gate(RACE.startLine, 'START');
    const box = new THREE.Mesh(new RoundedBoxGeometry(3.1, 1.02, 0.4, 3, 0.12), new THREE.MeshStandardMaterial({ color: 0x14161b, metalness: 0.4, roughness: 0.5 }));
    box.position.set(0, 4.5, 0.1);
    box.castShadow = true;
    gate.add(box);
    for (const x of [-0.95, 0, 0.95]) {
      const lamp = new THREE.MeshStandardMaterial({ color: 0x260806, roughness: 0.35 });
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.08, 32).rotateX(Math.PI / 2), lamp);
      mesh.position.set(x, 4.5, 0.32);
      gate.add(mesh);
      this.lamps.push(lamp);
    }
    this.startLights(0, false);
    return gate;
  }

  /** The painted box each car waits in. */
  private slots() {
    const bar = (w: number, l: number, x: number, z: number) => new THREE.PlaneGeometry(w, l).rotateX(-Math.PI / 2).translate(x, 0, z);
    const mesh = new THREE.InstancedMesh(
      mergeGeometries([bar(2.9, 0.16, 0, 0), bar(0.16, 1.5, -1.37, 0.75), bar(0.16, 1.5, 1.37, 0.75)]),
      new THREE.MeshStandardMaterial({ color: 0xe9e5da, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), GRID.length,
    );
    GRID.forEach(({ s, offset }, i) => {
      const p = this.place(s + 2.75, offset);
      this.dummy.position.set(p.x, p.y + 0.045, p.z);
      this.dummy.rotation.set(slope(s + 2.75), -p.heading, 0, 'YXZ');
      this.dummy.updateMatrix();
      mesh.setMatrixAt(i, this.dummy.matrix);
    });
    this.dummy.rotation.order = 'XYZ';
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    return mesh;
  }

  private gate(s: number, text: string) {
    const gate = new THREE.Group();
    const dark = new THREE.MeshStandardMaterial({ color: 0x23272f, metalness: 0.6, roughness: 0.4 });
    const board = new THREE.MeshStandardMaterial({ map: banner(text), roughness: 0.6, emissive: 0xffffff, emissiveMap: banner(text), emissiveIntensity: 0.3 });
    this.boards.push(board);
    const add = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z = 0) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      gate.add(mesh);
      return mesh;
    };
    const reach = ROAD_HALF_WIDTH + 1.3;
    for (const side of [-1, 1]) {
      add(new RoundedBoxGeometry(0.34, 6.6, 0.34, 2, 0.05), dark, side * reach, 3.2);
      add(new RoundedBoxGeometry(0.9, 0.35, 1.2, 2, 0.05), dark, side * reach, 0.1);
    }
    add(new RoundedBoxGeometry(reach * 2 + 0.5, 1.7, 0.3, 2, 0.05), dark, 0, 5.9);
    add(new THREE.PlaneGeometry(reach * 2, 1.46), board, 0, 5.9, 0.16);
    add(new THREE.PlaneGeometry(reach * 2, 1.46).rotateY(Math.PI), board, 0, 5.9, -0.16);
    const line = add(new THREE.PlaneGeometry(ROAD_HALF_WIDTH * 2 - 0.6, 2.4).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ map: checks(), roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), 0, 0.045);
    line.castShadow = false;
    line.receiveShadow = true;
    line.rotation.x = slope(s);
    const p = this.place(s, 0);
    gate.position.set(p.x, p.y, p.z);
    gate.rotation.y = -p.heading;
    return gate;
  }

  /** Turns up rivals' headlights and the boards after dark. */
  dark(amount: number) {
    this.beam.opacity = amount * 0.34;
    for (const board of this.boards) board.emissiveIntensity = 0.3 + amount * 0.25;
  }

  update(race: Race | null, s: number, time: number) {
    this.group.visible = race !== null;
    if (!race) return;
    race.rivals.forEach((rival, i) => {
      const car = this.rivals[i], p = this.place(rival.s, rival.offset);
      // The ground is only drawn a little way behind the player.
      car.visible = rival.s > s - 55 && rival.s < s + VIEW + 100;
      car.position.set(p.x, p.y + 0.03, p.z);
      car.rotation.set(slope(rival.s), -(p.heading + rival.angle), 0, 'YXZ');
    });
    const used: Record<ItemKind, number> = { star: 0, nitro: 0, cone: 0, barrier: 0 };
    for (const item of race.items) {
      if (item.s < s - 25 || item.s > s + VIEW || used[item.kind] >= MOST) continue;
      if (!this.pose(item, race.time, time)) continue;
      for (const { mesh } of this.looks[item.kind].parts) mesh.setMatrixAt(used[item.kind], this.dummy.matrix);
      used[item.kind]++;
    }
    for (const kind of Object.keys(used) as ItemKind[]) {
      for (const { mesh } of this.looks[kind].parts) {
        mesh.count = used[kind];
        mesh.instanceMatrix.needsUpdate = true;
      }
    }
  }

  /** Positions one object. Returns false once it is gone. */
  private pose(item: Item, raceTime: number, time: number): boolean {
    const pickup = item.kind === 'star' || item.kind === 'nitro';
    const since = item.hitAt === null ? -1 : raceTime - item.hitAt;
    if (since > (pickup ? 0.35 : FLIGHT)) return false;
    const d = this.dummy, away = since > 0 && !pickup ? since : 0;
    const p = this.place(item.s + away * 34, item.offset + away * (item.offset < 0 ? -5 : 5));
    d.position.set(p.x, p.y + 0.03 + (item.up ?? 0), p.z);
    d.rotation.set(0, -p.heading, 0);
    d.scale.setScalar(1);
    if (pickup) {
      d.rotation.y += time * 2.4 + item.s;
      d.position.y += Math.sin(time * 3 + item.s) * 0.1 + Math.max(0, since) * 5;
      if (since > 0) d.scale.setScalar(Math.max(0.01, 1 - since / 0.35));
    } else if (away) {
      d.position.y += away * 7.5 - away * away * 6.5;
      d.rotation.x = -away * 9;
      d.rotation.z = away * 5;
    }
    d.updateMatrix();
    return true;
  }
}

function slope(s: number) {
  return Math.atan((heightAt(s + 1.4) - heightAt(s - 1.4)) / 2.8);
}
