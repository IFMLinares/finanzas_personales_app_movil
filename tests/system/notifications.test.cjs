/* global __dirname */
// SDK58 startup compatibility: Expo Go must never touch unsupported remote push APIs,
// and the native path must keep one registration owner with awaited, contained failures.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHarness } = require('./sdk58-harness.cjs');

function startup({ expoGo = false, physical = true, platform = 'android', failAt, permission = 'granted', holdAt } = {}) {
  const calls = [];
  const pending = [];
  const listeners = [];
  const step = async (name, value) => {
    calls.push(name);
    if (failAt === name) throw new Error(`${name} unavailable`);
    if (holdAt === name) return new Promise(resolve => pending.push(() => resolve(value)));
    return value;
  };
  const subscribe = name => {
    calls.push(`listen:${name}`);
    const subscription = { removed: false, remove() { this.removed = true; } };
    listeners.push(subscription);
    return subscription;
  };
  const notifications = {
    AndroidImportance: { MAX: 5 },
    getPermissionsAsync: () => step('permissions', { status: permission }),
    requestPermissionsAsync: () => step('request', { status: permission }),
    getDevicePushTokenAsync: () => step('token', { data: 'test-device-token' }),
    setNotificationChannelAsync: () => step('channel', null),
    setNotificationHandler: () => calls.push('handler'),
    addNotificationReceivedListener: () => subscribe('received'),
    addNotificationResponseReceivedListener: () => subscribe('response'),
  };
  const harness = createHarness({
    expo: { isRunningInExpoGo: () => expoGo },
    'react-native': { Platform: { OS: platform }, KeyboardAvoidingView: 'KeyboardAvoidingView' },
    'expo-device': { isDevice: physical },
    // SDK58 Expo Go must be detected even when deprecated appOwnership is absent.
    'expo-constants': { __esModule: true, default: { appOwnership: null, expoConfig: { version: '1.0.0' } } },
    'expo-notifications': notifications,
    'expo-application': {},
    'expo-status-bar': { StatusBar: 'StatusBar' },
    'expo-splash-screen': { preventAutoHideAsync: async () => {}, hideAsync: async () => {} },
    'expo-system-ui': {},
    'react-native-reanimated': {},
    '../global.css': {},
    'expo-router': { Stack: 'Stack' },
    'expo-router/react-navigation': { DarkTheme: { colors: {} }, ThemeProvider: 'ThemeProvider' },
    '@react-navigation/native': { DarkTheme: { colors: {} }, ThemeProvider: 'ThemeProvider' },
    'react-native-safe-area-context': { SafeAreaProvider: 'SafeAreaProvider' },
    '@tanstack/react-query': { QueryClient: class QueryClient {}, QueryClientProvider: 'QueryClientProvider' },
    '@expo-google-fonts/outfit': { useFonts: () => [false, null] },
    '../services/systemService': {
      systemService: {
        registerDeviceToken: async (token, os) => {
          calls.push(`register:${os}:${token}`);
          if (failAt === 'register') throw new Error('registration unavailable');
        },
      },
    },
    '../components/ForceUpdateScreen': { ForceUpdateScreen: 'ForceUpdateScreen' },
    '../contexts/AuthContext': { AuthProvider: 'AuthProvider' },
    '../contexts/ToastContext': { ToastProvider: 'ToastProvider' },
    '../components/ui/ToastBox': { ToastBox: 'ToastBox' },
  });
  // Exercise both real entry points together: the hook and the root layout.
  const { usePushNotifications } = harness.load('hooks/usePushNotifications.ts');
  const Root = harness.load('app/_layout.tsx').default;
  function Probe() {
    usePushNotifications();
    return harness.react.createElement(Root, {});
  }
  harness.mount(Probe, {});
  return { ...harness, calls, pending, listeners };
}

test('Expo Go skips both push registration entry points despite absent appOwnership', async () => {
  const h = startup({ expoGo: true });
  await h.settle();
  assert.deepEqual(h.calls, [], 'No notification handler, permission, token, channel, listener or backend work in Expo Go');
  h.unmount();
});

test('native startup has one registration owner and awaits Android channel before permissions and token', async () => {
  const h = startup();
  await h.settle();
  assert.equal(h.calls.filter(value => value === 'token').length, 1);
  assert.equal(h.calls.filter(value => value.startsWith('register:')).length, 1);
  assert.ok(h.calls.indexOf('channel') >= 0 && h.calls.indexOf('channel') < h.calls.indexOf('permissions'));
  assert.ok(h.calls.indexOf('permissions') < h.calls.indexOf('token'));
  assert.ok(h.calls.includes('register:android:test-device-token'));
  h.unmount();
  assert.ok(h.listeners.every(item => item.removed));
});

for (const failAt of ['channel', 'permissions', 'request', 'token', 'register']) {
  test(`notification ${failAt} failure is caught without an unhandled setup rejection`, async () => {
    const h = startup({ failAt, permission: failAt === 'request' ? 'undetermined' : 'granted' });
    await h.settle();
    const expected = failAt === 'register' ? 'register:android:test-device-token' : failAt;
    assert.ok(h.calls.includes(expected));
    if (['channel', 'permissions', 'request'].includes(failAt)) assert.equal(h.calls.includes('token'), false);
    if (failAt !== 'register') assert.equal(h.calls.some(value => value.startsWith('register:')), false);
    h.unmount();
    assert.ok(h.listeners.every(item => item.removed));
  });
}

test('unmount fences registration after a delayed native token response', async () => {
  const h = startup({ holdAt: 'token' });
  await h.settle();
  assert.equal(h.pending.length, 1);
  h.unmount();
  h.pending[0]();
  await h.settle();
  assert.equal(h.calls.some(value => value.startsWith('register:')), false);
  assert.ok(h.listeners.every(item => item.removed));
});

test('denied permission or emulator does not register a device token', async () => {
  for (const options of [{ permission: 'denied' }, { physical: false }]) {
    const h = startup(options);
    await h.settle();
    assert.equal(h.calls.includes('token'), false);
    assert.equal(h.calls.some(value => value.startsWith('register:')), false);
    h.unmount();
  }
});

test('web skips native setup and iOS preserves registration without an Android channel', async () => {
  const web = startup({ platform: 'web' });
  await web.settle();
  assert.deepEqual(web.calls, []);
  web.unmount();
  const ios = startup({ platform: 'ios' });
  await ios.settle();
  assert.equal(ios.calls.includes('channel'), false);
  assert.equal(ios.calls.filter(value => value === 'token').length, 1);
  assert.ok(ios.calls.includes('register:ios:test-device-token'));
  ios.unmount();
});
