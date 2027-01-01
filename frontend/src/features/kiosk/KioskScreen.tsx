/**
 * Entrance kiosk (tablet / TV). Paired once with a code from Attendance → Kiosk screens.
 * Shows a QR that rotates every 30 s; members scan it with the GymOS app.
 * The device token is stored in localStorage (it only grants "show QR" + "scan member QR").
 */
import { QRCodeSVG } from 'qrcode.react';
import { useEffect, useState } from 'react';
import { LuDumbbell, LuMonitorCheck, LuScanLine, LuWifiOff } from 'react-icons/lu';
import { ApiError } from '../../lib/api';
import { Button, Card, ErrorBox, Input } from '../../components/ui';
import { gymApiBase, gymPath } from '../../lib/gym-path';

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
    <main className="flex min-h-screen items-center justify-center bg-gradient-to-br from-[#0d1510] via-[#14221a] to-[#0f1712] p-4">
      <Card className="w-full max-w-md border-t-4 border-t-[#c5f36b] shadow-2xl">
        <div className="mb-4 flex items-center gap-3">
          <span className="grid size-11 place-items-center rounded-2xl bg-[#111914] text-[#c5f36b]">
            <LuMonitorCheck className="size-5" aria-hidden />
          </span>
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-brand-600">Entrance Display</p>
            <h1 className="text-xl font-extrabold text-slate-900">Pair this kiosk</h1>
          </div>
        </div>
        <p className="mb-4 text-sm text-slate-600">Enter the 8-character pairing code from Attendance → Kiosk screens.</p>
        <form
          className="space-y-4"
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
            placeholder="ABCD1234"
            className="text-center font-mono text-2xl font-semibold tracking-[0.35em]"
            autoFocus
          />
          {error && <ErrorBox error={error} />}
          <Button type="submit" size="lg" className="w-full" loading={busy} disabled={code.length !== 8}>
            Pair kiosk screen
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

  const totalSeconds = Math.max(1, qr?.refreshInSeconds ?? 30);
  const secondsLeft = qr ? Math.max(0, Math.round((Date.parse(qr.expiresAt) - now) / 1000)) : 0;
  const pct = Math.max(0, Math.min(100, (secondsLeft / totalSeconds) * 100));

  return (
    <main className="relative flex min-h-screen flex-col items-center justify-between overflow-hidden bg-gradient-to-br from-[#0b120e] via-[#132018] to-[#0d1410] p-6 text-white sm:p-10">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-1/3 left-1/2 size-[480px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#c5f36b]/10 blur-3xl"
      />

      <header className="relative flex w-full max-w-3xl items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="grid size-11 place-items-center rounded-2xl bg-white/10 text-[#c5f36b]">
            <LuDumbbell className="size-5" aria-hidden />
          </span>
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">{qr?.gymName ?? 'GymOS'}</h1>
            {qr?.branchName && <p className="text-sm font-medium text-slate-300">{qr.branchName}</p>}
          </div>
        </div>
        <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3.5 py-1.5 text-xs font-semibold">
          <span className={`size-2 rounded-full ${offline ? 'bg-amber-400' : 'animate-pulse bg-[#c5f36b]'}`} />
          {offline ? 'Reconnecting' : 'Live check-in'}
        </span>
      </header>

      <div className="relative my-6 flex flex-col items-center">
        <div className="rounded-[2rem] border border-white/15 bg-white p-6 shadow-[0_30px_80px_rgba(0,0,0,0.45)] sm:p-8">
          {qr ? (
            <QRCodeSVG value={qr.payload} size={320} level="M" />
          ) : (
            <div className="grid h-[320px] w-[320px] place-items-center text-sm font-medium text-slate-400">
              Generating QR…
            </div>
          )}
        </div>

        <div className="mt-7 w-full max-w-sm">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full bg-[#c5f36b] transition-all duration-1000 ease-linear"
              style={{ width: `${pct}%` }}
            />
          </div>
          <div className="mt-3 flex items-center justify-center gap-2 text-lg font-semibold text-white">
            <LuScanLine className="size-5 text-[#c5f36b]" aria-hidden />
            <span>Open GymOS App → Check in → Scan</span>
          </div>
          <p className="mt-1.5 text-center text-sm text-slate-300 tabular-nums">
            {offline ? (
              <span className="inline-flex items-center gap-1.5 text-amber-300">
                <LuWifiOff className="size-4" aria-hidden /> Offline – reconnecting…
              </span>
            ) : (
              `Refreshing code in ${secondsLeft}s`
            )}
          </p>
        </div>
      </div>

      <footer className="relative font-mono text-sm text-slate-400 tabular-nums">
        {new Date(now).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', second: '2-digit' })}
      </footer>
    </main>
  );
}
