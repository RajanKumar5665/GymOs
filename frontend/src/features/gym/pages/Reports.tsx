import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatINR } from '@gymos/shared';
import { api } from '../../../lib/api';
import { formatDate, titleCase, todayISO } from '../../../lib/format';
import { Card, Field, Input, Loading, PageHeader, StatCard, Table, Td } from '../../../components/ui';

interface Report {
  revenue: {
    totalPaise: number;
    byDay: { day: string; amountPaise: number }[];
    byMethod: { method: string; amountPaise: number }[];
  };
  attendance: { total: number; byDay: { day: string; count: number }[]; byHour: { hour: number; count: number }[] };
  gst: {
    invoices: number;
    taxablePaise: number;
    cgstPaise: number;
    sgstPaise: number;
    igstPaise: number;
    totalPaise: number;
  };
  leads: { source: string; total: number; won: number; lost: number }[];
  expiringNext30: { memberId: string; fullName: string; phone: string; endDate: string; planName: string }[];
}

const monthStart = () => `${todayISO().slice(0, 7)}-01`;

export function ReportsPage() {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(todayISO());
  const { data, isLoading } = useQuery({
    queryKey: ['report', from, to],
    queryFn: () => api.get<Report>('/gym/reports/summary', { from, to }),
  });

  return (
    <>
      <PageHeader
        title="Reports"
        actions={
          <div className="flex gap-2">
            <Field label="From">
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </Field>
            <Field label="To">
              <Input type="date" value={to} max={todayISO()} onChange={(e) => setTo(e.target.value)} />
            </Field>
          </div>
        }
      />
      {isLoading || !data ? (
        <Loading />
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatCard label="Collected" value={formatINR(data.revenue.totalPaise)} tone="green" />
            <StatCard label="Check-ins" value={data.attendance.total} />
            <StatCard
              label="Invoices issued"
              value={data.gst.invoices}
              hint={`${formatINR(data.gst.totalPaise)} billed`}
            />
            <StatCard
              label="GST collected"
              value={formatINR(data.gst.cgstPaise + data.gst.sgstPaise + data.gst.igstPaise)}
              hint={`CGST ${formatINR(data.gst.cgstPaise)} · SGST ${formatINR(data.gst.sgstPaise)}`}
            />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Collections by day">
              <Bars
                rows={data.revenue.byDay.map((d) => ({
                  label: d.day.slice(5),
                  value: d.amountPaise,
                  display: formatINR(d.amountPaise),
                }))}
              />
            </Card>
            <Card title="Busy hours">
              <Bars
                rows={data.attendance.byHour.map((h) => ({
                  label: `${String(h.hour).padStart(2, '0')}:00`,
                  value: h.count,
                  display: String(h.count),
                }))}
              />
            </Card>
            <Card title="Payment methods">
              <Table head={['Method', 'Amount']} empty={!data.revenue.byMethod.length}>
                {data.revenue.byMethod.map((m) => (
                  <tr key={m.method}>
                    <Td>{titleCase(m.method)}</Td>
                    <Td>{formatINR(m.amountPaise)}</Td>
                  </tr>
                ))}
              </Table>
            </Card>
            <Card title="Lead conversion by source">
              <Table head={['Source', 'Leads', 'Won', 'Lost', 'Conversion']} empty={!data.leads.length}>
                {data.leads.map((l) => (
                  <tr key={l.source}>
                    <Td>{titleCase(l.source)}</Td>
                    <Td>{l.total}</Td>
                    <Td>{l.won}</Td>
                    <Td>{l.lost}</Td>
                    <Td>{l.total ? Math.round((l.won / l.total) * 100) : 0}%</Td>
                  </tr>
                ))}
              </Table>
            </Card>
          </div>
          <Card title={`Renewals due in the next 30 days (${data.expiringNext30.length})`}>
            <Table head={['Member', 'Phone', 'Plan', 'Ends']} empty={!data.expiringNext30.length}>
              {data.expiringNext30.map((e) => (
                <tr key={e.memberId}>
                  <Td>
                    <Link to={`/members/${e.memberId}`} className="hover:underline">
                      {e.fullName}
                    </Link>
                  </Td>
                  <Td>{e.phone}</Td>
                  <Td>{e.planName}</Td>
                  <Td>{formatDate(e.endDate)}</Td>
                </tr>
              ))}
            </Table>
          </Card>
        </div>
      )}
    </>
  );
}

/** Dependency-free horizontal bars. */
function Bars({ rows }: { rows: { label: string; value: number; display: string }[] }) {
  if (!rows.length) return <p className="py-6 text-center text-sm text-slate-500">No data in this range.</p>;
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <ul className="space-y-1">
      {rows.map((r) => (
        <li key={r.label} className="flex items-center gap-2 text-xs">
          <span className="w-12 shrink-0 text-slate-500">{r.label}</span>
          <span className="h-4 rounded bg-brand-500" style={{ width: `${Math.max(2, (r.value / max) * 100)}%` }} />
          <span className="shrink-0 text-slate-700">{r.display}</span>
        </li>
      ))}
    </ul>
  );
}
