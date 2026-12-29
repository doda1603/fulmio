// Draws the weather icon set into public/weathericons/.
// All icons are built from the same parts (sun, moon, cloud, drop,
// flake, lightning, fog, wind) so that they look consistent. Style: three-dimensional, light from
// the top left, a highlight on the cloud and a shaded belly instead of an outline. The shapes
// almost fill the 64 grid, so they are still legible at 28 px.
//
// There are two color sets with the same file names:
//   public/weathericons/*.svg      for light cards (blue-gray clouds with a fine edge)
//   public/weathericons/sky/*.svg  for sky and dark surfaces (white clouds, white wind)
// Which one applies is decided by `components/weather/WeatherIcon.tsx`.
//
//   node scripts/build-weather-icons.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'weathericons');

const PALETTES = {
	card: {
		cloud: {
			light: { body: ['#EEF3FA', '#B5C5DE'], shine: 0.85, belly: '#869DC2' },
			dark: { body: ['#B4C0D5', '#6C7E9F'], shine: 0.3, belly: '#4F6188' },
			back: { body: ['#D6E0EE', '#9FB1CC'], shine: 0.45, belly: '#788EB2' },
		},
		cloudEdge: 0.34,
		wind: ['#4F74C4', '#8FAEE8'],
		fog: '#9DB0CC',
		drop: ['#7CC3FF', '#1A74E6'],
		flake: '#4FAEF2',
		flakeCore: '#E6F5FF',
		ice: ['#9BDCF8', '#4FB4EA'],
		moonEdge: 0.6,
	},
	sky: {
		cloud: {
			light: { body: ['#FFFFFF', '#D6E1F2'], shine: 0.9, belly: '#9CB2D8' },
			dark: { body: ['#CCD6E6', '#8394B4'], shine: 0.3, belly: '#5F7299' },
			back: { body: ['#E9EFF8', '#B9C8E0'], shine: 0.5, belly: '#8DA2C6' },
		},
		cloudEdge: 0.16,
		wind: ['#DCE8FB', '#FFFFFF'],
		fog: '#DCE6F5',
		// Blue drops and flakes got lost against the daytime sky, hence almost white here
		drop: ['#FFFFFF', '#8CCBFF'],
		flake: '#FFFFFF',
		flakeCore: '#BFE3FF',
		ice: ['#FFFFFF', '#B5E8FF'],
		moonEdge: 0,
	},
};

const SUN_RAY = '#FFA216';
const SUN_CORE = ['#FFF4B8', '#FFBE1A', '#FF9800'];
const MOON = ['#FFF6CC', '#F0B432'];
const MOON_EDGE = '#C28A1C';
const STAR = '#FFD970';
const BOLT = ['#FFEC80', '#FF9A0A'];
const BOLT_EDGE = '#E07B00';

let P = PALETTES.card;
let uid = 0;
const id = () => `g${uid++}`;
const r = (n) => Math.round(n * 100) / 100;

function gradient(tag, attrs, stops) {
	const g = id();
	const body = stops
		.map(([offset, color, opacity]) => `<stop offset="${offset}" stop-color="${color}"${opacity != null ? ` stop-opacity="${opacity}"` : ''}/>`)
		.join('');
	return [g, `<${tag} id="${g}" gradientUnits="userSpaceOnUse" ${attrs}>${body}</${tag}>`];
}

const place = (tx, ty, scale, body) => `<g transform="translate(${tx} ${ty}) scale(${scale})">${body}</g>`;

// Cloud: x 9.5–57.5, y 15–49.5
const CLOUD_SHAPES = `<circle cx="20.5" cy="38" r="11"/><circle cx="34" cy="29.5" r="14.5"/><circle cx="47" cy="38.5" r="10.5"/><rect x="9.5" y="35" width="48" height="14.5" rx="7.25"/>`;

