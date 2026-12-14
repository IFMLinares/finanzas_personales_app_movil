const assert = require('node:assert/strict');
const { test } = require('node:test');
const { harness, elements, text } = require('../vehicles/finance-options-harness.cjs');
const { uiHarness, elements: uiElements } = require('../binance/binance-harness.cjs');

const tick = () => new Promise(resolve => setImmediate(resolve));

test('sender→receiver end-to-end: account detail "Nuevo Movimiento" pre-selects the tapped account on /transaction/new', async () => {
  // --- SENDER: mount account detail page, capture the emitted navigation URL ---
  const sender = uiHarness({
    accountId: '42',
    confirmation: {
      boundaries: {
        '@/services/financeService': {
          financeService: {
            getAccount: async id => ({
              id,
              name: 'Bancamiga VES',
              balance: '100.00',
              currency: 1,
              currency_detail: { id: 1, code: 'VES', name: 'Bolívar', symbol: 'Bs' },
            }),
          },
        },
      },
    },
  });
  const AccountDetail = sender.load('app/accounts/[id].tsx').default;
  let senderTree = sender.render(AccountDetail, {});
  sender.focus();
  await tick();
  senderTree = sender.render(AccountDetail, {});
  const buttons = uiElements(senderTree).filter(node => node.type === 'Button');
  const nuevoMovimientoButton = buttons.find(node => node.props.title === 'Nuevo Movimiento');
  assert.ok(nuevoMovimientoButton, 'account detail must have "Nuevo Movimiento" button');
  await nuevoMovimientoButton.props.onPress();

  const pushCalls = sender.calls.filter(call => typeof call.push === 'string' && call.push.startsWith('/transaction/new'));
  assert.equal(pushCalls.length, 1, 'exactly one navigation to /transaction/new');
  const emittedUrl = pushCalls[0].push;

  // Parse the URL to extract the account param — no stub, real URL parsing
  const params = new URL(emittedUrl, 'https://offline.invalid').searchParams;
  const accountIdFromSender = params.get('account');
  assert.ok(accountIdFromSender, `URL must carry account param, got: ${emittedUrl}`);
  sender.unmount();

  // --- RECEIVER: mount /transaction/new with the same account param, fixture account list ---
  const fixtureAccounts = [
    { id: 1, name: 'Cash USD', balance: '500.00', currency_detail: { id: 2, code: 'USD', name: 'Dólar', symbol: '$' } },
    { id: Number(accountIdFromSender), name: 'Bancamiga VES', balance: '100.00', currency_detail: { id: 1, code: 'VES', name: 'Bolívar', symbol: 'Bs' } },
  ];

  const receiver = harness(({ react }) => ({
    'expo-router': {
      useLocalSearchParams: () => ({ type: 'EX', account: accountIdFromSender }),
      useRouter: () => ({ back() {}, push() {} }),
    },
    '@tanstack/react-query': {
      useQueryClient: () => ({ invalidateQueries() {} }),
      useQuery: ({ queryKey }) => {
        if (queryKey[0] === 'accounts') return { data: fixtureAccounts };
        if (queryKey[0] === 'categories') return { data: [] };
        if (queryKey[0] === 'dashboardSummary') return { data: undefined };
        return { data: undefined };
      },
      useMutation: () => ({ mutate() {} }),
    },
    '@/services/financeService': { financeService: { getHierarchicalCategories: () => [] } },
    '@/services/transactionService': { transactionService: {} },
    '@/contexts/ToastContext': { useToast: () => ({ showToast() {} }) },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView', useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    '@/components/ui/CustomNumpad': { CustomNumpad: 'CustomNumpad' },
    '@/components/ui/CreateCategoryModal': { CreateCategoryModal: 'CreateCategoryModal' },
    '@/components/ui/ConfirmModal': { ConfirmModal: 'ConfirmModal' },
    '@/components/ui/SelectModal': { SelectModal: props => react.createElement('SelectModal', props) },
  }));

  const NewTransaction = receiver.load('app/transaction/new.tsx').default;
  receiver.mount(NewTransaction, {});
  const receiverTree = receiver.render();

  // The form's prefill effect (useEffect at line 244) fires after mount, finds the account
  // by id, and calls setSelectedAccount. The render loop converges with selectedAccount set.
  // The visible UI must show the preselected account name (line 644).
  const visibleText = text(receiverTree);
  assert.ok(
    visibleText.includes('Bancamiga VES'),
    `visible UI must show preselected account "Bancamiga VES" from sender param, got: ${visibleText.slice(0, 400)}`
  );

  // The account SelectModal must have selectedValue matching the sender's account id
  const selectModals = elements(receiverTree).filter(node => node.type === 'SelectModal');
  const accountSelectModal = selectModals.find(node => node.props.title === 'Seleccionar Cuenta');
  assert.ok(accountSelectModal, 'missing account SelectModal in /transaction/new');
  assert.equal(
    accountSelectModal.props.selectedValue,
    Number(accountIdFromSender),
    `account SelectModal must be preselected to id ${accountIdFromSender} from sender URL`
  );

  // The receiver must not have the wrong account (id=1) preselected
  assert.notEqual(accountSelectModal.props.selectedValue, 1, 'must not preselect the wrong account');

  receiver.unmount();
});
