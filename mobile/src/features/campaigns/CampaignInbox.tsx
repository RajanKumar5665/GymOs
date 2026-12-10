import { useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { request } from '../../api';
import { Action, Panel, ResourceError } from '../../components/MemberUi';
import { styles } from '../../design/theme';
import { useResource } from '../../lib/useResource';

export function CampaignInbox() {
  const inbox = useResource<{
    optedIn: boolean;
    messages: { id: string; title: string; body: string; sentAt: string }[];
  }>('/me/campaigns');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  if (inbox.error) return <ResourceError error={inbox.error} retry={inbox.reload} />;
  if (!inbox.data) return <ActivityIndicator />;
  const current = inbox.data;
  async function update() {
    setSaving(true);
    setError('');
    try {
      await request('/me/campaigns/preference', { optedIn: !current.optedIn }, 'PUT');
      inbox.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update your preference.');
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <Panel title="Gym news preferences">
        <Text>
          {current.optedIn ? 'You are receiving gym news in this app.' : 'Subscribe to receive gym news in this app.'}
        </Text>
        {error ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        ) : null}
        <Action title={current.optedIn ? 'Unsubscribe' : 'Subscribe'} onPress={() => void update()} disabled={saving} />
      </Panel>
      <Panel title="Inbox">
        {current.messages.length ? (
          current.messages.map((message) => (
            <View key={message.id} style={styles.invoice}>
              <Text style={styles.title}>{message.title}</Text>
              <Text style={styles.subtitle}>{new Date(message.sentAt).toLocaleDateString('en-IN')}</Text>
              <Text>{message.body}</Text>
            </View>
          ))
        ) : (
          <Text>No gym news yet.</Text>
        )}
      </Panel>
    </>
  );
}