/** Cloud: fine edge, gradient from the top left, soft highlight and shaded belly */
function cloud(tone, tx = 0, ty = 0, scale = 1) {
	const t = P.cloud[tone];
	const clip = id();
	const [body, bodyDef] = gradient('linearGradient', 'x1="20" y1="15" x2="44" y2="50"', [
		[0, t.body[0]],
		[1, t.body[1]],
	]);
	const [shine, shineDef] = gradient('radialGradient', 'cx="28" cy="20" r="19"', [
		[0, '#FFFFFF', t.shine],
		[1, '#FFFFFF', 0],
	]);
	return place(
		tx,
		ty,
		scale,
		`${bodyDef}${shineDef}<clipPath id="${clip}">${CLOUD_SHAPES}</clipPath>` +
			`<g fill="#4A5F8A" stroke="#4A5F8A" stroke-width="${r(1.6 / scale)}" opacity="${P.cloudEdge}">${CLOUD_SHAPES}</g>` +
			`<g clip-path="url(#${clip})"><rect x="6" y="12" width="56" height="40" fill="url(#${body})"/>` +
			`<rect x="6" y="12" width="56" height="40" fill="url(#${shine})"/>` +
			`<ellipse cx="40" cy="58" rx="32" ry="12" fill="${t.belly}" opacity="0.55"/></g>`,
	);
}

/** Sun with eight rays, core with a highlight at the top left */
function sun(cx, cy, k = 1) {
	const [core, def] = gradient('radialGradient', `cx="${r(cx - 4 * k)}" cy="${r(cy - 5 * k)}" r="${r(20 * k)}"`, [
		[0, SUN_CORE[0]],
		[0.55, SUN_CORE[1]],
		[1, SUN_CORE[2]],
	]);
	let rays = '';
	for (let i = 0; i < 8; i++) {
		const a = (i * Math.PI) / 4;
		rays += `M${r(cx + Math.cos(a) * 18.5 * k)} ${r(cy + Math.sin(a) * 18.5 * k)}L${r(cx + Math.cos(a) * 25.5 * k)} ${r(cy + Math.sin(a) * 25.5 * k)}`;
	}
	return `${def}<path d="${rays}" stroke="${SUN_RAY}" stroke-width="${r(4.8 * k)}" stroke-linecap="round"/><circle cx="${cx}" cy="${cy}" r="${r(13 * k)}" fill="url(#${core})"/>`;
}

/** Crescent moon: a circle with an offset circle cut out of it */
function moon(cx, cy, radius) {
	const mask = id();
	const [fill, def] = gradient(
		'linearGradient',
		`x1="${r(cx - radius * 0.8)}" y1="${r(cy - radius)}" x2="${r(cx + radius * 0.8)}" y2="${r(cy + radius)}"`,
		[
			[0, MOON[0]],
			[1, MOON[1]],
		],
	);
	const edge = P.moonEdge
		? `<circle cx="${cx}" cy="${cy}" r="${r(radius + 0.7)}" fill="${MOON_EDGE}" opacity="${P.moonEdge}" mask="url(#${mask})"/>`
		: '';
	return (
		`${def}<mask id="${mask}"><rect width="64" height="64" fill="#fff"/><circle cx="${r(cx + radius * 0.55)}" cy="${r(cy - radius * 0.42)}" r="${r(radius * 0.82)}" fill="#000"/></mask>` +
		`${edge}<circle cx="${cx}" cy="${cy}" r="${radius}" fill="url(#${fill})" mask="url(#${mask})"/>`
	);
}

/** Small star with four points */
function sparkle(cx, cy, s) {
	const q = (dx, dy) => `${r(cx + dx)} ${r(cy + dy)}`;
	const k = s * 0.2;
	return `<path d="M${q(0, -s)}Q${q(k, -k)} ${q(s, 0)}Q${q(k, k)} ${q(0, s)}Q${q(-k, k)} ${q(-s, 0)}Q${q(-k, -k)} ${q(0, -s)}Z" fill="${STAR}"/>`;
}

/** Slanted falling drop with a highlight dot */
function drop(cx, cy, scale = 1.5) {
	const [fill, def] = gradient('linearGradient', `x1="0" y1="${r(cy - 7 * scale)}" x2="0" y2="${r(cy + 6 * scale)}"`, [
		[0, P.drop[0]],
		[1, P.drop[1]],
	]);
	return (
		`${def}<path transform="translate(${cx} ${cy}) rotate(18) scale(${scale})" d="M0 -5.6C1.7 -3 3.4 -0.8 3.4 1.6A3.4 3.4 0 0 1 -3.4 1.6C-3.4 -0.8 -1.7 -3 0 -5.6Z" fill="url(#${fill})"/>` +
		`<circle cx="${r(cx - 1.9 * scale)}" cy="${r(cy + 1.2 * scale)}" r="${r(0.85 * scale)}" fill="#fff" opacity="0.6"/>`
	);
}

