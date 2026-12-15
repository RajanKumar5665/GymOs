import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { api, errorMessage, session } from '../../../lib/api';
import { Button, Card, ErrorBox, Field, Input, Loading } from '../../../components/ui';

interface Preview {
  gymName: string;
  email: string;
  fullName: string;
  role: string;
  hasAccount: boolean;
}

export function AcceptInvite({ fromHash = false, inAdmin = false }: { fromHash?: boolean; inAdmin?: boolean }) {
  const navigate = useNavigate();
  const route = useParams();
  const token = fromHash ? new URLSearchParams(window.location.hash.slice(1)).get('token') : route.token;
  const preview = useQuery({
    queryKey: ['invite', token],
    queryFn: () => api.get<Preview>(`/admin/auth/invitations/${encodeURIComponent(token ?? '')}`),
    enabled: Boolean(token),
    retry: false,
  });
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [accept, setAccept] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!token)
    return (
      <main className="p-6">
        Open the complete invitation sent by your gym, including the invitation code in the link.
      </main>
    );
  if (preview.isLoading) return <Loading />;
  if (preview.error) {
    return (
      <main className="flex min-h-screen items-center justify-center p-4">
        <Card className="max-w-sm text-center">
          <p className="text-3xl">⛔</p>
          <p className="mt-2 font-semibold">Invitation unavailable</p>
          <p className="mt-1 text-sm text-slate-500">{errorMessage(preview.error)}</p>
        </Card>
      </main>
    );
  }
  const p = preview.data!;
  const name = fullName || p.fullName;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!p.hasAccount && password !== confirm) return setError('Passwords do not match');
    setBusy(true);
    setError(null);
    try {
      const result = await api.post<{ accessToken: string }>('/admin/auth/set-password', {
        token,
        fullName: name,
        password,
        acceptTerms: accept,
      });
      session.set(result.accessToken);
      navigate(inAdmin ? '/' : '/admin', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-gradient-to-br from-brand-50 to-slate-100 p-4">
      <Card className="w-full max-w-md">
        <h1 className="text-lg font-semibold">
          {p.hasAccount ? `Join ${p.gymName} on GymOS` : 'Set up your GymOS account'}
        </h1>
        <p className="mb-4 text-sm text-slate-500">
          You were invited as <b>{p.role}</b> ({p.email}).
        </p>
        <p className="mb-4 text-sm text-slate-600">
          {p.hasAccount
            ? 'Enter your existing GymOS password to accept this invitation.'
            : 'Create and confirm a password below. You’ll be signed in and taken to the gym dashboard after setup.'}
        </p>
        <form onSubmit={submit} className="space-y-3">
          <Field label="Your name">
            <Input value={name} onChange={(e) => setFullName(e.target.value)} required minLength={2} />
          </Field>
          <Field
            label={p.hasAccount ? 'Your existing GymOS password' : 'Create a password'}
            hint={p.hasAccount ? undefined : 'At least 10 characters'}
          >
            <Input
              type="password"
              autoComplete={p.hasAccount ? 'current-password' : 'new-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={p.hasAccount ? 1 : 10}
            />
          </Field>
          {!p.hasAccount && (
            <Field label="Confirm password">
              <Input
                type="password"
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                required
              />
            </Field>
          )}
          <label className="flex items-start gap-2 text-sm text-slate-600">
            <input type="checkbox" className="mt-1" checked={accept} onChange={(e) => setAccept(e.target.checked)} />I
            accept the GymOS Terms of Service and Privacy Policy (DPDP Act 2023).
          </label>
          {error && <ErrorBox error={error} />}
          <Button type="submit" loading={busy} disabled={!accept} className="w-full">
            {p.hasAccount ? 'Accept and open dashboard' : 'Set password and open dashboard'}
          </Button>
        </form>
      </Card>
    </main>
  );
}
