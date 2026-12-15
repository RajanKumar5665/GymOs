import { useRef, useState } from 'react';
import { ActivityIndicator, Animated, Pressable, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import type { ClassSession, BookingState } from '../../../../backend/shared/src/operations';
import { request } from '../../api';
import { Action, ResourceError } from '../../components/MemberUi';
import { styles } from '../../design/theme';
import { TrainingPhoto } from '../../design/TrainingPhoto';
import { useEntrance } from '../../design/ScreenHeading';
import { useResource } from '../../lib/useResource';

const categories = ['All classes', 'Beginner', 'My bookings'] as const;
const beginner = (item: ClassSession) => /\bbeginners?\b/i.test(item.name);

export function ClassSchedule() {
  const schedule = useResource<ClassSession[]>('/me/classes');
  const [filter, setFilter] = useState<(typeof categories)[number]>('All classes');
  const [pending, setPending] = useState('');
  const saving = useRef(false);
  const [notice, setNotice] = useState({ text: '', error: false });
  const progress = useEntrance(filter + notice.text);
  const classes = schedule.data ?? [];
  const visible = classes.filter((item) =>
    filter === 'My bookings' ? item.myBooking : filter === 'Beginner' ? beginner(item) : true,
  );
  const confirmed = classes.filter((item) => item.myBooking === 'BOOKED' && !item.cancelledAt).length;

  async function reserve(item: ClassSession) {
    if (saving.current) return;
    saving.current = true;
    setPending(item.id);
    setNotice({ text: '', error: false });
    try {
      const path = '/me/classes/' + item.id + '/book';
      let status: BookingState | null = null;
      if (item.myBooking) await request(path, undefined, 'DELETE');
      else status = (await request<{ status: BookingState }>(path, {})).status;
      const message =
        status === 'BOOKED'
          ? 'Place confirmed'
          : status === 'WAITLISTED'
            ? 'Added to waitlist'
            : item.myBooking === 'WAITLISTED'
              ? 'Left waitlist'
              : 'Booking cancelled';
      setNotice({ text: message + ' · ' + item.name, error: false });
      schedule.update((rows) => rows.map((row) => (row.id === item.id ? { ...row, myBooking: status } : row)));
      schedule.reload();
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : 'Unable to update booking.', error: true });
    } finally {
      saving.current = false;
      setPending('');
    }
  }

  if (schedule.error) return <ResourceError error={schedule.error} retry={schedule.reload} />;
  if (!schedule.data) return <ActivityIndicator />;
  return (
    <>
      <View style={[styles.membership, { minHeight: 154 }]}>
        <TrainingPhoto group />
        <Text style={styles.passLabel}>GROUP TRAINING</Text>
        <Text style={styles.cardName}>{confirmed} confirmed</Text>
        <Text style={styles.cardPlan}>
          {classes.filter((item) => !item.cancelledAt).length} classes on the schedule
        </Text>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {categories.map((label) => (
          <Pressable
            key={label}
            accessibilityRole="tab"
            accessibilityState={{ selected: filter === label }}
            onPress={() => setFilter(label)}
            style={[
              styles.tab,
              { justifyContent: 'center', backgroundColor: 'white' },
              filter === label && styles.activeTab,
            ]}
          >
            <Text style={filter === label ? styles.activeTabText : styles.tabText}>{label}</Text>
          </Pressable>
        ))}
      </View>
      {!!notice.text && (
        <Text accessibilityLiveRegion="polite" style={notice.error ? styles.error : styles.subtitle}>
          {notice.text}
        </Text>
      )}
      <Animated.View
        style={{
          gap: 14,
          opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [0.7, 1] }),
          transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [9, 0] }) }],
        }}
      >
        {!visible.length && (
          <View style={styles.panel}>
            <Text style={styles.title}>
              {filter === 'My bookings'
                ? 'No bookings yet'
                : filter === 'Beginner'
                  ? 'No beginner sessions scheduled'
                  : 'No upcoming classes'}
            </Text>
            {filter !== 'All classes' && <Action title="Browse all classes" onPress={() => setFilter('All classes')} />}
          </View>
        )}
        {visible.map((item) => {
          const start = new Date(item.startsAt);
          const minutes = Math.round((Date.parse(item.endsAt) - start.getTime()) / 60000);
          const places = Math.max(0, item.capacity - item.bookedCount);
          const started = start.getTime() <= Date.now();
          const state = item.cancelledAt
            ? 'Cancelled'
            : item.myBooking === 'BOOKED'
              ? 'Confirmed'
              : item.myBooking === 'WAITLISTED'
                ? 'On waitlist'
                : started
                  ? 'In progress'
                  : places === 0
                    ? 'Waitlist only'
                    : places + ' ' + (places === 1 ? 'place' : 'places') + ' left';
          const action =
            item.myBooking === 'WAITLISTED'
              ? 'Leave waitlist'
              : item.myBooking
                ? 'Cancel reservation'
                : places
                  ? 'Reserve a place'
                  : 'Join waitlist';
          return (
            <View key={item.id} style={styles.panel}>
              <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
                <View
                  style={{
                    backgroundColor: '#e1f4bd',
                    padding: 10,
                    borderRadius: 14,
                    alignItems: 'center',
                    minWidth: 62,
                  }}
                >
                  <Text style={styles.tabText}>
                    {start.toLocaleDateString('en-IN', { month: 'short' }).toUpperCase()}
                  </Text>
                  <Text style={styles.statValue}>{start.getDate()}</Text>
                </View>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={styles.title}>{item.name}</Text>
                  <Text style={styles.subtitle}>
                    {start.toLocaleString('en-IN', { weekday: 'short', hour: 'numeric', minute: '2-digit' })} ·{' '}
                    {minutes} min
                  </Text>
                </View>
              </View>
              <Text style={styles.subtitle}>
                <Feather name="map-pin" size={15} /> {item.branchName}
              </Text>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                <Text style={item.cancelledAt ? styles.error : styles.tabText}>{state}</Text>
                {!item.cancelledAt && (
                  <Text style={styles.subtitle}>
                    {item.bookedCount} / {item.capacity} booked
                  </Text>
                )}
              </View>
              {!item.cancelledAt && (
                <View style={{ height: 6, borderRadius: 4, backgroundColor: '#e6ece4', overflow: 'hidden' }}>
                  <View
                    style={{
                      height: 6,
                      backgroundColor: places ? '#548135' : '#b77a28',
                      width: `${Math.min(100, (item.bookedCount / item.capacity) * 100)}%`,
                    }}
                  />
                </View>
              )}
              {!item.cancelledAt && !started && (
                <Action
                  title={pending === item.id ? 'Updating…' : action}
                  disabled={!!pending}
                  onPress={() => void reserve(item)}
                />
              )}
            </View>
          );
        })}
      </Animated.View>
      <Action title="Refresh classes" disabled={!!pending} onPress={schedule.reload} />
    </>
  );
}
