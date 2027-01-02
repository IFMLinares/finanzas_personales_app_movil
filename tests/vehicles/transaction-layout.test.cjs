const assert = require('node:assert/strict');
const { test } = require('node:test');
const { harness, elements } = require('./finance-options-harness.cjs');

for (const context of [
  { name: 'expense', type: 'EX' },
  { name: 'income', type: 'IN' },
  { name: 'transfer', type: 'TR' },
  { name: 'vehicle expense', type: 'EX', vehicle: true },
]) {
  test(`${context.name} keeps the numeric keypad outside scrolling fields and above the safe area`, () => {
    let token;
    const h = harness(({ react }) => ({
      ...(context.vehicle ? {} : {
        'react-native': {
          ...Object.fromEntries(['View', 'ScrollView', 'TouchableOpacity', 'TextInput', 'KeyboardAvoidingView'].map(name => [name, name])),
          Platform: { OS: 'android' },
        },
      }),
      'expo-router': {
        useLocalSearchParams: () => ({ type: context.type, ...(context.vehicle ? { vehicleExpenseReturn: token } : {}) }),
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
    if (context.vehicle) token = h.load('utils/vehicleExpenseReturn.ts').beginVehicleExpenseReturn(4, 7);
    h.mount(h.load('app/transaction/new.tsx').default, {});

    const screen = h.find(node => node.type === 'SafeAreaView');
    const scrollingFields = h.find(node => node.type === 'ScrollView');
    // Manual creation draws its own step keypad; the vehicle return keeps the shared one.
    const isKeypad = node => context.vehicle ? node.type === 'CustomNumpad' : node.props.accessibilityLabel === '00';
    assert.equal(elements(scrollingFields).some(isKeypad), false,
      'Scrolling the form must not scroll the numeric keypad off-screen');
    const flatten = children => children.flat(Infinity).flatMap(child => child?.type === 'Fragment' ? flatten(child.children) : [child]);
    const siblings = flatten(screen.children).filter(child => child && typeof child === 'object');
    const footer = siblings.find(child => elements(child).some(isKeypad));
    assert.ok(footer, 'Keypad footer must be a direct sibling of the scrolling form');
    assert.match(footer.props.className, /shrink-0/);
    assert.ok(siblings.indexOf(footer) > siblings.indexOf(scrollingFields));
    assert.deepEqual(Array.from(screen.props.edges), ['top', 'bottom']);
    if (context.vehicle) {
      const keypad = h.find(node => node.type === 'CustomNumpad');
      for (const action of ['onPress', 'onDelete', 'onClear', 'onConfirm']) assert.equal(typeof keypad.props[action], 'function');
    } else {
      for (const label of ['1', '00', '0', 'Borrar', 'Continuar']) {
        const key = elements(footer).find(node => node.props.accessibilityLabel === label);
        assert.equal(typeof key?.props.onPress, 'function', `footer keypad must keep ${label}`);
      }
    }
    h.unmount();
  });
}
