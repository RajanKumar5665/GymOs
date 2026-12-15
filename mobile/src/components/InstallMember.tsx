import { useEffect, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';

export function InstallMember() {
  const [installed, setInstalled] = useState(false);
  const [help, setHelp] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const done = () => setInstalled(true);
    window.addEventListener('appinstalled', done);
    return () => window.removeEventListener('appinstalled', done);
  }, []);
  if (
    Platform.OS !== 'web' ||
    installed ||
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone
  )
    return null;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  async function install() {
    const browser = window as Window & { gymInstall?: { prompt(): Promise<void> } };
    if (!browser.gymInstall) return setHelp(!help);
    const event = browser.gymInstall;
    delete browser.gymInstall;
    try {
      await event.prompt();
    } catch {
      setHelp(true);
    }
  }
  return (
    <View style={{ gap: 8, marginVertical: 10 }}>
      <Pressable
        accessibilityRole="button"
        onPress={install}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          padding: 14,
          backgroundColor: '#10231d',
          borderRadius: 14,
        }}
      >
        <Feather name="download" color="#c5f36b" size={18} />
        <Text style={{ color: 'white', fontWeight: '700' }}>Add GymOS to Home Screen</Text>
      </Pressable>
      {help && (
        <Text style={{ color: '#305744', lineHeight: 21 }}>
          {ios
            ? 'Open this page in Safari. Tap Share, then Add to Home Screen and Add.'
            : 'In Chrome or Edge, open the browser menu and choose Install app or Add to Home screen.'}
        </Text>
      )}
    </View>
  );
}
