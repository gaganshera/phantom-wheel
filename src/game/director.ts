import * as THREE from 'three';
import { CAR, type Car } from './car';
import { clearance } from './coast';
import { smooth } from './noise';

/** `show` circles the car for the menus, `grid` waits in front of it at the start, `chase` drives behind it, `finish` looks back at it. */
export type View = 'show' | 'grid' | 'chase' | 'finish';
type Spot = { x: number; y: number; z: number; heading: number };
interface Pose { eye: THREE.Vector3; look: THREE.Vector3; fov: number; roll: number }

/** Decides where the camera is, and swings it around the car from one view to the next. */
export class Director {
  private view: View = 'show';
  private from: View = 'show';
  /** 0 to 1 on the way from the last view to this one. */
  private along = 1;
  private seconds = 1;
  private cut = true;
  /** How far across the road the chasing camera is. */
  private across = 0;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly place: (s: number, offset: number) => Spot;

  constructor(camera: THREE.PerspectiveCamera, place: (s: number, offset: number) => Spot) {
    this.camera = camera;
    this.place = place;
  }

  get chasing() {
    return this.view === 'chase';
  }

  /** Moves to a view over some seconds, or cuts straight to it. */
  look(view: View, seconds = 0) {
    if (view === this.view && seconds > 0) return;
    this.from = this.view;
    this.view = view;
    this.along = seconds > 0 ? 0 : 1;
    this.seconds = Math.max(0.01, seconds);
    this.cut ||= seconds === 0;
  }

  private pose(view: View, car: Car, at: Spot, roll: number, time: number): Pose {
    if (view === 'chase') {
      const eye = this.place(car.s - 6.9, this.across), look = this.place(car.s + 12, this.across * 0.9);
      const ground = Math.max(clearance(this.across, car.s - 6.9), at.y - 0.4 + car.lift * 0.12);
      return {
        eye: new THREE.Vector3(eye.x, ground + 2.35, eye.z), look: new THREE.Vector3(look.x, look.y + 1, look.z),
        fov: 54 + (car.speed / CAR.topSpeed) * 11 + (car.boost > 0 ? 6 : 0), roll: -roll * 0.35,
      };
    }
    const drift = Math.sin(time * 0.12);
    // Angle from the nose, distance, height, how far the car sits to the right of the picture, and lens.
    const [angle, far, up, aside, fov] = {
      show: [0.62 + drift * 0.35, 6.6, 1.55, 1.5, 42], grid: [0.5 + drift * 0.12, 6.4, 1.05, 0, 44], finish: [0.5 + drift * 0.1, 7.6, 1.25, 0, 42],
    }[view];
    const turn = at.heading + angle;
    return {
      eye: new THREE.Vector3(at.x + Math.sin(turn) * far, at.y + up, at.z - Math.cos(turn) * far),
      look: new THREE.Vector3(at.x + Math.cos(turn) * aside, at.y + 0.85, at.z + Math.sin(turn) * aside), fov, roll: 0,
    };
  }

  update(car: Car, at: Spot, roll: number, dt: number, time: number) {
    const { camera, cut } = this;
    this.cut = false;
    this.across = cut ? car.offset * 0.88 : this.across + (car.offset * 0.88 - this.across) * Math.min(1, dt * 5);
    this.along = Math.min(1, this.along + dt / this.seconds);
    const pose = this.pose(this.view, car, at, roll, time);
    if (this.along < 1) this.swing(this.pose(this.from, car, at, roll, time), pose, smooth(0, 1, this.along), car, at);
    camera.position.copy(pose.eye);
    camera.lookAt(pose.look);
    camera.rotateZ(pose.roll);
    camera.fov = cut ? pose.fov : camera.fov + (pose.fov - camera.fov) * Math.min(1, dt * 3);
    camera.updateProjectionMatrix();
  }

  /** Turns `to` into a point part of the way round the car, never through it. */
  private swing(from: Pose, to: Pose, share: number, car: Car, at: Spot) {
    const round = ({ eye }: Pose) => ({ turn: Math.atan2(eye.x - at.x, at.z - eye.z), far: Math.hypot(eye.x - at.x, eye.z - at.z) });
    const a = round(from), b = round(to), mix = THREE.MathUtils.lerp;
    const turn = a.turn + Math.atan2(Math.sin(b.turn - a.turn), Math.cos(b.turn - a.turn)) * share, far = mix(a.far, b.far, share);
    const x = Math.sin(turn) * far, z = -Math.cos(turn) * far, c = Math.cos(at.heading), s = Math.sin(at.heading);
    const ground = clearance(car.offset + x * c + z * s, car.s + x * s - z * c);
    to.eye.set(at.x + x, Math.max(ground + 0.6, mix(from.eye.y, to.eye.y, share)), at.z + z);
    to.look.lerpVectors(from.look, to.look, share);
    to.fov = mix(from.fov, to.fov, share);
    to.roll *= share;
  }
}
