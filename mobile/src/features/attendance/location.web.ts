import type { Position } from './location';

export function currentPosition(): Promise<Position> {
  if (!globalThis.isSecureContext || !navigator.geolocation) {
    return Promise.reject(new Error('Open the member portal on HTTPS or localhost to use location.'));
  }
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords, timestamp }) =>
        resolve({
          latitude: coords.latitude,
          longitude: coords.longitude,
          accuracyM: coords.accuracy,
          measuredAt: Math.round(timestamp),
        }),
      (error) =>
        reject(
          new Error(
            error.code === 1
              ? 'Allow location for this site in browser settings and try again.'
              : 'Could not get a precise location. Move near the entrance and try again.',
          ),
        ),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  });
}
