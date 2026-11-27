import { Platform, Linking, Alert, ActionSheetIOS, Clipboard } from 'react-native';

// Map links for an address (plain text from the event)
export function mapLinks(address) {
  const q = encodeURIComponent(String(address || '').trim());
  return {
    apple:  `https://maps.apple.com/?q=${q}`,
    google: `https://www.google.com/maps/search/?api=1&query=${q}`,   // opens the Google Maps app if installed
    geo:    `geo:0,0?q=${q}`,                                         // Android: lets you pick any map app
  };
}

/**
 * Tap an address → choose: open in Maps / Google Maps, or copy it.
 * t = i18n function.
 */
export function openAddress(address, t) {
  const text = String(address || '').trim();
  if (!text) return;
  const links = mapLinks(text);
  const open = url => Linking.openURL(url).catch(() => Linking.openURL(links.google));
  const copy = () => {
    Clipboard.setString(text);
    Alert.alert(t('address.copied', { defaultValue: 'Address copied' }));
  };

  if (Platform.OS === 'ios') {
    const options = [
      t('address.apple_maps', { defaultValue: 'Open in Maps' }),
      t('address.google_maps', { defaultValue: 'Open in Google Maps' }),
      t('address.copy', { defaultValue: 'Copy address' }),
      t('common.cancel', { defaultValue: 'Cancel' }),
    ];
    ActionSheetIOS.showActionSheetWithOptions(
      { title: text, options, cancelButtonIndex: 3 },
      i => { if (i === 0) open(links.apple); else if (i === 1) open(links.google); else if (i === 2) copy(); }
    );
    return;
  }
  // Android: "Open in maps" shows the phone's own chooser (Google Maps, Waze, …)
  Alert.alert(text, undefined, [
    { text: t('address.copy', { defaultValue: 'Copy address' }), onPress: copy },
    { text: t('common.cancel', { defaultValue: 'Cancel' }), style: 'cancel' },
    { text: t('address.open_maps', { defaultValue: 'Open in maps' }), onPress: () => open(links.geo) },
  ]);
}
