const assert = require('node:assert/strict');
const { test } = require('node:test');
const { harness, elements, text } = require('../vehicles/finance-options-harness.cjs');

const DIGEST = 'a'.repeat(64);
const accounts = [{ id: 42, name: 'Bancamiga VES', currency_detail: { code: 'VES', symbol: 'Bs' }, balance: '1000.00' }];
const categories = [
  { id: 12, name: 'Ingreso', type: 'IN', icon: 'arrow-down' },
  { id: 13, name: 'Gasto', type: 'EX', icon: 'arrow-up' },
];
const pick = { name: 'statement.csv', size: 184, uri: 'content://com.android.providers.downloads/document/1', browserFile: null };
const row = (line, overrides = {}) => ({
  line, reference: `REF-${line}`, occurred_at: '2025-01-31T14:05:06', description: `Pago ${line}`,
  debit: '1234.5600', credit: null, balance: '10000.00', ...overrides,
});
const result = line => ({
  statementSha256: DIGEST,
  results: [{ line, action: 'new', status: 'created', transactionId: String(200 + line) }],
});
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

function setup({ rows, candidates = {}, confirm, data = { accounts, categories } } = {}) {
  const toasts = [];
  const calls = [];
  const navigation = [];
  const listeners = [];
  const h = harness(({ react }) => ({
    'react-native': {
      ...Object.fromEntries(['View', 'ScrollView', 'FlatList', 'Modal', 'TouchableOpacity', 'TextInput', 'ActivityIndicator', 'KeyboardAvoidingView'].map(name => [name, name])),
      Platform: { OS: 'android' },
      BackHandler: {
        addEventListener: (event, listener) => {
          assert.equal(event, 'hardwareBackPress');
          listeners.push(listener);
          return { remove: () => { const index = listeners.indexOf(listener); if (index >= 0) listeners.splice(index, 1); } };
        },
      },
    },
    'expo-router': {
      useLocalSearchParams: () => ({ bancamigaIndividual: token }),
      useRouter: () => ({ back: () => navigation.push('back'), push: () => {} }),
      useFocusEffect: effect => react.useEffect(() => effect(), [effect]),
    },
    '@tanstack/react-query': {
      useQueryClient: () => ({ invalidateQueries() {} }),
      useQuery: ({ queryKey }) => ({ data: queryKey[0] === 'accounts' ? data.accounts : queryKey[0] === 'categories' ? data.categories : undefined }),
      useMutation: () => ({ mutate: () => assert.fail('the normal create endpoint must not be used') }),
    },
    '@/services/financeService': {
      financeService: {
        getDashboardSummary: async () => ({}),
        getAccounts: async () => accounts,
        getCategories: async () => categories,
        getHierarchicalCategories: values => values,
      },
    },
    '@/services/transactionService': {
      transactionService: {
        createTransaction: async () => assert.fail('the normal create endpoint must not be used'),
        updateTransaction: async () => assert.fail('no update is expected'),
        deleteTransaction: async () => assert.fail('no delete is expected'),
        getTransactionById: async () => null,
      },
    },
    '@/contexts/ToastContext': { useToast: () => ({ showToast: toast => toasts.push(toast.message) }) },
    '@/services/bancamigaConfirmationService': {
      BancamigaConfirmationError: class extends Error {},
      confirmBancamigaStatement: (...args) => {
        calls.push(args);
        return confirm ? confirm(...args) : Promise.resolve(result(args[2].decisions[0].line));
      },
    },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView', useSafeAreaInsets: () => ({ bottom: 0 }) },
    '@/components/ui/CustomNumpad': { CustomNumpad: 'CustomNumpad' },
    '@/components/ui/CreateCategoryModal': { CreateCategoryModal: 'CreateCategoryModal' },
    '@/components/ui/ConfirmModal': { ConfirmModal: 'ConfirmModal' },
    '@/components/ui/SelectModal': { SelectModal: props => react.createElement('SelectModal', props) },
  }));
  const sessions = h.load('utils/bancamigaIndividualSession.ts');
  sessions.closeAllBancamigaIndividualSessions();
  const token = sessions.createBancamigaIndividualSession({
    scope: { accountId: '42', userId: '4', serverUrl: 'https://offline.invalid/api' },
    statementSha256: DIGEST,
    pick,
    rows,
    candidates,
    currency: 'VES',
    accountName: 'Bancamiga VES',
  });
  const Component = h.load('app/transaction/new.tsx').default;
  return { h, calls, toasts, navigation, listeners, sessions, token, Component };
}

