import { useSyncExternalStore } from 'react';
import { PageColors } from './pageColors';
import type { WorldMoment, WorldPlace } from './state';

/** Weather of the selected position, as the landscape shows it */
export interface StageWeather {
  moment: WorldMoment;
  time: Date;
  place: WorldPlace;
}

/** Sun or moon in px from the top edge of the page, for the tap target in the header */
export interface StageOrb {
  x: number;
  y: number;
}

export interface StageState {
  /** Position in the hour strip, 0 = now, also between two hours */
  position: number;
  /** px from the top edge of the page: header, waterline, bottom edge of the image */
  headroom: number;
  horizon: number;
  height: number;
  orb: StageOrb | null;
  /** Reported by the landscape, the nature show below it follows it */
  weather: StageWeather | null;
  /** The device cannot draw the nature show: no empty outlooks */
  showFailed: boolean;
}

/**
 * Stage of the weather page: the header reports where the waterline and the bottom edge are and which
 * position of the hour strip currently applies, the landscape behind it follows that.
 *
 * Drawing happens in every frame, so this lives outside of React: whoever draws reads
 * `stage.state` or listens with `subscribe`, whoever displays something uses `useStage`.
 */
export class WorldStage {
  state: Readonly<StageState> = {
    position: 0,
    headroom: 0,
    horizon: 0,
    height: 0,
    orb: null,
    weather: null,
    showFailed: false,
  };
  readonly colors = new PageColors();
  /** Free outlooks between the cards: there the show shines at full brightness */
  readonly outlooks = new Set<HTMLElement>();
  private readonly listeners = new Set<() => void>();

  update(change: Partial<StageState>): void {
    const next = { ...this.state, ...change };
    if ((Object.keys(change) as (keyof StageState)[]).every((key) => Object.is(this.state[key], next[key]))) return;
    this.state = next;
    for (const listener of [...this.listeners]) listener();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
}

/**
 * One value of the stage. It only re-renders when the result changes, so round right
 * here: `useStage(stage, (s) => Math.round(s.position))`. Do not return a new object.
 */
export function useStage<T>(stage: WorldStage, select: (state: Readonly<StageState>) => T): T {
  return useSyncExternalStore(stage.subscribe, () => select(stage.state));
}
