const assert = require('node:assert/strict');
const { test } = require('node:test');
const { harness, elements, text } = require('../vehicles/finance-options-harness.cjs');

const DIGEST = 'b'.repeat(64);
const accounts = [{ id: 42, name: 'Bancamiga VES', currency_detail: { code: 'VES', symbol: 'Bs' }, balance: '1000.00' }];
const categories = [
  { id: 12, name: 'Ingreso', type: 'IN', icon: 'arrow-down' },
  { id: 13, name: 'Gasto', type: 'EX', icon: 'arrow-up' },
];
const pick = { name: 'statement.csv', size: 184, uri: 'content://com.android.providers.downloads/document/1', browserFile: null };
const row = {
  line: 3, reference: 'REF-3', occurred_at: '2025-01-31T14:05:06', description: 'Pago 3',
  debit: '1234.5600', credit: null, balance: '10000.00',
};

// The normal movement form and the individual registration mode are the same screen. The
// individual mode adds a scoped session, not a second form, so every shared primitive must be
// present, styled the same and reachable the same way; only the CSV facts are locked.
function renderMode(mode) {
  let params = {};
  const h = harness(({ react }) => ({
    'expo-router': {
      useLocalSearchParams: () => params,
      useRouter: () => ({ back() {}, push() {}, replace() {}, dismissAll() {} }),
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
      confirmBancamigaStatement: async () => ({ statementSha256: DIGEST, results: [] }),
    },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView', useSafeAreaInsets: () => ({ bottom: 0 }) },
    '@/components/ui/CustomNumpad': { CustomNumpad: 'CustomNumpad' },
    '@/components/ui/CreateCategoryModal': { CreateCategoryModal: 'CreateCategoryModal' },
    '@/components/ui/ConfirmModal': { ConfirmModal: 'ConfirmModal' },
    '@/components/ui/SelectModal': { SelectModal: props => react.createElement('SelectModal', props) },
  }));
  let sessions = null;
  let token = null;
  if (mode === 'individual') {
    sessions = h.load('utils/bancamigaIndividualSession.ts');
    sessions.closeAllBancamigaIndividualSessions();
    token = sessions.createBancamigaIndividualSession({
      scope: { accountId: '42', userId: '4', serverUrl: 'https://offline.invalid/api' },
      statementSha256: DIGEST,
      pick,
      rows: [row],
      candidates: {},
      currency: 'VES',
      accountName: 'Bancamiga VES',
    });
    params = { bancamigaIndividual: token };
  }
  const Component = h.load('app/transaction/new.tsx').default;
  const tree = h.mount(Component, {});
  return { h, tree, sessions, token };
}

const all = tree => elements(tree);
const touchableWith = (tree, label) => all(tree).find(node => node.type === 'TouchableOpacity' && text(node).includes(label));
const typography = (tree, label) => all(tree).filter(node => node.type === 'Typography' && text(node).includes(label));
const input = (tree, placeholder) => all(tree).find(node => node.type === 'TextInput' && node.props.placeholder === placeholder);
const amountNode = tree => all(tree).find(node => node.type === 'Typography' && node.props.style && node.props.style.fontSize === 52);
const bottomBar = tree => all(tree).find(node => typeof node.props.className === 'string' && /^shrink-0\b/.test(node.props.className));

