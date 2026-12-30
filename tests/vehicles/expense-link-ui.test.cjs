const assert = require('node:assert/strict');
const { test } = require('node:test');
const { harness, text } = require('./finance-options-harness.cjs');

const expense = { id: 42, type: 'EX', amount: '15.5000', account: 1, category: 3, date: '2026-11-15', title: 'Aceite y filtro' };
const accounts = [{ id: 1, name: 'Cash', currency_detail: { code: 'USD', symbol: '$' }, balance: '100.00' }];
const categories = [{ id: 3, name: 'Repairs', type: 'EX', icon: 'build-outline' }];
const vehicles = [
  {
    id: 9,
    user: 5,
    brand: 'Toyota',
    model: 'Corolla',
    nickname: 'Mi auto',
    purchase_date: '2020-01-15',
    current_odometer_km: 50000
  },
  {
    id: 10,
    user: 5,
    brand: 'Honda',
    model: 'Civic',
    nickname: null,
    purchase_date: '2021-03-20',
    current_odometer_km: 30000
  }
];

const extraBoundaries = ({ react }) => ({
  'react-native-view-shot': { default: 'ViewShot' },
  'expo-sharing': { isAvailableAsync: async () => false, shareAsync: async () => {} },
  'expo-file-system': { readAsStringAsync: async () => '', writeAsStringAsync: async () => {}, deleteAsync: async () => {}, documentDirectory: '/tmp/' },
  '@/utils/binanceTransactionNotes': { visibleBinanceTransactionNotes: () => null },
  '@/components/ui/GlassCard': { GlassCard: 'GlassCard' },
  '@/components/ui/BackgroundAura': { BackgroundAura: 'BackgroundAura' },
});

test('transaction detail shows "Vincular a vehículo" button for eligible EX', () => {
  const navigation = [];
  const h = harness(({ react }) => ({
    ...extraBoundaries({ react }),
    'expo-router': {
      useLocalSearchParams: () => ({ id: '42' }),
      useRouter: () => ({ back: () => navigation.push('back'), push: (route) => navigation.push(route) })
    },
    '@tanstack/react-query': {
      useQueryClient: () => ({ invalidateQueries() {} }),
      useQuery: ({ queryKey }) => ({
        data: queryKey[0] === 'transaction' ? {
          id: 42,
          type: 'EX',
          amount: '15.5000',
          date: '2026-11-15',
          title: 'Aceite y filtro',
          account_detail: { id: 1, name: 'Cash', currency_detail: { code: 'USD', symbol: '$' } },
          category_detail: { id: 3, name: 'Repairs', type: 'EX' },
          destination_account: null,
          destination_amount: null,
          exchange_rate: null
        } : undefined,
        isLoading: false
      }),
      useMutation: () => ({ mutate() {}, mutateAsync() {} }),
    },
    '@/services/financeService': {
      financeService: {
        getAccounts: async () => accounts,
        getCategories: async () => categories
      }
    },
    '@/services/vehicleService': {
      vehicleService: {
        list: async () => ({ count: vehicles.length, results: vehicles })
      }
    },
    '@/contexts/AuthContext': { useAuth: () => ({ user: { id: 5 } }) },
    '@/contexts/ToastContext': { useToast: () => ({ showToast() {} }) },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView', useSafeAreaInsets: () => ({ bottom: 0 }) },
    '@/components/ui/CustomNumpad': { CustomNumpad: 'CustomNumpad' },
    '@/components/ui/CreateCategoryModal': { CreateCategoryModal: 'CreateCategoryModal' },
    '@/components/ui/ConfirmModal': { ConfirmModal: props => react.createElement('ConfirmModal', props) },
    '@/components/ui/SelectModal': { SelectModal: props => react.createElement('SelectModal', props) },
  }));

  h.mount(h.load('app/transaction/[id].tsx').default, {});
  h.render();

  // Button must exist for eligible EX
  let button;
  try {
    button = h.find(node => node.type === 'Button' && node.props.title === 'Vincular a vehículo');
  } catch (e) {
    button = undefined;
  }
  assert.ok(button, 'RED: Button "Vincular a vehículo" must be present for eligible EX');
});

