type Counter = { count?: (hit: { path: string; title: string; event: true }) => void };

const NAMES = {
  'race-camera': 'Race started with the camera',
  'race-keys': 'Race started with arrow keys',
  'finish-camera': 'Race finished with the camera',
  'finish-keys': 'Race finished with arrow keys',
  'camera-failed': 'Camera refused or not working',
};

/** Tells the visitor counter that something happened. Quietly does nothing if the counter is blocked or not loaded. */
export function countEvent(path: keyof typeof NAMES) {
  try {
    (window as { goatcounter?: Counter }).goatcounter?.count?.({ path, title: NAMES[path], event: true });
  } catch {
    // The game matters more than the count.
  }
}