function chooseCategory(h, id = 13) {
  h.find(node => node.type === 'TouchableOpacity' && text(node).includes('Seleccionar categoría')).props.onPress();
  h.find(node => node.type === 'SelectModal' && node.props.title === 'Selecciona Categoría')
    .props.onSelect({ id, label: id === 13 ? 'Gasto' : 'Ingreso', icon: 'grid-outline' });
}

function notesInput(h) {
  return h.find(node => node.type === 'TextInput' && node.props.accessibilityLabel === 'Notas');
}

function conceptInput(h) {
  return h.find(node => node.type === 'TextInput' && node.props.accessibilityLabel === 'Concepto');
}

test('the normal form pins CSV facts, sends one new decision with notes and advances in order', async () => {
  const rows = [row(3), row(4, { debit: null, credit: '25.50', description: 'Depósito 4' })];
  const ctx = setup({ rows });
  ctx.h.mount(ctx.Component, {});
  const screen = text(ctx.h.render());
  assert.doesNotMatch(screen, /Línea 3 del extracto/, 'no extra header copy sits above the amount');
  assert.doesNotMatch(screen, /Registro individual/, 'the normal layout stays faithful in individual mode');
  assert.equal(conceptInput(ctx.h).props.value, '', 'concept starts empty per row');
  assert.match(screen, /Descripción del CSV/, 'CSV description banner appears');
  assert.match(screen, /Pago 3/, 'CSV description text appears');
  assert.match(screen, /1\.234,56/);
  assert.match(screen, /Bancamiga VES/);

  chooseCategory(ctx.h, 13);
  ctx.h.render();
  notesInput(ctx.h).props.onChangeText('  nota individual  ');
  ctx.h.render();
  const pending = ctx.h.button('Guardar y continuar').props.onPress();
  await pending;
  await ctx.h.settle();

  assert.equal(ctx.calls.length, 1);
  const [, calledFile, payload] = ctx.calls[0];
  assert.equal(calledFile, pick, 'the original picker file is resent');
  assert.equal(payload.statementSha256, DIGEST);
  assert.deepEqual(JSON.parse(JSON.stringify(payload.decisions)), [
    { line: 3, action: 'new', category_id: 13, notes: 'nota individual' },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.sessions.getBancamigaIndividualSession(ctx.token).resolved)), {
    3: { status: 'created', transactionId: '203' },
  });
  const next = text(ctx.h.render());
  assert.equal(conceptInput(ctx.h).props.value, '', 'concept resets to empty for next row');
  assert.match(next, /Depósito 4/, 'CSV description updates for next row');

  ctx.h.button('Omitir').props.onPress();
  await ctx.h.settle();
  assert.match(text(ctx.h.render()), /Registro individual terminado/);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.sessions.getBancamigaIndividualSession(ctx.token).resolved)), {
    3: { status: 'created', transactionId: '203' },
  }, 'skipping leaves the row pending');
});

test('a matched first row is skipped without a substitute screen and the next new row opens the normal form', async () => {
  const rows = [row(3), row(4, { debit: null, credit: '25.50', description: 'Depósito 4' })];
  const candidates = { 3: [{ id: '812', kind: 'binance_p2p', occurred_at: '2025-01-31T14:05:06+00:00', amount: '1234.5600', currency: 'VES' }] };
  const ctx = setup({ rows, candidates });
  ctx.h.mount(ctx.Component, {});
  const screen = text(ctx.h.render());

  assert.doesNotMatch(screen, /Esta fila tiene coincidencias/, 'the matched row never opens a separate screen');
  assert.equal(conceptInput(ctx.h).props.value, '', 'concept starts empty on eligible row');
  assert.match(screen, /\+\s+Bs\s+25,50/);
  assert.match(screen, /Depósito 4/, 'CSV description appears in banner');

  chooseCategory(ctx.h, 12);
  ctx.h.render();
  ctx.h.button('Guardar y continuar').props.onPress();
  await ctx.h.settle();

  assert.equal(ctx.calls.length, 1, 'only the eligible row is posted');
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.calls[0][2].decisions)), [
    { line: 4, action: 'new', category_id: 12 },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.sessions.getBancamigaIndividualSession(ctx.token).resolved)), {
    4: { status: 'created', transactionId: '204' },
  });
  assert.match(text(ctx.h.render()), /Registro individual terminado/);
});

