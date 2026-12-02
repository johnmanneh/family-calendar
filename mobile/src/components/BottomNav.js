/**
 * BottomNav — floating glass tab bar + round "+" menu (Instagram-style pill).
 *
 *   [ Home ] [ Pending ]  ( + )  [ Chat ] [ Family ]
 *
 * The list scrolls on under the bar: rows roll over the treadmill drum and
 * fade out behind the glass (TreadmillList's bottom roll zone sits right here).
 *
 * Tap + → it turns into ✕ and round buttons spring out in an arc above it:
 * Event · Task · Scan · (Voice, when the screen supports it). Hold + → voice
 * (Home only, via onPlusLongPress / onPlusPressOut).
 */
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, Animated, Modal, StyleSheet, Dimensions, Easing, Platform } from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { useThemeColors } from '../theme';
import { useColorScheme } from '../context/ThemeContext';
import { SPRING } from './icons/scanColors';

const TEAL = '#1a8fa8';
export const BAR_H = 66;            // pill height
export const BAR_GAP = 10;          // gap between pill and the home indicator
const PLUS = 52;

const TABS = [
  { name: 'Home',    icon: 'calendar-outline',  iconOn: 'calendar',        key: 'nav.home',    fallback: 'Home' },
  { name: 'Pending', icon: 'clipboard-outline', iconOn: 'clipboard',       key: 'nav.pending', fallback: 'Pending' },
  'plus',
  { name: 'Chat',    icon: 'chatbubble-outline', iconOn: 'chatbubble',     key: 'nav.chat',    fallback: 'Chat' },
  { name: 'Family',  icon: 'people-outline',    iconOn: 'people',          key: 'nav.family',  fallback: 'Family' },
];

// Screens that carry the bar (Chat has its own keyboard bar, so it opens on top)
const TAB_SCREENS = ['Home', 'Pending', 'Family'];

// React Navigation 7: navigate('Home') would PUSH a new Home on top, so every
// tab tap grew the stack and the left-edge swipe walked back through all of
// them before the side menu could open. popTo goes back to the one Home.
export function goTab(navigation, from, to) {
  if (to === from) return;
  if (to === 'Home') {
    if (navigation.popTo) return navigation.popTo('Home');
    return navigation.popToTop();
  }
  if (from !== 'Home' && TAB_SCREENS.includes(to)) return navigation.replace(to);
  return navigation.navigate(to);
}

// ── Round "+" menu ────────────────────────────────────────────────────────────
const BUBBLE = 58;
// Radius + angles keep every bubble AND its label above the bar (bar top is
// 33pt above the + centre; the lowest bubble centre sits ~96pt above it).
const RADIUS = 150;
function arcAngles(n) {           // degrees, left → right, all above the +
  if (n <= 3) return [145, 90, 35].slice(0, n);
  return [140, 105, 75, 40];
}

