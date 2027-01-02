const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');

const PRODUCTION = 'http://144.91.101.243:8000/api';
const source = ts.transpileModule(fs.readFileSync(path.resolve(__dirname, '../../api/apiBaseUrl.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function load(env, dev) {
  const module = { exports: {} };
  vm.runInNewContext(source, { module, exports: module.exports, process: { env }, URL, ...(dev === undefined ? {} : { __DEV__: dev }) });
  return module.exports.API_BASE_URL;
}

test('development only uses the launcher origin, never the one from the environment file', () => {
  for (const origin of ['http://100.94.252.73:8000/api', 'http://127.0.0.1:8000/api', 'http://localhost:8000/api',
    'http://10.0.2.2:8000/api', 'http://192.168.1.20:8000/api', 'http://172.16.0.9:8000/api']) {
    assert.equal(load({ EXPO_PUBLIC_API_URL: PRODUCTION, EXPO_PUBLIC_DEV_API_URL: origin }, true), origin);
  }
});

test('development refuses to start against any server that is not local', () => {
  for (const origin of [undefined, '', PRODUCTION, 'https://api.example.test/api', 'http://172.32.0.1/api', 'http://100.128.0.1/api',
    'http://11.0.0.1/api', 'http://127.0.0.1.evil.test/api', 'http://localhost@144.91.101.243:8000/api', 'not a url']) {
    assert.throws(() => load({ EXPO_PUBLIC_API_URL: PRODUCTION, EXPO_PUBLIC_DEV_API_URL: origin }, true), /npm run dev/, String(origin));
  }
});

test('release builds keep using their configured server', () => {
  for (const dev of [false, undefined]) {
    assert.equal(load({ EXPO_PUBLIC_API_URL: PRODUCTION, EXPO_PUBLIC_DEV_API_URL: 'http://127.0.0.1:8000/api' }, dev), PRODUCTION);
  }
});
