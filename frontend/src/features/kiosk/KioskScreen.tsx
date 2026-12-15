/**
 * Entrance kiosk (tablet / TV). Paired once with a code from Attendance → Kiosk screens.
 * Shows a QR that rotates every 30 s; members scan it with the GymOS app.
 * The device token is stored in localStorage (it only grants "show QR" + "scan member QR").
 */
import { QRCodeSVG } from 'qrcode.react';
import { useEffect, useState } from 'react';
import { ApiError } from '../../lib/api';
import { Button, Card, ErrorBox, Input } from '../../components/ui';

import { gymPath, gymApiBase } from '../../lib/gym-path';
const KEY = 'gymos.kioskToken' + gymPath;

interface QrData {
  payload: string;
  expiresAt: string;
  refreshInSeconds: number;
  gymName: string;
  branchName: string;
}

async function kioskFetch<T>(path: string, init: RequestInit = {}, token?: string | null): Promise<T> {
  const res = await fetch(`${gymApiBase}/kiosk${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Kiosk ${token}` } : {}) },
  });
  const body = await res.json();
  if (!res.ok) throw new ApiError(res.status, body.error?.code, body.error?.message ?? 'Error');
  return body.data as T;
}

export default function KioskScreen() {
  const [token, setToken] = useState<string | null>(() => {
    try {
      return localStorage.getItem(KEY);
    } catch {
      return null;
    }
  });
  if (!token) return <Pair onPaired={setToken} />;
  return (
    <Display
      token={token}
      onUnpaired={() => {
        localStorage.removeItem(KEY);
        setToken(null);
      }}
    />
  );
}

function Pair({ onPaired }: { onPaired: (t: string) => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-900 p-4">
      <Card className="w-full max-w-sm">
        <h1 className="text-lg font-semibold">Pair this kiosk</h1>
        <p className="mb-4 text-sm text-slate-500">Enter the 8-character code from Attendance → Kiosk screens.</p>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            try {
              const r = await kioskFetch<{ kioskToken: string }>('/pair', {
                method: 'POST',
                body: JSON.stringify({ code }),
              });
              localStorage.setItem(KEY, r.kioskToken);
              onPaired(r.kioskToken);
            } catch (err) {
              setError(err instanceof Error ? err.message : 'Pairing failed');
            } finally {
              setBusy(false);
            }
          }}
        >
          <Input
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            maxLength={8}
            className="text-center font-mono text-2xl tracking-[0.3em]"
            autoFocus
          />
          {error && <ErrorBox error={error} />}
          <Button type="submit" className="w-full" loading={busy} disabled={code.length !== 8}>
            Pair
          </Button>
        </form>
      </Card>
    </main>
  );
}

function Display({ token, onUnpaired }: { token: string; onUnpaired: () => void }) {
  const [qr, setQr] = useState<QrData | null>(null);
  const [offline, setOffline] = useState(false);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const d = await kioskFetch<QrData>('/qr', {}, token);
        setQr(d);
        setOffline(false);
        timer = setTimeout(load, Math.max(2, d.refreshInSeconds) * 1000);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return onUnpaired();
        setOffline(true);
        timer = setTimeout(load, 5000);
      }
    };
    void load();
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearTimeout(timer);
      clearInterval(tick);
    };
  }, [token, onUnpaired]);

  const secondsLeft = qr ? Math.max(0, Math.round((Date.parse(qr.expiresAt) - now) / 1000)) : 0;

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-br from-slate-900 to-slate-800 p-6 text-white">
      <h1 className="text-4xl font-bold">{qr?.gymName ?? 'GymOS'}</h1>
      <p className="mt-1 text-lg text-slate-300">{qr?.branchName}</p>
      <div className="mt-8 rounded-3xl bg-white p-6 shadow-2xl">
        {qr ? <QRCodeSVG value={qr.payload} size={340} level="M" /> : <div className="h-[340px] w-[340px]" />}
      </div>
      <p className="mt-6 text-2xl font-medium">Open the GymOS app → Check in → scan</p>
      <p className="mt-2 text-slate-400">{offline ? '⚠️ Offline – reconnecting…' : `New code in ${secondsLeft}s`}</p>
      <p className="mt-8 text-sm text-slate-500">
        {new Date(now).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}
      </p>
    </main>
  );
}
