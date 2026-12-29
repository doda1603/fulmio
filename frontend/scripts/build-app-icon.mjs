// Draws the app icon ("Falt-Blitz") and writes every version of it:
//
//   public/favicon.svg, favicon.ico        browser tab, bolt larger than in the app icon
//   public/icon-192.png, icon-512.png      PWA, push notifications and logo in the app, rounded corners
//   public/icon-maskable-192/512.png       Android crops it itself: full bleed, bolt inside the safe circle
//   public/icon-mono-512.png               Android with monochrome icons
//   public/apple-touch-icon.png            iPhone and iPad: full bleed, iOS rounds and scales down itself
//   public/badge-96.png                    small symbol of the push notification on Android
//   public/splash/*.png                    launch images for iPhone and iPad
//   ../macos/…/AppIcon.appiconset/*.png    Mac app of the widget, on Apple's grid
//   ../mobile/ios/…/AppIcon.appiconset      app for iPhone and iPad, iOS rounds it itself
//   ../mobile/android/…/drawable-xxxhdpi    app for Android: background, bolt and monochrome bolt separately
//
//   node scripts/build-app-icon.mjs
//
// Afterwards, raise the version parameter behind the icons in vite.config.ts and index.html
// (`?v=…`): installed apps and browsers hardly ever re-request an icon under the same address.
// The launch images are listed with the same sizes in index.html.
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = path.join(root, 'public');
const splashDir = path.join(publicDir, 'splash');
const macDir = path.join(root, '..', 'macos', 'SuperWetter', 'Assets.xcassets', 'AppIcon.appiconset');

const iosDir = path.join(root, '..', 'mobile', 'ios', 'App', 'App', 'Assets.xcassets', 'AppIcon.appiconset');
const androidDir = path.join(root, '..', 'mobile', 'android', 'app', 'src', 'main', 'res', 'drawable-xxxhdpi');

/** Background of the launch images, the same as in LoadingScreen.module.css and `background_color` in the manifest */
const NIGHT = '#070a1c';

// The bolt on 1024 × 1024, point-symmetric about the center: two faces with the fold between them.
const flip = (points) => points.map(([x, y]) => [1024 - x, 1024 - y]);
const shape = (points) => `M${points.map((p) => p.join(' ')).join('L')}Z`;
const UPPER = [[742, 168], [486, 168], [262, 500], [470, 500]];
const FOLD = [[262, 500], [470, 418], [762, 524], [554, 606]];
const LOWER = flip(UPPER);

/** Distance of the outermost corner from the center at size 1 */
const REACH = Math.max(...[...UPPER, ...FOLD, ...LOWER].map(([x, y]) => Math.hypot(x - 512, y - 512)));
const SAFE_CIRCLE = 1024 * 0.4;
/** Android always shows a circle of 66 of the 108 points of an app icon, the rest depends on the device */
const ANDROID_CIRCLE = (1024 * 33) / 108;

const GRADIENTS = `<radialGradient id="g" cx=".5" cy=".38" r=".8"><stop offset="0" stop-color="#27308f"/><stop offset=".55" stop-color="#141a55"/><stop offset="1" stop-color="#0a0d2c"/></radialGradient>
<linearGradient id="u" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff0a3"/><stop offset="1" stop-color="#ffcf24"/></linearGradient>
<linearGradient id="f" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ff9d00"/><stop offset=".5" stop-color="#ffb70f"/><stop offset="1" stop-color="#f08300"/></linearGradient>
<linearGradient id="l" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffdc4a"/><stop offset="1" stop-color="#ffc31a"/></linearGradient>`;

const at = (scale, inner) => `<g transform="translate(512 512) scale(${scale}) translate(-512 -512)">${inner}</g>`;
const BOLT = `<path d="${shape(FOLD)}" fill="url(#f)"/><path d="${shape(UPPER)}" fill="url(#u)"/><path d="${shape(LOWER)}" fill="url(#l)"/>`;
const SILHOUETTE = [FOLD, UPPER, LOWER].map((points) => `<path d="${shape(points)}" fill="#fff"/>`).join('');

const svg = (inner, box = '0 0 1024 1024') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}">${inner}</svg>`;

/** The colored icon. `radius` rounds the corners itself, 0 leaves that to the system. */
const icon = (scale, radius = 0) =>
	svg(`<defs>${GRADIENTS}</defs><rect width="1024" height="1024"${radius ? ` rx="${radius}"` : ''} fill="url(#g)"/>${at(scale, BOLT)}`);

const APP = 1.07;
const ROUND = 230;

/** Mac: 824 of 1024 points, the rest is space and shadow. The filter sits only under the plate; applied through it, the gradient would show rings. */
const PLATE = 'x="100" y="100" width="824" height="824" rx="185"';
const macIcon = svg(
	`<defs>${GRADIENTS}<filter id="s" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="12" stdDeviation="12" flood-color="#000" flood-opacity=".3"/></filter></defs>
<rect ${PLATE} fill="#0a0d2c" filter="url(#s)"/><rect ${PLATE} fill="url(#g)"/>${at((APP * 824) / 1024, BOLT)}`
);

