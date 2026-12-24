import { CAR } from './car';
import { randomFrom } from './noise';

const IDLE_RPM = 950;
/** Top speed of each gear in m/s. Cruising sits mid-range in fifth; nitro reaches sixth. */
const GEARS = [11, 20, 30, 41, 56, 78];
const RED_LINE = 7000;

/** Loops cut from one recorded engine. The number is the engine speed they were recorded at. */
const UNDER_POWER = ['idle1280', 'off2000', 'on3300', 'on4000', 'on4800', 'on5800', 'on6900', 'on8000'] as const;
const COASTING = ['idle1280', 'off2000', 'off3200', 'off4800', 'off6600'] as const;
const recordedAt = (name: string) => Number(name.replace(/\D+/, ''));

/** Loudness of the engine, wind and other cars together. Low enough for every effect to stand out. */
const DRIVE_LEVEL = 0.36;
/** Hits have several recordings, so the same one is never heard twice in a row. */
const TAKES = {
  crash: ['crash1', 'crash2', 'crash3'], cone: ['cone1', 'cone2', 'cone3'], bump: ['bump1', 'bump2', 'bump3'],
  star: ['star1', 'star2', 'star3', 'star4', 'star5', 'star6'],
  tank: ['tank'], boost: ['boost'], shift: ['shift'], count: ['count'], go: ['go'], finish: ['finish'],
  jump: ['jump'], land: ['bump1', 'bump2', 'bump3'],
} as const;
export type Effect = keyof typeof TAKES;
const LEVELS: Record<Effect, number> = {
  crash: 0.9, cone: 0.75, bump: 0.55, star: 0.3, tank: 0.45, boost: 0.75, shift: 0.16, count: 0.4, go: 0.5, finish: 0.5, jump: 0.5, land: 0.6,
};
/** Landing is the thud of a bump, played lower. */
const PITCH: Partial<Record<Effect, number>> = { land: 0.72 };
/** The steady part of the horn, in seconds, repeated for as long as it is held. */
const HORN = { from: 0.2, to: 0.5457, level: 0.42 };
/** How much of each effect goes into the echo. */
const ECHO: Partial<Record<Effect, number>> = { crash: 0.3, cone: 0.15, star: 0.2, tank: 0.25, boost: 0.2, go: 0.3, finish: 0.35 };
/** How far everything else steps back, and for how many seconds. */
const DUCK: Partial<Record<Effect, [number, number]>> = { crash: [0.5, 0.25], tank: [0.75, 0.3], boost: [0.65, 0.25], go: [0.7, 0.3], finish: [0.5, 0.8] };

/**
 * Length of each loop in samples at 48 kHz. Its file has a tenth of a second more at both
 * ends, copied from the other end, so it repeats without a gap however a browser unpacks it.
 */
const LOOPS: Record<string, number> = {
  idle1280: 179968, off2000: 182185, off3200: 182380, off4800: 182129, off6600: 181988, on3300: 181795, on4000: 182311, on4800: 182058,
  on5800: 182399, on6900: 182349, on8000: 182184, rain: 384000, tyres: 163584, wind: 269246,
};
const LOOP_FROM = 0.05;

/** Every recording the mixer needs. */
export const RECORDINGS: string[] = [...new Set<string>([...UNDER_POWER, ...COASTING, ...Object.values(TAKES).flat(), 'wind', 'tyres', 'rain', 'horn'])];

/** `from` skips a quiet opening, in seconds, so the song gets going as the race starts. */
export interface Song { file: string; title: string; from?: number }
export const SONGS: Song[] = [
  { file: 'speed-limit', title: '50 Over The Speed Limit' },
  { file: 'retro-synths', title: 'Retro Synths', from: 13 },
  { file: 'back-in-the-80s', title: 'Back In The 80s', from: 5 },
  { file: 'cool-highway', title: 'Cool Highway' },
];

