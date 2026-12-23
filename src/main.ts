import '@fontsource-variable/saira/wdth.css';
import { ObjectCamera, type Reading } from './camera';
import { Car } from './game/car';
import { autopilot, carOnGrid, Race, RACE, type RaceEvent } from './game/race';
import { curvatureAt, heightAt } from './game/road';
import { smooth } from './game/noise';
import { Scene } from './game/scene';
import { Sound, type Mood } from './game/sound';
import { clock, countUp, fillResults, Menus, ordinal, showBest } from './menus';
import { PushDetector, Steering, TUNING } from './steering';
import type { Source } from './vision/types';

/** `lost` waits for the paper to come back; `paused` waits for the player to choose. */
type Phase = 'menu' | 'find' | 'calibrate' | 'countdown' | 'drive' | 'lost' | 'paused' | 'finish' | 'done';

/** Hold a right tilt this long on the results screen to race again. */
const AGAIN_SECONDS = 1.6;
/** The camera swings behind the car, then a red light comes on each second until green. */
const COUNTDOWN_SECONDS = 4.6;
const SWING_SECONDS = 2.4;
const LIGHTS = 3;
/** From crossing the line to the results. It starts in slow motion. */
const FINISH_SECONDS = 4.2;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const ui = {
  stats: $('stats'), time: $('time'), speed: $('speed'), bar: $('bar'), speedo: $('speedo'),
  place: $('place'), ordinal: $('ordinal'), stars: $('stars'), nitro: $('nitro'), note: $('note'),
  retry: $('retry'), hold: $('hold'), lights: $('lights'), placing: $('placing'), placed: $('placed'),
  placedOrdinal: $('placed-ordinal'), placedText: $('placed-text'), fade: $('fade'), logo: $('logo'),
  preview: $('preview'), video: $<HTMLVideoElement>('video'), overlay: $<HTMLCanvasElement>('overlay'),
  reading: $('reading'), gauge: $('gauge'), sheet: $('sheet'), hint: $('hint'),
  error: $('error'), camera: $<HTMLButtonElement>('camera'), keyboard: $<HTMLButtonElement>('keyboard'),
  sensitivity: $<HTMLInputElement>('sensitivity'), volume: $<HTMLInputElement>('volume'), music: $<HTMLInputElement>('music'),
};
const SOURCE_NAMES: Record<Source, string> = { line: 'the line', paper: 'paper edges', edges: 'object edges', hands: 'your hands' };

const scene = new Scene($<HTMLCanvasElement>('view'));
const steering = new Steering();
const push = new PushDetector();
const sound = new Sound();
const menus = new Menus();
const MOODS: Partial<Record<Phase, Mood>> = { menu: 'off', find: 'waiting', calibrate: 'waiting', countdown: 'waiting', drive: 'racing', lost: 'waiting', paused: 'waiting' };
/** How loud the driving sounds are at each point in the game. */
const DRIVE_LEVEL: Record<Phase, number> = { menu: 0, find: 0.3, calibrate: 0.3, countdown: 0.75, drive: 1, lost: 0.25, paused: 0, finish: 0.8, done: 0.25 };
const camera = new ObjectCamera(ui.video, onReading);
const keys = new Set<string>();

let phase: Phase = 'menu';
let usingCamera = false;
let car = new Car();
let race: Race | null = null;
let heldRight = 0;
let noteTimer = 0;
let steer = 0;
let countdown = 0;
let lit = 0;
/** What to go back to after a pause. */
let pausedFrom: Phase = 'drive';
let finishing = 0;
let score = 0;
/** When the paper came into view without a break; null while it is missing. */
let visibleSince: number | null = null;
let run = newRun();

function newRun() {
  return { frames: 0, seen: 0, lag: 0, sources: { line: 0, paper: 0, edges: 0, hands: 0 } };
}

function setPhase(next: Phase) {
  phase = next;
  if (next === 'calibrate') steering.startCalibration();
  const mood = MOODS[next];
  if (mood) sound.setMood(mood);
  if (next === 'countdown') {
    countdown = COUNTDOWN_SECONDS;
    showLights(0);
    scene.look('chase', SWING_SECONDS);
  }
  menus.show(next === 'menu' ? 'home' : next === 'paused' ? 'pause' : next === 'done' ? 'results' : null);
  const racing = next === 'drive' || next === 'lost', ready = racing || next === 'find' || next === 'calibrate' || next === 'countdown';
  ui.stats.hidden = ui.speedo.hidden = !racing;
  ui.gauge.hidden = !ready;
  ui.preview.hidden = !(ready && usingCamera);
  ui.lights.hidden = !(next === 'countdown' || next === 'drive');
  ui.placing.hidden = next !== 'finish';
  const hints: Partial<Record<Phase, string>> = {
    find: 'Hold your paper up to the camera',
    calibrate: 'Hold it straight',
    lost: 'Paused. Hold your paper up to carry on',
  };
  ui.hint.hidden = !(next in hints);
  ui.hint.textContent = hints[next] ?? '';
}

