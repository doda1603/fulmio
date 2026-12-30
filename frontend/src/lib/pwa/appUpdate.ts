// Brings a new version onto the screen without restarting the app several times.
//
// The service worker answers every start from its cache, so the page that opens is always the
// version of last time. The new one is loaded meanwhile and takes over in the background, but the
// page on screen stays old until something reloads it. That is what happens here: by itself right
// after opening the app or coming back to it, as long as nobody has touched anything yet,
// otherwise on a tap on UpdateNotice.tsx.

import { writable, type Readable } from '../store';

/** How long after opening the app a reload still feels like part of the start */
export const FRESH_MS = 20_000;
/** Coming back after this long counts as opening the app. Shorter trips (camera, copying a code) do not. */
export const AWAY_MS = 5 * 60_000;
/** Do not ask the server more often than this, however often the app is opened */
const CHECK_GAP_MS = 60_000;
const CHECK_INTERVAL_MS = 15 * 60_000;
const ANSWER_TIMEOUT_MS = 5_000;
const RELOADED_KEY = 'app-update-reloaded';

export interface Moment {
  visible: boolean;
  /** Since the app was opened or somebody came back to it */
  msSinceOpened: number;
  /** Tapped, scrolled or pressed a key since then */
  touched: boolean;
  /** Entered something on the current page */
  typed: boolean;
  dialogOpen: boolean;
  /** A page holds something that a reload would lose, see holdUpdate */
  held: boolean;
  /** This version was already reloaded for once, and the page is still not up to date */
  triedBefore: boolean;
}

/** Whether the page may reload without asking. */
export function mayReload(moment: Moment): boolean {
  if (moment.held || moment.typed || moment.dialogOpen || moment.triedBefore) return false;
  return moment.visible && !moment.touched && moment.msSinceOpened <= FRESH_MS;
}

const ready = writable(false);
/** A newer version is loaded, this page still shows the old one */
export const updateReady: Readable<boolean> = ready;

let holds = 0;
const holding = writable(false);
/** Whether anybody holds the page right now, see holdUpdate */
export const held: Readable<boolean> = holding;
let waiting: (() => void) | null = null;

/**
 * Keeps the page from reloading by itself while it holds something only in memory (an
 * opened Finanzplan). Returns the release, so it fits `onMount(holdUpdate)` and `$effect`.
 */
export function holdUpdate(): () => void {
  holds++;
  holding.set(true);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holding.set(--holds > 0);
    if (holds > 0 || !waiting) return;
    const run = waiting;
    waiting = null;
    run();
  };
}

/** Runs `reload` at once (true), or when the last hold is released (false). Only the latest one waits, null calls it off. */
export function afterHolds(reload: (() => void) | null): boolean {
  if (reload && holds > 0) {
    waiting = reload;
    return false;
  }
  waiting = null;
  reload?.();
  return true;
}

/** Tells which build the active service worker belongs to, null without a worker or an answer. */
function workerVersion(): Promise<string | null> {
  const worker = navigator.serviceWorker.controller;
  if (!worker) return Promise.resolve(null);
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    const finish = (version: string | null) => {
      clearTimeout(timer);
      port1.close();
      resolve(version);
    };
    // Workers from before this exchange never answer
    const timer = setTimeout(() => finish(null), ANSWER_TIMEOUT_MS);
    port1.onmessage = (event) => finish(typeof event.data === 'string' ? event.data : null);
    worker.postMessage({ type: 'VERSION' }, [port2]);
  });
}

export interface AppUpdates {
  /** A different page is on screen, what was typed on the last one no longer counts */
  pageChanged(): void;
  stop(): void;
}

/**
 * @param pageVersion The build this page comes from
 * @param keepsSecret Whether the session holds a key that a reload would lose
 */
export function startAppUpdates(pageVersion: string, keepsSecret: () => boolean = () => false): AppUpdates {
  if (!('serviceWorker' in navigator)) return { pageChanged() {}, stop() {} };

  const listeners = new AbortController();
  const { signal } = listeners;
  let newVersion: string | null = null;
  let openedAt = Date.now();
  let hiddenAt: number | null = null;
  let checkedAt = 0;
  let touched = false;
  let typed = false;

  function reloadIfFine() {
    if (!newVersion || signal.aborted) return;
    const fine = mayReload({
      visible: document.visibilityState === 'visible',
      msSinceOpened: Date.now() - openedAt,
      touched,
      typed,
      dialogOpen: document.querySelector('[role="dialog"], dialog[open]') !== null,
      held: holds > 0 || keepsSecret(),
      triedBefore: sessionStorage.getItem(RELOADED_KEY) === newVersion
    });
    if (!fine) return;
    sessionStorage.setItem(RELOADED_KEY, newVersion);
    location.reload();
  }

  /** The worker in charge belongs to another build than this page: The new version is ready. */
  async function compare() {
    const version = await workerVersion();
    if (!version || version === pageVersion) return;
    newVersion = version;
    ready.set(true);
    reloadIfFine();
  }

  async function check() {
    if (!navigator.onLine || Date.now() - checkedAt < CHECK_GAP_MS) return;
    checkedAt = Date.now();
    try {
      const registration = await navigator.serviceWorker.ready;
      await registration.update();
    } catch {
      // No connection after all, the next check tries again
    }
  }

  function onVisibility() {
    if (document.visibilityState !== 'visible') {
      hiddenAt = Date.now();
      return;
    }
    if (hiddenAt !== null && Date.now() - hiddenAt >= AWAY_MS) {
      openedAt = Date.now();
      touched = false;
    }
    hiddenAt = null;
    reloadIfFine();
    void compare();
    void check();
  }

  const onTouch = () => (touched = true);
  const passive = { signal, capture: true, passive: true };
  document.addEventListener('pointerdown', onTouch, passive);
  document.addEventListener('wheel', onTouch, passive);
  document.addEventListener('keydown', onTouch, passive);
  // Also arrives from within the shadow DOM of the Finanzplan
  document.addEventListener('input', () => (typed = true), passive);
  document.addEventListener('visibilitychange', onVisibility, { signal });
  window.addEventListener('online', () => void check(), { signal });
  navigator.serviceWorker.addEventListener('controllerchange', () => void compare(), { signal });
  const interval = setInterval(() => {
    if (document.visibilityState === 'visible') void check();
  }, CHECK_INTERVAL_MS);

  // The worker may have taken over before this page was listening
  void compare();
  void check();

  return {
    pageChanged: () => void (typed = false),
    stop() {
      listeners.abort();
      clearInterval(interval);
    }
  };
}
