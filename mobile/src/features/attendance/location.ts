import * as Location from 'expo-location';

export interface Position {
  latitude: number;
  longitude: number;
  accuracyM: number;
  measuredAt: number;
}

export async function currentPosition(): Promise<Position> {
  const permission = await Location.requestForegroundPermissionsAsync();
  if (!permission.granted) throw new Error('Allow precise location in your phone settings to record attendance.');
  if (!(await Location.hasServicesEnabledAsync())) throw new Error('Turn on location services and try again.');
  const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
  if (position.mocked) throw new Error('Turn off simulated location to record attendance.');
  if (!position.coords.accuracy || position.coords.accuracy < 0) {
    throw new Error('Your location accuracy is unavailable. Try again near the entrance.');
  }
  return {
    latitude: position.coords.latitude,
    longitude: position.coords.longitude,
    accuracyM: position.coords.accuracy,
    measuredAt: Math.round(position.timestamp),
  };
}
