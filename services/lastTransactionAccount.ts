import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

const key = (userId: number) => `transaction.last-account.${userId}`;

export async function readLastTransactionAccount(userId: number): Promise<string | null> {
  return Platform.OS === 'web'
    ? globalThis.localStorage.getItem(key(userId))
    : await SecureStore.getItemAsync(key(userId));
}

export async function writeLastTransactionAccount(userId: number, accountId: string | number): Promise<void> {
  const value = String(accountId);
  if (Platform.OS === 'web') globalThis.localStorage.setItem(key(userId), value);
  else await SecureStore.setItemAsync(key(userId), value);
}
