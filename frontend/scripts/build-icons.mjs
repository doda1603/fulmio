// Generates src/lib/icons/glyphs.ts from @phosphor-icons/core (MIT).
// Only the names in NAMES end up in the bundle. New icon: add the name, then
//   node scripts/build-icons.mjs
// Catalog: https://phosphoricons.com
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const assets = join(root, 'node_modules/@phosphor-icons/core/assets');

const NAMES = [
	// Weather
	'sun', 'sun-dim', 'sun-horizon', 'moon', 'moon-stars', 'cloud', 'cloud-sun', 'cloud-moon',
	'cloud-rain', 'cloud-snow', 'cloud-lightning', 'cloud-fog', 'cloud-warning', 'snowflake',
	'drop', 'drop-half', 'drop-simple', 'umbrella', 'umbrella-simple', 'wind', 'tornado',
	'thermometer', 'thermometer-simple', 'thermometer-hot', 'thermometer-cold', 'lightning',
	'rainbow', 'waves', 'wave-sine', 'mountains', 'gauge', 'eye', 'compass', 'navigation-arrow',
	// Everyday life and activities
	'sunglasses', 't-shirt', 'hoodie', 'coat-hanger', 'bicycle', 'car', 'person-simple-run',
	'person-simple-walk', 'person-simple-swim', 'person-simple-hike', 'fire', 'plant', 'leaf',
	'flower', 'flower-tulip', 'potted-plant', 'grains', 'frame-corners', 'house-line',
	// Time and data
	'timer', 'clock', 'calendar-blank', 'calendar-dots', 'chart-line', 'chart-bar',
	'trend-up', 'trend-down', 'hourglass',
	// Notices
	'warning', 'warning-circle', 'warning-octagon', 'siren', 'info', 'lightbulb', 'check', 'checks',
	'check-circle', 'bell', 'bell-ringing', 'wifi-slash',
	// Controls
	'star', 'gear-six', 'share-network', 'export', 'arrows-clockwise', 'arrow-counter-clockwise',
	'chat-circle-dots', 'sparkle', 'robot', 'brain', 'eraser', 'toolbox', 'map-pin', 'map-trifold', 'house', 'magnifying-glass',
	'plus', 'x', 'dots-six-vertical', 'caret-down', 'caret-up', 'caret-left', 'caret-right', 'arrow-up', 'arrow-down',
	'arrow-right', 'dots-three', 'dots-three-vertical', 'crosshair', 'gps-fix', 'sliders-horizontal', 'list-bullets',
	'broadcast', 'stack', 'lock-key', 'tray', 'device-mobile', 'palette', 'list', 'play', 'pause',
	'paper-plane-tilt', 'trash', 'pencil-simple', 'squares-four', 'arrows-out-simple',
	// Crew
	'chats-circle', 'hash', 'lock-simple', 'lock-simple-open', 'globe-simple', 'smiley', 'arrow-bend-up-left', 'image', 'users-three',
	'user-plus', 'at', 'crown-simple', 'arrow-left', 'video-camera', 'video-camera-slash', 'monitor-arrow-up',
	'camera-rotate', 'arrows-out', 'arrows-in', 'corners-out', 'phone', 'phone-incoming', 'phone-outgoing', 'phone-x',
	'paperclip', 'images', 'hard-drives', 'file', 'file-pdf', 'file-zip', 'file-text', 'file-xls', 'file-video', 'file-audio', 'file-code',
	// Additions for the detail views
	'drop-slash', 'cloud-x', 'cloud-slash', 'eye-slash', 'ruler', 'arrows-vertical', 'arrows-horizontal', 'arrow-line-up',
	'arrow-line-down', 'chart-line-down', 'chart-scatter', 'hand-tap', 'calendar-check',
	'clock-countdown', 'clock-clockwise', 'tree', 'tree-evergreen', 'bug', 'virus', 'factory',
	'warning-diamond', 'anchor', 'boat', 'sailboat', 'fish', 'swimming-pool', 'sneaker',
	'first-aid', 'speedometer', 'cell-tower', 'globe-hemisphere-west', 'map-pin-line',
	'crosshair-simple', 'path', 'signpost', 'person', 'flag', 'star-four', 'magic-wand', 'chats',
	'chat-centered-text', 'microphone', 'microphone-slash', 'phone-disconnect', 'speaker-high', 'waveform', 'stop', 'copy', 'circle-half',
	'circle-half-tilt', 'question', 'prohibit', 'bell-slash', 'laptop', 'sort-ascending', 'sort-descending', 'arrows-down-up', 'arrow-up-right',
	'arrow-down-right', 'target',
	'cpu', 'coins', 'arrow-square-out',
	// Shopping list
	'carrot', 'bread', 'cheese', 'cow', 'jar', 'cookie', 'coffee', 'beer-bottle', 'hand-soap',
	'broom', 'basket', 'shopping-cart-simple', 'trophy', 'users', 'user-minus', 'keyboard',
	'link-simple', 'sign-out', 'clock-counter-clockwise', 'rows', 'cooking-pot',
	// Sign-in and registration
	'currency-btc', 'arrows-left-right', 'key', 'download-simple',
	'envelope-simple', 'github-logo', 'shield-check',
	// Module selection
	'power', 'terminal-window', 'circuitry', 'plugs-connected',
];

const inner = (svg) => svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
const missing = [];
const lines = [];

for (const name of NAMES) {
	const regularFile = join(assets, 'regular', `${name}.svg`);
	const duoFile = join(assets, 'duotone', `${name}-duotone.svg`);
	if (!existsSync(regularFile)) {
		missing.push(name);
		continue;
	}
	const regular = inner(readFileSync(regularFile, 'utf8'));
	let tone = '';
	if (existsSync(duoFile)) {
		const duo = inner(readFileSync(duoFile, 'utf8'));
		// Duotone = tinted area (opacity 0.2) + outline; only the area is stored
		const toneParts = duo.match(/<[^>]+opacity="0\.2"[^>]*\/>/g) ?? [];
		tone = toneParts.join('');
	}
	lines.push(`\t${JSON.stringify(name)}: { p: ${JSON.stringify(regular)}, t: ${JSON.stringify(tone)} },`);
}

if (missing.length) {
	console.error(`Nicht in Phosphor gefunden: ${missing.join(', ')}`);
	process.exit(1);
}

const out = `// Generated by scripts/build-icons.mjs from @phosphor-icons/core (MIT). Do not edit by hand.
// p: outline (regular weight), t: tinted area of the duotone variant, both on the 256 grid.

export const GLYPHS = {
${lines.join('\n')}
} as const satisfies Record<string, { p: string; t: string }>;

export type IconName = keyof typeof GLYPHS;
`;

writeFileSync(join(root, 'src/lib/icons/glyphs.ts'), out);
console.log(`${NAMES.length} Symbole geschrieben`);
