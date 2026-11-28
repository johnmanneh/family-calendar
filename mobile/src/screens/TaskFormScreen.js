import React, { useState } from 'react';
import { useColorScheme } from '../context/ThemeContext';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  Alert,
  Platform,
  Keyboard,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useTranslation } from 'react-i18next';
import API from '../api/axios';
import { useAuth } from '../context/AuthContext';
import { useFamily } from '../context/FamilyContext';
import { useStyles } from '../styles/TaskFormScreen.styles';
import { mergeDateAndTime } from '../utils/pickerDates';

import TopCard from '../components/ui/TopCard';
const POSITION_OPTIONS = ['full', 'start', 'end'];

// Formats a Date to "YYYY-MM-DDTHH:mm" for the API
// Exact moment in UTC — the server stores UTC so every device (and every
// timezone) shows the time the user actually picked
function toISOLocal(date) {
  return date.toISOString();
}

function formatDisplay(date) {
  return date.toLocaleString(undefined, {
    weekday: 'short', day: 'numeric', month: 'short',
    hour: '2-digit', minute: '2-digit',
  });
}

// Reminder choices (minutes before the due time; null = no reminder)
const REMIND_OPTIONS = [
  { value: null, key: 'tasks.remind_none',  fallback: 'None' },
  { value: 0,    key: 'tasks.remind_at',    fallback: 'At due time' },
  { value: 15,   key: 'tasks.remind_15',    fallback: '15 min' },
  { value: 30,   key: 'tasks.remind_30',    fallback: '30 min' },
  { value: 60,   key: 'tasks.remind_60',    fallback: '1 hour' },
  { value: 1440, key: 'tasks.remind_1440',  fallback: '1 day' },
];

