import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

const KEY = 'home.balance-visibility';

export async function readBalanceVisibility(): Promise<boolean> {
  const value = Platform.OS === 'web'
    ? globalThis.localStorage.getItem(KEY)
    : await SecureStore.getItemAsync(KEY);
  return value === 'visible';
}

export async function writeBalanceVisibility(visible: boolean): Promise<void> {
  const value = visible ? 'visible' : 'hidden';
  if (Platform.OS === 'web') globalThis.localStorage.setItem(KEY, value);
  else await SecureStore.setItemAsync(KEY, value);
}
