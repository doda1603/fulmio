import { plural, t } from '@lingui/core/macro';
import { useEffect, useEffectEvent, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import { toast } from '$lib/ui/toast';
import { SHARE_CARD_SIZE } from '$lib/weather/shareCardCanvas';
import type { ShareDayChoice } from '$lib/weather/shareDay';
import { DEFAULT_SHARE_PARTS, SHARE_FORECAST_RANGES, type ShareForecastRange } from '$lib/weather/shareForecast';
import { startShareSession, type ShareMode, type SharePreview, type ShareSession } from '$lib/weather/shareSession';
import { buildShareText, canShareImages, shareImages, shareText } from '$lib/weather/shareWeather';
import type { WeatherData } from '$lib/weather/types';
import { BottomSheet, SheetBody, SheetFooter, SheetHeader } from '../ui/BottomSheet';
import { Icon } from '../ui/Icon';

interface Props {
  open: boolean;
  onClose: () => void;
  weatherData: WeatherData;
}

/** View, period, times of day and day are kept for the next opening */
interface Choice {
  mode: ShareMode;
  range: ShareForecastRange;
  parts: Record<ShareForecastRange, boolean>;
  dayKey: string | null;
}

/** What has been drawn and loaded since opening, images per selection */
interface View {
  rendered: Record<string, SharePreview>;
  failed: Record<string, true>;
  dayCounts: Record<string, number>;
  dayChoices: ShareDayChoice[];
  consensus: 'loading' | 'ok' | 'failed';
}

const DESCRIPTIONS: Record<ShareMode, string> = {
  now: t`Das Wetter von jetzt als Bild`,
  forecast: t`Die nächsten Tage als Bild`,
  day: t`Ein Tag genau als Bild`,
};

const segmentClass = (active: boolean) =>
  `min-h-10 rounded-full px-2 text-sm font-semibold transition-colors ${
    active
      ? 'bg-white text-gray-900 shadow-sm dark:bg-gray-700 dark:text-white'
      : 'text-gray-600 hover:text-gray-900 dark:text-gray-300 dark:hover:text-white'
  }`;

const chipClass = (active: boolean) =>
  `rounded-full px-3 text-sm font-semibold tabular-nums transition-colors ${
    active
      ? 'bg-gray-900 text-white dark:bg-white dark:text-gray-900'
      : 'text-gray-700 ring-1 ring-inset ring-gray-300 hover:bg-gray-100 dark:text-gray-200 dark:ring-white/15 dark:hover:bg-white/10'
  }`;

export function ShareSheet({ open, onClose, weatherData }: Props) {
  const [choice, setChoice] = useState<Choice>({ mode: 'now', range: 7, parts: { ...DEFAULT_SHARE_PARTS }, dayKey: null });

  // At <body>: the frame of the weather page is a stacking context (`isolate`), in there
  // the sheet would stay below the bottom navigation.
  return createPortal(
    <div>
      <BottomSheet open={open} onClose={onClose} panelClass="font-weather">
        <ShareContents choice={choice} setChoice={setChoice} onClose={onClose} weatherData={weatherData} />
      </BottomSheet>
    </div>,
    document.body,
  );
}

interface ContentsProps extends Omit<Props, 'open'> {
  choice: Choice;
  setChoice: Dispatch<SetStateAction<Choice>>;
}

/** Built anew with every opening, and with it the session that draws the pictures */
function ShareContents({ choice, setChoice, onClose, weatherData }: ContentsProps) {
  const { mode, range, dayKey } = choice;
  const [view, setView] = useState<View>({ rendered: {}, failed: {}, dayCounts: {}, dayChoices: [], consensus: 'loading' });
  const session = useRef<ShareSession | null>(null);
  const dayStrip = useRef<HTMLDivElement>(null);

  const withParts = range === 3 || choice.parts[range];
  const key =
    mode === 'now' ? 'now' : mode === 'forecast' ? `forecast-${range}-${withParts ? 'parts' : 'compact'}` : `day-${dayKey ?? ''}`;
  const current = view.rendered[key] ?? null;
  const status = current ? 'ready' : view.failed[key] ? 'failed' : 'rendering';
  const shortOfDays = mode === 'forecast' && view.dayCounts[key] !== undefined && view.dayCounts[key] < range;
  const textReady = mode === 'now' || Boolean(current?.text);

  // Placeholder in the shape of the expected image, so the sheet does not jump when switching
  const aspect =
    current?.images[0] ?? (mode === 'now' || mode === 'day' || range === 3 ? SHARE_CARD_SIZE : { width: 1080, height: 1920 });

  // Without a share menu for files (desktop), the images are saved
  const shareable = current ? canShareImages(current.images) : true;
  const imageCount = current?.images.length ?? (mode === 'forecast' && range === 14 && withParts ? 2 : 1);

  const change = (next: Partial<Choice>) => setChoice((last) => ({ ...last, ...next }));

  const startSession = useEffectEvent(() =>
    startShareSession(weatherData, {
      onConsensus(consensus, { choices, standard }) {
        setView((last) => ({ ...last, consensus, dayChoices: choices }));
        setChoice((last) => (last.dayKey && choices.some((day) => day.key === last.dayKey) ? last : { ...last, dayKey: standard }));
      },
      onDayCount: (wanted, count) => setView((last) => ({ ...last, dayCounts: { ...last.dayCounts, [wanted]: count } })),
      onPreview: (wanted, preview) => setView((last) => ({ ...last, rendered: { ...last.rendered, [wanted]: preview } })),
      onFailed: (wanted) => setView((last) => ({ ...last, failed: { ...last.failed, [wanted]: true } })),
    }),
  );
  useEffect(() => {
    const running = startSession();
    session.current = running;
    return () => {
      session.current = null;
      running.stop();
    };
  }, []);

  // Each selection is only drawn once it is chosen. The image is then ready when
  // someone taps "Bild teilen": after an `await`, Safari would no longer allow the share menu.
  useEffect(() => {
    session.current?.draw({ key, mode, range, parts: withParts, dayKey });
  }, [key, mode, range, withParts, dayKey]);

  // Keep the selected day visible in the strip
  useEffect(() => {
    if (mode !== 'day' || !dayKey) return;
    dayStrip.current?.querySelector<HTMLElement>(`[data-day="${dayKey}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [mode, dayKey, view.dayChoices]);

  async function sendImage() {
    if (!current) return;
    const result = await shareImages(current.images);
    if (result === 'downloaded') toast.success(current.images.length > 1 ? t`Bilder gespeichert` : t`Bild gespeichert`);
    if (result === 'shared' || result === 'downloaded') onClose();
  }

  async function sendText() {
    const text = mode === 'now' ? buildShareText(weatherData) : current?.text;
    if (!text) return;
    const result = await shareText(text);
    if (result === 'copied') toast.success(t`Wettertext kopiert`);
    else if (result === 'failed') toast.error(t`Teilen hat nicht geklappt`);
    if (result === 'shared' || result === 'copied') onClose();
  }

  return (
    <>
      <SheetHeader title={t`Wetter teilen`} description={DESCRIPTIONS[mode]} />
      <SheetBody>
        <div className="pb-1">
          <div className="grid grid-cols-3 gap-1 rounded-full bg-gray-100 p-1 dark:bg-white/10" role="group" aria-label={t`Was teilen`}>
            <button type="button" className={segmentClass(mode === 'now')} aria-pressed={mode === 'now'} onClick={() => change({ mode: 'now' })}>
              {t`Jetzt`}
            </button>
            <button
              type="button"
              className={segmentClass(mode === 'forecast')}
              aria-pressed={mode === 'forecast'}
              onClick={() => change({ mode: 'forecast' })}
            >
              {t`Vorhersage`}
            </button>
            <button type="button" className={segmentClass(mode === 'day')} aria-pressed={mode === 'day'} onClick={() => change({ mode: 'day' })}>
              {t`Ein Tag`}
            </button>
          </div>

          {mode === 'forecast' && (
            <>
              <div className="mt-3 grid grid-cols-3 gap-2" role="group" aria-label={t`Zeitraum`}>
                {SHARE_FORECAST_RANGES.map((days) => (
                  <button
                    key={days}
                    type="button"
                    className={`${chipClass(range === days)} min-h-10`}
                    aria-pressed={range === days}
                    onClick={() => change({ range: days })}
                  >
                    {t`${days} Tage`}
                  </button>
                ))}
              </div>
              {range !== 3 && (
                <div className="mt-3 flex min-h-11 items-center justify-between gap-3">
                  <span className="min-w-0">
                    <span id="share-parts-label" className="block text-sm font-semibold text-gray-900 dark:text-white">
                      {t`Tageszeiten`}
                    </span>
                    <span className="block text-xs text-gray-500 dark:text-gray-400">
                      {range === 14 && withParts ? t`Zwei Bilder, je eine Woche` : t`Morgens, mittags, abends, nachts`}
                    </span>
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={withParts}
                    aria-labelledby="share-parts-label"
                    onClick={() => change({ parts: { ...choice.parts, [range]: !choice.parts[range] } })}
                    className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${
                      withParts ? 'bg-gray-900 dark:bg-white' : 'bg-gray-300 dark:bg-white/20'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 left-0.5 h-6 w-6 rounded-full bg-white shadow transition-transform dark:bg-gray-900 ${
                        withParts ? 'translate-x-5' : ''
                      }`}
                    />
                  </button>
                </div>
              )}
            </>
          )}
          {mode === 'day' && (
            <div
              ref={dayStrip}
              className="-mx-5 mt-3 flex gap-2 overflow-x-auto px-5 pb-1 [scrollbar-width:none]"
              role="group"
              aria-label={t`Tag`}
            >
              {view.dayChoices.length === 0 && (
                <span className="flex min-h-12 items-center text-sm text-gray-500 dark:text-gray-400">{t`Tage werden geladen …`}</span>
              )}
              {view.dayChoices.map((day) => (
                <button
                  key={day.key}
                  type="button"
                  data-day={day.key}
                  className={`${chipClass(dayKey === day.key)} flex min-h-12 shrink-0 flex-col items-center justify-center leading-tight`}
                  aria-pressed={dayKey === day.key}
                  onClick={() => change({ dayKey: day.key })}
                >
                  <span>{day.label}</span>
                  <span className="text-[11px] font-medium opacity-70">{day.dateLabel}</span>
                </button>
              ))}
            </div>
          )}

          <div className="mt-4">
            {current && current.images.length > 1 ? (
              <div
                className="-mx-5 flex snap-x snap-mandatory gap-3 overflow-x-auto px-5 pb-1 [scrollbar-width:none]"
                role="group"
                aria-label={t({ message: `${current.images.length} Bilder`, context: 'pictures to share' })}
              >
                {current.images.map((image, i) => (
                  <figure key={image.url} className="shrink-0 snap-center first:ml-auto last:mr-auto">
                    <img
                      src={image.url}
                      alt={i === 0 ? current.alt : ''}
                      width={image.width}
                      height={image.height}
                      className="block rounded-2xl shadow-lg ring-1 ring-black/5"
                      style={{ width: `min(15rem, calc(50dvh * ${image.width} / ${image.height}))` }}
                    />
                    <figcaption className="mt-1.5 text-center text-xs text-gray-500 dark:text-gray-400">
                      {t`Bild ${i + 1} von ${current.images.length}`}
                    </figcaption>
                  </figure>
                ))}
              </div>
            ) : (
              <div
                className="mx-auto overflow-hidden rounded-2xl bg-slate-800 shadow-lg ring-1 ring-black/5"
                style={{
                  aspectRatio: `${aspect.width} / ${aspect.height}`,
                  width: `min(17rem, calc(50dvh * ${aspect.width} / ${aspect.height}))`,
                }}
              >
                {current ? (
                  <img
                    src={current.images[0].url}
                    alt={current.alt}
                    width={current.images[0].width}
                    height={current.images[0].height}
                    className="block h-full w-full"
                  />
                ) : status === 'failed' ? (
                  <p className="flex h-full items-center justify-center px-6 text-center text-sm text-slate-200">
                    {t`Das Bild ließ sich nicht erstellen.`} {mode === 'now' && t`Als Text geht es trotzdem.`}
                  </p>
                ) : (
                  <div className="flex h-full w-full animate-pulse items-end justify-center bg-slate-700 p-4" role="status">
                    <span className="text-center text-xs text-slate-200">
                      {mode !== 'now' && view.consensus === 'loading'
                        ? t`Konsens aus drei Wettermodellen wird berechnet …`
                        : t`Bild wird erstellt …`}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          {mode !== 'now' && view.consensus === 'failed' ? (
            <p className="mt-2 text-center text-xs text-gray-500 dark:text-gray-400">
              {t`Der Konsens ließ sich nicht laden, die Werte kommen aus einem Wettermodell.`}
            </p>
          ) : (
            shortOfDays && (
              <p className="mt-2 text-center text-xs text-gray-500 dark:text-gray-400">
                {plural(view.dayCounts[key], { one: 'Die Daten reichen nur für # Tag.', other: 'Die Daten reichen nur für # Tage.' })}
              </p>
            )
          )}
        </div>
      </SheetBody>
      <SheetFooter>
        <button
          type="button"
          onClick={sendImage}
          disabled={status !== 'ready'}
          className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-gray-900 px-4 text-sm font-semibold text-white transition-colors enabled:hover:bg-gray-700 disabled:opacity-50 dark:bg-white dark:text-gray-900 dark:enabled:hover:bg-gray-200"
        >
          <Icon name={shareable ? 'export' : 'arrow-line-down'} className="h-[18px] w-[18px]" />
          {shareable ? (imageCount > 1 ? t`Beide teilen` : t`Bild teilen`) : imageCount > 1 ? t`Beide speichern` : t`Bild speichern`}
        </button>
        <button
          type="button"
          onClick={sendText}
          disabled={!textReady}
          className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-full px-4 text-sm font-semibold text-gray-800 ring-1 ring-inset ring-gray-300 transition-colors enabled:hover:bg-gray-100 disabled:opacity-50 dark:text-gray-100 dark:ring-white/15 dark:enabled:hover:bg-white/10"
        >
          <Icon name="chat-centered-text" className="h-[18px] w-[18px]" />
          {t`Als Text teilen`}
        </button>
      </SheetFooter>
    </>
  );
}
