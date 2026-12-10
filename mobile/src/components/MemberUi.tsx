import type { ComponentProps, ReactNode } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { styles } from '../design/theme';

export function ResourceError({ error, retry }: { error: string; retry: () => void }) {
  return (
    <>
      <Text style={styles.error}>{error}</Text>
      <Action title="Try again" onPress={retry} />
    </>
  );
}
export function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.panel}>
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      {children}
    </View>
  );
}
export function Action({ title, onPress, disabled }: { title: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled}
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [styles.button, pressed && { backgroundColor: '#104d35' }, disabled && styles.disabled]}
    >
      <Text style={styles.buttonText}>{title}</Text>
    </Pressable>
  );
}
export function Input({
  label: field,
  onChange,
  ...props
}: Omit<ComponentProps<typeof TextInput>, 'onChange' | 'onChangeText'> & {
  label: string;
  onChange: (value: string) => void;
}) {
  return (
    <View>
      <Text>{field}</Text>
      <TextInput {...props} onChangeText={onChange} accessibilityLabel={field} style={styles.input} />
    </View>
  );
}