/** Start lights, on the gate and on the screen. */
function showLights(count: number, go = false) {
  lit = count;
  scene.startLights(count, go);
  ui.lights.classList.toggle('go', go);
  ui.lights.classList.toggle('away', !go && count === 0);
  for (let i = 0; i < LIGHTS; i++) ui.lights.children[i].classList.toggle('on', i < count);
}

/** Hides a jump to another scene. */
function fadeIn() {
  ui.fade.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 650, easing: 'ease-out' });
}

function pause() {
  if (phase === 'menu' || phase === 'paused' || phase === 'finish' || phase === 'done') return;
  pausedFrom = phase;
  setPhase('paused');
}

function resume() {
  // With the camera, the race waits until the paper is back in view.
  if (pausedFrom === 'drive' || pausedFrom === 'lost') setPhase(usingCamera ? 'lost' : 'drive');
  else if (pausedFrom === 'countdown') setPhase('countdown');
  else setPhase('find');
}

function quit() {
  car = new Car();
  race = null;
  showBest();
  setPhase('menu');
  scene.look('show');
  fadeIn();
}

function onReading({ time, tracking, hands, lag }: Reading) {
  if (tracking) {
    if (visibleSince === null) visibleSince = time;
    if (phase === 'calibrate') {
      const progress = steering.calibrate(tracking.tilt, tracking.source, time);
      ui.hint.textContent = `Hold it straight: ${Math.ceil((1 - progress) * TUNING.calibrationMs / 1000)}`;
      if (progress === 1) setPhase('countdown');
    }
    steering.observe(tracking.tilt, tracking.source, time);
    if (push.update(tracking.closeness, time) && phase === 'drive') useNitro();
  } else if (steering.missingFor(time) > TUNING.holdMs) {
    visibleSince = null;
  }
  if (phase === 'drive') {
    run.frames++;
    run.lag += lag;
    if (tracking) { run.seen++; run.sources[tracking.source]++; }
  }
  ui.reading.textContent = tracking
    ? `Reading ${SOURCE_NAMES[tracking.source]} · ${Math.round(lag)} ms`
    : 'Looking for your paper';
  drawOverlay(tracking, hands);
}

function drawOverlay(tracking: Reading['tracking'], hands: Reading['hands']) {
  const { overlay, video } = ui;
  if (overlay.width !== video.videoWidth) overlay.width = video.videoWidth;
  if (overlay.height !== video.videoHeight) overlay.height = video.videoHeight;
  const { width: w, height: h } = overlay;
  const g = overlay.getContext('2d')!;
  g.clearRect(0, 0, w, h);
  g.lineWidth = w / 80;
  g.lineJoin = 'round';
  if (tracking?.outline) {
    g.strokeStyle = '#1f8fff';
    g.beginPath();
    for (const p of tracking.outline) g.lineTo(p.x * w, p.y * h);
    g.closePath();
    g.stroke();
  }
  if (tracking?.line) {
    const [a, b] = tracking.line;
    g.strokeStyle = '#ff4a2e';
    g.beginPath();
    g.moveTo(a.x * w, a.y * h);
    g.lineTo(b.x * w, b.y * h);
    g.stroke();
  }
  g.fillStyle = '#ffc21a';
  for (const p of hands) {
    g.beginPath();
    g.arc(p.x * w, p.y * h, w / 45, 0, Math.PI * 2);
    g.fill();
  }
}

function startRun(withCamera: boolean) {
  usingCamera = withCamera;
  car = carOnGrid();
  race = new Race(Math.floor(Math.random() * 1e6));
  heldRight = 0;
  steer = 0;
  run = newRun();
  ui.error.hidden = true;
  sound.setMood('waiting', true);
  scene.look('grid');
  fadeIn();
  setPhase(withCamera ? 'find' : 'countdown');
}

async function startWithCamera() {
  ui.camera.disabled = ui.keyboard.disabled = true;
  ui.camera.textContent = 'Starting camera…';
  ui.error.hidden = true;
  try {
    await camera.start();
    startRun(true);
  } catch (error) {
    ui.error.textContent = (error as Error).message;
    ui.error.hidden = false;
  }
  ui.camera.disabled = ui.keyboard.disabled = false;
  ui.camera.textContent = 'Race with camera';
  if (phase === 'menu') ui.camera.focus();
}

function say(text: string, seconds = 1.1) {
  ui.note.textContent = text;
  ui.note.classList.add('show');
  clearTimeout(noteTimer);
  noteTimer = window.setTimeout(() => ui.note.classList.remove('show'), seconds * 1000);
}