/** Portrait: pixels, points and density as in the media queries in index.html */
export const SPLASH_SIZES = [
	{ dw: 375, dh: 667, r: 2 }, // iPhone SE 2/3, 8
	{ dw: 414, dh: 896, r: 2 }, // iPhone XR, 11
	{ dw: 375, dh: 812, r: 3 }, // iPhone X/XS, 11 Pro, 12/13 mini
	{ dw: 390, dh: 844, r: 3 }, // iPhone 12/13/14, 16e
	{ dw: 393, dh: 852, r: 3 }, // iPhone 14 Pro, 15, 16
	{ dw: 402, dh: 874, r: 3 }, // iPhone 16 Pro, 17, 17 Pro
	{ dw: 414, dh: 896, r: 3 }, // iPhone XS Max, 11 Pro Max
	{ dw: 420, dh: 912, r: 3 }, // iPhone Air
	{ dw: 428, dh: 926, r: 3 }, // iPhone 12/13 Pro Max, 14 Plus
	{ dw: 430, dh: 932, r: 3 }, // iPhone 14 Pro Max, 15/16 Plus
	{ dw: 440, dh: 956, r: 3 }, // iPhone 16/17 Pro Max
	{ dw: 744, dh: 1133, r: 2 }, // iPad mini 6/7
	{ dw: 768, dh: 1024, r: 2 }, // iPad 9.7"
	{ dw: 810, dh: 1080, r: 2 }, // iPad 10.2"
	{ dw: 820, dh: 1180, r: 2 }, // iPad 10.9", iPad Air 11"
	{ dw: 834, dh: 1194, r: 2 }, // iPad Pro 11" up to 2022
	{ dw: 834, dh: 1210, r: 2 }, // iPad Pro 11" from 2024
	{ dw: 1024, dh: 1366, r: 2 }, // iPad Pro 12.9", iPad Air 13"
	{ dw: 1032, dh: 1376, r: 2 } // iPad Pro 13" from 2024
];

/** Drawn at the target size, not scaled down, so the edges stay sharp. */
const render = (source, size, drawn = 1024) => sharp(Buffer.from(source), { density: (72 * size) / drawn }).resize(size, size);
const png = (image) => image.png({ compressionLevel: 9 }).toBuffer();
/** No transparency: iOS would fill transparent areas with black. */
const opaque = (source, size) => png(render(source, size).flatten({ background: '#0a0d2c' }));

/** ICO with PNG images inside, which all browsers since Windows Vista understand */
function ico(images) {
	const head = Buffer.alloc(6 + 16 * images.length);
	head.writeUInt16LE(1, 2);
	head.writeUInt16LE(images.length, 4);
	let offset = head.length;
	images.forEach(({ size, data }, i) => {
		const entry = 6 + 16 * i;
		head.writeUInt8(size, entry);
		head.writeUInt8(size, entry + 1);
		head.writeUInt16LE(1, entry + 4);
		head.writeUInt16LE(32, entry + 6);
		head.writeUInt32LE(data.length, entry + 8);
		head.writeUInt32LE(offset, entry + 12);
		offset += data.length;
	});
	return Buffer.concat([head, ...images.map((image) => image.data)]);
}

async function main() {
	const save = async (dir, name, data) => {
		await writeFile(path.join(dir, name), data);
		console.log(`${path.relative(path.join(root, '..'), path.join(dir, name))}  ${Math.ceil(data.length / 1024)} KB`);
	};
	const app = icon(APP, ROUND);
	const tab = icon(1.24, 200);
	const maskable = icon(Math.floor((SAFE_CIRCLE / REACH) * 100) / 100);

	await save(publicDir, 'favicon.svg', Buffer.from(`${tab}\n`));
	await save(publicDir, 'favicon.ico', ico(await Promise.all([16, 32, 48].map(async (size) => ({ size, data: await png(render(tab, size)) })))));
	for (const size of [192, 512]) {
		await save(publicDir, `icon-${size}.png`, await png(render(app, size)));
		await save(publicDir, `icon-maskable-${size}.png`, await opaque(maskable, size));
	}
	await save(publicDir, 'icon-mono-512.png', await png(render(svg(at(SAFE_CIRCLE / REACH, SILHOUETTE)), 512)));
	await save(publicDir, 'apple-touch-icon.png', await opaque(icon(APP), 512));
	await save(publicDir, 'badge-96.png', await png(render(svg(at(1.24, SILHOUETTE)), 96)));

	// Only the bolt on the background of the loading screen, so one blends into the other
	await mkdir(splashDir, { recursive: true });
	const wanted = new Set();
	for (const { dw, dh, r } of SPLASH_SIZES) {
		const [w, h] = [dw * r, dh * r];
		const size = Math.round(Math.min(dw * 0.44, 260) * r);
		const bolt = await png(render(svg(`<defs>${GRADIENTS}</defs>${BOLT}`, '162 162 700 700'), size, 700));
		const name = `apple-splash-${w}x${h}.png`;
		wanted.add(name);
		const image = sharp({ create: { width: w, height: h, channels: 3, background: NIGHT } }).composite([{ input: bolt, gravity: 'center' }]);
		await save(splashDir, name, await image.png({ compressionLevel: 9 }).toBuffer());
	}
	for (const name of await readdir(splashDir)) if (name.startsWith('apple-splash-') && !wanted.has(name)) await rm(path.join(splashDir, name));

	for (const size of [16, 32, 64, 128, 256, 512, 1024]) await save(macDir, `icon-${size}.png`, await png(render(macIcon, size)));

	await save(iosDir, 'AppIcon-512@2x.png', await opaque(icon(APP), 1024));
	await mkdir(androidDir, { recursive: true });
	const small = (inner) => png(render(svg(`<defs>${GRADIENTS}</defs>${at(ANDROID_CIRCLE / REACH, inner)}`), 432));
	await save(androidDir, 'ic_launcher_background.png', await opaque(svg(`<defs>${GRADIENTS}</defs><rect width="1024" height="1024" fill="url(#g)"/>`), 432));
	await save(androidDir, 'ic_launcher_foreground.png', await small(BOLT));
	await save(androidDir, 'ic_launcher_monochrome.png', await small(SILHOUETTE));
}

main().catch((error) => {
	console.error(error);
	process.exit(1);
});
