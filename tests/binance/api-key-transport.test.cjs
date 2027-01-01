/* global __dirname */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const axios = require("axios");
function loadApp(baseURL, replyStatus = 200, detail = 'GeneratedOnlyApiKey123456') {
  const root = path.resolve(__dirname, "../..");
  const cache = new Map(), calls = [], logs = [];
  let clientRef;
  const fakeAxios = Object.assign((...args) => axios(...args), axios);
  fakeAxios.create = options => {
    const client = axios.create(options);
    clientRef = client;
    client.defaults.adapter = async config => {
      calls.push({url: client.getUri(config), body: config.data});
      if (replyStatus >= 400) throw {config, response: {status: replyStatus, data: {detail, config, connection: {state: "error", public_key: "PUBLIC", key_type: "Ed25519", last_checked_at: null, api_key: "GeneratedOnlyApiKey123456"}}}};
      return {data: {connection: {state: "verified"}, diagnostic: {}}, status: 200, statusText: "OK", headers: {}, config};
    };
    return client;
  };
  const boundaries = {
    axios: fakeAxios,
    "react-native": {DeviceEventEmitter: {emit() {}}},
    "expo-secure-store": {getItemAsync: async () => null},
    "expo-router": {router: {replace() {}}},
  };
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const module = {exports: {}}; cache.set(file, module);
    const code = ts.transpileModule(fs.readFileSync(file, "utf8"), {compilerOptions: {module: ts.ModuleKind.CommonJS, esModuleInterop: true}}).outputText;
    const req = name => {
      if (Object.hasOwn(boundaries, name)) return boundaries[name];
      const target = name.startsWith("@/") ? path.join(root, name.slice(2)) : path.resolve(path.dirname(file), name);
      return load(target + ".ts");
    };
    vm.runInNewContext("(function(require,module,exports){" + code + "})", {
      URL,
      process: {env: {EXPO_PUBLIC_API_URL: baseURL}},
      console: {log: (...args) => logs.push(args.join(" ")), error: (...args) => logs.push(args.join(" "))},
    }, {filename: file})(req, module, module.exports);
    return module.exports;
  }
  return {load, root, calls, logs, getClient: () => clientRef};
}
test("real apiClient must not send Binance API key over LAN HTTP", async () => {
  const h = loadApp("http://192.168.1.20:8000/api");
  const service = h.load(path.join(h.root, "services/binanceService.ts")).binanceService;
  let rejected = false;
  try { await service.verifyConnection(42, "GeneratedOnlyApiKey123456"); } catch { rejected = true; }
  assert.equal(h.calls.length, 0, JSON.stringify(h.calls));
  assert.equal(rejected, true);
});
test("HTTPS uses actual baseURL and sends exactly the generated key", async () => {
  const h = loadApp("https://offline.invalid/api");
  const service = h.load(path.join(h.root, "services/binanceService.ts")).binanceService;
  await service.verifyConnection(42, "GeneratedOnlyApiKey123456");
  assert.deepEqual(h.calls, [{url: "https://offline.invalid/api/binance/accounts/42/connection/verify/", body: JSON.stringify({api_key: "GeneratedOnlyApiKey123456"})}]);
  assert.ok(!h.logs.join(" ").includes("GeneratedOnlyApiKey123456"));
});

test('known local outbound-policy errors have a fixed message without leaking the request', async () => {
  const h = loadApp('https://offline.invalid/api', 502, 'outbound_policy_blocked');
  const service = h.load(path.join(h.root, 'services/binanceService.ts')).binanceService;
  await assert.rejects(service.verifyConnection(42, 'GeneratedOnlyApiKey123456'), error => {
    assert.match(error.message, /servidor bloqueó las consultas a Binance/);
    assert.equal(error.status, 502);
    assert.equal(error.config, undefined);
    assert.ok(!JSON.stringify(error).includes('GeneratedOnlyApiKey123456'));
    return true;
  });
});

