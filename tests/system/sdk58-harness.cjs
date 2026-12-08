/* global __dirname */
// Minimal offline React + TypeScript loader used by the SDK58 startup regressions.
// It renders function components with hooks so both notification entry points can be
// exercised together, without importing the real native or network modules.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.resolve(__dirname, '../..');

function createHarness(boundaries, globals = {}) {
  const cache = new Map();
  const instances = new Map();
  let component;
  let props;
  let tree;
  let dirty = true;
  let current = null;
  let cursor = 0;
  const same = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length &&
    a.every((value, index) => Object.is(value, b[index]));
  const slot = initial => {
    const index = cursor++;
    if (!(index in current.slots)) current.slots[index] = initial();
    return [current, index];
  };
  const react = {
    Fragment: 'Fragment',
    createElement: (type, properties, ...children) => ({ type, props: properties || {}, children }),
    useState: initial => {
      const [instance, index] = slot(() => (typeof initial === 'function' ? initial() : initial));
      instance.setters ||= {};
      instance.setters[index] ||= value => {
        const next = typeof value === 'function' ? value(instance.slots[index]) : value;
        if (!Object.is(next, instance.slots[index])) {
          instance.slots[index] = next;
          dirty = true;
        }
      };
      return [instance.slots[index], instance.setters[index]];
    },
    useRef: initial => {
      const [instance, index] = slot(() => ({ current: initial }));
      return instance.slots[index];
    },
    useMemo: (factory, deps) => {
      const [instance, index] = slot(() => ({}));
      if (!same(instance.slots[index].deps, deps)) instance.slots[index] = { deps, value: factory() };
      return instance.slots[index].value;
    },
    useCallback: (callback, deps) => react.useMemo(() => callback, deps),
    useEffect: (effect, deps) => {
      const [instance, index] = slot(() => ({}));
      const previous = instance.slots[index];
      if (!same(previous && previous.deps, deps)) {
        instance.effects.push(() => {
          previous?.cleanup?.();
          instance.slots[index] = { deps, cleanup: effect() };
        });
      }
    },
  };
  const all = { react, ...boundaries };

  function load(relative) {
    const filename = path.resolve(root, relative);
    assert.ok(filename.startsWith(root + path.sep), `Refusing to load outside the project: ${relative}`);
    if (cache.has(filename)) return cache.get(filename).exports;
    const module = { exports: {} };
    cache.set(filename, module);
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      fileName: filename,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.React,
        esModuleInterop: true,
      },
    }).outputText;
    vm.runInNewContext(`(function(require,module,exports){${source}\n})`, {
      console: { log() {}, error() {} },
      process: { env: {} },
      URL,
      URLSearchParams,
      AbortController,
      setTimeout,
      clearTimeout,
      Promise,
      ...globals,
    }, { filename })(name => {
      if (Object.hasOwn(all, name)) return all[name];
      assert.ok(name.startsWith('.') || name.startsWith('@/'), `Denied module boundary: ${name}`);
      const base = name.startsWith('@/') ? path.resolve(root, name.slice(2)) : path.resolve(path.dirname(filename), name);
      const file = ['.ts', '.tsx', '.js', '.cjs'].map(extension => base + extension)
        .find(candidate => fs.existsSync(candidate));
      assert.ok(file, `Cannot resolve ${name} from ${relative}`);
      return load(path.relative(root, file));
    }, module, module.exports);
    return module.exports;
  }

  const cleanup = instance => instance.slots.forEach(value => value?.cleanup?.());

  function expand(value, key, visited) {
    if (Array.isArray(value)) return value.map((child, index) => expand(child, `${key}/${index}`, visited));
    if (!value || typeof value !== 'object') return value;
    if (typeof value.type === 'function') {
      const nextKey = `${key}:${value.type.name}`;
      visited.add(nextKey);
      if (!instances.has(nextKey)) instances.set(nextKey, { slots: [], effects: [] });
      current = instances.get(nextKey);
      cursor = 0;
      return expand(value.type({ ...value.props, children: value.children }), `${nextKey}/result`, visited);
    }
    return { ...value, children: expand(value.children, key, visited) };
  }

  function render() {
    let rounds = 0;
    do {
      assert.ok(rounds++ < 30, 'Render must converge');
      dirty = false;
      const visited = new Set();
      current = null;
      cursor = 0;
      tree = expand(react.createElement(component, props), 'root', visited);
      for (const [key, instance] of instances) {
        if (!visited.has(key)) {
          cleanup(instance);
          instances.delete(key);
        }
      }
      for (const instance of instances.values()) instance.effects.splice(0).forEach(effect => effect());
    } while (dirty);
    return tree;
  }

  return {
    load,
    render,
    react,
    mount: (value, properties) => {
      component = value;
      props = properties;
      return render();
    },
    unmount: () => {
      instances.forEach(cleanup);
      instances.clear();
    },
    settle: async () => {
      for (let index = 0; index < 100; index++) {
        await Promise.resolve();
        if (dirty) render();
      }
      return tree;
    },
  };
}

module.exports = { createHarness, root };
