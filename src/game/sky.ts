import * as THREE from 'three';
import { fbm } from './noise';
import { SEA_LEVEL } from './places';
import { LOOK, LOOK_GLSL, SKIES } from './skies';
import { ripples } from './textures';

/** The gap in the mountains, where the sun sets. */
const azimuth = SKIES.evening.azimuth;

/** One set of colours shared by sky, haze and sea, so they always meet seamlessly. */
const SKY_GLSL = /* glsl */ `
  ${LOOK_GLSL}
  vec3 hazeColor(vec3 d) {
    float toSun = max(dot(normalize(vec3(d.x, 0.0, d.z) + 1e-5), normalize(vec3(SUN.x, 0.0, SUN.z))), 0.0);
    return mix(hazeAwayC, hazeSunC, 0.14 + 0.86 * toSun * toSun);
  }
  vec3 skyColor(vec3 d) {
    float h = max(d.y, 0.0);
    vec3 c = mix(hazeColor(d), lowC, smoothstep(0.0, 0.30, h));
    c = mix(c, highC, smoothstep(0.14, 0.80, h));
    float s = max(dot(d, SUN), 0.0);
    return c + glowC * pow(s, 10.0) + haloC * pow(s, 220.0);
  }`;

/** Makes distance haze glow towards the sun. Must run before any material is compiled. */
export function installHaze() {
  // The materials that come with the library need the shared colours too.
  for (const shader of Object.values(THREE.ShaderLib)) if ('fogColor' in shader.uniforms) Object.assign(shader.uniforms, { look: LOOK });
  const chunk = THREE.ShaderChunk;
  chunk.fog_pars_vertex = `#ifdef USE_FOG\n varying float vFogDepth;\n varying vec3 vFogView;\n#endif`;
  chunk.fog_vertex = `#ifdef USE_FOG\n vFogDepth = -mvPosition.z;\n vFogView = mvPosition.xyz;\n#endif`;
  chunk.fog_pars_fragment = `#ifdef USE_FOG
    uniform vec3 fogColor; uniform float fogDensity; varying float vFogDepth; varying vec3 vFogView;
    ${SKY_GLSL}
  #endif`;
  chunk.fog_fragment = `#ifdef USE_FOG
    vec3 hazeDir = normalize((vec4(vFogView, 0.0) * viewMatrix).xyz);
    float hazeAmount = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, hazeColor(hazeDir), hazeAmount);
  #endif`;
}

export function createSky() {
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(900, 48, 32),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: { look: LOOK },
      vertexShader: `varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        varying vec3 vDir;
        ${SKY_GLSL}
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p) {
          vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
        }
        float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.03 + 7.1; a *= 0.5; } return s; }
        void main() {
          vec3 d = normalize(vDir);
          vec3 c = skyColor(d);
          float s = max(dot(d, SUN), 0.0);
          float hidden = 0.0;
          if (d.y > 0.0) {
            vec2 p = d.xz / (d.y + 0.13);
            float body = fbm(p * vec2(0.9, 1.9) + 3.0);
            float cover = smoothstep(mix(0.72, 0.05, COVER), mix(0.98, 0.52, COVER), body) * smoothstep(0.02, 0.16, d.y);
            float lit = smoothstep(0.0, 0.3, body - fbm(p * vec2(0.9, 1.9) + 3.0 + SUN.xz * 0.22) + 0.12);
            vec3 cloud = mix(cloudDarkC, cloudLitC, lit);
            hidden = cover;
            c = mix(c, cloud + glowC * pow(s, 6.0) * 1.7, cover * 0.85);
          }
          if (STARS > 0.0 && d.y > 0.02) {
            // Stars: one at a random spot in some of the cells of a grid laid over the sky.
            vec3 q = d * 190.0, cell = floor(q), at = vec3(hash(cell.xy + cell.z), hash(cell.yz + cell.x * 1.7), hash(cell.zx + cell.y * 2.3));
            float bright = hash(cell.xz * 1.3 + cell.y * 3.1);
            float star = smoothstep(0.34, 0.0, length(q - cell - 0.2 - at * 0.6)) * step(0.965, bright);
            float band = fbm(d.xz * 3.0 + d.y * 2.0 + 5.0) * smoothstep(0.5, 0.0, abs(dot(d, normalize(vec3(0.7, 0.25, -0.35)))));
            c += STARS * (1.0 - hidden) * smoothstep(0.02, 0.25, d.y) * (star * (0.5 + 2.4 * fract(bright * 57.0)) * vec3(0.9, 0.95, 1.1) + band * vec3(0.035, 0.042, 0.075));
          }
          float disc = smoothstep(0.99950, 0.99975, s) + STARS * smoothstep(0.99900, 0.99915, s);
          c += discC * min(disc, 1.0) * mix(1.0, 0.72 + 0.4 * fbm(d.xy * 60.0), STARS) * (1.0 - hidden * 0.6);
          gl_FragColor = vec4(c, 1.0);
        }`,
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = -2;
  return mesh;
}

