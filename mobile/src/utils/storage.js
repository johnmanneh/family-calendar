import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

// On iOS/Android: SecureStore (hardware-backed keychain)
// On web:         localStorage (browser, for development preview only)
//
// Two things keep people signed in when the phone is locked:
//  • Values are written AFTER_FIRST_UNLOCK: still encrypted and device-only
//    (no iCloud backup), but readable while the phone is locked once it has
//    been unlocked since boot. The default (WHEN_UNLOCKED) made background
//    requests at night go out without the login key → server said "not signed
//    in" → the app signed the user out.
//  • A small in-memory copy, so a value read once doesn't depend on the
//    keychain again while the app is running. Cleared on delete.

const NATIVE_OPTS = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
const memory = new Map();

const storage = {
  getItem: async (key) => {
    if (memory.has(key)) return memory.get(key);
    const value = Platform.OS === 'web'
      ? localStorage.getItem(key)
      : await SecureStore.getItemAsync(key);   // read without options: also finds values written before this change
    if (value != null) memory.set(key, value);
    return value;
  },

  setItem: async (key, value) => {
    memory.set(key, value);
    if (Platform.OS === 'web') { localStorage.setItem(key, value); return; }
    await SecureStore.setItemAsync(key, value, NATIVE_OPTS);
  },

  // Re-create a keychain item so it gets the new access class (iOS keeps the
  // old class on a plain update). Once per key, remembered by a marker.
  migrateItem: async (key, value) => {
    if (Platform.OS === 'web' || value == null) return;
    const marker = `${key}__kc2`;
    if (await SecureStore.getItemAsync(marker)) return;
    await SecureStore.deleteItemAsync(key);
    try { await SecureStore.setItemAsync(key, value, NATIVE_OPTS); }
    catch (e) { await SecureStore.setItemAsync(key, value); throw e; }   // never lose the key
    memory.set(key, value);
    await SecureStore.setItemAsync(marker, '1', NATIVE_OPTS);
  },

  deleteItem: async (key) => {
    memory.delete(key);
    if (Platform.OS === 'web') { localStorage.removeItem(key); return; }
    await SecureStore.deleteItemAsync(key);
  },
};

export default storage;
