import { finalScore, POINTS, type Race } from './game/race';

export type Screen = 'home' | 'how' | 'settings' | 'pause' | 'results';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const calm = matchMedia('(prefers-reduced-motion: reduce)');

/** Shows one menu screen at a time. One choice is always selected, so arrow keys and Enter work throughout. */
export class Menus {
  private current: Screen | null = null;
  private behind: Screen = 'home';
  private readonly root = $('menus');

  constructor() {
    this.root.addEventListener('pointerover', (event) => {
      const button = (event.target as HTMLElement).closest('button');
      if (button && !button.disabled) button.focus({ preventScroll: true });
    });
  }

  get screen() {
    return this.current;
  }

  show(screen: Screen | null) {
    this.current = screen;
    this.root.hidden = screen === null;
    this.root.dataset.screen = screen ?? '';
    for (const section of this.root.querySelectorAll('section')) section.hidden = section.id !== screen;
    if (screen) document.querySelector<HTMLElement>(`#${screen} button`)?.focus({ preventScroll: true });
    else (document.activeElement as HTMLElement | null)?.blur();
  }

  /** Opens how to play or settings on top of the screen showing now. */
  open(screen: 'how' | 'settings') {
    if (this.current) this.behind = this.current;
    this.show(screen);
  }

  /** Returns false if there is nothing to go back to. */
  back(): boolean {
    if (this.current !== 'how' && this.current !== 'settings') return false;
    const left = this.current;
    this.show(this.behind);
    document.querySelector<HTMLElement>(`#${this.behind} [data-open=${left}]`)?.focus({ preventScroll: true });
    return true;
  }

  /** Moves the selection up or down. */
  move(step: 1 | -1) {
    const choices = [...document.querySelectorAll<HTMLElement>(`#${this.current} :is(button, input):not(:disabled)`)];
    const at = choices.indexOf(document.activeElement as HTMLElement);
    choices[at < 0 ? 0 : (at + step + choices.length) % choices.length]?.focus();
  }
}

export const ordinal = (n: number) => ['th', 'st', 'nd', 'rd'][n] ?? 'th';
export function clock(seconds: number) {
  const tenths = Math.floor(seconds * 10);
  return `${Math.floor(tenths / 600)}:${((tenths % 600) / 10).toFixed(1).padStart(4, '0')}`;
}
const number = (n: number) => n.toLocaleString('en');
const signed = (n: number) => `${n < 0 ? '−' : '+'}${number(Math.abs(n))}`;

export interface Best { score: number; time: number }
const SAVED = 'paper-steering-best';

export function readBest(): Best | null {
  try {
    const { score, time } = JSON.parse(localStorage.getItem(SAVED) ?? '{}');
    return Number.isFinite(score) && Number.isFinite(time) ? { score, time } : null;
  } catch { return null; }
}

/** Best results are kept on this computer. */
function saveBest(score: number, time: number) {
  const best = readBest();
  try {
    localStorage.setItem(SAVED, JSON.stringify({ score: Math.max(best?.score ?? 0, score), time: Math.min(best?.time ?? Infinity, time) }));
  } catch { /* private window: results are just not kept */ }
  return best;
}

export function showBest() {
  const best = readBest();
  $('best').hidden = !best;
  if (best) $('best').textContent = `Your best: ${number(best.score)} points, ${clock(best.time)}`;
}

function element(tag: string, text = '', className = '') {
  const made = document.createElement(tag);
  made.textContent = text;
  made.className = className;
  return made;
}

/** Fills in the results screen and saves the score. */
export function fillResults(race: Race, place: number, tracking: string) {
  const score = finalScore(place, race.stars, race.hits), best = saveBest(score, race.time);
  $('title').textContent = place === 1 ? 'You won!' : `You finished ${place}${ordinal(place)}`;
  $('text').textContent = !best ? `Your time was ${clock(race.time)}.`
    : race.time < best.time ? `${clock(race.time)} is your fastest race yet.`
      : `Your time was ${clock(race.time)}. Your best is ${clock(best.time)}.`;

  $('standings').replaceChildren(...race.results.map(({ name, paint, time }, i) => {
    const row = element('li', '', paint === null ? 'you' : ''), chip = element('i');
    chip.style.background = paint === null ? 'var(--accent)' : `#${paint.toString(16).padStart(6, '0')}`;
    row.style.animationDelay = `${150 + i * 70}ms`;
    row.append(element('b', String(i + 1)), chip, element('span', name), element('em', i ? `+${(time - race.results[0].time).toFixed(2)}` : clock(time)));
    return row;
  }));

  const points = (7 - place) * POINTS.place;
  const rows: [string, string][] = [
    [`Finished ${place}${ordinal(place)}`, signed(points)],
    [`${race.stars} ${race.stars === 1 ? 'star' : 'stars'}`, signed(race.stars * POINTS.star)],
    race.hits ? [`${race.hits} ${race.hits === 1 ? 'obstacle' : 'obstacles'} hit`, signed(race.hits * POINTS.hit)] : ['No obstacles hit', signed(POINTS.clean)],
  ];
  $('scores').replaceChildren(...rows.map(([name, value]) => {
    const row = element('div');
    row.append(element('dt', name), element('dd', value));
    return row;
  }));
  $('record').textContent = best && score <= best.score ? `Best ${number(best.score)}` : 'New best!';
  $('record').classList.toggle('new', !best || score > best.score);
  $('tracking').textContent = tracking;
  $('tracking').hidden = !tracking;
  return score;
}

/** Counts the total up from nothing. */
export function countUp(score: number) {
  const started = performance.now(), wait = calm.matches ? 0 : 600, length = calm.matches ? 1 : 900;
  const step = (now: number) => {
    const share = Math.max(0, Math.min(1, (now - started - wait) / length));
    $('total').textContent = number(Math.round(score * (1 - (1 - share) ** 3)));
    if (share < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
