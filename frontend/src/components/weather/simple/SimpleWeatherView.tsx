import { t } from '@lingui/core/macro';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  CONSENSUS_RECOMPUTE_DEBOUNCE_MS,
  consensusFetchOptionsFromStore,
  consensusLocationKey,
  consensusWeightsStore,
  storeWeightFingerprint,
} from '$lib/consensusWeightsService';
import { useMediaQuery } from '$lib/react/useMediaQuery';
import { useStore } from '$lib/react/useStore';
import { minuteClock } from '$lib/weather/clock';
import { buildSunArc } from '$lib/weather/dayOverview';
import { buildEverydayTips } from '$lib/weather/everydayTips';
import { buildHomeTips } from '$lib/weather/homeTips';
import type { HourlyMiniTimelinePoint } from '$lib/weather/hourlyMiniTimeline';
import type { OfficialWarningsStatus, OfficialWeatherWarning } from '$lib/weather/officialWarnings';
import { isPrecipAround, precipMotionAt } from '$lib/weather/precipMotion';
import { buildPrecipOutlook } from '$lib/weather/precipOutlook';
import { mergeConsensusDaily } from '$lib/weather/simpleForecast';
import { withConsensusHours } from '$lib/weather/simpleHours';
import { saveConsensusHours } from '$lib/weather/storedConsensusHours';
import type { WeatherData } from '$lib/weather/types';
import { getNowHourIndex, type ForecastSlotSelection } from '$lib/weather/virtualCurrent';
import { scrollToWeatherSection } from '$lib/weather/weatherAtAGlance';
import { buildWinterOutlook } from '$lib/weather/winter';
import type { WorldStage } from '$lib/weather/world/stage';
import { WeatherService, type ConsensusData } from '$lib/weatherService';
import { AirQuality } from '../../AirQuality';
import { EnsembleChartSection } from '../../EnsembleChartSection';
import { ActivityFinder } from '../ActivityFinder';
import { DepthSection } from '../DepthSection';
import { ForecastSkillCard } from '../ForecastSkillCard';
import { NowcastRadarMap } from '../NowcastRadarMap';
import { OutlookNote } from '../OutlookNote';
import { PlaceNotices } from '../PlaceNotices';
import { StationReading } from '../StationReading';
import { TideSection } from '../TideSection';
import { WeatherCollapsibleSection } from '../WeatherCollapsibleSection';
import { WeatherWarningsPanel } from '../WeatherWarningsPanel';
import { WinterCard } from '../WinterCard';
import { NatureOutlook } from '../world/NatureOutlook';
import { WeatherHero } from '../world/WeatherHero';
import { YesterdayNote } from '../YesterdayNote';
import { SimpleDailyList } from './SimpleDailyList';
import { SimpleDayCard } from './SimpleDayCard';
import { SimpleRainCard } from './SimpleRainCard';
import { SimpleTipsCard } from './SimpleTipsCard';
import { SimpleTodayTiles } from './SimpleTodayTiles';
import css from './SimpleWeatherView.module.css';

interface Props {
  weatherData: WeatherData;
  /** landscape behind the page and the hours it runs through */
  stage: WorldStage;
  points: HourlyMiniTimelinePoint[];
  officialWarnings: OfficialWeatherWarning[];
  warningsStatus: OfficialWarningsStatus;
  severeMode?: boolean;
  /** there is tide data for the place */
  hasTides?: boolean;
  /** hour chosen in the header, null = now */
  selectedSlot: ForecastSlotSelection;
  onSlotSelect: (slot: ForecastSlotSelection) => void;
  /** Data with the hours this view shows: the page sky follows them */
  onHourlyData?: (data: WeatherData) => void;
  /** A large chart is open: the landscape behind it may draw less often */
  onHeavyChart?: (open: boolean) => void;
}

const DAY_CARD_FLASH_MS = 2000;

