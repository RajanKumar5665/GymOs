import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LuPlus, LuSend } from 'react-icons/lu';
import { CampaignInput, CouponInput, type Campaign, type MembershipCoupon } from '@gymos/shared';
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
  Table,
  Td,
  Textarea,
} from '../../../components/ui';
import { api } from '../../../lib/api';
import { formatDate, formatDateTime, todayISO } from '../../../lib/format';

export function CampaignsPage() {
  const cache = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<Campaign>();
  const campaigns = useQuery({ queryKey: ['campaigns'], queryFn: () => api.get<Campaign[]>('/admin/campaigns') });
  const create = useMutation({
    mutationFn: (values: FormData) => api.post('/admin/campaigns', CampaignInput.parse(Object.fromEntries(values))),
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: ['campaigns'] });
      setAdding(false);
    },
  });
  const send = useMutation({
    mutationFn: (id: string) => api.post('/admin/campaigns/' + id + '/send'),
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: ['campaigns'] });
      setSelected(undefined);
    },
  });
  return (
    <>
      <PageHeader
        title="Campaigns"
        subtitle="Send in-app messages to members who opted in."
        actions={
          <Button
            onClick={() => {
              create.reset();
              setAdding(true);
            }}
          >
            <LuPlus aria-hidden /> Create draft
          </Button>
        }
      />
      <Card>
        {campaigns.error ? (
          <ErrorBox error={campaigns.error} />
        ) : campaigns.isPending ? (
          <Loading />
        ) : (
          <Table head={['Campaign', 'Audience', 'Status', '']} empty={!campaigns.data.length}>
            {campaigns.data.map((item) => (
              <tr key={item.id}>
                <Td>
                  <p className="font-semibold">{item.title}</p>
                  <p className="max-w-sm truncate text-xs text-slate-600">{item.body}</p>
                </Td>
                <Td>{item.segment === 'ACTIVE' ? 'Active members' : 'Expiring in 7 days'}</Td>
                <Td>
                  {item.sentAt ? (
                    <>
                      {item.recipientCount} recipients
                      <p className="text-xs text-slate-500">{formatDateTime(item.sentAt)}</p>
                    </>
                  ) : (
                    <Badge>Draft</Badge>
                  )}
                </Td>
                <Td>
                  {!item.sentAt && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        send.reset();
                        setSelected(item);
                      }}
                    >
                      Review and send
                    </Button>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Modal
        open={adding}
        title="New campaign"
        onClose={() => {
          if (!create.isPending) setAdding(false);
        }}
      >
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            create.mutate(new FormData(event.currentTarget));
          }}
        >
          <Field label="Title">
            <Input name="title" required minLength={3} maxLength={120} />
          </Field>
          <Field label="Message">
            <Textarea name="body" required minLength={3} maxLength={1500} rows={5} />
          </Field>
          <Field label="Audience">
            <Select name="segment">
              <option value="ACTIVE">Active members</option>
              <option value="EXPIRING">Membership expiring in 7 days</option>
            </Select>
          </Field>
          {create.error && <ErrorBox error={create.error} />}
          <Button loading={create.isPending}>Save draft</Button>
        </form>
      </Modal>
      <Modal
        open={Boolean(selected)}
        title="Send campaign"
        onClose={() => {
          if (!send.isPending) setSelected(undefined);
        }}
      >
        <div className="space-y-4">
          <p className="font-semibold">{selected?.title}</p>
          <p className="whitespace-pre-wrap">{selected?.body}</p>
          <p className="text-sm text-slate-600">
            The message will appear in the inbox for opted-in members in this audience.
          </p>
          {send.error && <ErrorBox error={send.error} />}
          <Button
            loading={send.isPending}
            onClick={() => {
              if (selected) send.mutate(selected.id);
            }}
          >
            <LuSend aria-hidden /> Send to members
          </Button>
        </div>
      </Modal>
    </>
  );
}

export function CouponsPage() {
  const cache = useQueryClient();
  const [adding, setAdding] = useState(false);
  const coupons = useQuery({ queryKey: ['coupons'], queryFn: () => api.get<MembershipCoupon[]>('/admin/coupons') });
  const refresh = () => cache.invalidateQueries({ queryKey: ['coupons'] });
  const create = useMutation({
    mutationFn: (form: FormData) =>
      api.post(
        '/admin/coupons',
        CouponInput.parse({
          code: form.get('code'),
          rateBp: Math.round(Number(form.get('rate')) * 100),
          endsOn: form.get('endsOn'),
          maxRedemptions: Number(form.get('maxRedemptions')),
        }),
      ),
    onSuccess: async () => {
      await refresh();
      setAdding(false);
    },
  });
  const status = useMutation({
    mutationFn: (item: MembershipCoupon) => api.put('/admin/coupons/' + item.id + '/status', { active: !item.active }),
    onSuccess: refresh,
  });
  return (
    <>
      <PageHeader
        title="Membership coupons"
        actions={
          <Button
            onClick={() => {
              create.reset();
              setAdding(true);
            }}
          >
            <LuPlus aria-hidden /> Create coupon
          </Button>
        }
      />
      <Card>
        {status.error && <ErrorBox error={status.error} />}
        {coupons.error ? (
          <ErrorBox error={coupons.error} />
        ) : coupons.isPending ? (
          <Loading />
        ) : (
          <Table head={['Code', 'Discount', 'Expires', 'Redemptions', 'Status', '']} empty={!coupons.data.length}>
            {coupons.data.map((item) => (
              <tr key={item.id}>
                <Td className="font-mono font-semibold">{item.code}</Td>
                <Td>{item.rateBp / 100}%</Td>
                <Td>{formatDate(item.endsOn)}</Td>
                <Td>
                  {item.redeemed} / {item.maxRedemptions}
                </Td>
                <Td>
                  <Badge color={!item.active || item.endsOn < todayISO() ? 'slate' : 'green'}>
                    {!item.active
                      ? 'Inactive'
                      : item.endsOn < todayISO()
                        ? 'Expired'
                        : item.redeemed >= item.maxRedemptions
                          ? 'Limit reached'
                          : 'Active'}
                  </Badge>
                </Td>
                <Td>
                  <Button variant="ghost" size="sm" disabled={status.isPending} onClick={() => status.mutate(item)}>
                    {item.active ? 'Deactivate' : 'Activate'}
                  </Button>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Modal
        open={adding}
        title="Create membership coupon"
        onClose={() => {
          if (!create.isPending) setAdding(false);
        }}
      >
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            create.mutate(new FormData(event.currentTarget));
          }}
        >
          <Field label="Coupon code">
            <Input name="code" required minLength={3} maxLength={25} placeholder="Example: JOIN10" />
          </Field>
          <Field label="Discount (%)">
            <Input type="number" name="rate" min="0.01" max={100} step="0.01" required />
          </Field>
          <Field label="Expires on">
            <Input name="endsOn" type="date" min={todayISO()} required />
          </Field>
          <Field label="Redemption limit">
            <Input name="maxRedemptions" type="number" min={1} max={10000} defaultValue={20} required />
          </Field>
          <p className="text-sm text-slate-600">
            Each member can redeem this coupon once during a membership sale or renewal.
          </p>
          {create.error && <ErrorBox error={create.error} />}
          <Button loading={create.isPending}>Save coupon</Button>
        </form>
      </Modal>
    </>
  );
}
