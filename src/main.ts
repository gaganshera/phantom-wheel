import '@fontsource-variable/saira/wdth.css';
import { ObjectCamera, type Reading } from './camera';
import { Car } from './game/car';
import { autopilot, finalScore, POINTS, Race, RACE, type RaceEvent } from './game/race';
import { curvatureAt, heightAt } from './game/road';
import { Scene } from './game/scene';
import { Sound, type Mood } from './game/sound';
import { PushDetector, Steering, TUNING } from './steering';
import type { Source } from './vision/types';

type Phase = 'menu' | 'find' | 'calibrate' | 'countdown' | 'drive' | 'paused' | 'done';

/** Hold a right tilt this long on the results screen to race again. */
const AGAIN_SECONDS = 1.6;
const COUNTDOWN_SECONDS = 3;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const ui = {
  stats: $('stats'), time: $('time'), speed: $('speed'), bar: $('bar'), speedo: $('speedo'),
  place: $('place'), ordinal: $('ordinal'), stars: $('stars'), nitro: $('nitro'), note: $('note'),
  retry: $('retry'), again: $('again'), hold: $('hold'),
  preview: $('preview'), video: $<HTMLVideoElement>('video'), overlay: $<HTMLCanvasElement>('overlay'),
  reading: $('reading'), gauge: $('gauge'), sheet: $('sheet'), hint: $('hint'), count: $('count'),
  card: $('card'), title: $('title'), text: $('text'), tips: $('tips'), scores: $('scores'),
  error: $('error'), camera: $<HTMLButtonElement>('camera'), keyboard: $<HTMLButtonElement>('keyboard'),
  sensitivity: $<HTMLInputElement>('sensitivity'), volume: $<HTMLInputElement>('volume'), music: $<HTMLInputElement>('music'),
};
const SOURCE_NAMES: Record<Source, string> = { line: 'the line', paper: 'paper edges', edges: 'object edges', hands: 'your hands' };

const scene = new Scene($<HTMLCanvasElement>('view'));
const steering = new Steering();
const push = new PushDetector();
const sound = new Sound();
const MOODS: Record<Exclude<Phase, 'done'>, Mood> = { menu: 'off', find: 'waiting', calibrate: 'waiting', countdown: 'waiting', drive: 'racing', paused: 'waiting' };
/** How loud the driving sounds are at each point in the game. */
const DRIVE_LEVEL: Record<Phase, number> = { menu: 0, find: 0.3, calibrate: 0.3, countdown: 0.75, drive: 1, paused: 0.25, done: 0.25 };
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
/** When the paper came into view without a break; null while it is missing. */
let visibleSince: number | null = null;
let run = newRun();

function newRun() {
  return { frames: 0, seen: 0, lag: 0, sources: { line: 0, paper: 0, edges: 0, hands: 0 } };
}

function setPhase(next: Phase) {
  phase = next;
  if (next === 'calibrate') steering.startCalibration();
  if (next !== 'done') sound.setMood(MOODS[next]);
  if (next === 'countdown') countdown = COUNTDOWN_SECONDS;
  else ui.count.textContent = '';
  const playing = next !== 'menu' && next !== 'done';
  ui.card.hidden = playing;
  ui.stats.hidden = !(next === 'drive' || next === 'paused');
  ui.speedo.hidden = ui.stats.hidden;
  ui.gauge.hidden = !playing;
  ui.preview.hidden = !(playing && usingCamera);
  ui.count.hidden = next !== 'countdown';
  const hints: Partial<Record<Phase, string>> = {
    find: 'Hold your paper up to the camera',
    calibrate: 'Hold it straight',
    paused: 'Paused. Hold your paper up to carry on',
  };
  ui.hint.hidden = !(next in hints);
  ui.hint.textContent = hints[next] ?? '';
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
  car = new Car();
  race = new Race(Math.floor(Math.random() * 1e6));
  heldRight = 0;
  steer = 0;
  run = newRun();
  ui.error.hidden = true;
  sound.setMood('waiting', true);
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
  ui.camera.textContent = 'Start with camera';
}

