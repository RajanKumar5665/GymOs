import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { formatINR, formatRate, rupeesToPaise, type Invoice, type InvoiceDetail } from '@gymos/shared';
import { api, errorMessage, request } from '../../../lib/api';
import { formatDate, formatDateTime, titleCase } from '../../../lib/format';
import {
  Button,
  Card,
  ErrorBox,
  Field,
  Input,
  Loading,
  Modal,
  PageHeader,
  StatusBadge,
  Table,
  Td,
} from '../../../components/ui';
import { Can } from '../GymApp';
import { InvoiceWhatsAppDelivery } from './InvoiceWhatsApp';
import { CollectPaymentModal } from '../components';

export function InvoicesPage() {
  const [params, setParams] = useSearchParams();
  const dues = params.get('dues') === '1';
  const list = useInfiniteQuery({
    queryKey: ['invoices', dues],
    queryFn: ({ pageParam }) => request<Invoice[]>('/gym/invoices', { query: { dues, cursor: pageParam, limit: 50 } }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.meta?.nextCursor ?? undefined,
  });
  const rows = list.data?.pages.flatMap((p) => p.data) ?? [];
  const [collect, setCollect] = useState<Invoice | null>(null);

  return (
    <>
      <PageHeader
        title={dues ? 'Pending dues' : 'Invoices'}
        actions={
          <Button variant="secondary" onClick={() => setParams(dues ? {} : { dues: '1' })}>
            {dues ? 'Show all invoices' : 'Show dues only'}
          </Button>
        }
      />
      <Card>
        {list.isLoading ? (
          <Loading />
        ) : (
          <Table
            head={['Invoice', 'Member', 'Date', 'Total', 'Balance', 'Due date', 'Status', '']}
            empty={!rows.length}
          >
            {rows.map((i) => (
              <tr key={i.id} className="hover:bg-slate-50">
                <Td>
                  <Link to={`/invoices/${i.id}`} className="font-mono text-brand-700 hover:underline">
                    {i.invoiceNumber}
                  </Link>
                </Td>
                <Td>
                  {i.memberId ? (
                    <Link to={`/members/${i.memberId}`} className="hover:underline">
                      {i.memberName}
                    </Link>
                  ) : (
                    i.memberName
                  )}
                </Td>
                <Td>{formatDate(i.invoiceDate)}</Td>
                <Td>{formatINR(i.totalPaise)}</Td>
                <Td className={i.balancePaise ? 'font-medium text-amber-700' : 'text-slate-400'}>
                  {i.balancePaise ? formatINR(i.balancePaise) : '—'}
                </Td>
                <Td>{formatDate(i.dueDate)}</Td>
                <Td>
                  <StatusBadge status={i.status} />
                </Td>
                <Td className="text-right">
                  {i.balancePaise > 0 && i.status !== 'VOID' && (
                    <Can permission="payments.collect">
                      <Button size="sm" onClick={() => setCollect(i)}>
                        Collect
                      </Button>
                    </Can>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        )}
        {list.hasNextPage && (
          <div className="mt-3 text-center">
            <Button variant="secondary" onClick={() => list.fetchNextPage()} loading={list.isFetchingNextPage}>
              Load more
            </Button>
          </div>
        )}
      </Card>
      {collect && <CollectPaymentModal invoice={collect} open onClose={() => setCollect(null)} />}
    </>
  );
}

/** Printable GST tax invoice. */
export function InvoiceDetailPage() {
  const { id } = useParams() as { id: string };
  const qc = useQueryClient();
  const {
    data: inv,
    isLoading,
    error,
  } = useQuery({ queryKey: ['invoice', id], queryFn: () => api.get<InvoiceDetail>(`/gym/invoices/${id}`) });
  const [collect, setCollect] = useState(false);
  const [refundOf, setRefundOf] = useState<string | null>(null);
  const voidInv = useMutation({
    mutationFn: (reason: string) => api.post(`/gym/invoices/${id}/void`, { reason }),
    onSuccess: () => qc.invalidateQueries(),
  });

  if (isLoading) return <Loading />;
  if (error || !inv) return <ErrorBox error={errorMessage(error)} />;
  const intra = inv.igstPaise === 0;

  return (
    <>
      <div className="no-print mb-4 flex flex-wrap justify-between gap-2">
        <Link to="/invoices" className="text-sm text-brand-700 hover:underline">
          ← Invoices
        </Link>
        <div className="flex gap-2">
          {inv.balancePaise > 0 && inv.status !== 'VOID' && (
            <Can permission="payments.collect">
              <Button onClick={() => setCollect(true)}>Collect payment</Button>
            </Can>
          )}
          {inv.paidPaise === 0 && inv.status !== 'VOID' && (
            <Can permission="billing.void">
              <Button
                variant="secondary"
                onClick={() => {
                  const r = window.prompt('Reason for voiding this invoice?');
                  if (r && r.trim().length >= 3) voidInv.mutate(r);
                }}
              >
                Void
              </Button>
            </Can>
          )}
          <Button variant="secondary" onClick={() => window.print()}>
            Print / PDF
          </Button>
        </div>
      </div>
      {voidInv.error && <ErrorBox error={errorMessage(voidInv.error)} />}
      {inv.memberId && <InvoiceWhatsAppDelivery invoiceId={id} />}

      <article className="mx-auto max-w-3xl rounded-xl bg-white p-8 shadow-sm ring-1 ring-slate-200 print:shadow-none print:ring-0">
        <header className="flex flex-wrap justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <p className="text-xl font-bold">{inv.seller.legalName ?? inv.seller.name}</p>
            <p className="text-sm text-slate-600">{inv.seller.branchName}</p>
            {inv.seller.address.city && <p className="text-sm text-slate-600">{inv.seller.address.city}</p>}
            {inv.seller.gstin && <p className="text-sm">GSTIN: {inv.seller.gstin}</p>}
          </div>
          <div className="text-right">
            <p className="text-lg font-semibold">TAX INVOICE</p>
            <p className="font-mono">{inv.invoiceNumber}</p>
            <p className="text-sm text-slate-600">Date: {formatDate(inv.invoiceDate)}</p>
            <div className="mt-1">
              <StatusBadge status={inv.status} />
            </div>
          </div>
        </header>
        <p className="mt-4 text-sm">
          <span className="text-slate-500">Billed to:</span> <b>{inv.memberName}</b>
        </p>
        <table className="mt-4 w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left text-xs uppercase text-slate-500">
              <th className="py-2">Description</th>
              <th>SAC</th>
              <th className="text-right">Taxable</th>
              <th className="text-right">GST</th>
              <th className="text-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {inv.lines.map((l, i) => (
              <tr key={i} className="border-b border-slate-100">
                <td className="py-2">{l.description}</td>
                <td>{l.hsnSac}</td>
                <td className="text-right">{formatINR(l.taxablePaise)}</td>
                <td className="text-right">
                  {formatINR(l.taxPaise)} <span className="text-xs text-slate-400">({formatRate(l.gstRateBp)})</span>
                </td>
                <td className="text-right">{formatINR(l.lineTotalPaise)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <dl className="ml-auto mt-4 w-64 space-y-1 text-sm">
          <Row k="Subtotal" v={formatINR(inv.subtotalPaise)} />
          {inv.discountPaise > 0 && <Row k="Discount" v={`– ${formatINR(inv.discountPaise)}`} />}
          {intra ? (
            <>
              <Row k="CGST" v={formatINR(inv.cgstPaise)} />
              <Row k="SGST" v={formatINR(inv.sgstPaise)} />
            </>
          ) : (
            <Row k="IGST" v={formatINR(inv.igstPaise)} />
          )}
          <Row k="Total" v={<b>{formatINR(inv.totalPaise)}</b>} />
          <Row k="Paid" v={formatINR(inv.paidPaise)} />
          <Row
            k="Balance"
            v={<b className={inv.balancePaise ? 'text-amber-700' : ''}>{formatINR(inv.balancePaise)}</b>}
          />
          {inv.dueDate && inv.balancePaise > 0 && <Row k="Due by" v={formatDate(inv.dueDate)} />}
        </dl>

        {inv.payments.length > 0 && (
          <section className="mt-6">
            <p className="mb-1 text-xs font-medium uppercase text-slate-500">Payments</p>
            <Table head={['When', 'Method', 'Reference', 'Amount', '']}>
              {inv.payments.map((p) => (
                <tr key={p.id}>
                  <Td>{formatDateTime(p.receivedAt)}</Td>
                  <Td>{titleCase(p.method)}</Td>
                  <Td className="text-slate-500">{p.reference ?? '—'}</Td>
                  <Td className={p.amountPaise < 0 ? 'text-red-600' : ''}>{formatINR(p.amountPaise)}</Td>
                  <Td className="no-print text-right">
                    {p.amountPaise > 0 && (
                      <Can permission="payments.refund">
                        <Button size="sm" variant="ghost" onClick={() => setRefundOf(p.id)}>
                          Refund
                        </Button>
                      </Can>
                    )}
                  </Td>
                </tr>
              ))}
            </Table>
          </section>
        )}
        <p className="mt-8 text-center text-xs text-slate-400">Computer-generated invoice · GymOS</p>
      </article>

      {collect && <CollectPaymentModal invoice={inv} open onClose={() => setCollect(false)} />}
      {refundOf && <RefundModal paymentId={refundOf} onClose={() => setRefundOf(null)} />}
    </>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between">
      <dt className="text-slate-500">{k}</dt>
      <dd>{v}</dd>
    </div>
  );
}

function RefundModal({ paymentId, onClose }: { paymentId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const refund = useMutation({
    mutationFn: () => api.post(`/gym/payments/${paymentId}/refund`, { amountPaise: rupeesToPaise(amount), reason }),
    onSuccess: () => {
      qc.invalidateQueries();
      onClose();
    },
  });
  return (
    <Modal open onClose={onClose} title="Refund payment">
      <div className="space-y-3">
        <Field label="Amount (₹)">
          <Input type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Reason">
          <Input value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {refund.error && <ErrorBox error={errorMessage(refund.error)} />}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() => refund.mutate()}
            loading={refund.isPending}
            disabled={!amount || reason.length < 3}
          >
            Refund
          </Button>
        </div>
      </div>
    </Modal>
  );
}
