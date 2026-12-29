// Builds the web app for the apps and puts it into the projects for iOS and Android.
//
//   node scripts/build.mjs                                  against the real server
//   node scripts/build.mjs --api http://localhost:8089/api  against another one, only for testing
//
// After that, install.sh (iPhone), install-android.sh, Xcode or Gradle build the app itself.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const mobile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const frontend = path.join(mobile, '..', 'frontend');
const at = process.argv.indexOf('--api');
const api = at > 0 ? process.argv[at + 1] : '';
if (at > 0 && !/^https?:\/\//.test(api ?? '')) throw new Error('--api braucht eine Adresse mit http:// oder https://');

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
