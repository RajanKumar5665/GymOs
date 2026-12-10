import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { request } from '../../api';
import { Action, Input, Panel, ResourceError } from '../../components/MemberUi';
import { styles } from '../../design/theme';
import { useResource } from '../../lib/useResource';

interface FeedbackReply {
  score: number;
  comment: string;
}

export function FeedbackScreen() {
  const reply = useResource<FeedbackReply | null>('/me/feedback');
  return (
    <Panel title="Gym feedback">
      {reply.error ? (
        <ResourceError error={reply.error} retry={reply.reload} />
      ) : reply.data === undefined ? (
        <ActivityIndicator />
      ) : (
        <FeedbackForm initial={reply.data} />
      )}
    </Panel>
  );
}

function FeedbackForm({ initial }: { initial: FeedbackReply | null }) {
  const [score, setScore] = useState<number | null>(initial?.score ?? null);
  const [comment, setComment] = useState(initial?.comment ?? '');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  async function submit() {
    setPending(true);
    setError('');
    setSaved(false);
    try {
      await request('/me/feedback', { score, comment }, 'PUT');
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send feedback.');
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <Text>How likely are you to recommend your gym? Choose from 0 to 10.</Text>
      <View style={styles.tabs}>
        {Array.from({ length: 11 }, (_, value) => (
          <Pressable
            key={value}
            accessibilityRole="button"
            accessibilityLabel={value + ' out of 10'}
            accessibilityState={{ selected: value === score }}
            disabled={pending}
            style={[styles.tab, value === score && styles.activeTab]}
            onPress={() => {
              setScore(value);
              setSaved(false);
            }}
          >
            <Text style={[styles.tabText, value === score && styles.activeTabText]}>{value}</Text>
          </Pressable>
        ))}
      </View>
      <Input
        label="Comment (optional)"
        value={comment}
        maxLength={1000}
        multiline
        editable={!pending}
        onChange={(value) => {
          setComment(value);
          setSaved(false);
        }}
      />
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      {saved ? <Text accessibilityRole="alert">Feedback saved.</Text> : null}
      <Action
        title={pending ? 'Saving…' : 'Save feedback'}
        disabled={pending || score === null}
        onPress={() => void submit()}
      />
    </>
  );
}
