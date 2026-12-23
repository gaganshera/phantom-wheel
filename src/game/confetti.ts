import * as THREE from 'three';

const MOST = 280;
const COLORS = [0xfbf7ec, 0xfbf7ec, 0xff5a36, 0xffb20f, 0x3fa2ff].map((color) => new THREE.Color(color));
type Spot = { x: number; y: number; z: number; heading: number };
interface Scrap { x: number; y: number; z: number; age: number; life: number; phase: number; size: number }

/** Scraps of paper that flutter down around a car after a good finish. */
export class Confetti {
  readonly mesh = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(0.1, 0.14),
    new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.8 }), MOST,
  );
  private readonly scraps: Scrap[] = [];
  private readonly dummy = new THREE.Object3D();
  private left = 0;
  private due = 0;
  private next = 0;

  constructor() {
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    for (let i = 0; i < MOST; i++) this.mesh.setColorAt(i, COLORS[i % COLORS.length]);
  }

  throw(seconds: number) {
    this.left = seconds;
  }

  clear() {
    this.left = this.scraps.length = this.next = 0;
  }

  update(at: Spot, dt: number) {
    if (this.left > 0) {
      this.left -= dt;
      for (this.due += dt * 110; this.due > 1; this.due--) {
        const ahead = 3 + Math.random() * 26, across = (Math.random() - 0.5) * 13;
        const c = Math.cos(at.heading), s = Math.sin(at.heading);
        this.scraps[this.next] = {
          x: at.x + s * ahead + c * across, y: at.y + 1.5 + Math.random() * 4, z: at.z - c * ahead + s * across,
          age: 0, life: 1.8 + Math.random() * 1.4, phase: Math.random() * 6.3, size: 0.7 + Math.random() * 0.8,
        };
        this.next = (this.next + 1) % MOST;
      }
    }
    let live = 0;
    const d = this.dummy;
    this.scraps.forEach((scrap, i) => {
      scrap.age += dt;
      if (scrap.age < scrap.life) live++;
      const t = scrap.age * 5 + scrap.phase;
      d.position.set(scrap.x + Math.sin(t) * 0.25, scrap.y - scrap.age * 1.5, scrap.z + Math.cos(t * 0.8) * 0.25);
      d.rotation.set(t * 1.3, t * 0.7, Math.sin(t) * 0.8);
      d.scale.setScalar(scrap.size * Math.max(0.0001, Math.min(1, scrap.age * 6, (scrap.life - scrap.age) * 3)));
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
    });
    this.mesh.count = this.scraps.length;
    this.mesh.visible = live > 0;
    if (live) this.mesh.instanceMatrix.needsUpdate = true;
  }
}