/** Hazy ranges on the horizon that keep their distance. */
export function createMountains() {
  const group = new THREE.Group();
  [{ r: 820, high: 120, seed: 3, tint: 0.34 }, { r: 740, high: 74, seed: 41, tint: 0.55 }].forEach(({ r, high, seed, tint }) => {
    const n = 260;
    const position = new Float32Array((n + 1) * 6);
    const index: number[] = [];
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      const x = Math.sin(a), z = -Math.cos(a);
      // Tall inland, low headlands out at sea, nothing in front of the sun.
      const inland = 0.5 + 0.5 * Math.sin(a - 0.15);
      const sunGap = 1 - Math.exp(-(((a - Math.PI * 2 - azimuth) / 0.3) ** 2));
      const ridge = fbm(Math.cos(a) * 5 + seed, Math.sin(a) * 5 + seed, 5);
      const h = high * (0.12 + 1.1 * inland) * Math.max(0, ridge * 1.7 - 0.35) * sunGap;
      position.set([x * r, SEA_LEVEL - 4, z * r, x * r, SEA_LEVEL + h, z * r], i * 6);
      if (i < n) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setIndex(index);
    const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      depthWrite: false,
      uniforms: { look: LOOK },
      vertexShader: `varying vec3 vP; void main() { vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying vec3 vP; ${SKY_GLSL}
        void main() {
          float up = smoothstep(-15.0, 75.0, vP.y);
          gl_FragColor = vec4(mix(hazeColor(normalize(vP)), hillsC, ${tint.toFixed(2)} * (0.25 + 0.75 * up)), 1.0);
        }`,
    }));
    mesh.frustumCulled = false;
    mesh.renderOrder = -1;
    group.add(mesh);
  });
  return group;
}

export function createSea() {
  const uniforms = { ripples: { value: ripples() }, time: { value: 0 }, look: LOOK };
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1700, 1700).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: `varying vec3 vWorld; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D ripples; uniform float time; varying vec3 vWorld;
        ${SKY_GLSL}
        void main() {
          vec3 toEye = cameraPosition - vWorld;
          float far = length(toEye);
          vec3 v = toEye / far;
          vec2 p = vWorld.xz;
          vec2 slope = (texture2D(ripples, p * 0.021 + time * vec2(0.008, 0.013)).xy - 0.5) * 1.1
                     + (texture2D(ripples, p.yx * 0.057 - time * vec2(0.016, 0.009)).xy - 0.5) * 0.8
                     + (texture2D(ripples, p * 0.0043 + time * 0.002).xy - 0.5) * 0.8;
          vec3 n = normalize(vec3(slope.x, 1.0 + far * 0.0035, slope.y));
          float fresnel = 0.03 + 0.97 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
          vec3 r = reflect(-v, n); r.y = abs(r.y);
          vec3 c = mix(seaC, skyColor(r), fresnel);
          c += glintC * pow(max(dot(r, SUN), 0.0), 260.0);
          c = mix(c, hazeColor(-v), 1.0 - exp(-far * far * 0.0000030));
          gl_FragColor = vec4(c, 1.0);
        }`,
    }),
  );
  mesh.position.y = SEA_LEVEL;
  mesh.frustumCulled = false;
  return { mesh, time: uniforms.time };
}
