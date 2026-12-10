import { useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { request } from '../../api';
import { Action, Panel, ResourceError } from '../../components/MemberUi';
import { styles } from '../../design/theme';
import { useResource } from '../../lib/useResource';

interface ClassEntry {
  id: string;
  name: string;
  branchName: string;
  startsAt: string;
  capacity: number;
  bookedCount: number;
  cancelledAt: string | null;
  myBooking: 'BOOKED' | 'WAITLISTED' | null;
}

export function ClassSchedule() {
  const schedule = useResource<ClassEntry[]>('/me/classes');
  const [pending, setPending] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function reserve(item: ClassEntry) {
    setPending(item.id);
    setError('');
    setMessage('');
    try {
      const path = '/me/classes/' + item.id + '/book';
      if (item.myBooking) {
        await request(path, undefined, 'DELETE');
        setMessage('Reservation cancelled.');
      } else {
        const result = await request<{ status: 'BOOKED' | 'WAITLISTED' }>(path, {});
        setMessage(result.status === 'BOOKED' ? 'Your place is confirmed.' : 'You are on the waitlist.');
      }
      schedule.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update the reservation.');
    } finally {
      setPending('');
    }
  }

  return (
    <Panel title="Upcoming classes">
      {message ? <Text accessibilityRole="alert">{message}</Text> : null}
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      {schedule.error ? (
        <ResourceError error={schedule.error} retry={schedule.reload} />
      ) : !schedule.data ? (
        <ActivityIndicator />
      ) : schedule.data.length === 0 ? (
        <Text>No classes are scheduled.</Text>
      ) : (
        schedule.data.map((item) => (
          <View key={item.id} style={[styles.invoice, { gap: 8 }]}>
            <Text style={styles.title}>{item.name}</Text>
            <Text>
              {new Date(item.startsAt).toLocaleString('en-IN')} · {item.branchName}
            </Text>
            <Text>
              {item.cancelledAt
                ? 'Cancelled'
                : item.myBooking === 'BOOKED'
                  ? 'Confirmed'
                  : item.myBooking === 'WAITLISTED'
                    ? 'On waitlist'
                    : item.bookedCount < item.capacity
                      ? item.capacity - item.bookedCount + ' places available'
                      : 'Waitlist only'}
            </Text>
            {!item.cancelledAt && new Date(item.startsAt) > new Date() && (
              <Action
                title={
                  pending === item.id
                    ? 'Updating…'
                    : item.myBooking
                      ? 'Cancel reservation'
                      : item.bookedCount >= item.capacity
                        ? 'Join waitlist'
                        : 'Reserve a place'
                }
                disabled={Boolean(pending)}
                onPress={() => void reserve(item)}
              />
            )}
          </View>
        ))
      )}
      <Action title="Refresh classes" disabled={Boolean(pending)} onPress={schedule.reload} />
    </Panel>
  );
}