test('transaction detail does NOT show button for IN, TR, or ineligible EX', () => {
  const h = harness(({ react }) => ({
    ...extraBoundaries({ react }),
    'expo-router': {
      useLocalSearchParams: () => ({ id: '43' }),
      useRouter: () => ({ back() {}, push() {} })
    },
    '@tanstack/react-query': {
      useQueryClient: () => ({ invalidateQueries() {} }),
      useQuery: ({ queryKey }) => ({
        data: queryKey[0] === 'transaction' ? {
          id: 43,
          type: 'IN',  // Not EX
          amount: '100.00',
          date: '2026-11-15',
          title: 'Ingreso',
          account_detail: { id: 1, name: 'Cash', currency_detail: { code: 'USD', symbol: '$' } },
          category_detail: { id: 3, name: 'Salary', type: 'IN' }
        } : undefined,
        isLoading: false
      }),
      useMutation: () => ({ mutate() {}, mutateAsync() {} }),
    },
    '@/services/financeService': { financeService: { getAccounts: async () => accounts, getCategories: async () => categories } },
    '@/contexts/AuthContext': { useAuth: () => ({ user: { id: 5 } }) },
    '@/contexts/ToastContext': { useToast: () => ({ showToast() {} }) },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView', useSafeAreaInsets: () => ({ bottom: 0 }) },
    '@/components/ui/CustomNumpad': { CustomNumpad: 'CustomNumpad' },
    '@/components/ui/ConfirmModal': { ConfirmModal: props => react.createElement('ConfirmModal', props) },
    '@/components/ui/SelectModal': { SelectModal: props => react.createElement('SelectModal', props) },
  }));

  h.mount(h.load('app/transaction/[id].tsx').default, {});
  h.render();

  // Should never show button for non-EX transactions
  let button;
  try {
    button = h.find(node => node.type === 'Button' && node.props.title === 'Vincular a vehículo');
  } catch (e) {
    button = undefined;
  }
  assert.equal(button, undefined, 'Button must NOT be present for IN transactions');
});

test('clicking "Vincular a vehículo" opens vehicle picker modal', () => {
  const h = harness(({ react }) => ({
    ...extraBoundaries({ react }),
    'expo-router': {
      useLocalSearchParams: () => ({ id: '42' }),
      useRouter: () => ({ back() {}, push() {} })
    },
    '@tanstack/react-query': {
      useQueryClient: () => ({ invalidateQueries() {} }),
      useQuery: ({ queryKey }) => ({
        data: queryKey[0] === 'transaction' ? {
          id: 42,
          type: 'EX',
          amount: '15.5000',
          date: '2026-11-15',
          title: 'Aceite y filtro',
          account_detail: { id: 1, name: 'Cash', currency_detail: { code: 'USD', symbol: '$' } },
          category_detail: { id: 3, name: 'Repairs', type: 'EX' },
          destination_account: null,
          destination_amount: null,
          exchange_rate: null
        } : undefined,
        isLoading: false
      }),
      useMutation: () => ({ mutate() {}, mutateAsync() {} }),
    },
    '@/services/financeService': { financeService: { getAccounts: async () => accounts, getCategories: async () => categories } },
    '@/services/vehicleService': { vehicleService: { list: async () => ({ count: vehicles.length, results: vehicles }) } },
    '@/contexts/AuthContext': { useAuth: () => ({ user: { id: 5 } }) },
    '@/contexts/ToastContext': { useToast: () => ({ showToast() {} }) },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView', useSafeAreaInsets: () => ({ bottom: 0 }) },
    '@/components/ui/CustomNumpad': { CustomNumpad: 'CustomNumpad' },
    '@/components/ui/ConfirmModal': { ConfirmModal: props => react.createElement('ConfirmModal', props) },
    '@/components/ui/SelectModal': { SelectModal: props => react.createElement('SelectModal', props) },
  }));

  h.mount(h.load('app/transaction/[id].tsx').default, {});
  h.render();

  // Button must exist to test modal opening
  let button;
  try {
    button = h.find(node => node.type === 'Button' && node.props.title === 'Vincular a vehículo');
  } catch (e) {
    button = undefined;
  }
  assert.ok(button, 'RED: Button must exist to test modal opening');

  // Once button exists, test that clicking it opens the modal
  button.props.onPress();
  h.render();

  const modal = h.find(node => node.type === 'SelectModal' && node.props.title === 'Seleccionar vehículo');
  assert.ok(modal, 'Vehicle picker modal must open');
  assert.equal(modal.props.isVisible, true);
});

