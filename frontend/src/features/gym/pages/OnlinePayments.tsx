import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { formatINR } from '@gymos/shared';
import { Card, ErrorBox, Loading, PageHeader, Table, Td } from '../../../components/ui';
import { api } from '../../../lib/api';

export function OnlinePaymentsPage() {
  const review = useQuery({
    queryKey: ['online-payment-review'],
    queryFn: () =>
      api.get<{ id: string; invoiceId: string; invoiceNumber: string; amountPaise: number; paymentId: string }[]>(
        '/admin/online-payments',
      ),
  });
  return (
    <>
      <PageHeader
        title="Online payment review"
        subtitle="Compare flagged payments with Razorpay before making any corrections."
      />
      <Card>
        {review.error ? (
          <ErrorBox error={review.error} />
        ) : review.isPending ? (
          <Loading />
        ) : (
          <Table head={['Invoice', 'Captured amount', 'Razorpay payment ID']} empty={!review.data.length}>
            {review.data.map((row) => (
              <tr key={row.id}>
                <Td>
                  <Link to={'/invoices/' + row.invoiceId} className="font-medium text-brand-700 hover:underline">
                    {row.invoiceNumber}
                  </Link>
                </Td>
                <Td>{formatINR(row.amountPaise)}</Td>
                <Td className="font-mono text-xs">{row.paymentId}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