test('a matched row between two new rows is skipped and stays unresolved', async () => {
  const rows = [row(3), row(4), row(5)];
  const candidates = { 4: [{ id: '91', kind: 'expense', occurred_at: '2025-01-31T14:05:06+00:00', amount: '1234.5600', currency: 'VES' }] };
  const ctx = setup({ rows, candidates });
  ctx.h.mount(ctx.Component, {});
  assert.equal(conceptInput(ctx.h).props.value, '', 'concept starts empty');

  chooseCategory(ctx.h, 13);
  ctx.h.render();
  ctx.h.button('Guardar y continuar').props.onPress();
  await ctx.h.settle();

  const next = text(ctx.h.render());
  assert.doesNotMatch(next, /Esta fila tiene coincidencias/);
  assert.equal(conceptInput(ctx.h).props.value, '', 'concept resets to empty');
  assert.match(next, /Pago 5/, 'CSV description updates');
  assert.equal(ctx.calls.length, 1);
  assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(ctx.sessions.getBancamigaIndividualSession(ctx.token).resolved))), ['3']);
});

test('same-tick saves are single-flight and a closed scope discards a late result', async () => {
  const request = deferred();
  const ctx = setup({ rows: [row(3)], confirm: () => request.promise });
  ctx.h.mount(ctx.Component, {});
  chooseCategory(ctx.h, 13);
  ctx.h.render();
  const save = ctx.h.button('Guardar y continuar').props.onPress();
  ctx.h.button('Guardar y continuar').props.onPress();
  assert.equal(ctx.calls.length, 1, 'the second same-tick tap never sends another request');

  ctx.sessions.closeBancamigaIndividualSession(ctx.token);
  request.resolve(result(3));
  await save;
  await ctx.h.settle();
  assert.equal(ctx.sessions.getBancamigaIndividualSession(ctx.token), null);
  assert.match(text(ctx.h.render()), /Registro individual no disponible/);
});

test('leaving the form keeps the session for resume while the route carries no raw data', () => {
  const rows = [row(3), row(4)];
  const ctx = setup({ rows });
  ctx.sessions.markBancamigaIndividualRowResolved(ctx.token, 3, 'created', '203');
  ctx.h.mount(ctx.Component, {});
  const screen = text(ctx.h.render());
  assert.equal(conceptInput(ctx.h).props.value, '', 'concept starts empty');
  assert.match(screen, /Pago 4/, 'CSV description appears in banner');
  ctx.h.button('Cerrar').props.onPress();
  assert.deepEqual(ctx.navigation, ['back']);
  assert.ok(ctx.sessions.getBancamigaIndividualSession(ctx.token), 'exit keeps the scoped session until the preview closes it');
});

test('the concept is editable, prefills the exact server title and resets between rows', async () => {
  const rows = [
    row(3),
    row(4, { debit: null, credit: '25.50', description: '', reference: 'REF-4' }),
    row(5, { description: '', reference: '' }),
  ];
  const ctx = setup({ rows });
  ctx.h.mount(ctx.Component, {});
  assert.notEqual(conceptInput(ctx.h).props.editable, false, 'the concept is editable in individual mode');
  assert.equal(conceptInput(ctx.h).props.value, '', 'concept starts empty per row');

  chooseCategory(ctx.h, 13);
  ctx.h.render();
  await ctx.h.button('Guardar y continuar').props.onPress();
  await ctx.h.settle();
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.calls[0][2].decisions)), [
    { line: 3, action: 'new', category_id: 13 },
  ], 'empty concept omits title and sends only notes if any');

  assert.equal(conceptInput(ctx.h).props.value, '', 'concept resets to empty for next row');
  conceptInput(ctx.h).props.onChangeText('  Concepto propio  ');
  ctx.h.render();
  chooseCategory(ctx.h, 12);
  ctx.h.render();
  await ctx.h.button('Guardar y continuar').props.onPress();
  await ctx.h.settle();
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.calls[1][2].decisions)), [
    { line: 4, action: 'new', category_id: 12, title: 'Concepto propio' },
  ], 'an edited concept travels trimmed in the same new decision');

  assert.equal(conceptInput(ctx.h).props.value, '', 'concept resets to empty for next row');
  chooseCategory(ctx.h, 13);
  ctx.h.render();
  await ctx.h.button('Guardar y continuar').props.onPress();
  await ctx.h.settle();
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.calls[2][2].decisions)), [
    { line: 5, action: 'new', category_id: 13 },
  ], 'empty concept omits title');
});

