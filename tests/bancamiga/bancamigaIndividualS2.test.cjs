const assert = require('node:assert/strict');
const { test } = require('node:test');
const { harness, text } = require('../vehicles/finance-options-harness.cjs');

const DIGEST = 'c'.repeat(64);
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
  return { h, calls, navigation, sessions, token, Component };
}

function chooseCategory(h, id = 13) {
  h.find(node => node.type === 'TouchableOpacity' && text(node).includes('Seleccionar categoría')).props.onPress();
  h.find(node => node.type === 'SelectModal' && node.props.title === 'Selecciona Categoría')
    .props.onSelect({ id, label: id === 13 ? 'Gasto' : 'Ingreso', icon: 'grid-outline' });
}

function notesInput(h) {
  return h.find(node => node.type === 'TextInput' && node.props.placeholder === 'Notas adicionales (opcional)');
}

function conceptInput(h) {
  return h.find(node => node.type === 'TextInput' && node.props.placeholder === 'Concepto (ej. Almuerzo, Gasolina)');
}

test('S2: concept starts empty per row and blank concept sends only manual notes with no title', async () => {
  const rows = [row(3, { description: 'Pago 3' })];
  const ctx = setup({ rows });
  ctx.h.mount(ctx.Component, {});

  // Concept starts empty, not prefilled
  assert.equal(conceptInput(ctx.h).props.value, '', 'concept starts empty per row');

  // CSV description banner appears above concept
  const screen = text(ctx.h.render());
  assert.match(screen, /Descripción del CSV/, 'CSV description banner appears');
  assert.match(screen, /Pago 3/, 'CSV description text appears');

  // User adds notes but leaves concept empty
  chooseCategory(ctx.h, 13);
  ctx.h.render();
  notesInput(ctx.h).props.onChangeText('nota manual');
  ctx.h.render();

  const pending = ctx.h.button('Guardar y continuar').props.onPress();
  await pending;
  await ctx.h.settle();

  assert.equal(ctx.calls.length, 1);
  const decision = ctx.calls[0][2].decisions[0];
  assert.equal(decision.line, 3);
  assert.equal(decision.action, 'new');
  assert.equal(decision.category_id, 13);
  assert.equal(decision.notes, 'nota manual', 'blank concept sends only manual notes');
  assert.equal(decision.title, undefined, 'blank concept omits title');
});

test('S2: nonblank concept sends trimmed concept plus CSV description and notes joined by newline', async () => {
  const rows = [row(3, { description: 'Descripción del CSV' })];
  const ctx = setup({ rows });
  ctx.h.mount(ctx.Component, {});

  assert.equal(conceptInput(ctx.h).props.value, '', 'concept starts empty');

  chooseCategory(ctx.h, 13);
  ctx.h.render();
  conceptInput(ctx.h).props.onChangeText('  Concepto editado  ');
  notesInput(ctx.h).props.onChangeText('nota adicional');
  ctx.h.render();

  const pending = ctx.h.button('Guardar y continuar').props.onPress();
  await pending;
  await ctx.h.settle();

  assert.equal(ctx.calls.length, 1);
  const decision = ctx.calls[0][2].decisions[0];
  assert.equal(decision.title, 'Concepto editado', 'nonblank concept sends trimmed title');
  assert.equal(decision.notes, 'Descripción del CSV\nnota adicional', 'notes combine CSV description and handwritten note with newline');
});

test('S2: nonblank concept with only CSV description sends description as notes', async () => {
  const rows = [row(3, { description: 'Solo descripción' })];
  const ctx = setup({ rows });
  ctx.h.mount(ctx.Component, {});

  chooseCategory(ctx.h, 13);
  ctx.h.render();
  conceptInput(ctx.h).props.onChangeText('Mi concepto');
  ctx.h.render();

  const pending = ctx.h.button('Guardar y continuar').props.onPress();
  await pending;
  await ctx.h.settle();

  const decision = ctx.calls[0][2].decisions[0];
  assert.equal(decision.title, 'Mi concepto');
  assert.equal(decision.notes, 'Solo descripción', 'notes contain only CSV description when no handwritten notes');
});

test('S2: nonblank concept with only handwritten notes sends notes without CSV description', async () => {
  const rows = [row(3, { description: '' })];
  const ctx = setup({ rows });
  ctx.h.mount(ctx.Component, {});

  chooseCategory(ctx.h, 13);
  ctx.h.render();
  conceptInput(ctx.h).props.onChangeText('Mi concepto');
  notesInput(ctx.h).props.onChangeText('nota manual');
  ctx.h.render();

  const pending = ctx.h.button('Guardar y continuar').props.onPress();
  await pending;
  await ctx.h.settle();

  const decision = ctx.calls[0][2].decisions[0];
  assert.equal(decision.title, 'Mi concepto');
  assert.equal(decision.notes, 'nota manual', 'notes contain only handwritten notes when no CSV description');
});