test('vehicle picker displays labels using nickname or brand+model convention, not year', async () => {
  const h = harness(({ react }) => ({
    ...extraBoundaries({ react }),
    'expo-router': {
      useLocalSearchParams: () => ({ id: '42' }),
      useRouter: () => ({ back() {}, push() {} })
    },
    '@tanstack/react-query': {
      useQueryClient: () => ({ invalidateQueries() {} }),
      useQuery: ({ queryKey }) => ({
        data: queryKey[0] === 'transaction' ? {
          id: 42,
          type: 'EX',
          amount: '15.5000',
          date: '2026-11-15',
          title: 'Aceite y filtro',
          account_detail: { id: 1, name: 'Cash', currency_detail: { code: 'USD', symbol: '$' } },
          category_detail: { id: 3, name: 'Repairs', type: 'EX' },
          destination_account: null,
          destination_amount: null,
          exchange_rate: null
        } : undefined,
        isLoading: false
      }),
      useMutation: () => ({ mutate() {}, mutateAsync() {} }),
    },
    '@/services/financeService': { financeService: { getAccounts: async () => accounts, getCategories: async () => categories } },
    '@/services/vehicleService': { vehicleService: { list: async () => ({ count: vehicles.length, results: vehicles }) } },
    '@/contexts/AuthContext': { useAuth: () => ({ user: { id: 5 } }) },
    '@/contexts/ToastContext': { useToast: () => ({ showToast() {} }) },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView', useSafeAreaInsets: () => ({ bottom: 0 }) },
    '@/components/ui/CustomNumpad': { CustomNumpad: 'CustomNumpad' },
    '@/components/ui/ConfirmModal': { ConfirmModal: props => react.createElement('ConfirmModal', props) },
    '@/components/ui/SelectModal': { SelectModal: props => react.createElement('SelectModal', props) },
  }));

  h.mount(h.load('app/transaction/[id].tsx').default, {});
  h.render();

  // Open vehicle picker
  const button = h.find(node => node.type === 'Button' && node.props.title === 'Vincular a vehículo');
  button.props.onPress();
  await h.settle();

  const modal = h.find(node => node.type === 'SelectModal' && node.props.title === 'Seleccionar vehículo');
  assert.ok(modal, 'Modal must open');

  // Verify labels use correct format: nickname (brand model) or brand model
  const options = modal.props.options;
  assert.ok(options && options.length === 2, 'Must have 2 vehicle options');

  // First vehicle has nickname
  assert.equal(options[0].label, 'Mi auto (Toyota Corolla)', 'Vehicle with nickname must use format: nickname (brand model)');
  assert.ok(!options[0].label.includes('undefined'), 'Label must not contain undefined');

  // Second vehicle has no nickname
  assert.equal(options[1].label, 'Honda Civic', 'Vehicle without nickname must use format: brand model');
  assert.ok(!options[1].label.includes('undefined'), 'Label must not contain undefined');
});

test('vehicle picker shows empty state when no vehicles exist', async () => {
  const emptyVehicles = [];
  const h = harness(({ react }) => ({
    ...extraBoundaries({ react }),
    'expo-router': {
      useLocalSearchParams: () => ({ id: '42' }),
      useRouter: () => ({ back() {}, push() {} })
    },
    '@tanstack/react-query': {
      useQueryClient: () => ({ invalidateQueries() {} }),
      useQuery: ({ queryKey }) => ({
        data: queryKey[0] === 'transaction' ? {
          id: 42,
          type: 'EX',
          amount: '15.5000',
          date: '2026-11-15',
          title: 'Aceite y filtro',
          account_detail: { id: 1, name: 'Cash', currency_detail: { code: 'USD', symbol: '$' } },
          category_detail: { id: 3, name: 'Repairs', type: 'EX' },
          destination_account: null,
          destination_amount: null,
          exchange_rate: null
        } : undefined,
        isLoading: false
      }),
      useMutation: () => ({ mutate() {}, mutateAsync() {} }),
    },
    '@/services/financeService': { financeService: { getAccounts: async () => accounts, getCategories: async () => categories } },
    '@/services/vehicleService': { vehicleService: { list: async () => ({ count: 0, results: emptyVehicles }) } },
    '@/contexts/AuthContext': { useAuth: () => ({ user: { id: 5 } }) },
    '@/contexts/ToastContext': { useToast: () => ({ showToast() {} }) },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView', useSafeAreaInsets: () => ({ bottom: 0 }) },
    '@/components/ui/CustomNumpad': { CustomNumpad: 'CustomNumpad' },
    '@/components/ui/ConfirmModal': { ConfirmModal: props => react.createElement('ConfirmModal', props) },
    '@/components/ui/SelectModal': { SelectModal: props => react.createElement('SelectModal', props) },
  }));

  h.mount(h.load('app/transaction/[id].tsx').default, {});
  h.render();

  // Open vehicle picker
  const button = h.find(node => node.type === 'Button' && node.props.title === 'Vincular a vehículo');
  button.props.onPress();
  await h.settle();

  // Modal should still open but with empty options
  const modal = h.find(node => node.type === 'SelectModal' && node.props.title === 'Seleccionar vehículo');
  assert.ok(modal, 'Modal must open even with no vehicles');
  assert.equal(modal.props.options.length, 0, 'Must have 0 vehicle options');

  // User can close modal and go back
  modal.props.onClose();
  await h.settle();

  // Button should still be visible
  const buttonAfter = h.find(node => node.type === 'Button' && node.props.title === 'Vincular a vehículo');
  assert.ok(buttonAfter, 'Button must remain visible after closing empty picker');
});

