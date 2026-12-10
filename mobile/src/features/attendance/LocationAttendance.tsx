import { CameraView, useCameraPermissions } from 'expo-camera';
import { useEffect, useRef, useState } from 'react';
import { Image, Platform, Text, View } from 'react-native';
import type { LocationAttendanceStatus, LocationVisit } from '../../../../backend/shared/src/types';
import { request } from '../../api';
import { Action, Panel, ResourceError } from '../../components/MemberUi';
import { styles } from '../../design/theme';
import { useResource } from '../../lib/useResource';
import { currentPosition, type Position } from './location';

const path = '/me/attendance/location';

export function LocationAttendance({
  onChange,
  onProgress,
}: {
  onChange: () => void;
  onProgress: (active: boolean) => void;
}) {
  const status = useResource<LocationAttendanceStatus>(path);
  const [permission, requestCamera] = useCameraPermissions();
  const camera = useRef<CameraView>(null);
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [taking, setTaking] = useState(false);
  const [ready, setReady] = useState(false);
  const [size, setSize] = useState<string>();
  const [position, setPosition] = useState<Position>();
  const [phase, setPhase] = useState('');
  const [photo, setPhoto] = useState('');
  const [selected, setSelected] = useState('');
  const [feedback, setFeedback] = useState<{ text: string; error: boolean }>();
  useEffect(() => {
    onProgress(busy || taking || !!photo);
  }, [busy, taking, photo, onProgress]);
  const visit = status.data?.visit;
  const selection = status.data?.branches.find((item) => item.id === selected) ?? status.data?.branches[0];

  async function run(operation: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setFeedback(undefined);
    try {
      await operation();
    } catch (err) {
      setFeedback({ text: err instanceof Error ? err.message : 'Attendance could not be recorded.', error: true });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function openCamera() {
    void run(async () => {
      if (!permission?.granted && !(await requestCamera()).granted) {
        throw new Error('Allow camera access in your device or browser settings to take a selfie.');
      }
      setPhoto('');
      setReady(false);
      setSize(undefined);
      setTaking(true);
    });
  }

  function capture() {
    void run(async () => {
      const take = () =>
        camera.current?.takePictureAsync({
          base64: true,
          exif: false,
          quality: 0.35,
          imageType: 'jpg',
          scale: 0.65,
        });
      // Expo web can report camera readiness before the browser has a complete frame.
      let result;
      for (let attempt = 0; ; attempt++) {
        try {
          result = await take();
          break;
        } catch (err) {
          if (
            Platform.OS !== 'web' ||
            !(err instanceof Error) ||
            !('code' in err) ||
            err.code !== 'ERR_CAMERA_NOT_READY'
          )
            throw err;
          if (attempt >= 10) throw new Error('Wait for the camera preview to start, then tap Take selfie again.');
          await new Promise((resolve) => setTimeout(resolve, 200));
          if (!camera.current) return;
        }
      }
      const jpeg = result?.base64?.replace(/^data:image\/jpe?g;base64,/, '');
      if (!jpeg || jpeg.length > 680000) throw new Error('Could not capture a usable photo. Try again.');
      setPhoto(jpeg);
      setTaking(false);
    });
  }

  function submit() {
    if (!photo || (!visit && !selection)) return;
    void run(async () => {
      setPhase('Verifying location…');
      const fix = await currentPosition();
      setPosition(fix);
      setPhase('Saving attendance…');
      const result = await request<{ visit: LocationVisit | null; message: string }>(
        path + (visit ? '/check-out' : '/check-in'),
        { ...fix, selfie: photo, ...(visit ? { attendanceId: visit.id } : { branchId: selection!.id }) },
      );
      setPhoto('');
      setPosition(undefined);
      setFeedback({ text: result.message, error: !result.visit });
      status.update((data) => ({ ...data, visit: result.visit?.checkedOutAt ? null : result.visit }));
      onChange();
    });
  }

  if (status.error)
    return (
      <Panel title="Location attendance">
        <ResourceError error={status.error} retry={status.reload} />
      </Panel>
    );
  if (!status.data)
    return (
      <Panel title="Location attendance">
        <Text>Loading attendance options…</Text>
      </Panel>
    );
  if (!visit && !status.data.branches.length)
    return (
      <Panel title="Location attendance">
        <Text>Your gym has not enabled location punches for a branch yet. Ask the front desk about QR check-in.</Text>
        <Action title="Refresh branches" onPress={status.reload} />
        {feedback && <Text>{feedback.text}</Text>}
      </Panel>
    );
  return (
    <Panel title={visit ? 'Check out of your visit' : 'Location check-in'}>
      {visit ? (
        <Text style={styles.subtitle}>
          {visit.branchName} · Checked in at{' '}
          {new Date(visit.checkedInAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
        </Text>
      ) : status.data.branches.length === 1 ? (
        <Text style={styles.subtitle}>{selection?.name}</Text>
      ) : (
        <>
          <Text>Select a gym branch</Text>
          {status.data.branches.map((branch) => (
            <Action
              key={branch.id}
              title={selection?.id === branch.id ? branch.name + ' · Selected' : branch.name}
              disabled={busy || taking || Boolean(photo)}
              onPress={() => {
                setSelected(branch.id);
                setPosition(undefined);
                setFeedback(undefined);
              }}
            />
          ))}
        </>
      )}
      <Text style={styles.subtitle}>
        Share your location at the gym, then take a selfie. GymOS checks your location again when you confirm.
        Authorized gym staff can review your photo for 30 days.
      </Text>
      {position && (
        <Text accessibilityLiveRegion="polite">
          Location received · accuracy about {Math.ceil(position.accuracyM)} m
        </Text>
      )}
      {!photo && !taking && (
        <Action
          title={busy && !position ? 'Getting location…' : position ? 'Refresh my location' : 'Use my current location'}
          disabled={busy}
          onPress={() =>
            void run(async () => {
              setPosition(await currentPosition());
            })
          }
        />
      )}
      {taking && (
        <>
          <View style={{ height: 280, overflow: 'hidden', borderRadius: 12 }}>
            <CameraView
              ref={camera}
              style={{ flex: 1 }}
              facing="front"
              mode="picture"
              pictureSize={size}
              onCameraReady={async () => {
                try {
                  if (Platform.OS !== 'web') {
                    const sizes = await camera.current?.getAvailablePictureSizesAsync();
                    const chosen = sizes?.find((value) => {
                      const [w = 0, h = 0] = value.split('x').map(Number);
                      return Math.max(w, h) >= 640 && Math.max(w, h) <= 1280 && Math.min(w, h) >= 360;
                    });
                    if (chosen) setSize(chosen);
                  }
                } catch {
                  // Devices that do not expose supported sizes keep the platform default.
                } finally {
                  setReady(true);
                }
              }}
              onMountError={() => {
                setTaking(false);
                setFeedback({ error: true, text: 'Could not open the front camera.' });
              }}
            />
          </View>
          <Action title={busy ? 'Capturing selfie…' : 'Take selfie'} disabled={busy || !ready} onPress={capture} />
          <Action title="Cancel camera" disabled={busy} onPress={() => setTaking(false)} />
        </>
      )}
      {photo ? (
        <>
          <Image
            accessibilityLabel="Attendance selfie preview"
            source={{ uri: 'data:image/jpeg;base64,' + photo }}
            style={{ width: '100%', height: 200, borderRadius: 12 }}
            resizeMode="contain"
          />
          <Action
            title={busy ? phase || 'Please wait…' : visit ? 'Confirm check-out' : 'Confirm check-in'}
            disabled={busy}
            onPress={submit}
          />
          <Action title="Retake selfie" disabled={busy} onPress={openCamera} />
          <Action title="Discard selfie" disabled={busy} onPress={() => setPhoto('')} />
        </>
      ) : (
        !taking && position && <Action title="Open selfie camera" disabled={busy} onPress={openCamera} />
      )}
      {feedback && (
        <Text accessibilityLiveRegion="polite" style={feedback.error ? styles.error : styles.subtitle}>
          {feedback.text}
        </Text>
      )}
    </Panel>
  );
}