test('S2: absent CSV description shows fallback text in banner', () => {
  const rows = [row(3, { description: '', reference: 'REF-3' })];
  const ctx = setup({ rows });
  ctx.h.mount(ctx.Component, {});

  const screen = text(ctx.h.render());
  assert.match(screen, /Descripción del CSV/, 'CSV description banner still appears');
  assert.match(screen, /Sin descripción en el extracto/, 'absent description shows fallback text');
});

test('S2: notes counter shows combined Unicode length when concept is present', () => {
  const rows = [row(3, { description: 'ABC' })];
  const ctx = setup({ rows });
  ctx.h.mount(ctx.Component, {});

  conceptInput(ctx.h).props.onChangeText('Mi concepto');
  notesInput(ctx.h).props.onChangeText('XY');
  ctx.h.render();

  const screen = text(ctx.h.render());
  // Combined: 'ABC' (3) + '\n' (1) + 'XY' (2) = 6
  assert.match(screen, /6\/1000 caracteres/, 'counter shows combined length of CSV description + newline + handwritten notes');
});

test('S2: notes counter shows only handwritten length when concept is blank', () => {
  const rows = [row(3, { description: 'ABC' })];
  const ctx = setup({ rows });
  ctx.h.mount(ctx.Component, {});

  notesInput(ctx.h).props.onChangeText('XY');
  ctx.h.render();

  const screen = text(ctx.h.render());
  assert.match(screen, /2\/1000 caracteres/, 'counter shows only handwritten length when concept is blank');
});

test('S2: Unicode boundaries enforced with no silent truncation', async () => {
  const emoji = '😀';
  const rows = [row(3, { description: 'Desc' })];
  const ctx = setup({ rows });
  ctx.h.mount(ctx.Component, {});

  // Test title limit (100)
  conceptInput(ctx.h).props.onChangeText(emoji.repeat(101));
  chooseCategory(ctx.h, 13);
  ctx.h.render();

  ctx.h.button('Guardar y continuar').props.onPress();
  await ctx.h.settle();

  assert.equal(ctx.calls.length, 0, 'title over 100 code points never posts');
  assert.match(text(ctx.h.render()), /100/, 'error message mentions 100 limit');

  // Test at exact limit
  conceptInput(ctx.h).props.onChangeText(emoji.repeat(100));
  ctx.h.render();
  ctx.h.button('Guardar y continuar').props.onPress();
  await ctx.h.settle();

  assert.equal(ctx.calls.length, 1, 'title at exactly 100 code points posts');
  assert.equal(ctx.calls[0][2].decisions[0].title, emoji.repeat(100));
});

test('S2: notes over 1000 code points never post', async () => {
  const emoji = '😀';
  const rows = [row(3, { description: '' })];
  const ctx = setup({ rows });
  ctx.h.mount(ctx.Component, {});

  conceptInput(ctx.h).props.onChangeText('Concepto');
  notesInput(ctx.h).props.onChangeText(emoji.repeat(1001));
  chooseCategory(ctx.h, 13);
  ctx.h.render();

  ctx.h.button('Guardar y continuar').props.onPress();
  await ctx.h.settle();

  assert.equal(ctx.calls.length, 0, 'notes over 1000 code points never post');
  assert.match(text(ctx.h.render()), /1000/, 'error message mentions 1000 limit');
});

test('S2: exactly 1000 combined outgoing notes accepted', async () => {
  const emoji = '😀';
  // CSV description (10) + newline (1) + handwritten (989) = 1000 code points
  const csvDesc = 'ABCDEFGHIJ'; // 10 code points
  const handwritten = emoji.repeat(989); // 989 code points
  const rows = [row(3, { description: csvDesc })];
  const ctx = setup({ rows });
  ctx.h.mount(ctx.Component, {});

  conceptInput(ctx.h).props.onChangeText('Concepto');
  notesInput(ctx.h).props.onChangeText(handwritten);
  chooseCategory(ctx.h, 13);
  ctx.h.render();

  ctx.h.button('Guardar y continuar').props.onPress();
  await ctx.h.settle();

  assert.equal(ctx.calls.length, 1, 'exactly 1000 combined code points posts');
  const decision = ctx.calls[0][2].decisions[0];
  assert.equal(decision.notes, `${csvDesc}\n${handwritten}`, 'combined notes sent with newline');
});

test('S2: exactly 1001 combined outgoing notes rejected without POST', async () => {
  const emoji = '😀';
  // CSV description (10) + newline (1) + handwritten (990) = 1001 code points
  const csvDesc = 'ABCDEFGHIJ'; // 10 code points
  const handwritten = emoji.repeat(990); // 990 code points
  const rows = [row(3, { description: csvDesc })];
  const ctx = setup({ rows });
  ctx.h.mount(ctx.Component, {});

  conceptInput(ctx.h).props.onChangeText('Concepto');
  notesInput(ctx.h).props.onChangeText(handwritten);
  chooseCategory(ctx.h, 13);
  ctx.h.render();

  ctx.h.button('Guardar y continuar').props.onPress();
  await ctx.h.settle();

  assert.equal(ctx.calls.length, 0, '1001 combined code points never post');
  assert.match(text(ctx.h.render()), /1000/, 'error message mentions 1000 limit');
});