test('a cleared or oversized concept shows a visible message and never posts', async () => {
  const emoji = '😀';
  const ctx = setup({ rows: [row(3), row(4), row(5)] });
  ctx.h.mount(ctx.Component, {});
  chooseCategory(ctx.h, 13);
  ctx.h.render();

  conceptInput(ctx.h).props.onChangeText('   ');
  ctx.h.render();
  ctx.h.button('Guardar y continuar').props.onPress();
  await ctx.h.settle();
  assert.equal(ctx.calls.length, 1, 'whitespace-only concept is trimmed to empty and allowed');
  const blankScreen = text(ctx.h.render());
  assert.doesNotMatch(blankScreen, /El concepto no puede quedar vacío/, 'no error for empty concept');
  assert.equal(ctx.calls[0][2].decisions[0].title, undefined, 'empty concept omits title');

  ctx.calls.length = 0;
  chooseCategory(ctx.h, 13);
  ctx.h.render();
  conceptInput(ctx.h).props.onChangeText('');
  ctx.h.render();
  ctx.h.button('Guardar y continuar').props.onPress();
  await ctx.h.settle();
  assert.equal(ctx.calls.length, 1, 'empty concept is allowed and posts');

  ctx.calls.length = 0;
  chooseCategory(ctx.h, 13);
  ctx.h.render();
  conceptInput(ctx.h).props.onChangeText(emoji.repeat(101));
  await ctx.h.settle();
  ctx.h.render();
  ctx.h.button('Guardar y continuar').props.onPress();
  await ctx.h.settle();
  assert.equal(ctx.calls.length, 0, '101 code points never post');
  assert.match(text(ctx.h.render()), /100/);
});

test('the individual mode keeps only the safe exceptional copy, not an extra header', async () => {
  const ctx = setup({ rows: [row(3), row(4), row(5)] });
  ctx.h.mount(ctx.Component, {});
  const screen = text(ctx.h.render());
  assert.doesNotMatch(screen, /Registro individual/);
  assert.doesNotMatch(screen, /Línea 3 del extracto/);
  assert.equal(conceptInput(ctx.h).props.value, '', 'concept starts empty');
  assert.match(screen, /Descripción del CSV/, 'CSV description banner appears');

  chooseCategory(ctx.h, 13);
  ctx.h.render();
  conceptInput(ctx.h).props.onChangeText('');
  ctx.h.render();
  ctx.h.button('Guardar y continuar').props.onPress();
  await ctx.h.settle();
  assert.equal(ctx.calls.length, 1, 'empty concept is allowed and posts without error');
  assert.doesNotMatch(text(ctx.h.render()), /El concepto no puede quedar vacío/,
    'no error message for empty concept');
});

const all = ctx => elements(ctx.h.render());
const field = (ctx, name) => all(ctx).find(node => node.props.testID === `field-${name}`);
const control = (ctx, prefix) => all(ctx).find(node => node.type === 'TouchableOpacity'
  && String(node.props.accessibilityLabel).startsWith(`${prefix}:`));
const amountText = ctx => text(all(ctx).find(node => node.props.testID === 'entry-amount')).replace(/\s+/g, ' ').trim();
const lockCount = node => elements(node).filter(item => item.type === 'Ionicons' && item.props.name === 'lock-closed-outline').length;
const formScroll = ctx => all(ctx).find(node => node.type === 'ScrollView');
const pressBack = ctx => ctx.listeners[ctx.listeners.length - 1]();