/** How loud each loop of a set should be at this engine speed: at most two at once, blending halfway between. */
export function blend(names: readonly string[], rpm: number): number[] {
  const speeds = names.map(recordedAt), weights = names.map(() => 0);
  const above = speeds.findIndex((speed) => speed > rpm);
  if (above === 0) weights[0] = 1;
  else if (above < 0) weights[names.length - 1] = 1;
  else {
    const along = Math.log(rpm / speeds[above - 1]) / Math.log(speeds[above] / speeds[above - 1]);
    const mix = Math.max(0, Math.min(1, (along - 0.25) / 0.5)) * (Math.PI / 2);
    weights[above - 1] = Math.cos(mix);
    weights[above] = Math.sin(mix);
  }
  return weights;
}

/** Chooses a gear, keeping the current one until it is clearly wrong so it never flickers. */
export function chooseGear(speed: number, gear: number): number {
  while (gear < GEARS.length - 1 && speed > GEARS[gear] * 0.94) gear++;
  while (gear > 0 && speed < GEARS[gear - 1] * 0.8) gear--;
  return gear;
}

export function rpmIn(gear: number, speed: number): number {
  return Math.max(IDLE_RPM, (speed / GEARS[gear]) * RED_LINE);
}

export interface Moment {
  /** Player's speed in m/s. */
  speed: number;
  steer: number;
  /** Steepness of the road: above 0 is uphill. */
  climb: number;
  boosting: boolean;
  onRoad: boolean;
  /** Strength of the rain where the car is, 0 to 1. */
  rain: number;
  /** 0 to 1 while waiting at the start with the engine running. */
  revving: number;
  /** Overall loudness of the driving sounds, 0 to 1. */
  level: number;
  rivals: readonly { ahead: number; across: number; speed: number }[];
}

interface Loop { name: string; source: AudioBufferSourceNode; gain: GainNode }

/** Plays the game's sounds into any audio context, live or recorded for a test. */
export class Mixer {
  /** Effects volume. */
  readonly out: GainNode;
  /** Music joins here, so it steps back for big moments too. */
  readonly music: GainNode;
  private readonly dry: GainNode;
  private readonly wet: ConvolverNode;
  private readonly drive: GainNode;
  private readonly duck: GainNode;
  private readonly power: Loop[];
  private readonly coast: Loop[];
  private readonly powerGain: GainNode;
  private readonly coastGain: GainNode;
  private readonly tone: BiquadFilterNode;
  private readonly clutch: GainNode;
  private readonly rivals: (Loop & { pan: StereoPannerNode })[];
  private readonly wind; private readonly grass; private readonly tyres; private readonly jet; private readonly sea; private readonly rain;
  private readonly context: BaseAudioContext;
  private readonly recordings: ReadonlyMap<string, AudioBuffer>;
  private readonly lastTake = new Map<Effect, number>();
  private gear = 0;
  /** How hard the engine is working, 0 to 1. */
  private effort = 0;
  private lastSpeed = 0;
  private lastTime = 0;
  private horn: AudioBufferSourceNode | null = null;
  private streak = 0;
  private lastStar = -Infinity;