export function SimpleWeatherView({
  weatherData,
  stage,
  points,
  officialWarnings,
  warningsStatus,
  severeMode = false,
  hasTides = false,
  selectedSlot,
  onSlotSelect,
  onHourlyData,
  onHeavyChart,
}: Props) {
  const now = useStore(minuteClock);
  const { latitude: lat, longitude: lon, timezone } = weatherData.location;
  // Expanded hours and days belong to the place and close when the place changes
  const locationKey = `${lat.toFixed(4)},${lon.toFixed(4)}`;

  const { consensus, status: consensusStatus } = useConsensus(lat, lon, locationKey);
  const consensusHourly = useConsensusHours(weatherData, consensus, locationKey);

  const nowIndex = getNowHourIndex(weatherData, now);
  const hourlyData = useMixedHours(weatherData, consensusHourly);
  // Reported when what they are calculated from changes: the page then redraws
  const reportHours = useEffectEvent(() => onHourlyData?.(hourlyData));
  useEffect(() => reportHours(), [weatherData, consensusHourly, nowIndex]);

  // Everyday tips; the clothing tip complements the sentence in the hero
  const tips = [...buildEverydayTips(hourlyData, now), ...buildHomeTips(hourlyData, now)];
  const dailyData = mergeConsensusDaily(weatherData, consensus);
  // Only if snow is lying or coming, or icy surfaces threaten
  const winter = buildWinterOutlook(hourlyData, now);

  // From desktop width, the rain radar is open in the main column instead of behind the rain card's button
  const desktop = useMediaQuery('(min-width: 1024px)');
  const radarSteps = weatherData.nowcastSteps ?? [];
  const showDesktopRadar = desktop && radarSteps.length > 0;

  // Rain in sight (radar or the next two hours): rain card directly below "Jetzt"
  const rainSoon =
    isPrecipAround(weatherData.precipInsight) ||
    (buildPrecipOutlook(weatherData, now.getTime())?.steps ?? []).some((step) => Number.isFinite(step.rateMmH) && step.rateMmH >= 0.1);

  const [dayCard, dayCardFlash, showDayCard] = useDayCardJump();
  // The card only exists with sun times, otherwise the sky stays purely decorative
  const hasDayCard = buildSunArc(weatherData, now) !== null;

  // "Wie sicher ist das?" on a day of the list: opens the chart of all runs with this
  // day. The selection carries its place, after a change no day is highlighted anymore.
  const [pickedDay, setPickedDay] = useState<{ place: string; dateKey: string } | null>(null);

  function showCertainty(dateKey: string) {
    // Highlight first, then jump: the jump expands the section and measures it
    flushSync(() => setPickedDay({ place: locationKey, dateKey }));
    scrollToWeatherSection('section-ensemble');
  }

  const warnings = <WeatherWarningsPanel warnings={officialWarnings} status={warningsStatus} compact />;
  const layout = [css['sw-layout'], 'wx-stagger', showDesktopRadar && css['has-radar'], rainSoon && css['rain-first'], winter && css['has-winter']].filter(Boolean).join(' ');

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Severe weather comes above everything, otherwise the landscape comes first */}
      {severeMode && <div className="pt-3">{warnings}</div>}

      <WeatherHero
        key={locationKey}
        weatherData={hourlyData}
        dailyData={dailyData}
        points={points}
        stage={stage}
        selectedSlot={selectedSlot}
        onSlotSelect={onSlotSelect}
        advice={tips.find((tip) => tip.id === 'wear') ?? null}
        onOrbSelect={hasDayCard ? showDayCard : undefined}
      />

      {/* From here on the content is in front of the nature show and takes on its colors */}
      <div className="wx-below space-y-4 sm:space-y-5">
        {!severeMode && warnings}

        <PlaceNotices weatherData={weatherData} hourlyData={hourlyData} officialWarnings={officialWarnings} />

        {/* Clear view of the show, as soon as the lake slides out of the picture */}
        <NatureOutlook stage={stage} caption />

        <div className="flex flex-col gap-2 lg:flex-row lg:flex-wrap">
          <YesterdayNote lat={lat} lon={lon} />
          <OutlookNote weatherData={hourlyData} />
          <StationReading lat={lat} lon={lon} timezone={timezone} />
        </div>

        {/* Grid per device (SimpleWeatherView.module.css): phone one column in reading order, from
            tablet up pairs of cards, on desktop the rain radar is open next to the daily list */}
        <div className={layout}>
          <div className={`${css['sw-daily']} ${css['sw-fill']}`}>
            <SimpleDailyList
              key={locationKey}
              weatherData={weatherData}
              consensus={consensus}
              consensusHourly={consensusHourly}
              hourlyData={hourlyData}
              consensusStatus={consensusStatus}
              initialDays={7}
              onCertainty={showCertainty}
            />
          </div>
          <div className={`${css['sw-rain']} ${css['sw-fill']}`}>
            <SimpleRainCard weatherData={weatherData} showMapToggle={!showDesktopRadar} />
          </div>
          {showDesktopRadar && (
            <div className={css['sw-radar']} id="section-radar">
              <NowcastRadarMap key={locationKey} lat={lat} lon={lon} steps={radarSteps} motion={precipMotionAt(weatherData, nowIndex)} />
            </div>
          )}
          {winter && (
            <div className={css['sw-winter']}>
              <WinterCard outlook={winter} timezone={timezone} elevation={weatherData.location.elevation} />
            </div>
          )}
          <div className={`${css['sw-tips']} ${css['sw-fill']}`}>
            <SimpleTipsCard tips={tips} />
          </div>
          <div className={css['sw-outlook']}>
            <NatureOutlook stage={stage} />
          </div>
          <div className={`${css['sw-activity']} ${css['sw-fill']}`}>
            <ActivityFinder weatherData={hourlyData} />
          </div>
          {/* From tablet up, a column next to the four tiles: sun, below it air quality, tides and
              water depth. On the phone it dissolves, and everything except the sun moves after the tiles. */}
          <div className={css['sw-daycol']}>
            <div className={`${css['sw-day']} ${dayCardFlash ? css['sw-flash'] : ''}`} ref={dayCard} tabIndex={-1}>
              <SimpleDayCard weatherData={hourlyData} />
            </div>
            <AirQuality weatherData={weatherData} />
            {hasTides && (
              <WeatherCollapsibleSection
                title={t`Gezeiten`}
                subtitle={t`Hoch- und Niedrigwasser`}
                icon="waves"
                iconClass="bg-cyan-50 dark:bg-cyan-900/30 text-cyan-600 dark:text-cyan-400"
              >
                <TideSection weatherData={weatherData} />
              </WeatherCollapsibleSection>
            )}
            <DepthSection weatherData={weatherData} />
          </div>
          <div className={css['sw-tiles']}>
            <SimpleTodayTiles weatherData={weatherData} />
          </div>
        </div>

        {/* All runs of the ensemble; while collapsed, nothing is fetched */}
        <div id="section-ensemble">
          <WeatherCollapsibleSection
            sectionId="section-ensemble"
            title={t`Wie sicher ist das?`}
            subtitle={t`Alle Rechnungen für die nächsten 15 Tage in einem Diagramm`}
            icon="chart-line"
            iconClass="bg-indigo-50 text-indigo-600 dark:bg-indigo-900/30 dark:text-indigo-300"
            onToggle={onHeavyChart}
          >
            <EnsembleChartSection lat={lat} lon={lon} timeZone={timezone} dayKey={pickedDay?.place === locationKey ? pickedDay.dateKey : null} />
          </WeatherCollapsibleSection>
        </div>

        {/* Only with a weather station nearby, otherwise the space stays empty */}
        <ForecastSkillCard lat={lat} lon={lon} timezone={timezone} />

        {/* The whole picture once more at the end; its ground blends into the footer */}
        <NatureOutlook stage={stage} finale />
      </div>
    </div>
  );
}

