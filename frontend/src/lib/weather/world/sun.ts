// Sun position for the weather landscape. Accurate to about one degree, that is enough for light and colors.

const RAD = Math.PI / 180;
const DAY_MS = 86_400_000;
/** January 1, 2000, 12:00 UTC */
const J2000_MS = Date.UTC(2000, 0, 1, 12);

function solarCoordinates(time: Date): { declination: number; rightAscension: number; days: number } {
  const days = (time.getTime() - J2000_MS) / DAY_MS;
  const meanAnomaly = (357.529 + 0.98560028 * days) * RAD;
  const meanLongitude = 280.459 + 0.98564736 * days;
  const eclipticLongitude =
    (meanLongitude + 1.915 * Math.sin(meanAnomaly) + 0.02 * Math.sin(2 * meanAnomaly)) * RAD;
  const obliquity = (23.439 - 0.00000036 * days) * RAD;
  return {
    declination: Math.asin(Math.sin(obliquity) * Math.sin(eclipticLongitude)),
    rightAscension: Math.atan2(
      Math.cos(obliquity) * Math.sin(eclipticLongitude),
      Math.cos(eclipticLongitude),
    ),
    days,
  };
}

/** Hour angle of the sun in degrees, -180 to 180, 0 = noon (sun highest) */
export function solarHourAngle(time: Date, longitude: number): number {
  const { rightAscension, days } = solarCoordinates(time);
  const siderealHours = 18.697374558 + 24.06570982441908 * days;
  const angle = siderealHours * 15 + longitude - rightAscension / RAD;
  return ((((angle + 180) % 360) + 360) % 360) - 180;
}

/** Elevation of the sun above the horizon in degrees, negative at night */
export function solarElevation(time: Date, latitude: number, longitude: number): number {
  const { declination } = solarCoordinates(time);
  const lat = latitude * RAD;
  const hourAngle = solarHourAngle(time, longitude) * RAD;
  return (
    Math.asin(
      Math.sin(lat) * Math.sin(declination) + Math.cos(lat) * Math.cos(declination) * Math.cos(hourAngle),
    ) / RAD
  );
}

export interface SkyPosition {
  /** 0 = left, 1 = right in the image */
  x: number;
  /** 0 = horizon, 1 = highest point of the path, negative below the horizon */
  y: number;
}

const EDGE = 0.07;

/**
 * Path in the image: `phase` 0 = sunrise, 1 = sunset, 1 to 2 = back below the horizon.
 * The view faces the midday sun, so north in the southern hemisphere: there it moves
 * from right to left.
 */
export function arcPosition(phase: number, southern: boolean): SkyPosition {
  const x = 0.5 - (0.5 - EDGE) * Math.cos(Math.PI * phase);
  return { x: southern ? 1 - x : x, y: Math.sin(Math.PI * phase) };
}

/**
 * Phase of the sun (0 sunrise, 1 sunset, up to 2 night) from hour angle and day length.
 * On polar days and during polar night a day of twelve hours applies, so that something moves.
 */
export function sunPhase(time: Date, latitude: number, longitude: number): number {
  const { declination } = solarCoordinates(time);
  const lat = latitude * RAD;
  const cosHalfDay = -Math.tan(lat) * Math.tan(declination);
  const halfDay = Math.abs(cosHalfDay) >= 1 ? 90 : Math.acos(cosHalfDay) / RAD;
  const angle = solarHourAngle(time, longitude);
  if (Math.abs(angle) <= halfDay) return (angle + halfDay) / (2 * halfDay);
  const sinceSunset = angle > 0 ? angle - halfDay : angle + 360 - halfDay;
  return 1 + sinceSunset / (360 - 2 * halfDay);
}