  constructor(context: BaseAudioContext, recordings: ReadonlyMap<string, AudioBuffer>) {
    this.context = context;
    this.recordings = recordings;
    const limiter = new DynamicsCompressorNode(context, { threshold: -5, knee: 5, ratio: 12, attack: 0.003, release: 0.15 });
    // The limiter adds a little loudness of its own; this leaves room above the loudest peak.
    limiter.connect(new GainNode(context, { gain: 0.86 })).connect(context.destination);
    this.out = new GainNode(context);
    this.out.connect(limiter);
    this.dry = new GainNode(context);
    this.dry.connect(this.out);
    this.wet = new ConvolverNode(context, { buffer: echo(context.sampleRate) });
    this.wet.connect(this.out);
    this.drive = new GainNode(context, { gain: 0 });
    this.duck = new GainNode(context);
    this.drive.connect(this.duck).connect(this.out);
    this.music = new GainNode(context);
    this.music.connect(limiter);

    this.tone = new BiquadFilterNode(context, { type: 'lowpass', frequency: 3000, Q: 0.4 });
    const depth = new BiquadFilterNode(context, { type: 'lowshelf', frequency: 180, gain: 3 });
    this.clutch = new GainNode(context);
    this.tone.connect(depth).connect(this.clutch).connect(this.drive);
    this.powerGain = new GainNode(context, { gain: 0 });
    this.coastGain = new GainNode(context, { gain: 0 });
    this.powerGain.connect(this.tone);
    this.coastGain.connect(this.tone);
    this.power = UNDER_POWER.map((name) => this.loop(name, this.powerGain));
    this.coast = COASTING.map((name, i) => this.loop(name, this.coastGain, 1 + i * 0.3));

    // The two nearest rivals.
    this.rivals = ['on4000', 'on4800'].map((name, i) => {
      const pan = new StereoPannerNode(context), dull = new BiquadFilterNode(context, { type: 'lowpass', frequency: 2200 });
      dull.connect(pan).connect(this.drive);
      return { ...this.loop(name, dull, 1.7 + i * 0.6), pan };
    });

    const air = (name: string, type: BiquadFilterType, frequency: number, Q: number, at: number, rate = 1) => {
      const filter = new BiquadFilterNode(context, { type, frequency, Q });
      filter.connect(this.drive);
      const loop = this.loop(name, filter, at);
      loop.source.playbackRate.value = rate;
      return { ...loop, filter };
    };
    this.wind = air('wind', 'lowpass', 2500, 0.3, 0, 1.2);
    this.grass = air('wind', 'lowpass', 420, 0.9, 2, 0.45);
    this.tyres = air('tyres', 'highpass', 300, 0.3, 0);
    this.jet = air('wind', 'highpass', 500, 0.3, 3, 1.9);
    this.sea = air('wind', 'lowpass', 700, 0.2, 4, 0.6);
    this.rain = air('rain', 'lowpass', 9000, 0.2, 0);
  }

  private loop(name: string, to: AudioNode, at = 0): Loop {
    const source = new AudioBufferSourceNode(this.context, { buffer: this.recordings.get(name) ?? null, loop: true, loopStart: LOOP_FROM, loopEnd: LOOP_FROM + LOOPS[name] / 48000 });
    const gain = new GainNode(this.context, { gain: 0 });
    source.connect(gain).connect(to);
    source.start(0, LOOP_FROM + at);
    return { name, source, gain };
  }