function useNitro() {
  if (!race?.boost(car)) return;
  say('Nitro!');
  sound.play('boost');
}

const EVENT_SOUNDS = { barrier: 'crash', cone: 'cone', bump: 'bump', star: 'star', nitro: 'tank' } as const;

function onRaceEvent(event: RaceEvent) {
  if (event in EVENT_SOUNDS) sound.play(EVENT_SOUNDS[event as keyof typeof EVENT_SOUNDS]);
  if (event === 'barrier') { scene.hit('barrier', car); say('Crash!'); }
  else if (event === 'cone') scene.hit('cone', car);
  else if (event === 'bump') scene.hit('bump', car, nearestSide());
  else if (event === 'nitro') say(usingCamera ? 'Nitro ready. Push your paper forward!' : 'Nitro ready. Press space!', 1.8);
  else if (event === 'finish') finish();
}

/** Which side the closest rival is on: -1 left, 1 right. */
function nearestSide() {
  const closest = race!.rivals.reduce((a, b) => (Math.abs(b.s - car.s) < Math.abs(a.s - car.s) ? b : a));
  return Math.sign(closest.offset - car.offset) || 1;
}

function finish() {
  if (!race) return;
  const place = race.place(car);
  sound.play('finish');
  sound.setMood(place === 1 ? 'won' : 'lost');
  let tracking = '';
  if (usingCamera && run.frames) {
    const main = (Object.keys(run.sources) as Source[]).reduce((a, b) => (run.sources[b] > run.sources[a] ? b : a));
    tracking = `Tracking: ${Math.round((run.seen / run.frames) * 100)}% seen, ${Math.round(run.lag / run.frames)} ms, by ${SOURCE_NAMES[main]}`;
  }
  score = fillResults(race, place, tracking);
  ui.placed.textContent = String(place);
  ui.placedOrdinal.textContent = ordinal(place);
  ui.placedText.textContent = place === 1 ? 'You won!' : place <= 3 ? 'On the podium' : 'Finished';
  ui.note.classList.remove('show');
  ui.retry.hidden = !usingCamera;
  finishing = 0;
  setPhase('finish');
  scene.look('finish', 1.9);
  if (place <= 3) scene.celebrate();
}

function showResults() {
  heldRight = 0;
  setPhase('done');
  scene.look('show', 1.6);
  countUp(score);
}

function readSteer(now: number, dt: number): number {
  if (phase === 'menu' || phase === 'finish' || phase === 'done') {
    // The car drives itself behind the menu.
    return autopilot(car, null, curvatureAt);
  }
  if (usingCamera) return steering.steer(now);
  const target = (+(keys.has('ArrowRight') || keys.has('d')) - +(keys.has('ArrowLeft') || keys.has('a'))) * 0.8;
  return steer + (target - steer) * Math.min(1, dt * 7);
}

function showRace(race: Race) {
  const place = race.place(car);
  ui.place.textContent = String(place);
  ui.ordinal.textContent = ordinal(place);
  ui.time.textContent = clock(race.time);
  ui.stars.textContent = String(race.stars);
  ui.speed.textContent = String(Math.round(car.speed * 3.6));
  ui.speedo.classList.toggle('boosting', car.boost > 0);
  ui.bar.style.scale = `${Math.min(1, car.s / RACE.length)} 1`;
  for (let i = 0; i < RACE.maxCharges; i++) ui.nitro.children[i].classList.toggle('full', i < race.charges);
}

function updateSound() {
  // The engine blips with each light, then holds its revs for the start.
  const second = countdown % 1;
  const revving = phase !== 'countdown' || countdown > LIGHTS ? 0 : countdown < 0.8 ? 1 : 0.8 * Math.exp((second - 1) * 4);
  sound.update({
    speed: phase === 'paused' || phase === 'lost' ? 0 : car.speed,
    steer, revving,
    climb: (heightAt(car.s + 3) - heightAt(car.s - 3)) / 6,
    boosting: car.boost > 0,
    onRoad: car.onRoad,
    level: DRIVE_LEVEL[phase],
    rivals: phase === 'menu' || !race ? [] : race.rivals.map((rival) => ({ ahead: rival.s - car.s, across: rival.offset - car.offset, speed: rival.speed })),
  });
}