interface Consensus {
  /** null until it is there: daily list and high/low then show the values of the chosen model */
  consensus: ConsensusData | null;
  status: 'loading' | 'ok' | 'failed';
}

/** Daily consensus for the place, with the weights from the settings */
function useConsensus(lat: number, lon: number, key: string): Consensus {
  const weights = useStore(consensusWeightsStore);
  const ready = weights.ready && weights.locationKey === consensusLocationKey(lat, lon);
  const fingerprint = storeWeightFingerprint(weights);
  const [answer, setAnswer] = useState<{ key: string; consensus: ConsensusData | null }>({ key: '', consensus: null });

  // Load raw data already when the place changes; after that, the weighting only recalculates
  useEffect(() => {
    WeatherService.fetchConsensusData(lat, lon, { days: 14 }).catch(() => {});
  }, [lat, lon]);

  // Debounce changed weights, immediate on the first load
  const delay = useEffectEvent(() => (answer.key === key && answer.consensus ? CONSENSUS_RECOMPUTE_DEBOUNCE_MS : 0));

  useEffect(() => {
    if (!ready) return;
    let current = true;
    const timer = setTimeout(() => {
      WeatherService.fetchConsensusData(lat, lon, consensusFetchOptionsFromStore({ days: 14 })).then(
        (consensus) => {
          if (current) setAnswer({ key, consensus });
        },
        (err: unknown) => {
          if (!current) return;
          console.warn('Tageskonsens nicht geladen:', err);
          // An existing consensus for this place stays
          setAnswer((last) => (last.key === key && last.consensus ? last : { key, consensus: null }));
        },
      );
    }, delay());
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [ready, fingerprint, lat, lon, key]);

  if (answer.key !== key) return { consensus: null, status: 'loading' };
  return { consensus: answer.consensus, status: answer.consensus ? 'ok' : 'failed' };
}

/**
 * Hours from the consensus: the daily list's times of day, icons and gusts are calculated with them, like
 * the shared image. Until they are there (and without a consensus), the model's hours apply.
 */
function useConsensusHours(weatherData: WeatherData, consensus: ConsensusData | null, key: string): WeatherData | null {
  const [answer, setAnswer] = useState<{ key: string; hours: WeatherData | null }>({ key: '', hours: null });
  const load = useEffectEvent((of: ConsensusData) => WeatherService.fetchConsensusHourly(weatherData, of, 14));

  useEffect(() => {
    if (!consensus) return;
    let current = true;
    load(consensus).then(
      (hours) => {
        if (!current) return;
        setAnswer({ key, hours });
        // This way the dashboard shows the same values without loading the consensus itself
        if (hours) void saveConsensusHours(hours, consensus);
      },
      (err: unknown) => {
        if (current) console.warn('Stunden aus dem Konsens nicht geladen:', err);
      },
    );
    return () => {
      current = false;
    };
  }, [consensus, key]);

  return consensus && answer.key === key ? answer.hours : null;
}

/**
 * Hero, hour strip, tips, "Wann passt es?" and "Dein Tag" calculate with the same hours
 * as the daily list, only the next ones stay with radar and model. A hook of its own, with the
 * clock first: if another hook follows the calculation, the React Compiler does not memoize it.
 */
function useMixedHours(weatherData: WeatherData, consensusHourly: WeatherData | null): WeatherData {
  const now = useStore(minuteClock);
  return withConsensusHours(weatherData, consensusHourly, getNowHourIndex(weatherData, now));
}

/** Tap on sun or moon in the hero: jumps to "Dein Tag" and briefly highlights the card. */
function useDayCardJump() {
  const card = useRef<HTMLDivElement>(null);
  const [flash, setFlash] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  function jump() {
    const node = card.current;
    if (!node) return;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Focus first, so keyboard and screen readers continue there
    node.focus({ preventScroll: true });
    node.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'center' });
    clearTimeout(timer.current);
    // Off first, so the flash starts over on every tap
    setFlash(false);
    requestAnimationFrame(() => {
      setFlash(true);
      timer.current = setTimeout(() => setFlash(false), DAY_CARD_FLASH_MS);
    });
  }

  return [card, flash, jump] as const;
}