function PlusFan({ visible, center, items, onClose }) {
  const c = useThemeColors();
  const [mounted, setMounted] = useState(false);
  const backdrop = useRef(new Animated.Value(0)).current;
  const spin = useRef(new Animated.Value(0)).current;
  const pops = useRef([0, 1, 2, 3].map(() => new Animated.Value(0))).current;
  const closing = useRef(false);

  useEffect(() => {
    if (!visible) return;
    closing.current = false;
    setMounted(true);
    backdrop.setValue(0); spin.setValue(0); pops.forEach(p => p.setValue(0));
    Animated.parallel([
      Animated.timing(backdrop, { toValue: 1, duration: 180, useNativeDriver: true }),
      Animated.spring(spin, { toValue: 1, friction: 7, tension: 160, useNativeDriver: true }),
      Animated.stagger(55, pops.slice(0, items.length).map(p =>
        Animated.spring(p, { toValue: 1, friction: 6, tension: 120, useNativeDriver: true }))),
    ]).start();
  }, [visible]);

  useEffect(() => { if (!visible && mounted && !closing.current) setMounted(false); }, [visible, mounted]);

  const close = (after) => {
    if (closing.current) return;
    closing.current = true;
    Animated.parallel([
      Animated.stagger(35, pops.slice(0, items.length).reverse().map(p =>
        Animated.timing(p, { toValue: 0, duration: 150, easing: Easing.in(Easing.cubic), useNativeDriver: true }))),
      Animated.timing(backdrop, { toValue: 0, duration: 200, useNativeDriver: true }),
      Animated.timing(spin, { toValue: 0, duration: 180, useNativeDriver: true }),
    ]).start(() => { setMounted(false); onClose(); after && after(); });
  };

  if (!mounted && !visible) return null;
  const angles = arcAngles(items.length);

  return (
    <Modal visible transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={() => close()}>
      <Pressable style={StyleSheet.absoluteFill} onPress={() => close()}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: c.bg, opacity: backdrop.interpolate({ inputRange: [0, 1], outputRange: [0, 0.82] }) }]} />
      </Pressable>

      {items.map((it, i) => {
        const a = (angles[i] * Math.PI) / 180;
        const dx = Math.cos(a) * RADIUS, dy = -Math.sin(a) * RADIUS;
        const p = pops[i];
        return (
          <Animated.View key={it.id} style={[s.fanItem, {
            left: center.x + dx - 40, top: center.y + dy - BUBBLE / 2,
            opacity: p.interpolate({ inputRange: [0, 0.25, 1], outputRange: [0, 1, 1], extrapolate: 'clamp' }),
            transform: [
              { translateX: p.interpolate({ inputRange: [0, 1], outputRange: [-dx, 0] }) },
              { translateY: p.interpolate({ inputRange: [0, 1], outputRange: [-dy, 0] }) },
              { scale: p.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }) },
            ],
          }]}>
            <Pressable onPress={() => close(it.onPress)} style={({ pressed }) => [s.bubble, { backgroundColor: it.bg }, pressed && { transform: [{ scale: 0.92 }] }]}
              accessibilityRole="button" accessibilityLabel={it.label}>
              <MaterialCommunityIcons name={it.icon} size={26} color={it.ink} />
            </Pressable>
            <Text style={[s.fanLabel, { color: c.text }]} numberOfLines={1}>{it.label}</Text>
          </Animated.View>
        );
      })}

      {/* The + turned into ✕ — tap to close */}
      <Animated.View style={[s.plusOver, { left: center.x - PLUS / 2, top: center.y - PLUS / 2,
        transform: [{ rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '45deg'] }) }] }]}>
        <Pressable onPress={() => close()} style={s.plusDisc} accessibilityLabel="Close">
          <Ionicons name="add" size={30} color="#fff" />
        </Pressable>
      </Animated.View>
    </Modal>
  );
}

