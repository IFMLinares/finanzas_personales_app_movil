/* global __dirname */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loader } = require('../binance/binance-harness.cjs');

// S5 removed the development connection diagnostics on the user's request. These tests pin that
// removal: the preview service keeps only the read-only preview API and never regains a probe,
// a displayed server origin or an unauthenticated OPTIONS helper.
function service() {
  const state = { baseUrl: 'http://100.64.5.7:8000/api' };
  const boundaries = {
    '@/api/apiBaseUrl': { API_BASE_URL: state.baseUrl },
    '@/api/apiClient': { __esModule: true, default: { defaults: { get baseURL() { return state.baseUrl; } } } },
    'react-native': { Platform: { OS: 'android' } },
    'expo-secure-store': {
      getItemAsync: async () => 'token-a',
      setItemAsync: async () => {},
      deleteItemAsync: async () => {},
    },
    'expo/fetch': { fetch: async () => ({ status: 401, url: state.baseUrl, json: async () => ({}) }) },
    'expo-file-system': { File: class { constructor(uri) { this.uri = uri; this.exists = true; this.size = 184; } } },
  };
  const load = loader(boundaries, { __DEV__: true, process: { env: {} }, Blob });
  return { module: load('services/bancamigaPreviewService.ts'), state };
}

test('the preview service no longer exposes the removed connection diagnostics', () => {
  const { module } = service();
  for (const name of [
    'getBancamigaConnectionProbeServer',
    'resolveBancamigaServerOrigin',
    'probeBancamigaConnection',
  ]) {
    assert.equal(Object.hasOwn(module, name), false, `${name} must stay removed`);
  }
});

test('the preview-only API keeps resolving HTTP and HTTPS configured origins', () => {
  const { module } = service();
  for (const name of ['getBancamigaPreviewOrigin', 'getBancamigaSyntheticPreviewOrigin', 'fetchBancamigaPreview', 'fetchBancamigaSyntheticPreview']) {
    assert.equal(typeof module[name], 'function', `${name} stays available`);
  }
  assert.equal(module.getBancamigaPreviewOrigin(), 'http://100.64.5.7:8000/api', 'plain HTTP stays a valid preview origin');

  const https = service();
  https.state.baseUrl = 'https://api.example.test:8443/api';
  assert.equal(https.module.getBancamigaPreviewOrigin(), 'https://api.example.test:8443/api', 'HTTPS stays a valid preview origin');
});
