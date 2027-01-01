import Feather from '@expo/vector-icons/Feather';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { color, styles } from '../design/theme';

export function ResourceError({ error, retry }: { error: string; retry: () => void }) {
  return (
    <View style={{ gap: 10 }}>
      <NoticeBanner tone="error" message={error} />
      <Action title="Try again" variant="secondary" onPress={retry} />
    </View>
  );
}

export function NoticeBanner({ tone = 'error', message }: { tone?: 'error' | 'success'; message: string }) {
  const isSuccess = tone === 'success';
  return (
    <View
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={isSuccess ? styles.alertSuccess : styles.alertError}
    >
      <Feather
        name={isSuccess ? 'check-circle' : 'alert-circle'}
        size={17}
        color={isSuccess ? color.successInk : color.danger}
      />
      <Text style={[styles.error, isSuccess && { color: color.successInk }, { flex: 1 }]}>{message}</Text>
    </View>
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

export function Action({
  title,
  onPress,
  disabled,
  variant = 'primary',
}: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  variant?: 'primary' | 'secondary' | 'danger';
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled}
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [
        styles.button,
        variant === 'secondary' && styles.buttonSecondary,
        variant === 'danger' && styles.buttonDanger,
        pressed &&
          (variant === 'secondary'
            ? { backgroundColor: '#eef2ec' }
            : variant === 'danger'
              ? { backgroundColor: '#991b1b' }
              : { backgroundColor: color.brandPressed }),
        disabled && styles.disabled,
      ]}
    >
      <Text style={[styles.buttonText, variant === 'secondary' && styles.buttonSecondaryText]}>{title}</Text>
    </Pressable>
  );
}

export function Input({
  label: field,
  onChange,
  onFocus,
  onBlur,
  ...props
}: Omit<ComponentProps<typeof TextInput>, 'onChange' | 'onChangeText'> & {
  label: string;
  onChange: (value: string) => void;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <View>
      <Text style={styles.fieldLabel}>{field}</Text>
      <TextInput
        placeholderTextColor="#829687"
        {...props}
        onFocus={(e) => {
          setFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
        onChangeText={onChange}
        accessibilityLabel={field}
        style={[styles.input, focused && styles.inputFocused]}
      />
    </View>
  );
}