  /** Call once per picture. */
  update({ speed, steer, climb, boosting, onRoad, revving, level, rivals, rain }: Moment) {
    const now = this.context.currentTime;
    const ease = (param: AudioParam, value: number, seconds = 0.05) => param.setTargetAtTime(value, now, seconds);
    const pace = Math.min(1, speed / CAR.topSpeed);

    const gear = chooseGear(speed, this.gear);
    if (gear !== this.gear) {
      if (gear > this.gear && level > 0.5) {
        // A short lift of the foot between gears.
        this.clutch.gain.cancelScheduledValues(now);
        this.clutch.gain.setTargetAtTime(0.45, now, 0.012);
        this.clutch.gain.setTargetAtTime(1, now + 0.07, 0.04);
        this.play('shift');
      }
      this.gear = gear;
    }
    // Roars while gaining speed, relaxes once there, and works harder uphill and through bends.
    const dt = Math.max(0.001, now - this.lastTime);
    const gaining = Math.max(0, Math.min(1, (speed - this.lastSpeed) / dt / 9));
    this.lastSpeed = speed;
    this.lastTime = now;
    const load = Math.max(0.12, Math.min(1, 0.22 + 0.78 * gaining + climb * 4 + Math.abs(steer) * 0.18 + revving * 0.4 + (boosting ? 0.6 : 0)));
    this.effort += (load - this.effort) * (1 - Math.exp(-dt / (load > this.effort ? 0.07 : 0.3)));
    // Bumps in the road keep the note alive.
    const drift = 0.007 * Math.sin(now * 2.3) + 0.005 * Math.sin(now * 5.1 + 1) + 0.004 * Math.sin(now * 0.7);
    const rpm = Math.max(rpmIn(gear, speed), IDLE_RPM + revving * 3300) * (1 + drift - Math.abs(steer) * 0.02);
    const spin = Math.min(1, (rpm - IDLE_RPM) / 5200);
    for (const [loops, names] of [[this.power, UNDER_POWER], [this.coast, COASTING]] as const) {
      blend(names, rpm).forEach((weight, i) => {
        ease(loops[i].gain.gain, weight, 0.03);
        ease(loops[i].source.playbackRate, rpm / recordedAt(names[i]), 0.045);
      });
    }
    const mix = this.effort * (Math.PI / 2), size = (0.62 + 0.38 * spin) * (0.6 + 0.4 * this.effort); // quiet at a steady cruise
    ease(this.powerGain.gain, Math.sin(mix) * size * (boosting ? 1.25 : 1));
    ease(this.coastGain.gain, Math.cos(mix) * size * 0.62);
    ease(this.tone.frequency, 1500 + spin * 1500 + this.effort * 7000 + (boosting ? 4000 : 0), 0.08);

    const sliding = onRoad ? Math.max(0, Math.abs(steer) - 0.62) / 0.38 : 0;
    ease(this.wind.gain.gain, 0.75 * pace * pace, 0.15);
    ease(this.wind.filter.frequency, 500 + speed * 70, 0.15);
    ease(this.grass.gain.gain, onRoad ? 0 : 1.7 * Math.min(1, speed / 18) * (0.75 + 0.25 * Math.sin(now * 41) * Math.sin(now * 17)), 0.03);
    ease(this.tyres.gain.gain, 0.3 * sliding * pace, 0.09);
    ease(this.tyres.source.playbackRate, 0.86 + sliding * 0.14, 0.1);
    ease(this.jet.gain.gain, boosting ? 0.9 : 0, boosting ? 0.06 : 0.25);
    ease(this.rain.gain.gain, rain * 0.75, 0.4);
    // Under a roof only the low part of it is left.
    ease(this.rain.filter.frequency, 900 + 8000 * rain, 0.3);
    ease(this.sea.gain.gain, 0.35 + 0.2 * Math.sin(now * 0.8), 0.3);

    const near = [...rivals].sort((a, b) => Math.abs(a.ahead) - Math.abs(b.ahead));
    this.rivals.forEach(({ name, source, gain, pan }, i) => {
      const rival = near[i];
      if (!rival) return ease(gain.gain, 0);
      const away = Math.hypot(rival.ahead, rival.across);
      // Pitch bends as a car goes by, as it does from the roadside.
      const closing = ((speed - rival.speed) * rival.ahead) / Math.max(4, away);
      ease(gain.gain, 0.75 / (1 + (away / 9) ** 2), 0.06);
      ease(pan.pan, Math.max(-0.85, Math.min(0.85, rival.across / Math.max(3, away * 0.6))), 0.06);
      ease(source.playbackRate, (rpmIn(chooseGear(rival.speed, 0), rival.speed) / recordedAt(name)) * (0.9 + i * 0.08) * (1 + Math.max(-0.12, Math.min(0.12, closing / 120))), 0.08);
    });
    ease(this.drive.gain, level * DRIVE_LEVEL, 0.12);
  }

  /** Sounds the horn until it is let go, when it rings out by itself. */
  honk(on: boolean) {
    if (on === (this.horn !== null)) return;
    if (this.horn) {
      this.horn.loop = false;
      this.horn = null;
      return;
    }
    const buffer = this.recordings.get('horn');
    if (!buffer) return;
    this.horn = new AudioBufferSourceNode(this.context, { buffer, loop: true, loopStart: HORN.from, loopEnd: HORN.to });
    const gain = new GainNode(this.context, { gain: HORN.level });
    this.horn.connect(gain).connect(this.dry);
    gain.connect(new GainNode(this.context, { gain: 0.25 })).connect(this.wet);
    this.horn.start();
  }

