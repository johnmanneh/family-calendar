jest.mock('react-native', () => ({ View: 'View', Text: 'Text', Pressable: 'Pressable', Animated: { Value: function () {}, View: 'View' }, Modal: 'Modal', StyleSheet: { create: s => s, absoluteFill: {} }, Dimensions: { get: () => ({ width: 390, height: 844 }) }, Easing: {}, Platform: { OS: 'ios' } }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons', MaterialCommunityIcons: 'MCI' }));
jest.mock('expo-blur', () => ({ BlurView: 'BlurView' }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 34 }) }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k, v) => v?.defaultValue || k }) }));
jest.mock('../theme', () => ({ useThemeColors: () => ({}) }));
jest.mock('../context/ThemeContext', () => ({ useColorScheme: () => 'light' }));
jest.mock('../components/icons/scanColors', () => ({ SPRING: '#166534' }));

const { goTab } = require('../components/BottomNav');

const nav = () => ({ navigate: jest.fn(), replace: jest.fn(), popTo: jest.fn() });

test('Home always goes back to the root', () => {
  // popTo, not navigate: in React Navigation 7 navigate would push another Home
  const n = nav(); goTab(n, 'Family', 'Home');
  expect(n.popTo).toHaveBeenCalledWith('Home');
  expect(n.navigate).not.toHaveBeenCalled();
});
test('from Home a tab opens on top; between tabs it swaps (no growing stack)', () => {
  const a = nav(); goTab(a, 'Home', 'Pending'); expect(a.navigate).toHaveBeenCalledWith('Pending');
  const b = nav(); goTab(b, 'Pending', 'Family'); expect(b.replace).toHaveBeenCalledWith('Family');
});
test('Chat opens on top (it has its own keyboard bar); same tab does nothing', () => {
  const a = nav(); goTab(a, 'Family', 'Chat'); expect(a.navigate).toHaveBeenCalledWith('Chat');
  const b = nav(); goTab(b, 'Home', 'Home'); expect(b.navigate).not.toHaveBeenCalled();
});
