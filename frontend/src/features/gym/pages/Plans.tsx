import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { formatINR, formatRate, rupeesToPaise, type MembershipPlan } from '@gymos/shared';
import { api, errorMessage } from '../../../lib/api';
import {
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
import { usePlans } from '../components';

export function PlansPage() {
  const plans = usePlans(false);
  const [editing, setEditing] = useState<MembershipPlan | 'new' | null>(null);
  return (
    <>
      <PageHeader
        title="Membership plans"
        subtitle="Prices are what the member pays. Edits apply to future sales only."
        actions={<Button onClick={() => setEditing('new')}>+ New plan</Button>}
      />
      <Card>
        {plans.isLoading ? (
          <Loading />
        ) : (
          <Table
            head={['Plan', 'Duration', 'Price', 'GST', 'Freeze allowance', 'Status', '']}
            empty={!plans.data?.length}
          >
            {plans.data?.map((p) => (
              <tr key={p.id}>
                <Td className="font-medium">{p.name}</Td>
                <Td>{p.durationDays} days</Td>
                <Td>{formatINR(p.pricePaise)}</Td>
                <Td>
                  {formatRate(p.gstRateBp)} {p.priceIncludesGst ? 'incl.' : 'extra'}
                </Td>
                <Td>{p.maxFreezes ? `${p.maxFreezes}× up to ${p.maxFreezeDays} days` : 'Not allowed'}</Td>
                <Td>
                  <StatusBadge status={p.isActive ? 'ACTIVE' : 'CANCELLED'} />
                </Td>
                <Td className="text-right">
                  <Button size="sm" variant="ghost" onClick={() => setEditing(p)}>
                    Edit
                  </Button>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      {editing && <PlanModal plan={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function PlanModal({ plan, onClose }: { plan: MembershipPlan | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({
    name: plan?.name ?? '',
    durationDays: String(plan?.durationDays ?? 30),
    price: String((plan?.pricePaise ?? 150_000) / 100),
    gstRateBp: String(plan?.gstRateBp ?? 1800),
    priceIncludesGst: plan?.priceIncludesGst ?? true,
    maxFreezes: String(plan?.maxFreezes ?? 0),
    maxFreezeDays: String(plan?.maxFreezeDays ?? 0),
    isActive: plan?.isActive ?? true,
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setF({ ...f, [k]: e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value });

  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: f.name,
        durationDays: Number(f.durationDays),
        pricePaise: rupeesToPaise(f.price),
        gstRateBp: Number(f.gstRateBp),
        priceIncludesGst: f.priceIncludesGst,
        maxFreezes: Number(f.maxFreezes),
        maxFreezeDays: Number(f.maxFreezeDays),
        isActive: f.isActive,
      };
      return plan ? api.put(`/gym/membership-plans/${plan.id}`, body) : api.post('/gym/membership-plans', body);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['plans'] });
      onClose();
    },
  });

  return (
    <Modal open onClose={onClose} title={plan ? `Edit ${plan.name}` : 'New plan'}>
      <div className="space-y-3">
        <Field label="Name">
          <Input value={f.name} onChange={set('name')} placeholder="Quarterly" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Duration (days)">
            <Input type="number" min="1" value={f.durationDays} onChange={set('durationDays')} />
          </Field>
          <Field label="Price (₹)">
            <Input type="number" min="0" step="0.01" value={f.price} onChange={set('price')} />
          </Field>
          <Field label="GST rate">
            <Select value={f.gstRateBp} onChange={set('gstRateBp')}>
              {[0, 500, 1200, 1800, 2800].map((r) => (
                <option key={r} value={r}>
                  {r / 100}%
                </option>
              ))}
            </Select>
          </Field>
          <label className="mt-6 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={f.priceIncludesGst} onChange={set('priceIncludesGst')} /> Price includes GST
          </label>
          <Field label="Freezes allowed">
            <Input type="number" min="0" value={f.maxFreezes} onChange={set('maxFreezes')} />
          </Field>
          <Field label="Max freeze days (total)">
            <Input type="number" min="0" value={f.maxFreezeDays} onChange={set('maxFreezeDays')} />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={f.isActive} onChange={set('isActive')} /> Available for sale
        </label>
        {save.error && <ErrorBox error={errorMessage(save.error)} />}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending}>
            Save
          </Button>
        </div>
      </div>
    </Modal>
  );
}
