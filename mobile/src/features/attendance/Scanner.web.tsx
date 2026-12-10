import { useEffect, useRef } from 'react';
import jsQR from 'jsqr';
import type { ScannerProps } from './Scanner';

export function Scanner({ onScan, onError }: ScannerProps) {
  const video = useRef<HTMLVideoElement>(null);
  const handlers = useRef({ onScan, onError });
  useEffect(() => {
    handlers.current = { onScan, onError };
  }, [onScan, onError]);

  useEffect(() => {
    if (!globalThis.navigator?.mediaDevices?.getUserMedia) {
      handlers.current.onError(
        'Camera scanning requires a supported browser on HTTPS or localhost. You can use your member QR at the front desk.',
      );
      return;
    }
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { willReadFrequently: true });

    function frame() {
      const player = video.current;
      if (cancelled || !context || !player) return;
      if (player.readyState >= 2 && player.videoWidth && player.videoHeight) {
        const scale = Math.min(1, 640 / Math.max(player.videoWidth, player.videoHeight));
        canvas.width = Math.round(player.videoWidth * scale);
        canvas.height = Math.round(player.videoHeight * scale);
        context.drawImage(player, 0, 0, canvas.width, canvas.height);
        const frame = context.getImageData(0, 0, canvas.width, canvas.height);
        const qr = jsQR(frame.data, frame.width, frame.height, { inversionAttempts: 'dontInvert' });
        if (qr?.data) {
          handlers.current.onScan(qr.data);
          return;
        }
      }
      timer = setTimeout(frame, 180);
    }

    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment' } });
        if (cancelled || !video.current) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        if (!context) throw new Error('Canvas unavailable');
        video.current.srcObject = stream;
        await video.current.play();
        frame();
      } catch {
        stream?.getTracks().forEach((track) => track.stop());
        if (!cancelled)
          handlers.current.onError(
            'Could not open the browser camera. Check camera permissions or use your member QR.',
          );
      }
    })();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  return (
    <video
      ref={video}
      autoPlay
      muted
      playsInline
      aria-label="Gym QR scanner preview"
      style={{ width: '100%', height: 280, objectFit: 'cover', background: '#122e23', borderRadius: 14 }}
    />
  );
}
