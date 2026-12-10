import { CameraView, useCameraPermissions } from 'expo-camera';
import { useEffect, useRef } from 'react';
import { Text } from 'react-native';
import { styles } from '../../design/theme';

export interface ScannerProps {
  onScan: (payload: string) => void;
  onError: (message: string) => void;
}

export function Scanner({ onScan, onError }: ScannerProps) {
  const [permission, requestPermission] = useCameraPermissions();
  const requested = useRef(false);
  useEffect(() => {
    if (!permission || permission.granted || requested.current) return;
    requested.current = true;
    const denied = () => onError('Enable camera access in device settings, or use your member QR at the front desk.');
    if (!permission.canAskAgain) {
      denied();
    } else {
      void requestPermission().then((result) => {
        if (!result.granted) denied();
      }, denied);
    }
  }, [permission, onError, requestPermission]);

  if (!permission?.granted) return <Text>Checking camera access…</Text>;
  return (
    <CameraView
      style={styles.camera}
      barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
      onBarcodeScanned={({ data }) => onScan(data)}
      onMountError={() => onError('Could not open the camera. Use your member QR at the front desk.')}
    />
  );
}
