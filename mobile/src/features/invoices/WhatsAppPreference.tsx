import { useState } from 'react';
import { ActivityIndicator, Text } from 'react-native';
import { request } from '../../api';
import { Action, Panel, ResourceError } from '../../components/MemberUi';
import { styles } from '../../design/theme';
import { useResource } from '../../lib/useResource';

interface Preference {
  enabled: boolean;
  configured: boolean;
}

export function WhatsAppPreference() {
  const path = '/me/invoice-whatsapp';
  const preference = useResource<Preference>(path);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<Preference>();
  const [error, setError] = useState('');
  const current = saved ?? preference.data;
  async function update(enabled: boolean) {
    setSaving(true);
    setError('');
    try {
      setSaved(await request<Preference>(path, { enabled }, 'PUT'));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to update WhatsApp preference.');
    } finally {
      setSaving(false);
    }
  }
  return (
    <Panel title="WhatsApp invoices">
      {preference.error && !saved ? (
        <ResourceError error={preference.error} retry={preference.reload} />
      ) : !current ? (
        <ActivityIndicator />
      ) : (
        <>
          <Text>
            {current.enabled
              ? 'Invoice notifications are enabled for your current mobile number.'
              : 'Opt in to receive invoice details on WhatsApp at your current mobile number.'}
          </Text>
          {!current.configured && <Text>Your gym’s WhatsApp sender is still being set up.</Text>}
          {error ? (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          ) : null}
          <Action
            title={current.enabled ? 'Turn off WhatsApp invoices' : 'Opt in to WhatsApp invoices'}
            disabled={saving}
            onPress={() => void update(!current.enabled)}
          />
        </>
      )}
    </Panel>
  );
}
