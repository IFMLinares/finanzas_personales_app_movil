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

function setup({ rows, candidates = {}, confirm } = {}) {
  const calls = [];
  const navigation = [];
  const h = harness(({ react }) => ({
    'expo-router': {
      useLocalSearchParams: () => ({ bancamigaIndividual: token }),
      useRouter: () => ({ back: () => navigation.push('back'), push: () => {} }),
      useFocusEffect: () => {},
    },
    '@tanstack/react-query': {
      useQueryClient: () => ({ invalidateQueries() {} }),
      useQuery: ({ queryKey }) => ({ data: queryKey[0] === 'accounts' ? accounts : queryKey[0] === 'categories' ? categories : undefined }),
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
    '@/contexts/ToastContext': { useToast: () => ({ showToast: () => {} }) },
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
  return { h, calls, navigation, sessions, token, Component, sessionsModule: sessions };
}

function chooseCategory(h, id = 13) {
  h.find(node => node.type === 'TouchableOpacity' && text(node).includes('Seleccionar categoría')).props.onPress();
  h.find(node => node.type === 'SelectModal' && node.props.title === 'Selecciona Categoría')
    .props.onSelect({ id, label: id === 13 ? 'Gasto' : 'Ingreso', icon: 'grid-outline' });
}

function notesInput(h) {
  return h.find(node => node.type === 'TextInput' && node.props.placeholder === 'Notas adicionales (opcional)');
}

test('the normal form pins CSV facts, sends one new decision with notes and advances in order', async () => {
  const rows = [row(3), row(4, { debit: null, credit: '25.50', description: 'Depósito 4' })];
  const ctx = setup({ rows });
  ctx.h.mount(ctx.Component, {});
  const screen = text(ctx.h.render());
  assert.match(screen, /Línea 3 del extracto/);
  assert.equal(ctx.h.find(node => node.type === 'TextInput' && node.props.placeholder === 'Concepto (ej. Almuerzo, Gasolina)').props.value, 'Pago 3');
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
  assert.match(next, /Línea 4 del extracto/);
  assert.equal(ctx.h.find(node => node.type === 'TextInput' && node.props.placeholder === 'Concepto (ej. Almuerzo, Gasolina)').props.value, 'Depósito 4');

  ctx.h.button('Omitir').props.onPress();
  await ctx.h.settle();
  assert.match(text(ctx.h.render()), /Registro individual terminado/);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.sessions.getBancamigaIndividualSession(ctx.token).resolved)), {
    3: { status: 'created', transactionId: '203' },
  }, 'skipping leaves the row pending');
});

test('a matched next row stops at review instead of posting the normal form', async () => {
  const rows = [row(3), row(4)];
  const candidates = { 4: [{ id: '91', kind: 'expense', occurred_at: '2025-01-31T14:05:06+00:00', amount: '1234.5600', currency: 'VES' }] };
  const ctx = setup({ rows, candidates });
  ctx.h.mount(ctx.Component, {});
  chooseCategory(ctx.h, 13);
  ctx.h.render();
  ctx.h.button('Guardar y continuar').props.onPress();
  await ctx.h.settle();

  assert.equal(ctx.calls.length, 1, 'the matched row is never posted through the form');
  const screen = text(ctx.h.render());
  assert.match(screen, /Esta fila tiene coincidencias/);
  assert.match(screen, /Movimiento #91/);
  assert.equal(elements(ctx.h.render()).some(node => node.type === 'Button' && node.props.title === 'Guardar y continuar'), false);

  ctx.h.button('Omitir y continuar').props.onPress();
  await ctx.h.settle();
  assert.match(text(ctx.h.render()), /Registro individual terminado/);
  assert.equal(ctx.calls.length, 1);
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
  assert.match(screen, /Línea 4 del extracto/);
  assert.equal(ctx.h.find(node => node.type === 'TextInput' && node.props.placeholder === 'Concepto (ej. Almuerzo, Gasolina)').props.value, 'Pago 4');
  ctx.h.button('Salir').props.onPress();
  assert.deepEqual(ctx.navigation, ['back']);
  assert.ok(ctx.sessions.getBancamigaIndividualSession(ctx.token), 'exit keeps the scoped session until the preview closes it');
});
