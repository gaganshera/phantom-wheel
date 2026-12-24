import { SKIES, type SkyName, TOUR } from './game/skies';

/** Saved under the game's first name, so nobody loses their scores and settings. */
const SAVED = 'paper-steering-settings';

/** Choices kept on this computer between visits. */
export const settings = {
  sensitivity: 1,
  /** One sky for every race, or `tour` for a new one each time. */
  sky: 'tour' as SkyName | 'tour',
  /** How many races have been started, which decides where the tour has got to. */
  races: 0,
  /** Race against your fastest run. */
  ghost: true,
  /** Sound the horn with an open mouth. */
  mouth: true,
};

try {
  const saved = JSON.parse(localStorage.getItem(SAVED) ?? '{}');
  if (saved.sensitivity >= 0.6 && saved.sensitivity <= 1.8) settings.sensitivity = saved.sensitivity;
  if (saved.sky === 'tour' || Object.hasOwn(SKIES, saved.sky)) settings.sky = saved.sky;
  if (Number.isInteger(saved.races) && saved.races >= 0) settings.races = saved.races;
  for (const name of ['ghost', 'mouth'] as const) if (typeof saved[name] === 'boolean') settings[name] = saved[name];
} catch { /* nothing usable saved: use the usual settings */ }

export function saveSettings(changes: Partial<typeof settings>) {
  Object.assign(settings, changes);
  try {
    localStorage.setItem(SAVED, JSON.stringify(settings));
  } catch { /* private window: settings are just not kept */ }
}

/** The sky for the race that is about to start. */
export const nextSky = (): SkyName => (settings.sky === 'tour' ? TOUR[settings.races % TOUR.length] : settings.sky);

/** Moves the setting on to the next choice. */
export function changeSky() {
  const choices = ['tour', ...TOUR] as const;
  saveSettings({ sky: choices[(choices.indexOf(settings.sky) + 1) % choices.length] });
}

export const skyLabel = () => (settings.sky === 'tour' ? 'Changes every race' : SKIES[settings.sky].name);
