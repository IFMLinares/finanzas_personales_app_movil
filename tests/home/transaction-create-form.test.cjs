const assert = require('node:assert/strict');
const { test } = require('node:test');
const { harness, elements, text } = require('../vehicles/finance-options-harness.cjs');

test('/transaction/new uses its own step keypad for ordinary creation', () => {
  const h = harness(({ react }) => ({
    'expo-router': {
      useLocalSearchParams: () => ({ type: 'EX' }),
      useRouter: () => ({ back() {}, push() {} }),
    },
    '@tanstack/react-query': {
      useQueryClient: () => ({ invalidateQueries() {} }),
      useQuery: ({ queryKey }) => ({ data: ['accounts', 'categories'].includes(queryKey[0]) ? [] : undefined }),
      useMutation: () => ({ mutate() {} }),
    },
    '@/services/financeService': { financeService: { getHierarchicalCategories: () => [] } },
    '@/services/transactionService': { transactionService: {} },
    '@/contexts/ToastContext': { useToast: () => ({ showToast() {} }) },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
    '@/components/ui/CustomNumpad': { CustomNumpad: 'CustomNumpad' },
    '@/components/ui/CreateCategoryModal': { CreateCategoryModal: 'CreateCategoryModal' },
    '@/components/ui/ConfirmModal': { ConfirmModal: 'ConfirmModal' },
    '@/components/ui/SelectModal': { SelectModal: props => react.createElement('SelectModal', props) },
  }));
  h.mount(h.load('app/transaction/new.tsx').default, {});
  const nodes = elements(h.render());
  assert.equal(nodes.some(node => node.type === 'CustomNumpad'), false, 'ordinary creation has no confirm-in-keypad layout');
  for (const label of ['00', '0', 'Borrar']) assert.ok(h.button(label), `step keypad must keep ${label}`);
  assert.equal(h.button('Continuar').props.disabled, true);
  h.unmount();
});

test('/transaction/new preserves EX/IN/TR selector and all form fields', () => {
  const h = harness(({ react }) => ({
    'expo-router': {
      useLocalSearchParams: () => ({ type: 'EX', amount: '10' }),
      useRouter: () => ({ back() {}, push() {} }),
      useFocusEffect: effect => react.useEffect(() => effect(), [effect]),
    },
    'react-native': {
      ...Object.fromEntries(['View', 'ScrollView', 'TouchableOpacity', 'TextInput', 'KeyboardAvoidingView'].map(name => [name, name])),
      Platform: { OS: 'android' },
      BackHandler: { addEventListener: () => ({ remove() {} }) },
    },
    '@tanstack/react-query': {
      useQueryClient: () => ({ invalidateQueries() {} }),
      useQuery: ({ queryKey }) => ({ data: ['accounts', 'categories'].includes(queryKey[0]) ? [] : undefined }),
      useMutation: () => ({ mutate() {} }),
    },
    '@/services/financeService': { financeService: { getHierarchicalCategories: () => [] } },
    '@/services/transactionService': { transactionService: {} },
    '@/contexts/ToastContext': { useToast: () => ({ showToast() {} }) },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
    '@/components/ui/CustomNumpad': { CustomNumpad: 'CustomNumpad' },
    '@/components/ui/CreateCategoryModal': { CreateCategoryModal: 'CreateCategoryModal' },
    '@/components/ui/ConfirmModal': { ConfirmModal: 'ConfirmModal' },
    '@/components/ui/SelectModal': { SelectModal: props => react.createElement('SelectModal', props) },
  }));
  h.mount(h.load('app/transaction/new.tsx').default, {});
  const tree = h.render();

  // Check EX/IN/TR selector exists
  const typeButtons = elements(tree).filter(node =>
    node.type === 'TouchableOpacity' &&
    (text(node).includes('Gasto') || text(node).includes('Ingreso') || text(node).includes('Transferencia'))
  );
  assert.ok(typeButtons.length >= 3, 'Form must have EX/IN/TR type selector with all three options');

  // Check that all key fields exist
  const scrollView = h.find(node => node.type === 'ScrollView');
  const scrollContent = text(scrollView);

  assert.ok(scrollContent.includes('Fecha'), 'Form must have date field');
  assert.ok(scrollContent.includes('Cuenta'), 'Form must have account field');
  assert.ok(scrollContent.includes('ategoría'), 'Form must have category field');

  // Concept and Notes are TextInput placeholders, check props
  const textInputs = elements(tree).filter(node => node.type === 'TextInput');
  const placeholders = textInputs.map(n => n.props.placeholder || '').join(' ');
  const labels = textInputs.map(n => n.props.accessibilityLabel);
  assert.ok(labels.includes('Concepto'), 'Form must have concept TextInput');
  assert.ok(labels.includes('Notas'), 'Form must have notes TextInput');
  assert.ok(placeholders.includes('Almuerzo'), 'Concept keeps its example placeholder');
  assert.ok(placeholders.includes('Notas'), 'Notes keeps its placeholder');

  h.unmount();
});

test('/transaction/new editing mode does NOT pass compact — preserves default keypad layout', () => {
  const existingTransaction = {
    id: 77,
    type: 'EX',
    amount: '12.34',
    date: '2026-10-01',
    account_detail: { id: 1, name: 'Cash', currency_detail: { code: 'USD' } },
    category_detail: { id: 3, name: 'Repairs' }
  };
  const h = harness(({ react }) => ({
    'expo-router': {
      useLocalSearchParams: () => ({ id: '77' }),
      useRouter: () => ({ back() {}, push() {} }),
    },
    '@tanstack/react-query': {
      useQueryClient: () => ({ invalidateQueries() {} }),
      useQuery: ({ queryKey }) => ({
        data: queryKey[0] === 'transaction' ? existingTransaction :
              ['accounts', 'categories'].includes(queryKey[0]) ? [] : undefined
      }),
      useMutation: () => ({ mutate() {} }),
    },
    '@/services/financeService': { financeService: { getHierarchicalCategories: () => [] } },
    '@/services/transactionService': { transactionService: { getTransactionById: async () => existingTransaction } },
    '@/contexts/ToastContext': { useToast: () => ({ showToast() {} }) },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView', useSafeAreaInsets: () => ({ bottom: 0 }) },
    '@/components/ui/CustomNumpad': { CustomNumpad: 'CustomNumpad' },
    '@/components/ui/CreateCategoryModal': { CreateCategoryModal: 'CreateCategoryModal' },
    '@/components/ui/ConfirmModal': { ConfirmModal: 'ConfirmModal' },
  }));
  h.mount(h.load('app/transaction/new.tsx').default, {});
  const keypad = h.find(node => node.type === 'CustomNumpad');
  assert.equal(keypad.props.compact, false, 'Editing mode must not pass compact={true} — preserve default keypad layout');
  assert.equal(keypad.props.confirmLabel, 'GUARDAR', 'Editing mode must show GUARDAR label');
  h.unmount();
});
