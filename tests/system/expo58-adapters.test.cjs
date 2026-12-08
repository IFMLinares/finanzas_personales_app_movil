/* global __dirname */
// SDK58 replaced the standalone react-navigation packages and tightened native prop
// types. These probes pin the minimum adapters those changes require.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.resolve(__dirname, '../..');

function parseSource(relativePath) {
  return ts.createSourceFile(
    relativePath,
    fs.readFileSync(path.join(root, relativePath), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
}

function expressions(relativePath, attribute) {
  const source = parseSource(relativePath);
  const found = [];
  function visit(node) {
    if (ts.isJsxAttribute(node) && node.name.getText(source) === attribute &&
        node.initializer && ts.isJsxExpression(node.initializer)) {
      found.push(node.initializer.expression.getText(source));
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return found;
}

function imports(relativePath) {
  const source = parseSource(relativePath);
  const found = [];
  function visit(node) {
    if (ts.isImportDeclaration(node)) {
      found.push({ from: node.moduleSpecifier.text, clause: node.importClause && node.importClause.getText(source) });
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return found;
}

test('SDK58 refresh adapters await one refetch and preserve rejection', async () => {
  for (const screen of ['budgets', 'category', 'debts']) {
    const [expression] = expressions(`app/${screen}/index.tsx`, 'onRefresh');
    assert.ok(expression, `app/${screen}/index.tsx must adapt RefreshControl.onRefresh`);
    let calls = 0;
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    const callback = Function('refetch', `return (${expression})`)((...args) => {
      assert.deepEqual(args, []);
      calls++;
      return pending;
    });
    let done = false;
    const result = callback().then(value => { done = true; return value; });
    assert.equal(calls, 1);
    await Promise.resolve();
    assert.equal(done, false);
    release({ data: [], isSuccess: true });
    assert.equal(await result, undefined);
    const failure = new Error('offline');
    const reject = Function('refetch', `return (${expression})`)(() => Promise.reject(failure));
    await assert.rejects(reject(), error => error === failure);
  }
});

test('SDK58 tab adapters preserve configured string colors', () => {
  const values = expressions('app/(tabs)/_layout.tsx', 'color')
    .filter(expression => expression.includes('typeof color'));
  assert.equal(values.length, 3, 'Every Ionicons tab icon must adapt the SDK58 ColorValue prop');
  for (const expression of values) {
    const tint = Function('color', `return (${expression})`);
    for (const color of ['#465fff', '#667085', '#94a3b8', 'rgb(255,255,255)', 'transparent']) {
      assert.equal(tint(color), color);
    }
    for (const color of [null, undefined]) assert.equal(tint(color), undefined);
  }
});

test('SDK58 footer preserves loading and retry elements and omits absent content', () => {
  const relativePath = 'components/ui/SelectModal.tsx';
  const source = parseSource(relativePath);
  let factory;
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'paginationFooter') {
      factory = node.initializer.getText(source);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.ok(factory);
  const [expression] = expressions(relativePath, 'ListFooterComponent');
  const code = ts.transpileModule(
    `const footer = ${factory}; return ${expression.replace('paginationFooter', 'footer')};`,
    { compilerOptions: { jsx: ts.JsxEmit.React } },
  ).outputText;
  const React = { createElement: (type, props, ...children) => ({ type, props, children }) };
  let retries = 0;
  const retry = () => { retries++; };
  function render(loading, error) {
    return Function(
      'React', 'View', 'ActivityIndicator', 'TouchableOpacity', 'Typography',
      'loadingMore', 'loadingMoreError', 'onRetryLoadMore', code,
    )(React, 'View', 'ActivityIndicator', 'TouchableOpacity', 'Typography', loading, error, retry);
  }
  assert.equal(render(false, false), undefined);
  assert.equal(render(true, false).children[0].type, 'ActivityIndicator');
  const error = render(false, true);
  assert.equal(error.props.accessibilityLabel, 'Reintentar gastos');
  assert.equal(error.props.onPress, retry);
  error.props.onPress();
  assert.equal(retries, 1);
  assert.equal(render(true, true).children[0].type, 'ActivityIndicator');
});

test('TemplateModal reads focus from the Expo Router react-navigation fork', () => {
  const sources = imports('components/ui/TemplateModal.tsx');
  assert.ok(sources.some(item => item.from === 'expo-router/react-navigation' && /useIsFocused/.test(item.clause)));
  assert.equal(sources.some(item => item.from === '@react-navigation/native'), false);
});

test('HapticTab keeps its SDK58 types through Expo Router subpaths', () => {
  const sources = imports('components/haptic-tab.tsx');
  assert.ok(sources.some(item => item.from === 'expo-router/js-tabs' && /BottomTabBarButtonProps/.test(item.clause)));
  assert.ok(sources.some(item => item.from === 'expo-router/react-navigation' && /PlatformPressable/.test(item.clause)));
  assert.equal(sources.some(item => item.from.startsWith('@react-navigation/')), false);
});