export default function TaskFormScreen({ route, navigation }) {
  const { t } = useTranslation();
  const styles = useStyles();
  const pickerTheme = useColorScheme() === 'dark' ? 'dark' : 'light';   // iOS picker follows the app's dark mode
  const { user } = useAuth();
  const { members } = useFamily();

  // If a task is passed in route.params, we are in edit mode
  const existingTask = route.params?.task || null;
  const isEditing = !!existingTask;

  const initialDueDate = existingTask?.due_date
    ? new Date(existingTask.due_date)
    : (route.params?.date ? new Date(route.params.date) : new Date());   // day picked on Home

  const [title, setTitle]           = useState(existingTask?.title || '');
  const [assignedTo, setAssignedTo] = useState(
    existingTask?.assigned_to ? String(existingTask.assigned_to) : String(user?.id || '')
  );
  const [position, setPosition]     = useState(existingTask?.position || 'full');
  const [hasDueDate, setHasDueDate] = useState(!!existingTask?.due_date);
  // Reminder before the due time (minutes; null = none). New tasks: 30 min.
  const [remind, setRemind] = useState(
    existingTask ? (existingTask.remind_minutes ?? null) : 30
  );
  const [dueDate, setDueDate]       = useState(initialDueDate);
  const [showPicker, setShowPicker] = useState(false);
  const [loading, setLoading]       = useState(false);
  const [error, setError]           = useState('');

  // Determine which button set to show at the bottom
  // A task you gave yourself never needs accepting: it's already yours (Done only).
  const isMine     = isEditing && Number(existingTask.assigned_to) === Number(user?.id);
  const selfMade   = isEditing && Number(existingTask.created_by) === Number(user?.id);
  const isPendingForMe = isMine && existingTask.status === 'pending' && !selfMade;

  const isOngoingForMe = isMine
    && (existingTask.status === 'accepted' || (existingTask.status === 'pending' && selfMade));

  const handleAccept = async () => {
    setLoading(true);
    try {
      await API.patch(`/tasks/${existingTask.id}/respond`, { response: 'accepted' });
      navigation.goBack();
    } catch (err) {
      setError(err.response?.data?.message || t('common.something_went_wrong'));
      setLoading(false);
    }
  };

  const handleDecline = async () => {
    setLoading(true);
    try {
      await API.patch(`/tasks/${existingTask.id}/respond`, { response: 'declined' });
      navigation.goBack();
    } catch (err) {
      setError(err.response?.data?.message || t('common.something_went_wrong'));
      setLoading(false);
    }
  };

  const handleDone = async () => {
    setLoading(true);
    try {
      await API.patch(`/tasks/${existingTask.id}/complete`);
      navigation.goBack();
    } catch (err) {
      setError(err.response?.data?.message || t('common.something_went_wrong'));
      setLoading(false);
    }
  };

  const handleSubmit = async () => {
    if (!title.trim()) { setError(t('tasks.title_required')); return; }
    if (!assignedTo)   { setError(t('tasks.select_assignee')); return; }
    setError('');
    setLoading(true);
    try {
      if (isEditing) {
        await API.patch(`/tasks/${existingTask.id}`, {
          title: title.trim(),
          assigned_to: assignedTo,
          position,
          due_date: hasDueDate ? toISOLocal(dueDate) : null,
          remind_minutes: remind,
        });
      } else {
        await API.post('/tasks/standalone', {
          title: title.trim(),
          assigned_to: assignedTo,
          position,
          due_date: hasDueDate ? toISOLocal(dueDate) : null,
          remind_minutes: remind,
        });
      }
      navigation.goBack();
    } catch (err) {
      setError(err.response?.data?.message || t('common.something_went_wrong'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>

      {/* ── Header ── */}
      <TopCard>
        <View style={styles.header}>
          <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
            <Ionicons name="chevron-back" size={22} color="#1a8fa8" />
            <Text style={styles.backBtnText}>Back</Text>
          </TouchableOpacity>
          <Text style={styles.headerTitle}>
            {isEditing ? t('tasks.edit_task') : t('tasks.new_task')}
          </Text>
          {/* New task: no header Save — the bottom Add button saves it */}
          {isEditing && !isOngoingForMe ? (
            <TouchableOpacity
              style={[styles.saveHeaderBtn, loading && styles.saveHeaderBtnDisabled]}
              onPress={handleSubmit}
              disabled={loading}
            >
              {loading
                ? <ActivityIndicator size="small" color="#1a8fa8" />
                : <Text style={styles.saveHeaderBtnText}>{t('common.save')}</Text>
              }
            </TouchableOpacity>
          ) : (
            <View style={{ width: 60 }} />
          )}
        </View>
      </TopCard>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        {error ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}

        {/* ── Title ── */}
        <TextInput
          style={styles.titleInput}
          placeholder={t('tasks.title_placeholder')}
          placeholderTextColor="#aaa"
          value={title}
          onChangeText={setTitle}
          autoFocus={!isEditing}
        />

        {/* ── Assign to ── */}
        <View style={styles.card}>
          <Text style={styles.fieldLabel}>{t('tasks.assign_to')}</Text>
          <View style={styles.attendeeRow}>
            {members.map(m => {
              const initials = [m.first_name?.[0], m.last_name?.[0]].filter(Boolean).join('').toUpperCase();
              const color = m.color || '#1a8fa8';
              const isSelected = assignedTo === String(m.id);
              return (
                <TouchableOpacity
                  key={m.id}
                  style={styles.attendeeBubble}
                  onPress={() => setAssignedTo(String(m.id))}
                >
                  <View style={[
                    styles.attendeeCircle,
                    { backgroundColor: color },
                    isSelected && styles.attendeeCircleSelected,
                  ]}>
                    <Text style={styles.attendeeInitials}>{initials}</Text>
                    {isSelected && (
                      <View style={styles.attendeeTick}>
                        <Ionicons name="checkmark" size={10} color="#fff" />
                      </View>
                    )}
                  </View>
                  <Text style={styles.attendeeName} numberOfLines={1}>{m.first_name}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        {/* ── Position ── */}
        <View style={styles.card}>
          <Text style={styles.fieldLabel}>{t('tasks.position')}</Text>
          <View style={styles.segmentRow}>
            {POSITION_OPTIONS.map(p => (
              <TouchableOpacity
                key={p}
                style={[styles.segment, position === p && styles.segmentActive]}
                onPress={() => setPosition(p)}
              >
                <Text style={[styles.segmentText, position === p && styles.segmentTextActive]}>
                  {t(`tasks.${p}`)}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* ── Due date ── */}
        <View style={styles.card}>
          <View style={styles.dueDateHeader}>
            <Text style={styles.fieldLabel}>{t('tasks.due_date')}</Text>
            <TouchableOpacity
              style={[styles.dueDateToggle, hasDueDate && styles.dueDateToggleActive]}
              onPress={() => { setHasDueDate(v => !v); setShowPicker(false); }}
            >
              <Text style={[styles.dueDateToggleText, hasDueDate && styles.dueDateToggleTextActive]}>
                {hasDueDate ? t('common.cancel') : t('common.ok')}
              </Text>
            </TouchableOpacity>
          </View>

          {hasDueDate && (
            <>
              <TouchableOpacity
                style={styles.dateBtn}
                onPress={() => {
                  Keyboard.dismiss();
                  if (Platform.OS === 'android') {
                    DateTimePickerAndroid.open({
                      value: dueDate,
                      mode: 'date',
                      onChange: (_, selectedDate) => {
                        if (!selectedDate) return;
                        DateTimePickerAndroid.open({
                          value: selectedDate,
                          mode: 'time',
                          onChange: (__, selectedTime) => {
                            if (selectedTime) setDueDate(selectedTime);
                          },
                        });
                      },
                    });
                  } else {
                    setShowPicker(v => !v);
                  }
                }}
              >
                <Text style={styles.dateBtnText}>{formatDisplay(dueDate)}</Text>
                <Ionicons name="chevron-down" size={14} color="#888" />
              </TouchableOpacity>
              {/* Time first, above the calendar — no scrolling to reach it */}
              {showPicker && Platform.OS === 'ios' && (
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 10 }}>
                  <Text style={styles.fieldLabel}>{t('tasks.time', { defaultValue: 'Time' })}</Text>
                  <DateTimePicker
                    value={dueDate}
                    mode="time"
                    display="compact"
                    themeVariant={pickerTheme}
                    onChange={(_, selected) => { if (selected) setDueDate(mergeDateAndTime(dueDate, selected)); }}
                  />
                </View>
              )}
              {showPicker && Platform.OS === 'ios' && (
                <DateTimePicker
                  value={dueDate}
                  mode="date"
                  display="inline"
                  themeVariant={pickerTheme}
                  onChange={(_, selected) => { if (selected) setDueDate(mergeDateAndTime(selected, dueDate)); }}
                  style={{ marginTop: 4 }}
                />
              )}

              {/* Reminder for the person doing the task */}
              <Text style={[styles.fieldLabel, { marginTop: 14 }]}>{t('tasks.remind', { defaultValue: 'Reminder' })}</Text>
              <View style={[styles.segmentRow, { flexWrap: 'wrap', gap: 6 }]}>
                {REMIND_OPTIONS.map(o => (
                  <TouchableOpacity
                    key={String(o.value)}
                    style={[styles.segment, { flex: 0, flexGrow: 0, flexBasis: 'auto', paddingHorizontal: 12 }, remind === o.value && styles.segmentActive]}
                    onPress={() => setRemind(o.value)}
                  >
                    <Text style={[styles.segmentText, remind === o.value && styles.segmentTextActive]}>
                      {t(o.key, { defaultValue: o.fallback })}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </>
          )}
        </View>

        {/* ── Bottom buttons ── */}
        {isOngoingForMe ? (
          // Ongoing: Done on the right only
          <View style={[styles.actionRow, { justifyContent: 'flex-end' }]}>
            <TouchableOpacity
              style={[styles.actionBtn, styles.actionBtnAccept, loading && styles.actionBtnDisabled]}
              onPress={handleDone}
              disabled={loading}
            >
              {loading
                ? <ActivityIndicator size="small" color="#fff" />
                : <Text style={styles.actionBtnText}>Done</Text>
              }
            </TouchableOpacity>
          </View>
        ) : !isEditing ? (
          // New task: a single Add button on the right
          <View style={[styles.actionRow, { justifyContent: 'flex-end' }]}>
            <TouchableOpacity
              style={[styles.actionBtn, styles.actionBtnAccept, loading && styles.actionBtnDisabled]}
              onPress={handleSubmit}
              disabled={loading}
            >
              {loading
                ? <ActivityIndicator size="small" color="#fff" />
                : <Text style={styles.actionBtnText}>{t('common.add')}</Text>
              }
            </TouchableOpacity>
          </View>
        ) : (
          // Editing an existing task: Decline (left) + Accept (right)
          <View style={[styles.actionRow, { justifyContent: 'space-between' }]}>
            <TouchableOpacity
              style={[styles.actionBtn, styles.actionBtnDecline, loading && styles.actionBtnDisabled]}
              onPress={isPendingForMe ? handleDecline : () => navigation.goBack()}
              disabled={loading}
            >
              <Text style={styles.actionBtnText}>Decline</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.actionBtn, styles.actionBtnAccept, loading && styles.actionBtnDisabled]}
              onPress={isPendingForMe ? handleAccept : handleSubmit}
              disabled={loading}
            >
              {loading
                ? <ActivityIndicator size="small" color="#fff" />
                : <Text style={styles.actionBtnText}>Accept</Text>
              }
            </TouchableOpacity>
          </View>
        )}

        <View style={{ height: 40 }} />
      </ScrollView>
    </SafeAreaView>
  );
}