/** Fine droplets for drizzle */
function mist(points) {
	const [fill, def] = gradient('linearGradient', 'x1="0" y1="44" x2="0" y2="62"', [
		[0, P.drop[0]],
		[1, P.drop[1]],
	]);
	return def + points.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.9" fill="url(#${fill})"/>`).join('');
}

/** Snowflake with six arms and a bright core */
function flake(cx, cy, arm = 4.8, width = 3) {
	const arms = [0, 60, 120]
		.map((deg) => {
			const a = (deg * Math.PI) / 180;
			return `M${r(cx - Math.cos(a) * arm)} ${r(cy - Math.sin(a) * arm)}L${r(cx + Math.cos(a) * arm)} ${r(cy + Math.sin(a) * arm)}`;
		})
		.join('');
	return `<path d="${arms}" stroke="${P.flake}" stroke-width="${width}" stroke-linecap="round"/><circle cx="${cx}" cy="${cy}" r="${r(width * 0.47)}" fill="${P.flakeCore}"/>`;
}

function bolt(dx = 0, dy = 0) {
	const points = [[38, 36], [25.5, 52], [33, 52], [28.5, 64], [43.5, 47], [36, 47], [41, 36]];
	const [fill, def] = gradient('linearGradient', `x1="0" y1="${36 + dy}" x2="0" y2="${64 + dy}"`, [
		[0, BOLT[0]],
		[1, BOLT[1]],
	]);
	return `${def}<polygon points="${points.map(([x, y]) => `${r(x + dx)},${r(y + dy)}`).join(' ')}" fill="url(#${fill})" stroke="${BOLT_EDGE}" stroke-width="1.1" stroke-linejoin="round"/>`;
}

/** Two bands of fog that fade out at the ends */
function fogBars() {
	const [stroke, def] = gradient('linearGradient', 'x1="4" y1="0" x2="62" y2="0"', [
		[0, P.fog, 0],
		[0.22, P.fog],
		[0.78, P.fog],
		[1, P.fog, 0],
	]);
	return `${def}<path d="M5 47H61M5 56.5H61" stroke="url(#${stroke})" stroke-width="5" stroke-linecap="round"/>`;
}

/** Three wind streaks, the upper two with a curled end */
function wind(dy = 0) {
	const y = (n) => r(n + dy);
	const [stroke, def] = gradient('linearGradient', 'x1="6" y1="0" x2="57" y2="0"', [
		[0, P.wind[0]],
		[1, P.wind[1]],
	]);
	return `${def}<path d="M6 ${y(24)}H36a8 8 0 1 0-8-8M6 ${y(37)}H49a8 8 0 1 1-8 8M6 ${y(50)}H27" stroke="url(#${stroke})" stroke-width="5.4" stroke-linecap="round" stroke-linejoin="round"/>`;
}

/** Sheet of ice below freezing rain */
function ice() {
	const [stroke, def] = gradient('linearGradient', 'x1="0" y1="57" x2="0" y2="63"', [
		[0, P.ice[0]],
		[1, P.ice[1]],
	]);
	return `${def}<path d="M12 60H52" stroke="url(#${stroke})" stroke-width="5" stroke-linecap="round"/><path d="M17 58.9H27" stroke="#fff" stroke-width="1.3" stroke-linecap="round" opacity="0.8"/>`;
}

// Compositions. With precipitation the cloud sits higher, leaving room below.
// With sun or moon behind it, it is a bit smaller and shifted to the right.
const wet = (tone = 'light') => cloud(tone, 0, -9);
const wetBeside = (tone = 'light') => cloud(tone, 6, -3, 0.88);
const sunWet = () => sun(18, 15, 0.56);
const moonWet = () => moon(18, 15, 11);
const drops3 = () => drop(20, 51) + drop(33, 56) + drop(46, 51);
const drops3Beside = () => drop(24, 52, 1.35) + drop(36, 57, 1.35) + drop(48, 52, 1.35);
const drops2 = () => drop(26, 53) + drop(41, 53);
const drops2Beside = () => drop(29, 54, 1.35) + drop(43, 54, 1.35);
const mist5 = () => mist([[21, 48], [33.5, 48], [46, 48], [27, 57.5], [40, 57.5]]);
const mist5Beside = () => mist([[24, 49], [35.5, 49], [47, 49], [29.5, 58], [41.5, 58]]);
const flakes3 = (arm, width) => flake(20, 51, arm, width) + flake(33, 57, arm, width) + flake(46, 51, arm, width);
const flakes2Beside = () => flake(28, 54) + flake(44, 54);
const flakes3Beside = () => flake(24, 52, 5.2, 3.2) + flake(36, 58, 5.2, 3.2) + flake(48, 52, 5.2, 3.2);
const sleetMix = () => drop(20, 51) + flake(33, 57) + drop(46, 51);
const sleetBeside = () => drop(29, 54, 1.35) + flake(44, 54);

const ICONS = {
	sunny: () => sun(32, 32),
	night_clearsky: () => moon(30, 33, 20) + sparkle(51, 14, 5.5) + sparkle(57, 31, 3.2),
	day_sunny_cloud: () => sun(22, 21, 0.72) + cloud('light', 4, 10, 0.9),
	night_halfcloud: () => moon(23, 21, 14) + cloud('light', 4, 10, 0.9),
	day_cloud: () => cloud('back', 22, -3, 0.68) + cloud('light', -3, 8, 0.95),
	night_cloud: () => moon(15, 14, 9.5) + cloud('back', 22, -3, 0.68) + cloud('light', -3, 8, 0.95),
	// Rain in three levels: drizzle (fine droplets), light (two drops), heavy (dark cloud, three)
	drizzle: () => wet() + mist5(),
	night_drizzle: () => moonWet() + wetBeside() + mist5Beside(),
	rainy: () => wet() + drops2(),
	night_rainy: () => moonWet() + wetBeside() + drops2Beside(),
	rain: () => wet('dark') + drops3(),
	night_raining: () => moonWet() + wetBeside('dark') + drops3Beside(),
	day_sunny_rain: () => sunWet() + wetBeside() + drops2Beside(),
	freezing_rain: () => cloud('dark', 0, -11) + drop(22, 46, 1.2) + drop(34, 48, 1.2) + drop(46, 46, 1.2) + ice(),
	day_snow: () => wet() + flakes3(),
	day_sunny_snow: () => sunWet() + wetBeside() + flakes2Beside(),
	night_snow: () => moonWet() + wetBeside() + flakes2Beside(),
	snow_heavy: () => wet('dark') + flakes3(5.6, 3.4),
	night_snow_heavy: () => moonWet() + wetBeside('dark') + flakes3Beside(),
	day_sleet: () => wet() + sleetMix(),
	day_sunny_sleet: () => sunWet() + wetBeside() + sleetBeside(),
	night_sleet: () => moonWet() + wetBeside() + sleetBeside(),
	thunder: () => wet('dark') + bolt(),
	thunder_night: () => moonWet() + wetBeside('dark') + bolt(3, 1),
	nebel: () => cloud('light', 0, -10) + fogBars(),
	nebel_night: () => moon(17, 13, 10) + cloud('light', 6, -5, 0.88) + fogBars(),
	// Storm is only the wind symbol, without a cloud: that way it is recognizable at once even at 28 px.
	sturm: () => wind(),
	sturm_rain: () => wind(-4) + drop(37, 57, 1.25) + drop(50, 57, 1.25),
	sturm_snow: () => wind(-4) + flake(37, 58, 4.4, 2.8) + flake(51, 58, 4.4, 2.8),
};

for (const [surface, dir] of [
	['card', outDir],
	['sky', join(outDir, 'sky')],
]) {
	P = PALETTES[surface];
	mkdirSync(dir, { recursive: true });
	for (const [name, draw] of Object.entries(ICONS)) {
		uid = 0;
		const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">${draw()}</svg>\n`;
		writeFileSync(join(dir, `${name}.svg`), svg);
	}
}
console.log(`${Object.keys(ICONS).length} Wettersymbole in zwei Farbsätzen nach ${outDir}`);