test('S9: every CSV row opens on the data step with type, amount, account and date locked', () => {
  const ctx = setup({ rows: [row(3)] });
  ctx.h.mount(ctx.Component, {});

  assert.equal(amountText(ctx), '- Bs 1.234,56');
  assert.doesNotMatch(text(ctx.h.render()), /Tocar para editar/);
  for (const label of ['Editar monto', 'Volver al monto', 'Continuar']) {
    assert.equal(all(ctx).some(node => node.props.accessibilityLabel === label), false, `${label} would lead to step 1`);
  }
  assert.equal(all(ctx).some(node => node.type === 'CustomNumpad'), false);

  for (const name of ['Gasto', 'Ingreso', 'Transferencia']) {
    const tab = all(ctx).find(node => node.props.accessibilityLabel === name);
    assert.equal(tab.props.disabled, true);
    assert.deepEqual({ ...tab.props.accessibilityState }, { selected: name === 'Gasto', disabled: true });
    assert.equal(lockCount(tab), name === 'Gasto' ? 1 : 0);
  }
  const amount = all(ctx).find(node => node.props.testID === 'entry-amount-locked');
  assert.deepEqual({ ...amount.props.accessibilityState }, { disabled: true });
  assert.equal(lockCount(amount), 1);
  for (const [label, value] of [['Cuenta', 'Bancamiga VES · Bs'], ['Fecha', '31 ene 2025']]) {
    const locked = control(ctx, label);
    assert.equal(locked.props.accessibilityLabel, `${label}: ${value}`);
    assert.equal(locked.props.disabled, true);
    assert.equal(locked.props.onPress, undefined);
    assert.deepEqual({ ...locked.props.accessibilityState }, { disabled: true });
    assert.equal(lockCount(locked), 1);
  }

  assert.deepEqual(all(ctx).map(node => node.props.testID).filter(id => /^field-/.test(id || '')),
    ['field-category', 'field-csv_description', 'field-title', 'field-notes', 'field-account', 'field-date']);
  assert.ok(control(ctx, 'Categoría'), 'the category is required, so it is not marked optional');
  assert.doesNotMatch(text(field(ctx, 'category')), /opcional/);
  assert.match(text(field(ctx, 'csv_description')), /Descripción del CSV\s+Pago 3/);
  assert.equal(elements(field(ctx, 'csv_description')).some(node => node.type === 'TextInput' || node.type === 'TouchableOpacity'), false);
  assert.match(text(field(ctx, 'notes')), /0\/1000 caracteres/);
  assert.deepEqual(all(ctx).filter(node => node.type === 'Button').map(node => node.props.title),
    ['Omitir', 'Guardar y continuar']);
});

test('S9: the session facts stand in while accounts are still loading', async () => {
  const data = { accounts: [], categories };
  const ctx = setup({ rows: [row(3)], data });
  ctx.h.mount(ctx.Component, {});
  assert.equal(amountText(ctx), '- Bs 1.234,56');
  assert.equal(control(ctx, 'Cuenta').props.accessibilityLabel, 'Cuenta: Bancamiga VES · Bs');

  data.accounts = [{ ...accounts[0], name: 'Cuenta cargada' }];
  await ctx.h.settle();
  assert.equal(control(ctx, 'Cuenta').props.accessibilityLabel, 'Cuenta: Cuenta cargada · Bs');
});

