// Builds the web app for the apps and puts it into the projects for iOS and Android.
//
//   node scripts/build.mjs                                  against the real server
//   node scripts/build.mjs --api http://localhost:8089/api  against another one, only for testing
//   FULMIO_API=http://localhost:8089/api ./install.sh       the same through the scripts that install the app
//
// After that, install.sh (iPhone), install-android.sh, Xcode or Gradle build the app itself.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const mobile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const frontend = path.join(mobile, '..', 'frontend');
const at = process.argv.indexOf('--api');
const api = at > 0 ? process.argv[at + 1] : (process.env.FULMIO_API ?? '');
if ((at > 0 || api) && !/^https?:\/\//.test(api ?? '')) throw new Error('--api und FULMIO_API brauchen eine Adresse mit http:// oder https://');

function run(folder, command, args, env = {}) {
	const { status } = spawnSync(command, args, { cwd: folder, stdio: 'inherit', env: { ...process.env, ...env } });
	if (status !== 0) process.exit(status ?? 1);
}

for (const folder of [frontend, mobile]) if (!existsSync(path.join(folder, 'node_modules'))) run(folder, 'npm', ['ci', '--no-audit', '--no-fund']);

// The page in the package and the native part have to match
const versionOf = (folder, name) => JSON.parse(readFileSync(path.join(folder, 'node_modules', name, 'package.json'), 'utf8')).version;
for (const name of ['@capacitor/core', '@capacitor/app']) {
	const [page, native] = [versionOf(frontend, name), versionOf(mobile, name)];
	if (page !== native) throw new Error(`${name} ist in frontend/ ${page} und in mobile/ ${native}. Bitte in beiden dieselbe Fassung installieren.`);
}

run(frontend, 'npx', ['vite', 'build', '--mode', 'app', '--outDir', path.join(mobile, 'dist'), '--emptyOutDir'], { VITE_APP_API: api });

// An installed app keeps this address for good. So it has to answer before anybody gets the app, and let it in.
if (!api) {
	const server = /connect-src [^;]*?(https?:\/\/[^\s;]+)/.exec(readFileSync(path.join(mobile, 'dist', 'index.html'), 'utf8'))?.[1];
	const problem = server ? await problemOf(server) : 'In dist/index.html steht keine Adresse';
	if (problem) {
		console.error(`
Abgebrochen: ${problem}.

Die Apps behalten diese Adresse für immer, deshalb muss sie vorher stehen. Wie das geht, steht in mobile/README.md
unter "The address of the server". Nur zum Ausprobieren geht es auch mit einer anderen:

  FULMIO_API=https://… ./install.sh
`);
		process.exit(1);
	}
}

/** What keeps the apps from using this server, null if nothing does. A server that sleeps takes about a minute. */
async function problemOf(server) {
	for (const origin of ['capacitor://localhost', 'https://localhost']) {
		try {
			const response = await fetch(`${server}/api/health`, { headers: { Origin: origin }, signal: AbortSignal.timeout(90_000) });
			const { status } = await response.json().catch(() => ({}));
			if (!response.ok || status !== 'ok') return `Unter ${server} antwortet nicht Fulmio (${response.status})`;
			if (response.headers.get('access-control-allow-origin') !== origin) return `${server} lässt die Apps nicht herein (${origin})`;
		} catch (error) {
			return `${server} ist nicht erreichbar (${error.cause?.code ?? error.message})`;
		}
	}
	return null;
}

copyFileSync(path.join(mobile, 'zu-alt.html'), path.join(mobile, 'dist', 'zu-alt.html'));

// Besides the version, both stores want a number that rises with every release: 10.28.3 becomes 102803.
// Android reads both in android/app/build.gradle itself.
const { version } = JSON.parse(readFileSync(path.join(frontend, 'package.json'), 'utf8'));
const [major, minor, patch] = version.split('.').map(Number);
const project = path.join(mobile, 'ios', 'App', 'App.xcodeproj', 'project.pbxproj');
const before = readFileSync(project, 'utf8');
const after = before
	.replace(/MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${version};`)
	.replace(/CURRENT_PROJECT_VERSION = [^;]+;/g, `CURRENT_PROJECT_VERSION = ${major * 10000 + minor * 100 + patch};`);
if (after !== before) writeFileSync(project, after);

run(mobile, 'npx', ['cap', 'sync']);
console.log(`\nFulmio ${version} liegt in beiden Projekten${api ? `, mit dem Testserver ${api}` : ''}.`);