  play(name: Effect) {
    const now = this.context.currentTime, takes = TAKES[name];
    let take = 0;
    if (name === 'star') {
      // A run of stars climbs the scale.
      this.streak = now - this.lastStar < 1.2 ? Math.min(this.streak + 1, takes.length - 1) : 0;
      this.lastStar = now;
      take = this.streak;
    } else if (takes.length > 1) {
      const last = this.lastTake.get(name) ?? -1;
      take = (last + 1 + Math.floor(Math.random() * (takes.length - 1))) % takes.length;
      this.lastTake.set(name, take);
    }
    const source = new AudioBufferSourceNode(this.context, { buffer: this.recordings.get(takes[take]) ?? null });
    if (takes.length > 1 && name !== 'star') source.playbackRate.value = (0.95 + Math.random() * 0.1) * (PITCH[name] ?? 1);
    const dip = DUCK[name];
    if (dip) {
      for (const { gain } of [this.duck, this.music]) {
        const least = gain === this.music.gain ? 0.5 + dip[0] / 2 : dip[0];
        gain.cancelScheduledValues(now);
        gain.setTargetAtTime(least, now, 0.015);
        gain.setTargetAtTime(1, now + dip[1], 0.25);
      }
    }
    const gain = new GainNode(this.context, { gain: LEVELS[name] });
    source.connect(gain).connect(this.dry);
    const send = ECHO[name];
    if (send) gain.connect(new GainNode(this.context, { gain: send })).connect(this.wet);
    source.start();
  }
}

/** Short open-air echo. */
function echo(rate: number): AudioBuffer {
  const buffer = new AudioBuffer({ length: Math.round(rate * 0.9), numberOfChannels: 2, sampleRate: rate });
  for (const channel of [0, 1]) {
    const random = randomFrom(31 + channel), out = buffer.getChannelData(channel);
    let soft = 0;
    for (let i = 0; i < out.length; i++) {
      const t = i / rate;
      soft += (random() * 2 - 1 - soft) * (0.5 * Math.exp(-t * 2.5) + 0.05);
      out[i] = t < 0.012 ? 0 : 0.6 * soft * Math.exp(-t / 0.2);
    }
  }
  return buffer;
}

const SAVED = 'paper-steering-volume';
const LOUDEST_MUSIC = 1.05;

/** What the music should be doing: held back and muffled while waiting, in full while racing. */
export type Mood = 'off' | 'waiting' | 'racing' | 'won' | 'lost';

/** The game's sound: starts on the first click, as browsers require, and rests while the tab is hidden. */
export class Sound {
  private context: AudioContext | null = null;
  private mixer: Mixer | null = null;
  /** Every recording, or as many as could be fetched. */
  readonly loaded: Promise<Map<string, AudioBuffer>>;
  private readonly player = new Audio();
  private musicGain: GainNode | null = null;
  private musicTone: BiquadFilterNode | null = null;
  private song = Math.floor(Math.random() * SONGS.length);
  private playing = '';
  private mood: Mood = 'off';
  private muted = false;
  readonly volume = { effects: 0.7, music: 0.6 };

  constructor() {
    try {
      const saved = JSON.parse(localStorage.getItem(SAVED) ?? '{}');
      for (const kind of ['effects', 'music'] as const) if (saved?.[kind] >= 0 && saved[kind] <= 1) this.volume[kind] = saved[kind];
    } catch { /* nothing usable saved: use the usual volumes */ }
    this.player.loop = true;
    this.loaded = this.load();
    document.addEventListener('visibilitychange', () => {
      if (!this.context) return;
      if (document.hidden) {
        this.player.pause();
        void this.context.suspend();
      } else {
        void this.context.resume();
        if (this.mood !== 'off') void this.player.play().catch(() => {});
      }
    });
  }

