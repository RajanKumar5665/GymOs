import { gymPath } from '../../../lib/gym-path';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  Button,
  Card,
  ErrorBox,
  Field,
  Input,
  Loading,
  MobileInput,
  PasswordInput,
  PageHeader,
} from '../../../components/ui';
import { AuthCard } from '../AuthCard';
import { api, errorMessage } from '../../../lib/api';
import { formatDateTime } from '../../../lib/format';

export function ForgotPassword() {
  const [mobile, setMobile] = useState('');
  const send = useMutation({ mutationFn: () => api.post('/admin/auth/forgot-password', { email: mobile }) });
  return (
    <AuthCard title="Reset your password">
      {send.isSuccess ? (
        <p>Check WhatsApp on your verified number for a reset link if you have access to this gym.</p>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            send.mutate();
          }}
        >
          <Field label="Mobile number">
            <MobileInput autoComplete="username" value={mobile} onChange={setMobile} required />
          </Field>
          {send.error && <ErrorBox error={errorMessage(send.error)} />}
          <Button type="submit" loading={send.isPending}>
            Request link
          </Button>
        </form>
      )}
      <a href={gymPath + '/admin'} className="mt-4 block text-sm text-brand-700 underline">
        Back to sign-in
      </a>
    </AuthCard>
  );
}

export function ResetStaffPassword({ token }: { token: string }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const reset = useMutation({
    mutationFn: async () => {
      if (password !== confirm) throw new Error('Passwords do not match');
      return api.post('/admin/auth/reset-password', { token, password });
    },
    onSuccess: () => window.location.replace(gymPath + '/admin'),
  });
  return (
    <AuthCard title="Choose a new password">
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          reset.mutate();
        }}
      >
        <Field label="New password" hint="At least 10 characters">
          <PasswordInput
            autoComplete="new-password"
            required
            minLength={10}
            maxLength={200}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </Field>
        <Field label="Confirm password">
          <PasswordInput
            autoComplete="new-password"
            required
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
          />
        </Field>
        {reset.error && <ErrorBox error={errorMessage(reset.error)} />}
        <Button type="submit" loading={reset.isPending}>
          Save password
        </Button>
      </form>
    </AuthCard>
  );
}

export function StaffAccount() {
  const key = ['staff-sessions'];
  const cache = useQueryClient();
  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const sessions = useQuery({
    queryKey: key,
    queryFn: () => api.get<{ id: string; userAgent: string | null; createdAt: string }[]>('/admin/auth/sessions'),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api.del(`/admin/auth/sessions/${id}`),
    onSuccess: () => cache.invalidateQueries({ queryKey: key }),
  });
  const change = useMutation({
    mutationFn: () => api.post('/admin/auth/change-password', { currentPassword, password }),
    onSuccess: () => window.location.replace(gymPath + '/admin'),
  });
  const error = sessions.error ?? revoke.error ?? change.error;
  return (
    <>
      <PageHeader title="My account" />
      {error && <ErrorBox error={errorMessage(error)} />}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Change password">
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              change.mutate();
            }}
          >
            <Field label="Current password">
              <Input
                type="password"
                autoComplete="current-password"
                required
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
              />
            </Field>
            <Field label="New password">
              <Input
                type="password"
                autoComplete="new-password"
                required
                minLength={10}
                maxLength={200}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </Field>
            <Button type="submit" loading={change.isPending}>
              Save and sign in again
            </Button>
          </form>
        </Card>
        <Card title="Active sessions">
          {sessions.isLoading ? (
            <Loading />
          ) : (
            <ul className="divide-y divide-slate-200">
              {sessions.data?.map((item) => (
                <li key={item.id} className="flex items-start justify-between gap-2 py-2 text-sm">
                  <div>
                    <p>{formatDateTime(item.createdAt)}</p>
                    <p className="break-all text-xs text-slate-500">{item.userAgent ?? 'Browser session'}</p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={revoke.isPending}
                    onClick={() => revoke.mutate(item.id)}
                  >
                    Sign out
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
