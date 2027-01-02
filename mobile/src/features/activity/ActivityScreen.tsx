import { ActivityIndicator, Text, View } from 'react-native';
import type { MemberChallenge } from '../../../../backend/shared/src/engagement';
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
      <Challenges />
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

function Challenges() {
  const challenges = useResource<MemberChallenge[]>('/me/challenges');
  if (challenges.error) return <ResourceError error={challenges.error} retry={challenges.reload} />;
  return (
    <>
      {challenges.data?.map((item) => (
        <Panel key={item.id} title={item.name}>
          <Text style={styles.subtitle}>
            {item.myVisits} of {item.targetVisits} visits · ends {item.endsOn}
            {item.myRank ? ' · your rank ' + item.myRank : ''}
          </Text>
          <View style={{ height: 6, borderRadius: 4, backgroundColor: '#e6ece4', overflow: 'hidden' }}>
            <View
              style={{
                height: 6,
                backgroundColor: '#548135',
                width: `${Math.min(100, (item.myVisits / item.targetVisits) * 100)}%`,
              }}
            />
          </View>
          {item.leaders.map((row, index) => (
            <Text key={index} style={row.me ? styles.tabText : undefined}>
              {row.rank}. {row.me ? 'You' : row.name} · {row.visits} visits
            </Text>
          ))}
        </Panel>
      ))}
    </>
  );
}
