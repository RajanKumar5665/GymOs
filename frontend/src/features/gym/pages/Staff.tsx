import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ROLE_LABELS, type Branch, type Permission, type StaffUser, type SystemRole } from '@gymos/shared';
import { api, errorMessage } from '../../../lib/api';
import { formatDateTime } from '../../../lib/format';
import {
  Badge,
  Button,
  Card,
  ErrorBox,
  Field,
  Input,
  Loading,
  Modal,
  PageHeader,
  Select,
  StatusBadge,
  Table,
  Td,
} from '../../../components/ui';
import { useGym } from '../GymApp';

interface StaffData {
  staff: StaffUser[];
  invitations: { id: string; email: string; fullName: string; roleKey: string; expiresAt: string }[];
  roles: { id: string; key: string; name: string; permissions: Permission[] }[];
}

export function StaffPage() {
  const { me } = useGym();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['staff'], queryFn: () => api.get<StaffData>('/gym/staff') });
  const [inviting, setInviting] = useState(false);
  const toggle = useMutation({
    mutationFn: (s: StaffUser) =>
      api.post(`/gym/staff/${s.id}/status`, { status: s.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['staff'] }),
  });
  if (isLoading || !data) return <Loading />;

  return (
    <>
      <PageHeader title="Staff & roles" actions={<Button onClick={() => setInviting(true)}>+ Invite staff</Button>} />
      {toggle.error && <ErrorBox error={errorMessage(toggle.error)} />}
      <Card title="Team">
        <Table head={['Name', 'Mobile', 'Email', 'Role', 'Branches', 'Status', '']}>
          {data.staff.map((s) => (
            <tr key={s.id}>
              <Td className="font-medium">{s.fullName}</Td>
              <Td>{s.phone ?? <span className="text-amber-700">No mobile: cannot sign in</span>}</Td>
              <Td>{s.email ?? '—'}</Td>
              <Td>{s.roleName}</Td>
              <Td>{s.allBranches ? 'All' : 'Assigned'}</Td>
              <Td>
                <StatusBadge status={s.status} />
              </Td>
              <Td className="text-right">
                {s.roleKey !== 'OWNER' && s.id !== me.user?.id && (
                  <Button size="sm" variant="ghost" onClick={() => toggle.mutate(s)}>
                    {s.status === 'ACTIVE' ? 'Disable' : 'Enable'}
                  </Button>
                )}
              </Td>
            </tr>
          ))}
        </Table>
        {data.invitations.length > 0 && (
          <>
            <h3 className="mb-2 mt-4 text-xs font-medium uppercase text-slate-500">Pending invitations</h3>
            <ul className="space-y-1 text-sm">
              {data.invitations.map((i) => (
                <li key={i.id}>
                  {i.fullName} · {i.email} · <Badge>{ROLE_LABELS[i.roleKey as SystemRole] ?? i.roleKey}</Badge>{' '}
                  <span className="text-xs text-slate-400">expires {formatDateTime(i.expiresAt)}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>
      <Card title="What each role can do" className="mt-4">
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {data.roles.map((r) => (
            <div key={r.id} className="rounded-lg border border-slate-200 p-3">
              <p className="font-medium">{r.name}</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">{r.permissions.join(', ')}</p>
            </div>
          ))}
        </div>
      </Card>
      {inviting && <InviteModal onClose={() => setInviting(false)} />}
    </>
  );
}

function InviteModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const branches = useQuery({ queryKey: ['branches'], queryFn: () => api.get<Branch[]>('/gym/branches') });
  const [f, setF] = useState({ fullName: '', email: '', phone: '', roleKey: 'FRONT_DESK', allBranches: false });
  const [branchIds, setBranchIds] = useState<string[]>([]);
  const [link, setLink] = useState<string | null>(null);
  const invite = useMutation({
    mutationFn: () =>
      api.post<{ devInviteUrl?: string; delivery: string }>('/gym/staff/invitations', {
        ...f,
        branchIds: f.allBranches
          ? []
          : branchIds.length
            ? branchIds
            : (branches.data?.slice(0, 1).map((b) => b.id) ?? []),
      }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['staff'] });
      if (r.delivery === 'FAILED') throw new Error('WhatsApp delivery failed. Check the number and try again.');
      if (r.devInviteUrl) setLink(r.devInviteUrl);
      else onClose();
    },
  });

  return (
    <Modal open onClose={onClose} title="Invite staff">
      {link ? (
        <div className="space-y-3 text-sm">
          <p>Invitation sent. (Development) link:</p>
          <p className="break-all rounded bg-brand-50 p-2 text-xs text-brand-700">{link}</p>
          <Button onClick={onClose}>Done</Button>
        </div>
      ) : (
        <div className="space-y-3">
          <Field label="Name">
            <Input value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} />
          </Field>
          <Field label="Email">
            <Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
          </Field>
          <Field label="WhatsApp number">
            <Input
              type="tel"
              placeholder="+919876543210"
              required
              value={f.phone}
              onChange={(e) => setF({ ...f, phone: e.target.value })}
            />
          </Field>
          <Field label="Role">
            <Select value={f.roleKey} onChange={(e) => setF({ ...f, roleKey: e.target.value })}>
              {(['MANAGER', 'FRONT_DESK', 'TRAINER', 'ACCOUNTANT'] as const).map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </Select>
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={f.allBranches}
              onChange={(e) => setF({ ...f, allBranches: e.target.checked })}
            />{' '}
            Access to all branches
          </label>
          {!f.allBranches && (branches.data?.length ?? 0) > 1 && (
            <div className="space-y-1">
              {branches.data?.map((b) => (
                <label key={b.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={branchIds.includes(b.id)}
                    onChange={(e) =>
                      setBranchIds(e.target.checked ? [...branchIds, b.id] : branchIds.filter((x) => x !== b.id))
                    }
                  />
                  {b.name}
                </label>
              ))}
            </div>
          )}
          {invite.error && <ErrorBox error={errorMessage(invite.error)} />}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={() => invite.mutate()} loading={invite.isPending}>
              Send invitation
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