let previous = performance.now();
function frame(now: number) {
  requestAnimationFrame(frame);
  // 60 pictures a second is plenty; on faster screens the spare time goes to tracking.
  if (now - previous < 12) return;
  const dt = Math.min(0.05, Math.max(0, (now - previous) / 1000));
  previous = now;
  const missing = usingCamera ? steering.missingFor(now) : 0;
  const settled = visibleSince !== null && now - visibleSince > 500;
  steer = readSteer(now, dt);
  /** Speed of game time. */
  let pace = phase === 'paused' ? 0 : 1;

  if (phase === 'find' && settled) setPhase('calibrate');
  else if (phase === 'calibrate' && missing > TUNING.pauseMs) setPhase('find');
  else if (phase === 'lost' && settled) setPhase('drive');
  else if (phase === 'countdown') {
    countdown -= dt;
    const due = Math.max(0, Math.min(LIGHTS, Math.floor(LIGHTS - countdown) + 1));
    if (countdown <= 0) {
      setPhase('drive');
      showLights(LIGHTS, true);
      window.setTimeout(() => ui.lights.classList.add('away'), 900);
      say('Go!', 0.9);
      sound.play('go');
    } else if (due > lit) {
      showLights(due);
      sound.play('count');
    }
  } else if (phase === 'drive') {
    if (missing > TUNING.pauseMs) setPhase('lost');
    else {
      car.update(steer, missing > TUNING.holdMs ? 0.5 : 1, dt);
      race!.update(car, dt).forEach(onRaceEvent);
      showRace(race!);
    }
  } else if (phase === 'menu' || phase === 'finish' || phase === 'done') {
    if (phase === 'finish') {
      finishing += dt;
      pace = 0.3 + 0.7 * smooth(0.8, 2, finishing);
      if (finishing > FINISH_SECONDS) showResults();
    }
    car.update(steer, 0.6, dt * pace);
    race?.update(car, dt * pace);
    if (phase === 'done' && usingCamera) {
      heldRight = steering.steer(now) > 0.35 ? heldRight + dt : 0;
      ui.hold.style.scale = `${Math.min(1, heldRight / AGAIN_SECONDS)} 1`;
      if (heldRight > AGAIN_SECONDS) startRun(true);
    }
  }

  updateSound();
  const tilt = usingCamera ? steering.angle(now) : steer * TUNING.fullLock;
  ui.sheet.style.rotate = `${tilt}rad`;
  ui.gauge.classList.toggle('lost', missing > TUNING.holdMs);
  // The logo is a sheet of paper, and steers the car behind the menu.
  if (phase === 'menu') ui.logo.style.rotate = `${Math.max(-9, Math.min(9, steer * 24)) - 2}deg`;
  scene.render(car, steer, dt * pace, race, dt);
}

showBest();
menus.show('home');
ui.volume.value = String(sound.volume.effects);
ui.music.value = String(sound.volume.music);
ui.volume.oninput = () => sound.setVolume('effects', Number(ui.volume.value));
ui.music.oninput = () => sound.setVolume('music', Number(ui.music.value));
// Lets the player hear the new volume.
ui.volume.onchange = () => { sound.start(); sound.play('star'); };
ui.camera.onclick = () => { sound.start(); void startWithCamera(); };
ui.keyboard.onclick = () => { sound.start(); startRun(false); };
$('resume').onclick = resume;
$('restart').onclick = $('rematch').onclick = () => startRun(usingCamera);
for (const button of document.querySelectorAll<HTMLElement>('[data-open]')) button.onclick = () => menus.open(button.dataset.open as 'how' | 'settings');
for (const button of document.querySelectorAll<HTMLElement>('[data-back]')) button.onclick = () => menus.back();
for (const button of document.querySelectorAll<HTMLElement>('[data-quit]')) button.onclick = quit;
ui.sensitivity.oninput = () => { steering.sensitivity = Number(ui.sensitivity.value); };
const keyName = (event: KeyboardEvent) => (event.key.length === 1 ? event.key.toLowerCase() : event.key);
window.addEventListener('keydown', (event) => {
  keys.add(keyName(event));
  if ((event.key === ' ' || event.key === 'ArrowUp') && phase === 'drive' && !event.repeat) {
    event.preventDefault();
    useNitro();
  }
  if (keyName(event) === 'm' && !event.repeat) say(sound.toggle() ? 'Sound on' : 'Sound off');
  if (keyName(event) === 'n' && !event.repeat && phase !== 'menu' && phase !== 'finish' && phase !== 'done') say(sound.nextSong(), 1.6);
  if (menus.screen && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
    event.preventDefault();
    menus.move(event.key === 'ArrowUp' ? -1 : 1);
  }
  if (event.key === 'Enter' && phase === 'finish' && !event.repeat) {
    event.preventDefault(); // so the same press does not choose something in the results
    finishing = FINISH_SECONDS;
  }
  if (event.key === 'Escape' && !event.repeat && !menus.back()) {
    if (phase === 'paused') resume();
    else if (phase === 'done') quit();
    else pause();
  }
});
window.addEventListener('keyup', (event) => keys.delete(keyName(event)));
window.addEventListener('blur', () => keys.clear());
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
requestAnimationFrame(frame);

// Lets automated tests see how the race is going; removed from the built game.
if (import.meta.env.DEV) Object.assign(window, { steeringTest: { car: () => car, curvatureAt, autopilot, race: () => race, scene } });