const ordinal = (n: number) => ['th', 'st', 'nd', 'rd'][n] ?? 'th';
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${(Math.floor(seconds * 10) / 10 % 60).toFixed(1).padStart(4, '0')}`;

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

/** Best results are kept on this computer. */
function saveBest(score: number, time: number) {
  let best = { score: 0, time: Infinity };
  try {
    best = { ...best, ...JSON.parse(localStorage.getItem('paper-steering-best') ?? '{}') };
  } catch { /* nothing saved yet */ }
  const next = { score: Math.max(best.score, score), time: Math.min(best.time, time) };
  try {
    localStorage.setItem('paper-steering-best', JSON.stringify(next));
  } catch { /* private window: results are just not kept */ }
  return { ...next, isRecord: score > best.score };
}

function finish() {
  if (!race) return;
  const place = race.place(car);
  sound.play('finish');
  sound.setMood(place === 1 ? 'won' : 'lost');
  const score = finalScore(place, race.stars, race.hits);
  const best = saveBest(score, race.time);
  const rows: [string, string][] = [
    ['Score', best.isRecord ? `${score}, a new best` : `${score} (best ${best.score})`],
    ['Race time', `${clock(race.time)} (best ${clock(best.time)})`],
    ['Stars', String(race.stars)],
    ['Obstacles hit', race.hits === 0 ? `None, +${POINTS.clean} bonus` : `${race.hits}, ${race.hits * POINTS.hit} points`],
  ];
  if (usingCamera && run.frames) {
    const main = (Object.keys(run.sources) as Source[]).reduce((a, b) => (run.sources[b] > run.sources[a] ? b : a));
    rows.push(['Tracking', `${Math.round((run.seen / run.frames) * 100)}% seen, ${Math.round(run.lag / run.frames)} ms, by ${SOURCE_NAMES[main]}`]);
  }
  ui.title.textContent = place === 1 ? 'You won!' : `You finished ${place}${ordinal(place)}`;
  ui.text.textContent = place === 1 ? 'First across the line, out of 6.'
    : race.hits > 3 ? 'Look further down the road to spot barriers sooner.'
      : 'Save nitro for the straights to catch the leaders.';
  ui.scores.replaceChildren(...rows.map(([name, value]) => {
    const row = document.createElement('div');
    const dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = name;
    dd.textContent = value;
    row.append(dt, dd);
    return row;
  }));
  ui.tips.hidden = true;
  ui.scores.hidden = false;
  ui.retry.hidden = ui.again.hidden = !usingCamera;
  heldRight = 0;
  setPhase('done');
}

function readSteer(now: number, dt: number): number {
  if (phase === 'menu' || phase === 'done') {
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
  // The engine blips with each number, then holds its revs for the start.
  const second = countdown % 1;
  const revving = phase !== 'countdown' ? 0 : countdown < 0.8 ? 1 : 0.8 * Math.exp((second - 1) * 4);
  sound.update({
    speed: phase === 'paused' ? 0 : car.speed,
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

  if (phase === 'find' && settled) setPhase('calibrate');
  else if (phase === 'calibrate' && missing > TUNING.pauseMs) setPhase('find');
  else if (phase === 'paused' && settled) setPhase('drive');
  else if (phase === 'countdown') {
    const number = String(Math.max(1, Math.ceil(countdown)));
    if (ui.count.textContent !== number) sound.play('count');
    ui.count.textContent = number;
    countdown -= dt;
    if (countdown <= 0) {
      setPhase('drive');
      say('Go!', 0.9);
      sound.play('go');
    }
  } else if (phase === 'drive') {
    if (missing > TUNING.pauseMs) setPhase('paused');
    else {
      car.update(steer, missing > TUNING.holdMs ? 0.5 : 1, dt);
      race!.update(car, dt).forEach(onRaceEvent);
      showRace(race!);
    }
  } else if (phase === 'menu' || phase === 'done') {
    car.update(steer, 0.6, dt);
    race?.update(car, dt);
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
  scene.render(car, steer, dt, phase === 'menu' || phase === 'done', phase === 'menu' ? null : race);
}

ui.text.textContent = 'Race down the coast by tilting a sheet of paper.';
ui.volume.value = String(sound.volume.effects);
ui.music.value = String(sound.volume.music);
ui.volume.oninput = () => sound.setVolume('effects', Number(ui.volume.value));
ui.music.oninput = () => sound.setVolume('music', Number(ui.music.value));
// Lets the player hear the new volume.
ui.volume.onchange = () => { sound.start(); sound.play('star'); };
ui.camera.onclick = () => { sound.start(); void startWithCamera(); };
ui.keyboard.onclick = () => { sound.start(); startRun(false); };
ui.sensitivity.oninput = () => { steering.sensitivity = Number(ui.sensitivity.value); };
const keyName = (event: KeyboardEvent) => (event.key.length === 1 ? event.key.toLowerCase() : event.key);
window.addEventListener('keydown', (event) => {
  keys.add(keyName(event));
  if ((event.key === ' ' || event.key === 'ArrowUp') && phase === 'drive' && !event.repeat) {
    event.preventDefault();
    useNitro();
  }
  if (keyName(event) === 'm' && !event.repeat) say(sound.toggle() ? 'Sound on' : 'Sound off');
  if (keyName(event) === 'n' && !event.repeat && phase !== 'menu' && phase !== 'done') say(sound.nextSong(), 1.6);
  if (event.key === 'Escape' && phase !== 'menu' && phase !== 'done') setPhase('menu');
});
window.addEventListener('keyup', (event) => keys.delete(keyName(event)));
window.addEventListener('blur', () => keys.clear());
requestAnimationFrame(frame);

// Lets automated tests see how the race is going; removed from the built game.
if (import.meta.env.DEV) Object.assign(window, { steeringTest: { car: () => car, curvatureAt, autopilot, race: () => race, scene } });
