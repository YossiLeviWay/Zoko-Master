// After a save in the app the server is told once, a few seconds later, that the Drive files may be behind.
// Best effort: the server also checks by itself, so a failure here is never shown and never blocks a save.
export const PING_DELAY = 4000;
let timer = null;
let waiting = null;

async function send({ schoolId, structure }) {
  const { pingDriveSync } = await import('../services/driveSyncService.js');
  await pingDriveSync(schoolId, structure);
}

export function driveSyncChanged(schoolId, { structure = false, deliver = send, delay = PING_DELAY } = {}) {
  if (!schoolId || typeof window === 'undefined') return;
  waiting = { schoolId, structure: structure || Boolean(waiting?.schoolId === schoolId && waiting.structure) };
  clearTimeout(timer);
  timer = setTimeout(() => {
    const next = waiting;
    waiting = null;
    Promise.resolve().then(() => deliver(next)).catch(() => undefined);
  }, delay);
}
