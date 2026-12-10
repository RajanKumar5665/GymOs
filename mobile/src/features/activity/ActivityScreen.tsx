import { ActivityIndicator, Text, View } from 'react-native';
import { Panel, ResourceError } from '../../components/MemberUi';
import { styles } from '../../design/theme';
import { useResource } from '../../lib/useResource';

export function ActivityScreen() {
  const activity = useResource<{ streakDays: number; checkInsThisMonth: number; badges: string[] }>('/me/activity');
  if (activity.error) return <ResourceError error={activity.error} retry={activity.reload} />;
  if (!activity.data) return <ActivityIndicator />;
  return (
    <>
      <View style={styles.stats}>
        <View style={styles.stat}>
          <Text style={styles.statValue}>{activity.data.streakDays}</Text>
          <Text>Day streak</Text>
        </View>
        <View style={styles.stat}>
          <Text style={styles.statValue}>{activity.data.checkInsThisMonth}</Text>
          <Text>Visits this month</Text>
        </View>
      </View>
      <Panel title="Achievements">
        {activity.data.badges.length ? (
          activity.data.badges.map((badge) => <Text key={badge}>{badge}</Text>)
        ) : (
          <Text>Your achievements will appear here as you check in.</Text>
        )}
      </Panel>
    </>
  );
}