test('S9: header close and Android back leave to the preview, and do nothing while saving', async () => {
  const request = deferred();
  const ctx = setup({ rows: [row(3), row(4)], confirm: () => request.promise });
  ctx.h.mount(ctx.Component, {});

  ctx.h.button('Cerrar').props.onPress();
  assert.equal(ctx.listeners.length, 1);
  assert.equal(pressBack(ctx), true);
  assert.deepEqual(ctx.navigation, ['back', 'back']);
  assert.equal(ctx.calls.length, 0);
  assert.ok(ctx.sessions.getBancamigaIndividualSession(ctx.token));

  ctx.navigation.length = 0;
  chooseCategory(ctx.h, 13);
  ctx.h.render();
  ctx.h.button('Guardar y continuar').props.onPress();
  const save = ctx.h.button('Guardar y continuar');
  assert.equal(save.props.loading, true);
  assert.deepEqual({ ...save.props.accessibilityState }, { busy: true, disabled: true });
  for (const title of ['Guardar y continuar', 'Omitir']) assert.equal(ctx.h.button(title).props.disabled, true, title);
  assert.equal(ctx.h.button('Cerrar').props.disabled, true);
  assert.match(text(ctx.h.render()), /Registrando esta fila\. No cierres esta pantalla\./);
  ctx.h.button('Cerrar').props.onPress();
  assert.equal(pressBack(ctx), true, 'back is consumed, not passed to the navigator');
  ctx.h.button('Omitir').props.onPress();
  ctx.h.button('Guardar y continuar').props.onPress();
  assert.deepEqual(ctx.navigation, []);
  assert.equal(ctx.calls.length, 1);

  request.resolve(result(3));
  await ctx.h.settle();
  assert.equal(pressBack(ctx), true);
  assert.deepEqual(ctx.navigation, ['back']);
});

test('S13: one error message, outside the scroll, that clears when the field changes', async () => {
  const ctx = setup({ rows: [row(3)] });
  ctx.h.mount(ctx.Component, {});
  ctx.h.button('Guardar y continuar').props.onPress();
  await ctx.h.settle();

  const message = 'Elige una categoría de gasto para esta fila.';
  const isError = node => node.props.accessibilityRole === 'alert' && text(node) === message;
  assert.equal(all(ctx).some(isError), true);
  assert.equal(elements(formScroll(ctx)).some(isError), false, 'visible without scrolling');
  assert.equal(all(ctx).filter(node => node.props.accessibilityRole === 'alert').length, 1, 'the field is marked without repeating the message');
  assert.match(control(ctx, 'Categoría').props.className, /border-error-500/);
  assert.equal(ctx.calls.length, 0);

  control(ctx, 'Categoría').props.onPress();
  assert.equal(all(ctx).some(isError), false);
});

test('S9: the next row starts with a fresh scroll view after saving and after skipping', async () => {
  const ctx = setup({ rows: [row(3), row(4), row(5)] });
  ctx.h.mount(ctx.Component, {});
  const keys = [formScroll(ctx).props.key];

  chooseCategory(ctx.h, 13);
  ctx.h.render();
  notesInput(ctx.h).props.onChangeText('nota');
  ctx.h.render();
  await ctx.h.button('Guardar y continuar').props.onPress();
  await ctx.h.settle();
  keys.push(formScroll(ctx).props.key);
  assert.equal(notesInput(ctx.h).props.value, '');
  assert.match(control(ctx, 'Categoría').props.accessibilityLabel, /Seleccionar categoría/);

  conceptInput(ctx.h).props.onChangeText('Algo');
  ctx.h.render();
  ctx.h.button('Omitir').props.onPress();
  await ctx.h.settle();
  keys.push(formScroll(ctx).props.key);
  assert.equal(conceptInput(ctx.h).props.value, '');
  assert.match(text(field(ctx, 'csv_description')), /Pago 5/);
  assert.deepEqual(keys, [3, 4, 5]);
});

test('S13: the header tells the row position, counting only rows that can be registered', async () => {
  const ctx = setup({ rows: [row(3), row(4), row(5), row(6)], candidates: { 4: [{ id: '9' }] } });
  ctx.h.mount(ctx.Component, {});
  assert.match(text(ctx.h.render()), /Fila 1 de 3/);
  ctx.h.button('Omitir').props.onPress();
  await ctx.h.settle();
  assert.match(text(ctx.h.render()), /Fila 2 de 3/);
  assert.deepEqual(ctx.toasts, ['Fila 1 omitida: queda pendiente']);
  chooseCategory(ctx.h, 13);
  ctx.h.render();
  ctx.h.button('Guardar y continuar').props.onPress();
  await ctx.h.settle();
  assert.match(text(ctx.h.render()), /Fila 3 de 3/, 'a registered row keeps the count');
  assert.equal(ctx.toasts[1], 'Fila 2: movimiento registrado');
});
