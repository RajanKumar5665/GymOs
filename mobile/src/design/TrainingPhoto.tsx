import { useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';

export function TrainingPhoto({ group = false }: { group?: boolean } = {}) {
  const [frame, setFrame] = useState({ width: 0, height: 0 });
  const width = Math.max(frame.width, frame.height * 3);
  return (
    <View
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
      accessible={false}
      onLayout={({ nativeEvent: { layout } }) => setFrame({ width: layout.width, height: layout.height })}
    >
      <Image
        accessible={false}
        source={group ? require('./classes.jpg') : require('./training.jpg')}
        resizeMode="cover"
        style={{ position: 'absolute', left: (frame.width - width) * 0.74, width, height: '100%' }}
      />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.38)' }]} />
    </View>
  );
}