  /** Fetches the recordings early, so they are ready by the first click. */
  private async load() {
    const decoder = new OfflineAudioContext(2, 1, 48000), recordings = new Map<string, AudioBuffer>();
    await Promise.all(RECORDINGS.map(async (name) => {
      try {
        const file = await fetch(`${import.meta.env.BASE_URL}sounds/${name}.mp3`);
        recordings.set(name, await decoder.decodeAudioData(await file.arrayBuffer()));
      } catch (error) {
        console.warn(`Sound "${name}" did not load`, error); // the game carries on without it
      }
    }));
    return recordings;
  }

  /** Call from a click or key press. The game carries on silently if sound is unavailable. */
  start() {
    if (this.context) return void this.context.resume().catch(() => {});
    try {
      const context = this.context = new AudioContext({ latencyHint: 'interactive' });
      this.musicGain = new GainNode(context, { gain: 0 });
      this.musicTone = new BiquadFilterNode(context, { type: 'lowpass', frequency: 700, Q: 0.3 });
      new MediaElementAudioSourceNode(context, { mediaElement: this.player }).connect(this.musicTone).connect(this.musicGain);
      void this.loaded.then((recordings) => {
        this.mixer = new Mixer(context, recordings);
        this.musicGain!.connect(this.mixer.music);
        this.apply();
      });
    } catch (error) {
      console.warn('Sound is unavailable', error);
    }
  }

  private apply() {
    if (!this.context || !this.mixer) return;
    const now = this.context.currentTime, on = this.muted ? 0 : 1;
    this.mixer.out.gain.setTargetAtTime(on * this.volume.effects ** 1.6 * 1.6, now, 0.02);
    const share = { off: 0, waiting: 0.55, racing: 1, won: 0.8, lost: 0.8 }[this.mood];
    this.musicGain!.gain.setTargetAtTime(on * share * this.volume.music ** 1.6 * LOUDEST_MUSIC, now, 0.15);
    this.musicTone!.frequency.setTargetAtTime(this.mood === 'waiting' ? 700 : 20000, now, 0.12);
  }

  private tune(file: string, from = 0) {
    if (this.playing !== file) {
      this.playing = file;
      this.player.src = `${import.meta.env.BASE_URL}music/${file}.mp3`;
      this.player.currentTime = from;
    }
    void this.player.play().catch(() => {});
  }

  private tuneSong() {
    const { file, from } = SONGS[this.song];
    this.tune(file, from);
  }

  /** Sets the mood of the music. A new race gets the next song. */
  setMood(mood: Mood, newRace = false) {
    if (!this.context || (mood === this.mood && !newRace)) return;
    this.mood = mood;
    if (newRace) this.song = (this.song + 1) % SONGS.length;
    if (mood === 'off') this.player.pause();
    else if (mood === 'won') this.tune('result-win');
    else if (mood === 'lost') this.tune('result-end');
    else this.tuneSong();
    this.apply();
  }

  /** Skips to the next song and returns its title. */
  nextSong(): string {
    this.song = (this.song + 1) % SONGS.length;
    if (this.mood === 'waiting' || this.mood === 'racing') this.tuneSong();
    return SONGS[this.song].title;
  }

  setVolume(kind: 'effects' | 'music', volume: number) {
    this.volume[kind] = volume;
    this.muted = false;
    this.apply();
    try {
      localStorage.setItem(SAVED, JSON.stringify(this.volume));
    } catch { /* private window: volume is just not kept */ }
  }

  /** Returns true if sound is now on. */
  toggle(): boolean {
    this.muted = !this.muted;
    this.apply();
    return !this.muted;
  }

  update(moment: Moment) {
    if (!document.hidden) this.mixer?.update(moment);
  }

  honk(on: boolean) {
    this.mixer?.honk(on && !document.hidden);
  }

  play(name: Effect) {
    if (!document.hidden) this.mixer?.play(name);
  }
}
