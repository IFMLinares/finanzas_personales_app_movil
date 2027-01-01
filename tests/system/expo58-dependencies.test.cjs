/* global __dirname */
// SDK58 dependency contract: every declared Expo-managed dependency must match the
// versions bundled with the installed SDK, the npm lock must stay authoritative, and
// unrelated project scripts/config must keep working.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const root = path.resolve(__dirname, '../..');
const app = createRequire(path.join(root, 'package.json'));
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
const bundled = app('expo/bundledNativeModules.json');

const parse = version => String(version).replace(/^[^\d]*/, '').split('-')[0].split('.').map(Number);

function satisfies(version, range) {
  if (typeof range !== 'string') return false;
  if (range === '*' || range === 'latest') return true;
  if (!/^[~^]?\d/.test(range)) return true; // workspace:, file:, git or npm aliases are not version ranges
  const operator = '~^'.includes(range[0]) ? range[0] : '=';
  const floor = parse(range);
  const target = parse(version);
  if (target.length !== 3 || floor.some(Number.isNaN) || target.some(Number.isNaN)) return false;
  const atLeast = (a, b) => a[0] > b[0] || (a[0] === b[0] && (a[1] > b[1] || (a[1] === b[1] && a[2] >= b[2])));
  if (!atLeast(target, floor)) return false;
  if (operator === '=') return target.every((value, index) => value === floor[index]);
  if (operator === '~') return target[0] === floor[0] && target[1] === floor[1];
  return floor[0] === 0 ? target[0] === 0 && target[1] === floor[1] : target[0] === floor[0];
}

const declared = { ...pkg.dependencies, ...pkg.devDependencies };
const lockedVersion = name => lock.packages[`node_modules/${name}`]?.version;

test('SDK58 is the declared and locked Expo runtime', () => {
  assert.match(pkg.dependencies.expo, /^~58\./);
  assert.match(lockedVersion('expo'), /^58\./);
  assert.equal(lock.lockfileVersion, 3, 'The repository npm contract is lockfileVersion 3');
});

test('declared Expo-managed packages match the SDK58 bundled versions', () => {
  const managed = Object.keys(declared).filter(name => Object.hasOwn(bundled, name));
  assert.ok(managed.length >= 25, `Expected the SDK58 managed dependencies, found ${managed.length}`);
  for (const name of managed) {
    const version = lockedVersion(name);
    assert.ok(version, `${name} is declared but missing from package-lock.json`);
    assert.ok(satisfies(version, bundled[name]), `${name}@${version} does not satisfy SDK58's ${bundled[name]}`);
    assert.ok(satisfies(version, pkg.dependencies[name] || pkg.devDependencies[name]), `${name}@${version} is outside the declared range`);
  }
});

test('React runtime versions follow the SDK58 bundled versions', () => {
  for (const name of ['react', 'react-dom', 'react-native']) {
    assert.equal(pkg.dependencies[name], bundled[name], `${name} must use the SDK58 bundled version`);
    assert.equal(lockedVersion(name), bundled[name]);
  }
});

test('the Expo Router react-navigation fork replaces standalone react-navigation packages', () => {
  for (const name of ['@react-navigation/native', '@react-navigation/bottom-tabs', '@react-navigation/elements']) {
    assert.equal(declared[name], undefined, `${name} is no longer used by Expo Router 58`);
    assert.equal(lock.packages[`node_modules/${name}`], undefined, `${name} must not be locked`);
  }
});

test('package-lock resolves every declared dependency at a satisfying version', () => {
  for (const [name, range] of Object.entries(declared)) {
    const version = lockedVersion(name);
    assert.ok(version, `${name} is declared but missing from package-lock.json`);
    assert.ok(satisfies(version, range), `${name}@${version} is outside the declared range ${range}`);
  }
});

test('NativeWind resolves one css-interop runtime for Metro and application JSX', () => {
  const nativewind = createRequire(app.resolve('nativewind/package.json'));
  assert.equal(
    app.resolve('react-native-css-interop/package.json'),
    nativewind.resolve('react-native-css-interop/package.json'),
    'Separate physical css-interop copies make compiled styles unreadable by application JSX',
  );
});

test('unrelated npm scripts keep their previous behavior', () => {
  assert.deepEqual(pkg.scripts, {
    start: 'expo start',
    dev: 'node scripts/start-dev.mjs',
    prod: 'expo start --env-file .env.production',
    'build:local': 'npx eas build --platform android --profile production --local',
    'build:android:debug:local': 'cd android && EXPO_PUBLIC_API_URL=http://144.91.101.243:8000/api ./gradlew assembleDebug',
    'build:android:release:local': 'cd android && EXPO_PUBLIC_API_URL=http://144.91.101.243:8000/api ./gradlew assembleRelease',
    'reset-project': 'node ./scripts/reset-project.js',
    android: 'expo run:android',
    ios: 'expo run:ios',
    web: 'expo start --web',
    lint: 'expo lint',
  });
  assert.equal(pkg.main, 'expo-router/entry');
  assert.equal(pkg.private, true);
});

test('the NativeWind build pipeline configuration is unchanged', () => {
  const babel = fs.readFileSync(path.join(root, 'babel.config.js'), 'utf8');
  assert.match(babel, /jsxImportSource: "nativewind"/);
  assert.match(babel, /"nativewind\/babel"/);
  const metro = fs.readFileSync(path.join(root, 'metro.config.js'), 'utf8');
  assert.match(metro, /withNativeWind\(config/);
  assert.match(metro, /global\.css/);
  assert.match(metro, /unstable_enablePackageExports = true/);
  const tailwind = fs.readFileSync(path.join(root, 'tailwind.config.js'), 'utf8');
  assert.match(tailwind, /nativewind\/preset/);
  assert.match(fs.readFileSync(path.join(root, 'global.css'), 'utf8'), /@tailwind base;/);
});

test('the app config preserves Android cleartext HTTP access through expo-build-properties', () => {
  const appConfig = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8')).expo;
  const plugin = appConfig.plugins.find(item => Array.isArray(item) && item[0] === 'expo-build-properties');
  assert.ok(plugin, 'expo-build-properties must keep android.usesCleartextTraffic working on SDK58');
  assert.equal(plugin[1].android.usesCleartextTraffic, true);
  assert.equal(appConfig.android.usesCleartextTraffic, undefined, 'SDK58 no longer reads the removed android field');
  assert.equal(appConfig.android.package, 'com.ifmlinares.finanzas');
  assert.equal(appConfig.android.googleServicesFile, './google-services.json');
  assert.equal(appConfig.scheme, 'finanzasmobile');
  assert.equal(appConfig.orientation, 'portrait');
  assert.equal(appConfig.userInterfaceStyle, 'dark');
  assert.equal(appConfig.experiments.typedRoutes, true);
  assert.equal(appConfig.experiments.reactCompiler, true);
  assert.ok(appConfig.plugins.some(item => (Array.isArray(item) ? item[0] : item) === 'expo-router'));
  assert.ok(appConfig.plugins.some(item => (Array.isArray(item) ? item[0] : item) === 'expo-splash-screen'));
});
