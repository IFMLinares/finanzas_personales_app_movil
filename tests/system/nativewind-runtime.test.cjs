/* global __dirname */
// NativeWind styles are registered at bundle time by the Metro runtime and read at
// render time by application JSX. Both sides must use the same physical module.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const root = path.resolve(__dirname, '../..');
const app = createRequire(path.join(root, 'package.json'));
const nativewind = createRequire(app.resolve('nativewind/package.json'));

test('Metro and application JSX resolve a single NativeWind stylesheet runtime', () => {
  assert.equal(
    app.resolve('react-native-css-interop/package.json'),
    nativewind.resolve('react-native-css-interop/package.json'),
    'Different physical runtimes can register compiled CSS into a module that application JSX never reads',
  );
});

test('styles registered through the Metro runtime are readable through the application runtime', () => {
  const cache = new Map();
  const observable = initial => {
    let value = initial;
    return { get: () => value, set: next => { value = next; } };
  };
  function loadStyles(resolver) {
    const directory = path.dirname(resolver.resolve('react-native-css-interop/package.json'));
    const filename = path.join(directory, 'dist/runtime/native/styles.js');
    if (cache.has(filename)) return cache.get(filename);
    const module = { exports: {} };
    cache.set(filename, module.exports);
    const boundaries = {
      react: { createContext: value => ({ value }) },
      'react-native': { Appearance: {} },
      '../../shared': { StyleRuleSetSymbol: Symbol.for('rules'), StyleRuleSymbol: Symbol.for('rule') },
      '../observable': { observable },
      './appearance-observables': { cssVariableObservable: observable },
      './unit-observables': { rem: { set() {} } },
      './globals': { flags: new Map(), warnings: new Map() },
    };
    vm.runInNewContext(`(function(require,module,exports){${fs.readFileSync(filename, 'utf8')}\n})`, { global: {} }, { filename })(
      name => {
        assert.ok(Object.hasOwn(boundaries, name), `Unexpected native boundary: ${name}`);
        return boundaries[name];
      },
      module,
      module.exports,
    );
    return module.exports;
  }
  const registration = loadStyles(nativewind);
  const rendering = loadStyles(app);
  registration.injectData({ rules: { 'text-white': { n: [{ s: { color: 'white' } }] } } });
  assert.equal(rendering.getStyle('text-white')?.n[0].s.color, 'white');
});
