import * as THREE from 'three';
import { fbm, noise, randomFrom } from './noise';

function paint(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  draw(g);
  return g;
}

function finish(texture: THREE.Texture, color = true) {
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  if (color) texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Worn asphalt with painted lines. Covers the road's width and 24 m of its length. */
export function asphalt() {
  const W = 512, H = 1024;
  const g = paint(W, H, (g) => {
    g.fillStyle = '#4e4d4c';
    g.fillRect(0, 0, W, H);
    // Darker, smoother tracks where tyres run.
    for (const x of [0.17, 0.35, 0.65, 0.83]) {
      const band = g.createLinearGradient((x - 0.07) * W, 0, (x + 0.07) * W, 0);
      band.addColorStop(0, 'rgba(20,20,26,0)');
      band.addColorStop(0.5, 'rgba(20,20,26,0.3)');
      band.addColorStop(1, 'rgba(20,20,26,0)');
      g.fillStyle = band;
      g.fillRect(0, 0, W, H);
    }
    g.fillStyle = '#ece7da';
    g.fillRect(W * 0.035, 0, 9, H);
    g.fillRect(W * 0.965 - 9, 0, 9, H);
    g.fillStyle = '#f0b83c';
    for (const y of [0, H / 2]) g.fillRect(W / 2 - 5, y + 40, 10, H * 0.24);
    g.strokeStyle = 'rgba(18,18,22,0.28)';
    const random = randomFrom(5);
    for (let i = 0; i < 5; i++) {
      let x = random() * W, y = random() * H;
      g.lineWidth = 1 + random() * 1.5;
      g.beginPath();
      g.moveTo(x, y);
      for (let k = 0; k < 14; k++) g.lineTo((x += (random() - 0.5) * 26), (y += random() * 22));
      g.stroke();
    }
  });
  const image = g.getImageData(0, 0, W, H);
  const random = randomFrom(9);
  for (let y = 0, p = 0; y < H; y++) {
    for (let x = 0; x < W; x++, p += 4) {
      const v = 0.86 + 0.24 * fbm(x / 64, y / 64, 3, 16) + (random() - 0.5) * 0.24;
      for (let k = 0; k < 3; k++) image.data[p + k] *= v;
    }
  }
  g.putImageData(image, 0, 0);
  return finish(new THREE.CanvasTexture(g.canvas));
}

/** Fine mottling multiplied over the ground colour. */
export function groundDetail() {
  const S = 256;
  const g = paint(S, S, () => {});
  const image = g.createImageData(S, S);
  const random = randomFrom(3);
  for (let y = 0, p = 0; y < S; y++) {
    for (let x = 0; x < S; x++, p += 4) {
      const v = 140 + 95 * fbm(x / 16, y / 16, 4, 16) + (random() - 0.5) * 60;
      image.data[p] = v * 1.02; image.data[p + 1] = v; image.data[p + 2] = v * 0.93; image.data[p + 3] = 255;
    }
  }
  g.putImageData(image, 0, 0);
  return finish(new THREE.CanvasTexture(g.canvas));
}

/** Height field used for ripples on the sea. */
export function ripples() {
  const S = 256;
  const data = new Uint8Array(S * S * 4);
  const h = (x: number, y: number) => {
    const a = fbm(x / 32, y / 16, 4, 8 * 2);
    return 1 - Math.abs(a * 2 - 1);
  };
  for (let y = 0, p = 0; y < S; y++) {
    for (let x = 0; x < S; x++, p += 4) {
      const c = h(x, y);
      data[p] = 128 + (c - h(x + 1, y)) * 700;
      data[p + 1] = 128 + (c - h(x, y + 1)) * 700;
      data[p + 2] = noise(x / 8, y / 8, 32) * 255;
      data[p + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, S, S);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return finish(texture, false);
}

/**
 * Turns a drawing into a cut-out. Colour is filled in behind the transparent parts,
 * so leaves do not get dark outlines when seen from far away.
 */
function cutOut(g: CanvasRenderingContext2D, fill: [number, number, number]) {
  const { width, height } = g.canvas;
  const source = g.getImageData(0, 0, width, height).data;
  const data = new Uint8Array(source.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = ((height - 1 - y) * width + x) * 4, to = (y * width + x) * 4;
      const solid = source[from + 3] > 24;
      for (let k = 0; k < 3; k++) data[to + k] = solid ? source[from + k] : fill[k];
      data[to + 3] = source[from + 3];
    }
  }
  const texture = new THREE.DataTexture(data, width, height);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  finish(texture);
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

/** A spray of leaves or needles, drawn pale so each tree can tint it. */
export function leaves(needles: boolean) {
  const S = 256;
  const random = randomFrom(needles ? 21 : 12);
  const g = paint(S, S, (g) => {
    for (let i = 0; i < (needles ? 420 : 230); i++) {
      const a = random() * Math.PI * 2, r = Math.sqrt(random()) * S * 0.42;
      const v = 125 + random() * 125;
      g.fillStyle = `rgb(${v * 0.96},${v},${v * 0.82})`;
      g.save();
      g.translate(S / 2 + Math.cos(a) * r, S / 2 + Math.sin(a) * r);
      g.rotate(needles ? a + (random() - 0.5) * 1.1 : random() * 6.3);
      g.beginPath();
      if (needles) g.ellipse(0, 0, 15 + random() * 9, 1.9, 0, 0, 7);
      else g.ellipse(0, 0, 10 + random() * 6, 4.5 + random() * 2.5, 0, 0, 7);
      g.fill();
      g.restore();
    }
  });
  return cutOut(g, [190, 196, 165]);
}

/** A clump of grass, optionally with flowers. */
export function grassBlades(flowers: string | null) {
  const S = 256;
  const random = randomFrom(flowers ? 31 : 30);
  const g = paint(S, S, (g) => {
    g.lineCap = 'round';
    for (let i = 0; i < 58; i++) {
      const x = S * (0.22 + random() * 0.56), lean = (x - S / 2) * 0.75 + (random() - 0.5) * 70;
      const top = S * (0.12 + random() * 0.55);
      const blade = g.createLinearGradient(0, S, 0, top);
      const v = 0.75 + random() * 0.35;
      blade.addColorStop(0, `rgb(${70 * v},${84 * v},${44 * v})`);
      blade.addColorStop(1, `rgb(${215 * v},${208 * v},${124 * v})`);
      g.strokeStyle = blade;
      g.lineWidth = 3 + random() * 3.5;
      g.beginPath();
      g.moveTo(x, S);
      g.quadraticCurveTo(x, (S + top) / 2, x + lean, top);
      g.stroke();
      if (flowers && i % 4 === 0) {
        g.fillStyle = flowers;
        for (let k = 0; k < 5; k++) {
          g.beginPath();
          g.arc(x + lean + Math.cos(k * 1.26) * 7, top + 8 + Math.sin(k * 1.26) * 7, 6.5, 0, 7);
          g.fill();
        }
      }
    }
  });
  return cutOut(g, [150, 150, 88]);
}

/** Soft round blob for the shade under the car and for dust. */
export function softDot() {
  const g = paint(128, 128, (g) => {
    const glow = g.createRadialGradient(64, 64, 8, 64, 64, 63);
    glow.addColorStop(0, 'rgba(255,255,255,1)');
    glow.addColorStop(0.55, 'rgba(255,255,255,0.55)');
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = glow;
    g.fillRect(0, 0, 128, 128);
  });
  return new THREE.CanvasTexture(g.canvas);
}

/** Uneven puff of smoke. */
export function smokePuff() {
  const random = randomFrom(5);
  const g = paint(128, 128, (g) => {
    for (let i = 0; i < 26; i++) {
      const a = random() * 6.3, far = random() * 30, r = 14 + random() * 18;
      const x = 64 + Math.cos(a) * far, y = 64 + Math.sin(a) * far;
      const blob = g.createRadialGradient(x, y, 0, x, y, r);
      blob.addColorStop(0, 'rgba(255,255,255,0.2)');
      blob.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = blob;
      g.fillRect(0, 0, 128, 128);
    }
  });
  return new THREE.CanvasTexture(g.canvas);
}

/** Lettered board for the start and finish, with a chequered edge. */
export function banner(text: string) {
  const g = paint(1024, 128, (g) => {
    g.fillStyle = '#141922';
    g.fillRect(0, 0, 1024, 128);
    for (let x = 0; x < 64; x++) {
      for (let y = 0; y < 8; y++) {
        if (x > 17 && x < 46) continue;
        g.fillStyle = (x + y) % 2 ? '#f6f2e7' : '#141922';
        g.fillRect(x * 16, y * 16, 16, 16);
      }
    }
    g.fillStyle = '#ff5a36';
    g.fillRect(288, 0, 448, 128);
    g.fillStyle = '#fffaf0';
    g.font = "800 84px 'Saira Variable', system-ui, sans-serif";
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, 512, 70);
  });
  return finish(new THREE.CanvasTexture(g.canvas));
}

export function checks() {
  const g = paint(256, 64, (g) => {
    for (let x = 0; x < 16; x++) for (let y = 0; y < 4; y++) {
      g.fillStyle = (x + y) % 2 ? '#ece7da' : '#1c1d22';
      g.fillRect(x * 16, y * 16, 16, 16);
    }
  });
  return finish(new THREE.CanvasTexture(g.canvas));
}

/** Slanted red and white warning stripes. */
export function stripes() {
  const g = paint(256, 64, (g) => {
    g.fillStyle = '#f3efe4';
    g.fillRect(0, 0, 256, 64);
    g.fillStyle = '#cf2a18';
    for (let x = -64; x < 256; x += 64) {
      g.beginPath();
      g.moveTo(x, 64); g.lineTo(x + 32, 64); g.lineTo(x + 96, 0); g.lineTo(x + 64, 0);
      g.fill();
    }
  });
  return finish(new THREE.CanvasTexture(g.canvas));
}

export function plate() {
  const g = paint(256, 64, (g) => {
    g.fillStyle = '#f7f4ea';
    g.fillRect(0, 0, 256, 64);
    g.strokeStyle = g.fillStyle = '#1d2530';
    g.lineWidth = 4;
    g.strokeRect(5, 5, 246, 54);
    g.font = '800 44px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('PAPER 1', 128, 35);
  });
  return finish(new THREE.CanvasTexture(g.canvas));
}
