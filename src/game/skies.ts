import * as THREE from 'three';

type Rgb = [number, number, number];

/** Everything that changes with the time of day and the weather. */
export interface Sky {
  name: string;
  /** Where the sun or moon is: angle from straight ahead (negative is over the sea) and height, in radians. */
  azimuth: number; elevation: number;
  /** Colours of the haze away from and towards the sun, then the sky above it, low and high. */
  hazeAway: Rgb; hazeSun: Rgb; low: Rgb; high: Rgb;
  /** Wide and narrow glow around the sun, and the disc itself. */
  glow: Rgb; halo: Rgb; disc: Rgb;
  cloudDark: Rgb; cloudLit: Rgb;
  /** 0 is a clear sky, 1 is covered. */
  cover: number;
  stars: number;
  sea: Rgb; glint: Rgb; hills: Rgb;
  /** Thickness of the haze. */
  haze: number;
  sun: number; sunLevel: number;
  /** Light from the sky above and off the ground below. */
  above: number; below: number; ambient: number;
  /** Strength of reflections of the sky. */
  reflections: number;
  exposure: number;
  /** How far lamps are turned up, 0 to 1. */
  dark: number;
  /** Wetness of the road and strength of the rain, 0 to 1. */
  wet: number;
  /** Colour strength of the finished picture. */
  vivid: number;
}

const EVENING: Sky = {
  name: 'Golden evening', azimuth: -0.62, elevation: 0.24,
  hazeAway: [0.46, 0.47, 0.64], hazeSun: [1.10, 0.56, 0.26], low: [0.42, 0.50, 0.72], high: [0.07, 0.19, 0.50],
  glow: [0.30, 0.15, 0.06], halo: [0.8, 0.576, 0.336], disc: [6, 5.16, 3.72],
  cloudDark: [0.52, 0.45, 0.58], cloudLit: [1.20, 0.66, 0.42], cover: 0.46, stars: 0,
  sea: [0.015, 0.105, 0.150], glint: [5, 3.3, 1.7], hills: [0.26, 0.30, 0.46], haze: 0.0026,
  sun: 0xffb877, sunLevel: 5.4, above: 0xc4c8e0, below: 0x8a6a42, ambient: 1.45, reflections: 1, exposure: 0.95, dark: 0, wet: 0, vivid: 1.12,
};

export const SKIES = {
  evening: EVENING,
  day: {
    ...EVENING, name: 'Clear day', azimuth: -0.95, elevation: 0.82,
    hazeAway: [0.50, 0.68, 0.90], hazeSun: [0.74, 0.82, 0.92], low: [0.28, 0.52, 0.88], high: [0.045, 0.19, 0.56],
    glow: [0.10, 0.10, 0.08], halo: [0.7, 0.66, 0.55], disc: [7, 6.7, 6],
    cloudDark: [0.66, 0.74, 0.88], cloudLit: [1.25, 1.24, 1.2], cover: 0.4,
    sea: [0.008, 0.17, 0.25], glint: [3, 2.9, 2.6], hills: [0.24, 0.36, 0.50], haze: 0.0016,
    sun: 0xfff0d8, sunLevel: 4.6, above: 0xbcd4f4, below: 0x8c8258, ambient: 1.75, exposure: 0.82, vivid: 1.2,
  },
  rain: {
    ...EVENING, name: 'Heavy rain', elevation: 0.62,
    hazeAway: [0.27, 0.31, 0.36], hazeSun: [0.36, 0.39, 0.42], low: [0.25, 0.29, 0.34], high: [0.13, 0.16, 0.20],
    glow: [0.05, 0.05, 0.05], halo: [0, 0, 0], disc: [0, 0, 0],
    cloudDark: [0.13, 0.155, 0.19], cloudLit: [0.40, 0.44, 0.48], cover: 0.97,
    sea: [0.02, 0.06, 0.075], glint: [0.15, 0.16, 0.17], hills: [0.15, 0.18, 0.22], haze: 0.0046,
    sun: 0xcfdbe8, sunLevel: 1.0, above: 0xb4c2d0, below: 0x5c5a50, ambient: 2.0, reflections: 1.25, exposure: 1.1, dark: 0.5, wet: 1, vivid: 1.02,
  },
  night: {
    ...EVENING, name: 'Moonlit night', azimuth: -0.55, elevation: 0.42,
    hazeAway: [0.020, 0.030, 0.062], hazeSun: [0.075, 0.100, 0.160], low: [0.022, 0.036, 0.085], high: [0.005, 0.010, 0.034],
    glow: [0.05, 0.065, 0.10], halo: [0.26, 0.32, 0.42], disc: [1.7, 1.75, 1.8],
    cloudDark: [0.018, 0.024, 0.046], cloudLit: [0.13, 0.16, 0.24], cover: 0.36, stars: 1,
    sea: [0.002, 0.010, 0.022], glint: [1.5, 1.8, 2.3], hills: [0.012, 0.020, 0.044], haze: 0.0024,
    sun: 0x9db8f0, sunLevel: 0.95, above: 0x5a74b4, below: 0x20242c, ambient: 0.62, reflections: 1.15, exposure: 1.3, dark: 1, wet: 0, vivid: 1.1,
  },
  mist: {
    ...EVENING, name: 'Misty morning', azimuth: -0.7, elevation: 0.17,
    hazeAway: [0.60, 0.62, 0.70], hazeSun: [1.05, 0.80, 0.66], low: [0.62, 0.66, 0.78], high: [0.26, 0.40, 0.62],
    glow: [0.22, 0.14, 0.10], halo: [0.5, 0.36, 0.26], disc: [3, 2.4, 1.9],
    cloudDark: [0.62, 0.60, 0.68], cloudLit: [1.10, 0.86, 0.76], cover: 0.5,
    sea: [0.05, 0.12, 0.15], glint: [1.8, 1.4, 1.1], hills: [0.44, 0.48, 0.60], haze: 0.0062,
    sun: 0xffd0ae, sunLevel: 3.6, above: 0xd4d8e6, below: 0x7c7462, ambient: 1.6, exposure: 0.92, dark: 0.25, wet: 0.25, vivid: 1.04,
  },
} satisfies Record<string, Sky>;
export type SkyName = keyof typeof SKIES;

/** The order races go through when the sky changes each time. */
export const TOUR: SkyName[] = ['evening', 'day', 'rain', 'night', 'mist'];

/** Shared by every shader, in the order below. A plain typed array is passed on without being copied. */
export const LOOK = { value: new Float32Array(16 * 3) };
const ORDER = ['hazeAway', 'hazeSun', 'low', 'high', 'glow', 'halo', 'disc', 'cloudDark', 'cloudLit', 'sea', 'glint', 'hills'] as const;
/** Declares each colour by name for a shader. */
export const LOOK_GLSL = `uniform vec3 look[16];
${ORDER.map((name, i) => `#define ${name}C look[${i + 1}]`).join('\n')}
#define SUN look[0]
#define COVER look[13].x
#define STARS look[13].y
#define WET look[13].z`;

export function sunDirection({ azimuth, elevation }: Sky) {
  return new THREE.Vector3(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), -Math.cos(azimuth) * Math.cos(elevation));
}

export function applyLook(sky: Sky) {
  LOOK.value.set(sunDirection(sky).toArray(), 0);
  ORDER.forEach((name, i) => LOOK.value.set(sky[name], (i + 1) * 3));
  LOOK.value.set([sky.cover, sky.stars, sky.wet], 13 * 3);
}
applyLook(EVENING);
