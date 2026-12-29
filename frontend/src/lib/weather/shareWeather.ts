import { t } from '@lingui/core/macro';
import { percent } from '../i18n/format';
import { describeDayPrecip, formatPrecipAmount } from './precipKind';
import { saveFile } from '../ui/saveFile';
import type { WeatherData } from './types';
import { finiteOrNull, getCurrentSlotIndex } from './utils';

/** "Regenrisiko", "Risiko für Schnee" or "Niederschlagsrisiko", based on today's wet hours */
function riskWord(weatherData: WeatherData): string {
  const precip = weatherData.hourly?.time?.length ? describeDayPrecip(weatherData, 0) : null;
  if (!precip || (precip.families.length === 1 && precip.families[0] === 'liquid')) return t({ message: 'Regenrisiko', context: 'in a sentence' });
  return precip.families.length === 1
    ? t`Risiko für ${precip.label}`
    : t({ message: 'Niederschlagsrisiko', context: 'in a sentence' });
}

/** Short weather text for messengers and notes. */
export function buildShareText(weatherData: WeatherData, now: Date = new Date()): string {
  const place = weatherData.location.name?.trim() || t`hier`;
  const parts: string[] = [];

  const index = getCurrentSlotIndex(weatherData.hourly?.time ?? [], now);
  const temperature = index >= 0 ? finiteOrNull(weatherData.hourly?.temperature?.[index]) : null;
  if (temperature !== null) parts.push(t`jetzt ${Math.round(temperature)} °C`);

  const high = finiteOrNull(weatherData.daily?.temperatureMax?.[0]);
  const low = finiteOrNull(weatherData.daily?.temperatureMin?.[0]);
  if (high !== null && low !== null) parts.push(t`heute ${Math.round(low)} bis ${Math.round(high)} °C`);

  const rain = finiteOrNull(weatherData.daily?.precipitationProbabilityMax?.[0]);
  const amount = formatPrecipAmount(finiteOrNull(weatherData.daily?.precipitationSum?.[0]));
  if (rain !== null) {
    const risk = `${riskWord(weatherData)} ${percent(Math.round(rain))}`;
    parts.push(amount ? `${risk} (${amount})` : risk);
  } else if (amount) parts.push(t`Niederschlag ${amount}`);

  return parts.length > 0 ? t`Wetter in ${place}: ${parts.join(', ')}.` : t`Wetter in ${place}`;
}

export type ShareResult = 'shared' | 'copied' | 'downloaded' | 'cancelled' | 'failed';

/** Shares via the system menu, otherwise the text goes to the clipboard. */
export async function shareText(text: string): Promise<ShareResult> {
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ text });
      return 'shared';
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    return 'copied';
  } catch {
    return 'failed';
  }
}

export interface ShareFile {
  blob: Blob;
  fileName: string;
}

const toFiles = (files: ShareFile[]) => files.map(({ blob, fileName }) => new File([blob], fileName, { type: blob.type }));

/** Whether the system menu accepts these images; otherwise `shareImages` downloads the files. */
export function canShareImages(files: ShareFile[]): boolean {
  try {
    return files.length > 0 && Boolean(navigator.canShare?.({ files: toFiles(files) }));
  } catch {
    return false;
  }
}

/** Shares one or more images in one go; where that is not possible, they are downloaded. */
export async function shareImages(files: ShareFile[]): Promise<ShareResult> {
  if (canShareImages(files)) {
    try {
      await navigator.share({ files: toFiles(files) });
      return 'shared';
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
    }
  }
  for (const { blob, fileName } of files) await saveFile(blob, fileName);
  return 'downloaded';
}

/** Whether the system menu accepts images; otherwise `shareImage` downloads the file. */
export function canShareImage(blob: Blob, fileName: string): boolean {
  return canShareImages([{ blob, fileName }]);
}

/** Shares an image; where that is not possible, it is downloaded. */
export function shareImage(blob: Blob, fileName: string): Promise<ShareResult> {
  return shareImages([{ blob, fileName }]);
}
