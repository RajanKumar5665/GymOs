import { useEffect, useRef } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform } from 'react-native';
import { styles } from './theme';

export function useEntrance(trigger: string) {
  const progress = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    let active = true;
    const show = () => {
      progress.stopAnimation();
      progress.setValue(1);
    };
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (reduced) => {
      if (reduced) {
        active = false;
        show();
      }
    });
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((reduced) => {
        if (!active || reduced) return;
        progress.setValue(0);
        Animated.timing(progress, {
          toValue: 1,
          duration: 230,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: Platform.OS !== 'web',
        }).start();
      })
      .catch(() => {});
    return () => {
      active = false;
      subscription?.remove();
      show();
    };
  }, [trigger, progress]);
  return progress;
}

export function ScreenHeading({ title }: { title: string }) {
  const progress = useEntrance(title);
  return (
    <Animated.Text
      accessibilityRole="header"
      style={[
        styles.screenTitle,
        {
          opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [0.65, 1] }),
          transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [6, 0] }) }],
        },
      ]}
    >
      {title}
    </Animated.Text>
  );
}
