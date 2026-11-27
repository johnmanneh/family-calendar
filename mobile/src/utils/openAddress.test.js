import { mapLinks } from './openAddress';

jest.mock('react-native', () => ({ Platform: { OS: 'ios' }, Linking: {}, Alert: {}, ActionSheetIOS: {}, Clipboard: {} }));

test('address goes into every map link, safely encoded', () => {
  const l = mapLinks(' Rhistaurant Ad Rhigasse 1 9487 Gamprin-Bendern ');
  const q = 'Rhistaurant%20Ad%20Rhigasse%201%209487%20Gamprin-Bendern';
  expect(l.apple).toBe(`https://maps.apple.com/?q=${q}`);
  expect(l.google).toBe(`https://www.google.com/maps/search/?api=1&query=${q}`);
  expect(l.geo).toBe(`geo:0,0?q=${q}`);
  expect(mapLinks('A & B #1').google).toContain('A%20%26%20B%20%231');
});