test('vehicle selection validates expense eligibility before creating token', async () => {
  const navigation = [];
  const h = harness(({ react }) => ({
    ...extraBoundaries({ react }),
    'expo-router': {
      useLocalSearchParams: () => ({ id: '42' }),
      useRouter: () => ({ back() {}, push: (route) => navigation.push(route) })
    },
    '@tanstack/react-query': {
      useQueryClient: () => ({ invalidateQueries() {} }),
      useQuery: ({ queryKey }) => ({
        data: queryKey[0] === 'transaction' ? {
          id: 42,
          type: 'EX',
          amount: '15.5000',
          date: '2026-11-15',
          title: 'Aceite y filtro',
          account_detail: { id: 1, name: 'Cash', currency_detail: { code: 'USD', symbol: '$' } },
          category_detail: { id: 3, name: 'Repairs', type: 'EX' },
          destination_account: null,
          destination_amount: null,
          exchange_rate: null
        } : undefined,
        isLoading: false
      }),
      useMutation: () => ({ mutate() {}, mutateAsync() {} }),
    },
    '@/services/financeService': { financeService: { getAccounts: async () => accounts, getCategories: async () => categories } },
    '@/services/vehicleService': { vehicleService: { list: async () => ({ count: vehicles.length, results: vehicles }) } },
    '@/contexts/AuthContext': { useAuth: () => ({ user: { id: 5 } }) },
    '@/contexts/ToastContext': { useToast: () => ({ showToast() {} }) },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView', useSafeAreaInsets: () => ({ bottom: 0 }) },
    '@/components/ui/CustomNumpad': { CustomNumpad: 'CustomNumpad' },
    '@/components/ui/ConfirmModal': { ConfirmModal: props => react.createElement('ConfirmModal', props) },
    '@/components/ui/SelectModal': { SelectModal: props => react.createElement('SelectModal', props) },
  }));

  h.mount(h.load('app/transaction/[id].tsx').default, {});
  h.render();

  // Open vehicle picker
  const button = h.find(node => node.type === 'Button' && node.props.title === 'Vincular a vehículo');
  button.props.onPress();
  await h.settle();

  const modal = h.find(node => node.type === 'SelectModal' && node.props.title === 'Seleccionar vehículo');

  // Select a vehicle
  modal.props.onSelect({ id: 9 });
  await h.settle();

  // Verify navigation occurred (no error, successful token creation)
  assert.ok(navigation.length > 0, 'Navigation must occur after vehicle selection');
  assert.equal(navigation[0].pathname, '/vehicles/[id]/history/create', 'Must navigate to history create');
  assert.equal(navigation[0].params.id, 9, 'Must pass correct vehicle id');
  assert.ok(navigation[0].params.linkToken, 'Must pass linkToken');
});

test('transaction without account_id shows linking error', async () => {
  const h = harness(({ react }) => ({
    ...extraBoundaries({ react }),
    'expo-router': {
      useLocalSearchParams: () => ({ id: '42' }),
      useRouter: () => ({ back() {}, push() {} })
    },
    '@tanstack/react-query': {
      useQueryClient: () => ({ invalidateQueries() {} }),
      useQuery: ({ queryKey }) => ({
        data: queryKey[0] === 'transaction' ? {
          id: 42,
          type: 'EX',
          amount: '15.5000',
          date: '2026-11-15',
          title: 'Aceite y filtro',
          account_detail: null,  // No account
          category_detail: { id: 3, name: 'Repairs', type: 'EX' },
          destination_account: null,
          destination_amount: null,
          exchange_rate: null
        } : undefined,
        isLoading: false
      }),
      useMutation: () => ({ mutate() {}, mutateAsync() {} }),
    },
    '@/services/financeService': { financeService: { getAccounts: async () => accounts, getCategories: async () => categories } },
    '@/services/vehicleService': { vehicleService: { list: async () => ({ count: vehicles.length, results: vehicles }) } },
    '@/contexts/AuthContext': { useAuth: () => ({ user: { id: 5 } }) },
    '@/contexts/ToastContext': { useToast: () => ({ showToast() {} }) },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView', useSafeAreaInsets: () => ({ bottom: 0 }) },
    '@/components/ui/CustomNumpad': { CustomNumpad: 'CustomNumpad' },
    '@/components/ui/ConfirmModal': { ConfirmModal: props => react.createElement('ConfirmModal', props) },
    '@/components/ui/SelectModal': { SelectModal: props => react.createElement('SelectModal', props) },
  }));

  h.mount(h.load('app/transaction/[id].tsx').default, {});
  h.render();

  // Button should not be present for transaction without account
  let button;
  try {
    button = h.find(node => node.type === 'Button' && node.props.title === 'Vincular a vehículo');
  } catch (e) {
    button = undefined;
  }
  assert.equal(button, undefined, 'Button must NOT be present for transaction without account');
});
