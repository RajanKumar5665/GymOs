import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { api, errorMessage, session } from '../../../lib/api';
import { Button, ErrorBox, Field, Loading, PasswordInput } from '../../../components/ui';
import { AuthCard } from '../AuthCard';

interface Preview {
  gymName: string;
  mobile: string | null;
  fullName: string;
  role: string;
  hasAccount: boolean;
}

/** Invitation link: choose a password, then sign in with the invited mobile number. */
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
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [accept, setAccept] = useState(false);
  const save = useMutation({
    mutationFn: async () => {
      if (!preview.data?.hasAccount && password !== confirm) throw new Error('Passwords do not match');
      const result = await api.post<{ mobile: string | null }>('/admin/auth/set-password', {
        token,
        password,
        acceptTerms: accept,
      });
      // Someone else may still be signed in to this gym on a shared computer.
      await api.post('/admin/auth/sign-out').catch(() => undefined);
      session.set(null);
      return result;
    },
    onSuccess: ({ mobile }) =>
      navigate(inAdmin ? '/' : '/admin', { replace: true, state: { mobile, passwordSet: true } }),
  });

  if (!token) return <AuthCard title="Link incomplete" subtitle="Copy the whole invitation link and open it again." />;
  if (preview.isLoading) return <Loading />;
  if (preview.error || !preview.data)
    return <AuthCard title="Invitation unavailable" subtitle={errorMessage(preview.error)} />;
  const p = preview.data;

  return (
    <AuthCard
      title={p.hasAccount ? `Join ${p.gymName}` : 'Create your password'}
      subtitle={
        <>
          {p.fullName}, {p.role} at {p.gymName}.
          {p.mobile && (
            <>
              {' '}
              You will sign in with mobile number <b className="whitespace-nowrap text-foreground">{p.mobile}</b>.
            </>
          )}
        </>
      }
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field
          label={p.hasAccount ? 'Your existing GymOS password' : 'New password'}
          hint={p.hasAccount ? 'This mobile number or email already has a GymOS account.' : 'At least 10 characters'}
        >
          <PasswordInput
            autoFocus
            autoComplete={p.hasAccount ? 'current-password' : 'new-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={p.hasAccount ? 1 : 10}
            maxLength={200}
          />
        </Field>
        {!p.hasAccount && (
          <Field
            label="Confirm password"
            error={
              confirm && confirm.length >= password.length && confirm !== password
                ? 'Passwords do not match'
                : undefined
            }
          >
            <PasswordInput
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              required
            />
          </Field>
        )}
        <label className="flex items-start gap-2 text-sm text-muted-foreground">
          <input
            type="checkbox"
            required
            className="mt-0.5"
            checked={accept}
            onChange={(e) => setAccept(e.target.checked)}
          />
          I accept the GymOS Terms of Service and Privacy Policy (DPDP Act 2023).
        </label>
        {save.error && <ErrorBox error={errorMessage(save.error)} />}
        <Button type="submit" size="lg" loading={save.isPending} className="w-full">
          {p.hasAccount ? 'Join and go to sign in' : 'Save password'}
        </Button>
      </form>
    </AuthCard>
  );
}
