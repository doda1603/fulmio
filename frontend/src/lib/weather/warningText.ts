import { t } from '@lingui/core/macro';
import { language } from '../i18n/language';
import type { OfficialWeatherWarning } from './officialWarnings';

/**
 * Events of the DWD. It writes in German only, so other languages show the name of the hazard and
 * keep the text of the DWD as it is. `dwdHazards` in the backend has the same list for push.
 */
const DWD_HAZARDS: Record<string, string> = {
  FROST: t`Frost`,
  'STRENGER FROST': t`Strenger Frost`,
  GLÄTTE: t`Glätte`,
  GLATTEIS: t`Glatteis`,
  LEITERSEILSCHWINGUNGEN: t`Leiterseilschwingungen`,
  GEWITTER: t`Gewitter`,
  'STARKES GEWITTER': t`Starkes Gewitter`,
  'SCHWERES GEWITTER': t`Schweres Gewitter`,
  'EXTREMES GEWITTER': t`Extremes Gewitter`,
  WINDBÖEN: t`Windböen`,
  STURMBÖEN: t`Sturmböen`,
  'SCHWERE STURMBÖEN': t`Schwere Sturmböen`,
  'ORKANARTIGE BÖEN': t`Orkanartige Böen`,
  ORKANBÖEN: t`Orkanböen`,
  'EXTREME ORKANBÖEN': t`Extreme Orkanböen`,
  STARKWIND: t`Starkwind`,
  STURM: t`Sturm`,
  'SCHWERER STURM': t`Schwerer Sturm`,
  'ORKANARTIGER STURM': t`Orkanartiger Sturm`,
  ORKAN: t`Orkan`,
  STARKREGEN: t`Starkregen`,
  'HEFTIGER STARKREGEN': t`Heftiger Starkregen`,
  'EXTREM HEFTIGER STARKREGEN': t`Extrem heftiger Starkregen`,
  DAUERREGEN: t`Dauerregen`,
  'ERGIEBIGER DAUERREGEN': t`Ergiebiger Dauerregen`,
  'EXTREM ERGIEBIGER DAUERREGEN': t`Extrem ergiebiger Dauerregen`,
  'LEICHTER SCHNEEFALL': t`Leichter Schneefall`,
  SCHNEEFALL: t`Schneefall`,
  'STARKER SCHNEEFALL': t`Starker Schneefall`,
  'EXTREM STARKER SCHNEEFALL': t`Extrem starker Schneefall`,
  SCHNEEVERWEHUNG: t`Schneeverwehung`,
  'STARKE SCHNEEVERWEHUNG': t`Starke Schneeverwehung`,
  'EXTREM STARKE SCHNEEVERWEHUNG': t`Extrem starke Schneeverwehung`,
  TAUWETTER: t`Tauwetter`,
  'STARKES TAUWETTER': t`Starkes Tauwetter`,
  NEBEL: t`Nebel`,
  HITZE: t`Hitze`,
  'STARKE HITZE': t`Starke Hitze`,
  'EXTREME HITZE': t`Extreme Hitze`,
  'UV-INDEX': t`UV-Index`,
};

/** A text of the DWD for somebody who has chosen another language */
export const onlyInGerman = (warning: OfficialWeatherWarning): boolean => language !== 'de' && !warning.scope;

/**
 * Name of the hazard behind an event, null for one that is not in the list. Names of thunderstorms
 * go on with what comes along ("SCHWERES GEWITTER mit ORKANBÖEN"), their start is enough.
 */
export function hazardName(event: string): string | null {
  const name = event.trim().toUpperCase();
  const found = Object.keys(DWD_HAZARDS)
    .filter((hazard) => name === hazard || name.startsWith(`${hazard} `))
    .sort((a, b) => b.length - a.length)[0];
  return found ? DWD_HAZARDS[found] : null;
}

/** Headline of a warning in the language of the app, as far as there is one */
export function warningTitle(warning: OfficialWeatherWarning): string {
  const name = onlyInGerman(warning) ? hazardName(warning.event) : null;
  return name ? t`Amtliche Warnung: ${name}` : warning.headline || warning.event;
}
