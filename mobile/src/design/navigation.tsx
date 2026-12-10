import Feather from '@expo/vector-icons/Feather';
import type { ComponentProps } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { styles } from './theme';

export type Screen =
  | 'Home'
  | 'Check in'
  | 'Invoices'
  | 'Progress'
  | 'Classes'
  | 'Feedback'
  | 'Alerts'
  | 'Workouts'
  | 'Nutrition'
  | 'Training'
  | 'Activity'
  | 'Gym news'
  | 'More'
  | 'Account';
type Icon = ComponentProps<typeof Feather>['name'];
const ICONS: Record<Screen, Icon> = {
  Home: 'home',
  'Check in': 'maximize',
  Invoices: 'file-text',
  Progress: 'trending-up',
  Classes: 'calendar',
  Feedback: 'message-square',
  Alerts: 'bell',
  Workouts: 'activity',
  Nutrition: 'coffee',
  Training: 'target',
  Activity: 'award',
  'Gym news': 'inbox',
  More: 'grid',
  Account: 'user',
};
const PRIMARY: readonly Screen[] = ['Home', 'Check in', 'Classes', 'More', 'Account'];

export function primaryScreens(screens: Screen[]) {
  return PRIMARY.filter((item) => screens.includes(item));
}

export function featureScreens(screens: Screen[]) {
  return screens.filter((item) => !PRIMARY.includes(item));
}

export function TabBar({
  screens,
  screen,
  onSelect,
}: {
  screens: Screen[];
  screen: Screen;
  onSelect: (screen: Screen) => void;
}) {
  const extra = featureScreens(screens);
  return (
    <View style={styles.tabBar} accessibilityLabel="Member navigation">
      {primaryScreens(screens).map((item) => {
        const current = item === screen || (item === 'More' && extra.includes(screen));
        return (
          <Pressable
            key={item}
            accessibilityRole="tab"
            accessibilityState={{ selected: current }}
            onPress={() => onSelect(item)}
            style={styles.tabButton}
          >
            <View style={[styles.tabGlyph, current && styles.currentGlyph]}>
              <Feather name={ICONS[item]} size={19} color={current ? '#176749' : '#4a6052'} />
            </View>
            <Text style={[styles.tabCaption, current && styles.currentCaption]}>{item}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function FeatureMenu({ screens, onSelect }: { screens: Screen[]; onSelect: (screen: Screen) => void }) {
  return (
    <View style={styles.featureMenu}>
      {featureScreens(screens).map((item) => (
        <Pressable key={item} onPress={() => onSelect(item)} accessibilityRole="button" style={styles.featureRow}>
          <View style={styles.featureGlyph}>
            <Feather name={ICONS[item]} color="#176749" size={21} />
          </View>
          <Text style={styles.featureTitle}>{item}</Text>
          <Feather name="chevron-right" color="#4a6052" size={18} />
        </Pressable>
      ))}
    </View>
  );
}

export function DesktopNavigation({
  screens,
  screen,
  onSelect,
}: {
  screens: Screen[];
  screen: Screen;
  onSelect: (screen: Screen) => void;
}) {
  return (
    <ScrollView
      style={styles.desktopNav}
      contentContainerStyle={styles.desktopNavContent}
      accessibilityLabel="Member navigation"
    >
      {screens
        .filter((item) => item !== 'More')
        .map((item) => (
          <Pressable
            key={item}
            onPress={() => onSelect(item)}
            accessibilityRole="tab"
            accessibilityState={{ selected: item === screen }}
            style={[styles.desktopLink, item === screen && styles.desktopCurrent]}
          >
            <Feather name={ICONS[item]} color={item === screen ? '#176749' : '#4a6052'} size={18} />
            <Text style={[styles.featureTitle, item === screen && styles.currentCaption]}>{item}</Text>
          </Pressable>
        ))}
    </ScrollView>
  );
}