// ── The bar ─────────────────────────────────────────────────────────────────
export default function BottomNav({
  active, navigation, pendingCount = 0, chatUnread = 0,
  onNewEvent, onNewTask, onScan, onVoice,
  onPlusLongPress, onPlusPressOut, recording = false, pulse,
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const c = useThemeColors();
  const dark = useColorScheme() === 'dark';
  const plusRef = useRef(null);
  const [fanOpen, setFanOpen] = useState(false);
  const [center, setCenter] = useState({ x: Dimensions.get('window').width / 2, y: 0 });

  const items = [
    { id: 'event', label: t('nav.event', { defaultValue: 'Event' }), icon: 'calendar-plus', bg: '#fdf1e4', ink: '#e07b00',
      onPress: onNewEvent || (() => navigation.navigate('EventForm')) },
    { id: 'task', label: t('nav.task', { defaultValue: 'Task' }), icon: 'format-list-checks', bg: '#e6f0fd', ink: '#2f86e0',
      onPress: onNewTask || (() => navigation.navigate('TaskForm')) },
    { id: 'scan', label: t('nav.scan', { defaultValue: 'Scan' }), icon: 'line-scan', bg: '#e5f2ea', ink: SPRING,
      onPress: onScan || (() => navigation.navigate('Scan')) },
    ...(onVoice ? [{ id: 'voice', label: t('nav.voice', { defaultValue: 'Voice' }), icon: 'microphone', bg: '#f3e8fd', ink: '#7c4dda', onPress: onVoice }] : []),
  ];

  const openFan = () => {
    if (recording) { onPlusPressOut?.(); return; }      // tap while listening = stop
    plusRef.current?.measure((_x, _y, w, h, px, py) => {
      setCenter({ x: px + w / 2, y: py + h / 2 });
      setFanOpen(true);
    });
  };

  const Glass = Platform.OS === 'ios' ? BlurView : View;
  const glassProps = Platform.OS === 'ios' ? { intensity: 40, tint: dark ? 'dark' : 'light' } : {};

  return (
    <>
      <View pointerEvents="box-none" style={[s.wrap, { bottom: insets.bottom + BAR_GAP }]}>
        <View style={s.shadow}>
          <Glass {...glassProps} style={[s.bar, {
            backgroundColor: Platform.OS === 'ios'
              ? (dark ? 'rgba(28,28,30,0.55)' : 'rgba(255,255,255,0.55)')
              : (dark ? 'rgba(28,28,30,0.96)' : 'rgba(255,255,255,0.96)'),
            borderColor: dark ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.8)',
          }]}>
            {TABS.map(tab => {
              if (tab === 'plus') {
                return (
                  <View key="plus" style={s.plusSlot}>
                    {recording && pulse ? (
                      <Animated.View style={[s.pulse, { transform: [{ scale: pulse }] }]} />
                    ) : null}
                    <Pressable
                      ref={plusRef}
                      onPress={openFan}
                      onLongPress={onPlusLongPress}
                      onPressOut={onPlusPressOut}
                      delayLongPress={400}
                      accessibilityRole="button"
                      accessibilityLabel={t('nav.add', { defaultValue: 'Add' })}
                      style={({ pressed }) => [s.plusDisc, recording && { backgroundColor: '#0e6d82' }, pressed && { transform: [{ scale: 0.94 }] }]}
                    >
                      <Ionicons name={recording ? 'mic' : 'add'} size={30} color="#fff" />
                    </Pressable>
                  </View>
                );
              }
              const on = active === tab.name;
              const badge = tab.name === 'Pending' ? pendingCount : tab.name === 'Chat' ? chatUnread : 0;
              return (
                <Pressable key={tab.name} onPress={() => goTab(navigation, active, tab.name)}
                  accessibilityRole="tab" accessibilityState={{ selected: on }}
                  style={({ pressed }) => [s.tab, on && s.tabOn, pressed && !on && { opacity: 0.6 }]}>
                  <View>
                    <Ionicons name={on ? tab.iconOn : tab.icon} size={22} color={on ? '#fff' : c.textSub} />
                    {badge > 0 ? (
                      <View style={s.badge}><Text style={s.badgeText}>{badge > 9 ? '9+' : badge}</Text></View>
                    ) : null}
                  </View>
                  <Text style={[s.tabLabel, { color: on ? '#fff' : c.textSub }]} numberOfLines={1}>
                    {t(tab.key, { defaultValue: tab.fallback })}
                  </Text>
                </Pressable>
              );
            })}
          </Glass>
        </View>
      </View>

      <PlusFan visible={fanOpen} center={center} items={items} onClose={() => setFanOpen(false)} />
    </>
  );
}

/** Space a scroll view needs at the bottom so its last row can rise above the bar. */
export function useBottomNavSpace() {
  const insets = useSafeAreaInsets();
  return insets.bottom + BAR_GAP + BAR_H + 16;
}

const s = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  shadow: {
    borderRadius: BAR_H / 2,
    shadowColor: '#000', shadowOpacity: 0.16, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 14,
  },
  bar: {
    height: BAR_H, borderRadius: BAR_H / 2, overflow: 'hidden', borderWidth: 1,
    flexDirection: 'row', alignItems: 'center', paddingHorizontal: 7, gap: 2,
  },
  tab: { width: 64, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', gap: 2 },
  tabOn: { backgroundColor: TEAL },
  tabLabel: { fontSize: 10, fontWeight: '600' },
  plusSlot: { width: PLUS + 8, alignItems: 'center', justifyContent: 'center' },
  plusDisc: {
    width: PLUS, height: PLUS, borderRadius: PLUS / 2, backgroundColor: TEAL,
    alignItems: 'center', justifyContent: 'center',
    shadowColor: TEAL, shadowOpacity: 0.45, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 6,
  },
  pulse: { position: 'absolute', width: PLUS, height: PLUS, borderRadius: PLUS / 2, backgroundColor: 'rgba(26,143,168,0.35)' },
  badge: {
    position: 'absolute', top: -5, right: -10, minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 3,
    backgroundColor: '#ff3b30', alignItems: 'center', justifyContent: 'center',
  },
  badgeText: { color: '#fff', fontSize: 10, fontWeight: '700' },

  fanItem: { position: 'absolute', width: 80, alignItems: 'center', gap: 6 },
  bubble: {
    width: BUBBLE, height: BUBBLE, borderRadius: BUBBLE / 2, alignItems: 'center', justifyContent: 'center',
    shadowColor: '#000', shadowOpacity: 0.14, shadowRadius: 12, shadowOffset: { width: 0, height: 5 }, elevation: 8,
  },
  fanLabel: { fontSize: 13, fontWeight: '700' },
  plusOver: { position: 'absolute', width: PLUS, height: PLUS, borderRadius: PLUS / 2 },
});