test('explicit account-and-server permission permits only this HTTP verification', async () => {
  const h = loadApp('http://192.168.1.20:8000/api');
  const { binanceService, getBinanceServerUrl } = h.load(path.join(h.root, 'services/binanceService.ts'));
  const httpPermission = { accountId: '42', serverUrl: getBinanceServerUrl() };
  await binanceService.verifyConnection(42, 'GeneratedOnlyApiKey123456', { httpPermission });
  assert.deepEqual(h.calls, [{
    url: 'http://192.168.1.20:8000/api/binance/accounts/42/connection/verify/',
    body: JSON.stringify({ api_key: 'GeneratedOnlyApiKey123456' }),
  }]);
  assert.ok(!h.logs.join(' ').includes('GeneratedOnlyApiKey123456'));
  await assert.rejects(binanceService.verifyConnection(42, 'GeneratedOnlyApiKey123456', { httpPermission: null }));
  assert.equal(h.calls.length, 1);
});

test('HTTP consent cannot authorize another account, server, port or API path', async () => {
  for (const httpPermission of [
    { accountId: '43', serverUrl: 'http://192.168.1.20:8000/api' },
    { accountId: '42', serverUrl: 'http://other.invalid:8000/api' },
    { accountId: '42', serverUrl: 'http://192.168.1.20:9000/api' },
    { accountId: '42', serverUrl: 'http://192.168.1.20:8000/other' },
  ]) {
    const h = loadApp('http://192.168.1.20:8000/api');
    const service = h.load(path.join(h.root, 'services/binanceService.ts')).binanceService;
    await assert.rejects(service.verifyConnection(42, 'GeneratedOnlyApiKey123456', { httpPermission }));
    assert.equal(h.calls.length, 0);
  }
});

test('approved request pins its backend even if defaults change during authentication', async () => {
  const h = loadApp('http://192.168.1.20:8000/api');
  const { binanceService, getBinanceServerUrl } = h.load(path.join(h.root, 'services/binanceService.ts'));
  const httpPermission = { accountId: '42', serverUrl: getBinanceServerUrl() };
  h.getClient().interceptors.request.use(config => {
    h.getClient().defaults.baseURL = 'http://other.invalid/api';
    return config;
  });
  await binanceService.verifyConnection(42, 'GeneratedOnlyApiKey123456', { httpPermission });
  assert.equal(h.calls[0].url, 'http://192.168.1.20:8000/api/binance/accounts/42/connection/verify/');
  await assert.rejects(binanceService.verifyConnection(42, 'GeneratedOnlyApiKey123456', { httpPermission }));
  assert.equal(h.calls.length, 1);
});

test('a cancelled approved HTTP verification does not dispatch credentials', async () => {
  const h = loadApp('http://192.168.1.20:8000/api');
  const { binanceService, getBinanceServerUrl } = h.load(path.join(h.root, 'services/binanceService.ts'));
  const httpPermission = { accountId: '42', serverUrl: getBinanceServerUrl() };
  const controller = new AbortController(); controller.abort();
  await assert.rejects(binanceService.verifyConnection(42, 'GeneratedOnlyApiKey123456', {
    httpPermission, signal: controller.signal,
  }));
  assert.equal(h.calls.length, 0);
  assert.ok(!h.logs.join(' ').includes('GeneratedOnlyApiKey123456'));
});

for (const status of [400,404,409,429,502,503]) {
 test(`real-client ${status} errors discard raw request and secret`, async () => {
   const h = loadApp("https://offline.invalid/api", status);
   const service = h.load(path.join(h.root, "services/binanceService.ts")).binanceService;
   await assert.rejects(service.verifyConnection(42, "GeneratedOnlyApiKey123456"), error => {
     assert.equal(error.status, status); assert.equal(error.config, undefined); assert.equal(error.response, undefined);
     assert.ok(!JSON.stringify(error).includes("GeneratedOnlyApiKey123456"));
     assert.ok(!error.message.includes("GeneratedOnlyApiKey123456"));
     if (status === 502) {assert.equal(error.connection.state, "error"); assert.equal(error.connection.public_key, "PUBLIC"); assert.equal(error.connection.api_key, undefined);}
     return true;
   });
 });
}
