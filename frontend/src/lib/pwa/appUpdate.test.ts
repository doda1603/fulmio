import { get } from '../store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AWAY_MS, FRESH_MS, mayReload, type Moment } from './appUpdate';

const moment: Moment = {
  visible: true,
  msSinceOpened: 3_000,
  touched: false,
  typed: false,
  dialogOpen: false,
  held: false,
  triedBefore: false
};

describe('mayReload', () => {
  it('lädt kurz nach dem Öffnen neu, solange niemand etwas getan hat', () => {
    expect(mayReload(moment)).toBe(true);
  });

  it.each([
    ['angetippt', { touched: true }],
    ['etwas eingegeben', { typed: true }],
    ['Dialog offen', { dialogOpen: true }],
    ['Seite hält etwas fest', { held: true }],
    ['für diese Version schon versucht', { triedBefore: true }],
    ['im Hintergrund', { visible: false }],
    ['schon länger offen', { msSinceOpened: FRESH_MS + 1 }]
  ])('wartet: %s', (_name, change) => {
    expect(mayReload({ ...moment, ...change })).toBe(false);
  });
});

describe('startAppUpdates', () => {
  const reload = vi.fn();
  const update = vi.fn(async () => {});
  let workerVersion: string;
  let container: EventTarget;
  let visibility: DocumentVisibilityState;
  let lib: typeof import('./appUpdate');
  let running: { stop(): void; pageChanged(): void } | null = null;

  /** Lets messages and promises through, the clock stands still meanwhile. */
  const settle = () => new Promise<void>((resolve) => setImmediate(() => setImmediate(resolve)));

  function show(state: DocumentVisibilityState) {
    visibility = state;
    document.dispatchEvent(new Event('visibilitychange'));
  }

  function takeOver(version: string) {
    workerVersion = version;
    container.dispatchEvent(new Event('controllerchange'));
    return settle();
  }

  beforeEach(async () => {
    vi.resetModules();
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    reload.mockClear();
    update.mockClear();
    sessionStorage.clear();
    document.body.innerHTML = '';
    workerVersion = '1';
    visibility = 'visible';
    container = Object.assign(new EventTarget(), {
      controller: {
        postMessage: (_data: unknown, [port]: MessagePort[]) => port.postMessage(workerVersion)
      },
      ready: Promise.resolve({ update })
    });
    vi.stubGlobal('navigator', { onLine: true, serviceWorker: container });
    vi.stubGlobal('location', { reload });
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    lib = await import('./appUpdate');
  });

  afterEach(() => {
    running?.stop();
    running = null;
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('fragt beim Start nach einer neuen Version und lässt eine aktuelle Seite stehen', async () => {
    running = lib.startAppUpdates('1');
    await settle();
    expect(update).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
    expect(get(lib.updateReady)).toBe(false);
  });

  it('lädt neu, sobald die neue Version übernimmt', async () => {
    running = lib.startAppUpdates('1');
    await settle();
    await takeOver('2');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('merkt es auch, wenn die neue Version schon vor dem Start übernommen hat', async () => {
    workerVersion = '2';
    running = lib.startAppUpdates('1');
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('lädt für dieselbe Version nur einmal von selbst neu', async () => {
    sessionStorage.setItem('app-update-reloaded', '2');
    workerVersion = '2';
    running = lib.startAppUpdates('1');
    await settle();
    expect(reload).not.toHaveBeenCalled();
    expect(get(lib.updateReady)).toBe(true);
  });

  it('zeigt nur den Hinweis, wenn schon jemand tippt, und lädt nach längerer Pause', async () => {
    running = lib.startAppUpdates('1');
    document.dispatchEvent(new Event('pointerdown'));
    await takeOver('2');
    expect(reload).not.toHaveBeenCalled();
    expect(get(lib.updateReady)).toBe(true);

    show('hidden');
    vi.setSystemTime(Date.now() + AWAY_MS - 1_000);
    show('visible');
    await settle();
    expect(reload).not.toHaveBeenCalled();

    show('hidden');
    vi.setSystemTime(Date.now() + AWAY_MS);
    show('visible');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('behält Eingaben auch nach einer Pause, bis eine andere Seite offen ist', async () => {
    running = lib.startAppUpdates('1');
    document.dispatchEvent(new Event('input'));
    await takeOver('2');
    show('hidden');
    vi.setSystemTime(Date.now() + AWAY_MS);
    show('visible');
    expect(reload).not.toHaveBeenCalled();

    running.pageChanged();
    show('hidden');
    vi.setSystemTime(Date.now() + AWAY_MS);
    show('visible');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('wartet, solange eine Seite etwas festhält', async () => {
    const release = lib.holdUpdate();
    const releaseOther = lib.holdUpdate();
    running = lib.startAppUpdates('1');
    release();
    release();
    await takeOver('2');
    expect(reload).not.toHaveBeenCalled();
    expect(get(lib.held)).toBe(true);

    releaseOther();
    expect(get(lib.held)).toBe(false);
    show('visible');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('lädt nicht neu, solange ein Geheimnis nur im Speicher liegt', async () => {
    running = lib.startAppUpdates('1', () => true);
    await takeOver('2');
    expect(reload).not.toHaveBeenCalled();
    expect(get(lib.updateReady)).toBe(true);
  });

  it('fragt beim Zurückkommen erneut, aber höchstens einmal in der Minute', async () => {
    running = lib.startAppUpdates('1');
    await settle();
    show('visible');
    await settle();
    expect(update).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 61_000);
    show('visible');
    await settle();
    expect(update).toHaveBeenCalledTimes(2);
  });
});
