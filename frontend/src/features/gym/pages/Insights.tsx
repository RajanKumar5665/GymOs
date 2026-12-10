import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { ExpensePeriod, formatINR, type GstRegister, type RetentionMember } from '@gymos/shared';
import {
  Badge,
  Card,
  ErrorBox,
  Field,
  Input,
  Loading,
  PageHeader,
  Select,
  StatCard,
  Table,
  Td,
} from '../../../components/ui';
import { api } from '../../../lib/api';
import { formatDate, formatDateTime, todayISO } from '../../../lib/format';

export function RetentionPage() {
  const [days, setDays] = useState(14);
  const report = useQuery({
    queryKey: ['retention', days],
    queryFn: () => api.get<RetentionMember[]>('/admin/insights/retention', { days }),
  });
  return (
    <>
      <PageHeader
        title="Member retention"
        subtitle="See active members who have missed visits or need a renewal follow-up."
      />
      <Card>
        <div className="mb-4 max-w-56">
          <Field label="Days without a visit">
            <Select value={days} onChange={(event) => setDays(Number(event.target.value))}>
              {[7, 14, 21, 30, 60].map((value) => (
                <option key={value} value={value}>
                  {value} days or more
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {report.error ? (
          <ErrorBox error={report.error} />
        ) : report.isPending ? (
          <Loading />
        ) : (
          <Table head={['Member', 'Branch', 'Membership ends', 'Last visit', 'Follow-up']} empty={!report.data.length}>
            {report.data.map((item) => (
              <tr key={item.id}>
                <Td>
                  <Link className="font-medium text-brand-700 hover:underline" to={'/members/' + item.id}>
                    {item.fullName}
                  </Link>
                </Td>
                <Td>{item.branchName}</Td>
                <Td>{formatDate(item.endDate)}</Td>
                <Td>{formatDateTime(item.lastVisitAt)}</Td>
                <Td>
                  <div className="flex flex-wrap gap-1">
                    {item.absent && <Badge color="amber">Inactive</Badge>}
                    {item.lapsing && <Badge color="blue">Renewal due</Badge>}
                  </div>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}

export function GstRegisterPage() {
  const [period, setPeriod] = useState(() => ({ from: todayISO().slice(0, 7) + '-01', to: todayISO() }));
  const valid = ExpensePeriod.safeParse(period).success;
  const register = useQuery({
    queryKey: ['gst-register', period],
    queryFn: () => api.get<GstRegister>('/admin/insights/gst', period),
    enabled: valid,
  });
  return (
    <>
      <PageHeader title="GST invoice register" />
      <Card>
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <Field label="From">
            <Input
              type="date"
              value={period.from}
              onChange={(event) => setPeriod({ ...period, from: event.target.value })}
            />
          </Field>
          <Field label="To">
            <Input
              type="date"
              value={period.to}
              onChange={(event) => setPeriod({ ...period, to: event.target.value })}
            />
          </Field>
        </div>
        {!valid ? (
          <p className="text-sm text-slate-600">Select a date range of up to one year.</p>
        ) : register.error ? (
          <ErrorBox error={register.error} />
        ) : register.isPending ? (
          <Loading />
        ) : (
          <>
            <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatCard label="Taxable amount" value={formatINR(register.data.totals.taxablePaise)} />
              <StatCard label="CGST" value={formatINR(register.data.totals.cgstPaise)} />
              <StatCard label="SGST" value={formatINR(register.data.totals.sgstPaise)} />
              <StatCard label="IGST" value={formatINR(register.data.totals.igstPaise)} />
            </div>
            <Table
              head={['Invoice', 'Date', 'Branch', 'Supply state', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total']}
              empty={!register.data.invoices.length}
            >
              {register.data.invoices.map((invoice) => (
                <tr key={invoice.id}>
                  <Td>
                    <Link className="font-medium text-brand-700 hover:underline" to={'/invoices/' + invoice.id}>
                      {invoice.invoiceNumber}
                    </Link>
                  </Td>
                  <Td>{formatDate(invoice.date)}</Td>
                  <Td>{invoice.branchName}</Td>
                  <Td>{invoice.placeOfSupply ?? '—'}</Td>
                  <Td>{formatINR(invoice.taxablePaise)}</Td>
                  <Td>{formatINR(invoice.cgstPaise)}</Td>
                  <Td>{formatINR(invoice.sgstPaise)}</Td>
                  <Td>{formatINR(invoice.igstPaise)}</Td>
                  <Td>{formatINR(invoice.totalPaise)}</Td>
                </tr>
              ))}
            </Table>
            {register.data.totals.invoiceCount > register.data.invoices.length && (
              <p className="mt-3 text-sm text-slate-600">
                Showing the latest 250 invoices. Narrow the dates to see earlier invoices.
              </p>
            )}
          </>
        )}
      </Card>
    </>
  );
}
