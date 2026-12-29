import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PUSH_PREFERENCES, type PushPreferences } from './pushPreferences';
import { createPushPreferencesSaver, PUSH_SAVE_DELAY_MS } from './pushPreferencesSaver';

const at = (report_time: string): PushPreferences => ({ ...DEFAULT_PUSH_PREFERENCES, report_time });

describe('createPushPreferencesSaver', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  /** Responses only arrive when the test provides them. */
  function setup() {
    const sent: { prefs: PushPreferences; answer: (ok: boolean) => void }[] = [];
    const onFailed = vi.fn();
    const saver = createPushPreferencesSaver(
      (prefs) => new Promise((answer) => sent.push({ prefs, answer })),
      onFailed,
    );
    return { saver, sent, onFailed };
  }

  it('sendet nach der Pause nur den letzten Stand', async () => {
    const { saver, sent } = setup();
    saver.schedule(at('06:00'));
    await vi.advanceTimersByTimeAsync(PUSH_SAVE_DELAY_MS - 1);
    saver.schedule(at('07:00'));
    await vi.advanceTimersByTimeAsync(PUSH_SAVE_DELAY_MS - 1);
    expect(sent).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent.map((s) => s.prefs.report_time)).toEqual(['07:00']);
  });

  it('wartet mit der nächsten Anfrage auf die Antwort der laufenden', async () => {
    const { saver, sent } = setup();
    saver.schedule(at('06:00'));
    await vi.advanceTimersByTimeAsync(PUSH_SAVE_DELAY_MS);
    saver.schedule(at('07:00'));
    await vi.advanceTimersByTimeAsync(PUSH_SAVE_DELAY_MS);
    expect(sent).toHaveLength(1);
    sent[0].answer(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(sent.map((s) => s.prefs.report_time)).toEqual(['06:00', '07:00']);
  });

  it('sendet beim Verlassen sofort, aber nur Offenes', async () => {
    const { saver, sent } = setup();
    saver.leave();
    expect(sent).toHaveLength(0);
    saver.schedule(at('06:00'));
    saver.leave();
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(PUSH_SAVE_DELAY_MS * 2);
    expect(sent).toHaveLength(1);
  });

  it('meldet, was der Server nicht annimmt', async () => {
    const { saver, sent, onFailed } = setup();
    saver.schedule(at('06:00'));
    saver.leave();
    sent[0].answer(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(onFailed).toHaveBeenCalledOnce();
  });
});