test('individual mode renders the same movement screen primitives as the normal form', () => {
  const normal = renderMode('normal');
  const individual = renderMode('individual');

  // Direction tabs: same three controls, same active styling, locked to the CSV direction.
  for (const label of ['GASTO', 'INGRESO', 'TRANSF']) {
    assert.equal(typography(normal.tree, label).length > 0, true, `normal form shows the ${label} tab`);
    assert.equal(typography(individual.tree, label).length > 0, true, `individual mode keeps the ${label} tab`);
  }
  const individualTabs = all(individual.tree).filter(node => node.type === 'TouchableOpacity'
    && ['GASTO', 'INGRESO', 'TRANSF'].includes(text(node).trim()));
  assert.equal(individualTabs.length, 3);
  for (const tab of individualTabs) {
    assert.deepEqual({ ...tab.props.accessibilityState },
      { disabled: true, selected: text(tab).trim() === 'GASTO' },
      'the fixed direction stays visible but is marked disabled and selected');
  }
  assert.match(text(individualTabs.find(tab => text(tab).trim() === 'GASTO')), /GASTO/);
  assert.equal(elements(normal.tree).some(node => JSON.stringify(node.props.accessibilityState ?? {}).includes('"disabled":true')
    && node.type === 'TouchableOpacity' && ['GASTO', 'INGRESO', 'TRANSF'].includes(text(node).trim())), false,
  'the normal form keeps its editable direction tabs');

  // Large signed amount in the same accent color and typography.
  const normalAmount = amountNode(normal.tree);
  const individualAmount = amountNode(individual.tree);
  assert.ok(normalAmount && individualAmount, 'both modes show the large amount display');
  assert.equal(individualAmount.props.style.fontSize, normalAmount.props.style.fontSize);
  assert.equal(individualAmount.props.style.color, normalAmount.props.style.color, 'same debit accent color');
  assert.match(text(individualAmount), /1\.234,56/);
  assert.match(text(individualAmount), /^- /);

  // The ordinary rounded field rows, in the same components and labels.
  for (const label of ['Fecha', 'Cuenta', 'Categoría']) {
    assert.equal(typography(individual.tree, label).length > 0, true, `individual mode keeps the ${label} field`);
    assert.equal(typography(normal.tree, label).length > 0, true, `normal form shows the ${label} field`);
  }
  assert.equal(input(individual.tree, 'Concepto (ej. Almuerzo, Gasolina)').props.value, '',
    'concept starts empty per row');
  assert.equal(input(normal.tree, 'Concepto (ej. Almuerzo, Gasolina)').props.value, '');
  assert.match(text(individual.tree), /Descripción del CSV/, 'CSV description banner appears in individual mode');
  assert.match(text(individual.tree), /Pago 3/, 'CSV description text appears');
  assert.notEqual(input(individual.tree, 'Concepto (ej. Almuerzo, Gasolina)').props.editable, false,
    'the concept stays editable so the user can rename the registered title');
  assert.equal(input(individual.tree, 'Concepto (ej. Almuerzo, Gasolina)').props.editable,
    input(normal.tree, 'Concepto (ej. Almuerzo, Gasolina)').props.editable,
    'the concept behaves exactly like the normal form');
  assert.ok(input(individual.tree, 'Notas adicionales (opcional)'), 'optional notes stay available');
  assert.notEqual(input(individual.tree, 'Notas adicionales (opcional)').props.editable, false,
    'notes remain editable in individual mode');

  // Fixed CSV facts are marked disabled, never swapped for a different control.
  const dateRow = touchableWith(individual.tree, 'Fecha');
  const accountRow = touchableWith(individual.tree, 'Cuenta');
  assert.equal(dateRow.props.disabled, true);
  assert.deepEqual({ ...dateRow.props.accessibilityState }, { disabled: true });
  assert.equal(accountRow.props.disabled, true);
  assert.deepEqual({ ...accountRow.props.accessibilityState }, { disabled: true });
  assert.match(text(accountRow), /Bancamiga VES/);
  assert.match(text(dateRow), /31\/01\/2025|ene/);

  // Category selection still opens the same modal used by the normal form.
  const individualCategoryRow = touchableWith(individual.tree, 'Categoría');
  assert.notEqual(individualCategoryRow.props.disabled, true, 'the category stays usable in individual mode');
  individualCategoryRow.props.onPress();
  const openedIndividual = individual.h.render();
  const openedNormalCategoryTree = (() => {
    const rowNode = touchableWith(normal.tree, 'Categoría');
    rowNode.props.onPress();
    return normal.h.render();
  })();
  const individualModal = all(openedIndividual).find(node => node.type === 'SelectModal' && node.props.title === 'Selecciona Categoría');
  const normalModal = all(openedNormalCategoryTree).find(node => node.type === 'SelectModal' && node.props.title === 'Selecciona Categoría');
  assert.ok(individualModal && normalModal, 'both modes use the shared category modal');
  assert.equal(individualModal.props.isVisible, true);
  assert.equal(normalModal.props.isVisible, true);
  assert.deepEqual(
    JSON.parse(JSON.stringify(individualModal.props.options.map(option => option.id))),
    JSON.parse(JSON.stringify(normalModal.props.options.map(option => option.id))),
    'the same filtered category options are offered',
  );

  // Bottom action area: the same pinned bar keeps the prominent confirm; the keypad is hidden
  // because the amount comes from the CSV and cannot be edited.
  const normalBar = bottomBar(normal.tree);
  const individualBar = bottomBar(individual.tree);
  assert.ok(normalBar && individualBar);
  assert.match(normalBar.props.className, /bg-gray-950 border-t border-white\/10/);
  assert.match(individualBar.props.className, /bg-gray-950 border-t border-white\/10/);
  assert.equal(elements(normalBar).some(node => node.type === 'CustomNumpad'), true);
  assert.equal(elements(individualBar).some(node => node.type === 'CustomNumpad'), false,
    'the keypad is hidden because the amount is fixed by the CSV');
  const confirm = elements(individualBar).find(node => node.type === 'Button' && node.props.title === 'Guardar y continuar');
  assert.ok(confirm, 'the confirm stays in the pinned bottom bar');
  assert.equal(confirm.props.variant, undefined, 'the confirm keeps the shared filled button styling');
  assert.equal(elements(individualBar).some(node => node.type === 'Button' && node.props.title === 'Omitir'), true);

  // No substitute screen and no extra header copy: the individual mode is the normal form itself.
  const individualText = text(individual.tree);
  assert.doesNotMatch(individualText, /Esta fila tiene coincidencias/);
  assert.doesNotMatch(individualText, /Registro individual/,
    'the normal layout stays faithful: no individual header block above the amount');
  assert.doesNotMatch(individualText, /Línea 3 del extracto/);
  assert.doesNotMatch(text(normal.tree), /Registro individual/);
});
