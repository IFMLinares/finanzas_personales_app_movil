/* global __dirname */
// Shared harness for the Bancamiga preview layers. It reuses the project transpiling loader and
// adds what the two-screen flow needs: one independent hook-state slot per rendered layer, a
// mutable route-params value and router calls recorded on the same log as the HTTP calls.
const { loader, elements, text, root } = require('../binance/binance-harness.cjs');

function previewHarness({ accountId = '42', expand = [], confirmation = {} } = {}) {
  const calls = [];
  const effects = [];
  const cleanups = [];
  const statesByKey = new Map();
  let activeStates = [];
  let cursor = 0;
  let currentId = accountId;
  let currentParams = { id: accountId };
  let canGoBack = true;
  let alerts = [];

  const same = (a, b) => a && b && a.length === b.length && a.every((value, index) => Object.is(value, b[index]));

  const react = {
    createElement: (type, props, ...children) => expand.includes(type?.name)
      ? type({ ...props, children })
      : ({ type, props: props || {}, children }),
    Fragment: 'Fragment',
    useState: initial => {
      const index = cursor++;
      if (!(index in activeStates)) activeStates[index] = typeof initial === 'function' ? initial() : initial;
      return [activeStates[index], value => {
        activeStates[index] = typeof value === 'function' ? value(activeStates[index]) : value;
      }];
    },
    useRef: initial => react.useState({ current: initial })[0],
    useCallback: callback => callback,
    useMemo: factory => factory(),
    useEffect: (effect, deps) => {
      const index = cursor++;
      if (!(index in activeStates)) activeStates[index] = { deps: undefined, cleanup: undefined };
      const previous = activeStates[index];
      if (!same(previous.deps, deps)) {
        effects.push(() => {
          previous.cleanup?.();
          activeStates[index] = { deps, cleanup: effect() };
        });
      }
    },
  };

  const boundaries = {
    react,
    '@/contexts/AuthContext': { useAuth: () => ({ user: null, isLoading: false }) },
    'react-native': {
      View: 'View',
      ScrollView: 'ScrollView',
      Modal: 'Modal',
      FlatList: 'FlatList',
      TextInput: 'TextInput',
      TouchableOpacity: 'TouchableOpacity',
      Switch: 'Switch',
      ActivityIndicator: 'ActivityIndicator',
      Text: 'Text',
      Image: 'Image',
      Alert: { alert: (...args) => alerts.push(args) },
      Platform: { OS: 'android' },
    },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView', useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    'expo-router': {
      useRouter: () => ({
        canGoBack: () => canGoBack,
        back: () => calls.push({ back: true }),
        push: route => calls.push({ push: route }),
        replace: route => calls.push({ replace: route }),
        dismissTo: route => calls.push({ dismissTo: route }),
      }),
      useLocalSearchParams: () => ({ ...currentParams }),
      useFocusEffect: effect => effects.push(effect),
    },
    '@/components/ui/Typography': { Typography: 'Typography' },
    '@/components/ui/GlassCard': { GlassCard: 'GlassCard' },
    '@/components/ui/Button': { Button: 'Button' },
    '@/components/ui/Input': { Input: 'Input' },
    '@/components/ui/DatePickerBottomSheet': { DatePickerBottomSheet: 'DatePickerBottomSheet' },
    '@/components/ui/BaseBottomSheet': { BaseBottomSheet: 'BaseBottomSheet' },
    'expo-linear-gradient': { LinearGradient: 'LinearGradient' },
    ...confirmation.boundaries,
  };

  const load = loader(boundaries, confirmation.globals);

  return {
    load,
    calls,
    get alerts() { return alerts; },
    setParams: params => { currentParams = { ...params }; },
    getParams: () => ({ ...currentParams }),
    getId: () => currentId,
    setId: id => { currentId = id; currentParams = { id }; },
    setCanGoBack: value => { canGoBack = value; },
    // Every layer keeps its own hook slots, so both screens can live in one module graph.
    render: (key, component, props) => {
      activeStates = statesByKey.get(key) ?? [];
      statesByKey.set(key, activeStates);
      cursor = 0;
      effects.length = 0;
      alerts = [];
      return component(props);
    },
    focus: () => effects.forEach(effect => cleanups.push(effect())),
    blur: () => cleanups.splice(0).forEach(cleanup => cleanup?.()),
    unmount: () => {
      cleanups.splice(0).forEach(cleanup => cleanup?.());
      for (const states of statesByKey.values()) {
        states.forEach(state => {
          if (state && typeof state.cleanup === 'function') state.cleanup();
        });
      }
    },
  };
}

const flatList = tree => elements(tree).find(node => node.type === 'FlatList');
const headerOf = tree => flatList(tree)?.props?.ListHeaderComponent ?? null;
const footerOf = tree => flatList(tree)?.props?.ListFooterComponent ?? null;
const renderedRow = (tree, index) => {
  const list = flatList(tree);
  return list.props.renderItem({ item: list.props.data[index], index });
};
const renderedRowElements = tree => (flatList(tree)?.props?.data ?? [])
  .flatMap((_, index) => elements(renderedRow(tree, index)));
const renderedRowText = tree => (flatList(tree)?.props?.data ?? [])
  .map((_, index) => text(renderedRow(tree, index))).join(' ');
const screenElements = tree => {
  const header = headerOf(tree);
  const footer = footerOf(tree);
  return [...elements(tree), ...(header ? elements(header) : []), ...(footer ? elements(footer) : []),
    ...renderedRowElements(tree)];
};
const screenText = tree => [tree, headerOf(tree), footerOf(tree)].filter(Boolean).map(text).join(' ') + ` ${renderedRowText(tree)}`;
const byType = (tree, type) => screenElements(tree).filter(node => node.type === type);
const byLabel = (tree, label) => screenElements(tree).find(node => node.props && node.props.accessibilityLabel === label);
const button = (tree, title) => byType(tree, 'Button').find(node => node.props.title === title);
const alertNodes = tree => screenElements(tree).filter(node => node.props && node.props.accessibilityRole === 'alert');
const pageRows = tree => flatList(tree).props.data;
const modalOf = tree => elements(tree).find(node => node.type === 'Modal');

module.exports = {
  previewHarness,
  elements,
  text,
  root,
  flatList,
  headerOf,
  footerOf,
  renderedRow,
  renderedRowElements,
  renderedRowText,
  screenElements,
  screenText,
  byType,
  byLabel,
  button,
  alertNodes,
  pageRows,
  modalOf,
};
