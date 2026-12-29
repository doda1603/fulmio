import { t } from '@lingui/core/macro';
import { locale } from '../i18n/language';

// How old the displayed data is, for the header, the menu and the notice after a
// failed refresh.

const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** Time of the fetch, with the day if on another day: "07:40", "gestern, 22:10", "20.12., 22:10" */
export function fetchedAtLabel(fetchedAt: number | null | undefined, now: Date): string {
  if (fetchedAt == null) return '';
  const at = new Date(fetchedAt);
  const time = at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  // Rounded so that the clock change does not cost a day
  const days = Math.round((dayStart(now) - dayStart(at)) / 86_400_000);
  if (days <= 0) return time;
  if (days === 1) return t`gestern, ${time}`;
  return `${at.toLocaleDateString(locale, { day: '2-digit', month: '2-digit' })}, ${time}`;
}

/** Age in words: "gerade eben", "vor 12 Min.", from one hour on the point in time */
export function dataAgeLabel(fetchedAt: number | null | undefined, now: Date): string {
  if (fetchedAt == null) return '';
  const minutes = Math.floor(Math.max(0, now.getTime() - fetchedAt) / 60_000);
  if (minutes < 1) return t`gerade eben`;
  if (minutes < 60) return t`vor ${minutes} Min.`;
  return fetchedAtLabel(fetchedAt, now);
}
