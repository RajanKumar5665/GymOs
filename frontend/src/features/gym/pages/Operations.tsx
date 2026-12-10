import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LuCalendarPlus, LuPlus } from 'react-icons/lu';
import {
  ClassInput,
  EXPENSE_CATEGORIES,
  ExpenseInput,
  ExpensePeriod,
  formatINR,
  rupeesToPaise,
  type ClassReservation,
  type ClassSession,
  type Expense,
  type ExpenseLedger,
  type FeedbackSummary,
} from '@gymos/shared';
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
  StatCard,
  Table,
  Td,
} from '../../../components/ui';
import { api } from '../../../lib/api';
import { formatDate, formatDateTime, formatTime, titleCase, todayISO } from '../../../lib/format';

function BranchField() {
  const branches = useQuery({
    queryKey: ['operations-branches'],
    queryFn: () => api.get<{ id: string; name: string }[]>('/admin/branches'),
  });
  return (
    <Field label="Branch">
      <Select name="branchId" required defaultValue="">
        <option value="">{branches.isPending ? 'Loading branches…' : 'Select a branch'}</option>
        {branches.data?.map((branch) => (
          <option key={branch.id} value={branch.id}>
            {branch.name}
          </option>
        ))}
      </Select>
      {branches.error && <ErrorBox error={branches.error} />}
    </Field>
  );
}

export function ClassesPage() {
  const cache = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [cancel, setCancel] = useState<ClassSession | null>(null);
  const [roster, setRoster] = useState<ClassSession | null>(null);
  const sessions = useQuery({ queryKey: ['class-schedule'], queryFn: () => api.get<ClassSession[]>('/admin/classes') });
  const reservations = useQuery({
    queryKey: ['class-roster', roster?.id],
    queryFn: () => api.get<ClassReservation[]>('/admin/classes/' + roster!.id + '/roster'),
    enabled: Boolean(roster),
  });
  const refresh = () => cache.invalidateQueries({ queryKey: ['class-schedule'] });
  const create = useMutation({
    mutationFn: (form: FormData) =>
      api.post(
        '/admin/classes',
        ClassInput.parse({
          name: form.get('name'),
          branchId: form.get('branchId'),
          startsAt: new Date(String(form.get('startsAt'))).toISOString(),
          endsAt: new Date(String(form.get('endsAt'))).toISOString(),
          capacity: Number(form.get('capacity')),
        }),
      ),
    onSuccess: async () => {
      await refresh();
      setAdding(false);
    },
  });
  const cancelClass = useMutation({
    mutationFn: (id: string) => api.post('/admin/classes/' + id + '/cancel'),
    onSuccess: async () => {
      await refresh();
      setCancel(null);
    },
  });
  return (
    <>
      <PageHeader
        title="Classes"
        actions={
          <Button
            onClick={() => {
              create.reset();
              setAdding(true);
            }}
          >
            <LuCalendarPlus aria-hidden /> Schedule class
          </Button>
        }
      />
      <Card>
        {sessions.error ? (
          <ErrorBox error={sessions.error} />
        ) : sessions.isPending ? (
          <Loading />
        ) : (
          <Table head={['Class', 'Time', 'Reservations', 'Status', '']} empty={!sessions.data.length}>
            {sessions.data.map((item) => (
              <tr key={item.id}>
                <Td>
                  <p className="font-semibold">{item.name}</p>
                  <p className="text-xs text-slate-500">{item.branchName}</p>
                </Td>
                <Td>
                  {formatDateTime(item.startsAt)} – {formatTime(item.endsAt)}
                </Td>
                <Td>
                  {item.bookedCount} / {item.capacity}
                  {item.waitlistCount > 0 && <p className="text-xs text-slate-500">{item.waitlistCount} waitlisted</p>}
                </Td>
                <Td>
                  <Badge color={item.cancelledAt ? 'red' : 'green'}>
                    {item.cancelledAt ? 'Cancelled' : 'Scheduled'}
                  </Badge>
                </Td>
                <Td>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="ghost" size="sm" onClick={() => setRoster(item)}>
                      Roster
                    </Button>
                    {!item.cancelledAt && new Date(item.startsAt) > new Date() && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          cancelClass.reset();
                          setCancel(item);
                        }}
                      >
                        Cancel class
                      </Button>
                    )}
                  </div>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Modal
        open={adding}
        title="Schedule a class"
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
          <Field label="Class name">
            <Input name="name" required minLength={2} maxLength={100} />
          </Field>
          <BranchField />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Starts">
              <Input name="startsAt" type="datetime-local" required />
            </Field>
            <Field label="Ends">
              <Input name="endsAt" type="datetime-local" required />
            </Field>
          </div>
          <Field label="Capacity">
            <Input name="capacity" type="number" min={1} max={250} defaultValue={12} required />
          </Field>
          {create.error && <ErrorBox error={create.error} />}
          <Button loading={create.isPending}>Publish class</Button>
        </form>
      </Modal>
      <Modal
        open={Boolean(cancel)}
        title="Cancel class"
        onClose={() => {
          if (!cancelClass.isPending) setCancel(null);
        }}
      >
        <div className="space-y-4">
          <p>
            Cancel {cancel?.name} on {formatDateTime(cancel?.startsAt)}? Members will see that this class was cancelled.
          </p>
          {cancelClass.error && <ErrorBox error={cancelClass.error} />}
          <Button
            variant="danger"
            loading={cancelClass.isPending}
            onClick={() => {
              if (cancel) cancelClass.mutate(cancel.id);
            }}
          >
            Confirm cancellation
          </Button>
        </div>
      </Modal>
      <Modal
        open={Boolean(roster)}
        title={roster ? roster.name + ' roster' : 'Class roster'}
        onClose={() => setRoster(null)}
      >
        {reservations.error ? (
          <ErrorBox error={reservations.error} />
        ) : reservations.isPending ? (
          <Loading />
        ) : (
          <Table head={['Member', 'Code', 'Reservation']} empty={!reservations.data.length}>
            {reservations.data.map((member) => (
              <tr key={member.memberId}>
                <Td>{member.fullName}</Td>
                <Td>{member.memberCode}</Td>
                <Td>
                  <Badge color={member.status === 'BOOKED' ? 'green' : 'amber'}>
                    {member.status === 'BOOKED' ? 'Confirmed' : 'Waitlisted'}
                  </Badge>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Modal>
    </>
  );
}

export function ExpensesPage() {
  const cache = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [voiding, setVoiding] = useState<Expense | null>(null);
  const [period, setPeriod] = useState(() => ({ from: todayISO().slice(0, 7) + '-01', to: todayISO() }));
  const parsed = ExpensePeriod.safeParse(period);
  const ledger = useQuery({
    queryKey: ['expenses', period],
    queryFn: () => api.get<ExpenseLedger>('/admin/expenses', period),
    enabled: parsed.success,
  });
  const refresh = () => cache.invalidateQueries({ queryKey: ['expenses'] });
  const create = useMutation({
    mutationFn: (form: FormData) =>
      api.post(
        '/admin/expenses',
        ExpenseInput.parse({
          branchId: form.get('branchId'),
          occurredOn: form.get('date'),
          category: form.get('category'),
          description: form.get('description'),
          amountPaise: rupeesToPaise(String(form.get('amount'))),
        }),
      ),
    onSuccess: async () => {
      await refresh();
      setAdding(false);
    },
  });
  const voidExpense = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      api.post('/admin/expenses/' + id + '/void', { reason }),
    onSuccess: async () => {
      await refresh();
      setVoiding(null);
    },
  });
  function submitVoid(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (voiding)
      voidExpense.mutate({ id: voiding.id, reason: String(new FormData(event.currentTarget).get('reason')) });
  }
  return (
    <>
      <PageHeader
        title="Expenses"
        actions={
          <Button
            onClick={() => {
              create.reset();
              setAdding(true);
            }}
          >
            <LuPlus aria-hidden /> Record expense
          </Button>
        }
      />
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
          {ledger.data && (
            <p className="ml-auto text-sm text-slate-600">
              Period total <strong className="ml-2 text-lg text-slate-900">{formatINR(ledger.data.totalPaise)}</strong>
            </p>
          )}
        </div>
        {!parsed.success ? (
          <p className="text-sm text-slate-500">Select a date range of up to one year.</p>
        ) : ledger.error ? (
          <ErrorBox error={ledger.error} />
        ) : ledger.isPending ? (
          <Loading />
        ) : (
          <Table head={['Date', 'Expense', 'Branch', 'Amount', '']} empty={!ledger.data.entries.length}>
            {ledger.data.entries.map((item) => (
              <tr key={item.id}>
                <Td>{formatDate(item.occurredOn)}</Td>
                <Td>
                  <p className="font-medium">{item.description}</p>
                  <p className="text-xs text-slate-500">{titleCase(item.category)}</p>
                </Td>
                <Td>{item.branchName}</Td>
                <Td className={item.voidedAt ? 'text-slate-500 line-through' : 'font-semibold'}>
                  {formatINR(item.amountPaise)}
                </Td>
                <Td>
                  {item.voidedAt ? (
                    <span title={item.voidReason ?? undefined}>
                      <Badge>Voided</Badge>
                    </span>
                  ) : (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        voidExpense.reset();
                        setVoiding(item);
                      }}
                    >
                      Void
                    </Button>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        )}
        {ledger.data && ledger.data.count > ledger.data.entries.length && (
          <p className="mt-3 text-sm text-slate-600">
            Showing the latest 250 entries. Narrow the dates to see earlier entries.
          </p>
        )}
      </Card>
      <Modal
        open={adding}
        title="Record expense"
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
          <BranchField />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Expense date">
              <Input name="date" type="date" defaultValue={todayISO()} max={todayISO()} required />
            </Field>
            <Field label="Category">
              <Select name="category" defaultValue="OTHER">
                {EXPENSE_CATEGORIES.map((value) => (
                  <option key={value} value={value}>
                    {titleCase(value)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="Description">
            <Input name="description" minLength={2} maxLength={200} required />
          </Field>
          <Field label="Amount (₹)">
            <Input name="amount" type="number" step="0.01" min="0.01" required />
          </Field>
          {create.error && <ErrorBox error={create.error} />}
          <Button loading={create.isPending}>Save expense</Button>
        </form>
      </Modal>
      <Modal
        open={Boolean(voiding)}
        title="Void expense"
        onClose={() => {
          if (!voidExpense.isPending) setVoiding(null);
        }}
      >
        <form className="space-y-4" onSubmit={submitVoid}>
          <p>{voiding?.description}</p>
          <Field label="Reason">
            <Input name="reason" minLength={3} maxLength={200} required />
          </Field>
          {voidExpense.error && <ErrorBox error={voidExpense.error} />}
          <Button variant="danger" loading={voidExpense.isPending}>
            Void expense
          </Button>
        </form>
      </Modal>
    </>
  );
}

export function FeedbackPage() {
  const feedback = useQuery({
    queryKey: ['feedback-summary'],
    queryFn: () => api.get<FeedbackSummary>('/admin/feedback'),
  });
  return (
    <>
      <PageHeader title="Member feedback" />
      {feedback.error ? (
        <ErrorBox error={feedback.error} />
      ) : feedback.isPending ? (
        <Loading />
      ) : (
        <>
          <div className="mb-4 grid gap-3 sm:grid-cols-3">
            <StatCard label="Net Promoter Score" value={feedback.data.nps ?? '—'} />
            <StatCard label="Responses" value={feedback.data.total} />
            <StatCard label="Promoters" value={feedback.data.promoters} />
          </div>
          <Card title="Recent responses">
            <Table head={['Updated', 'Rating', 'Comment']} empty={!feedback.data.responses.length}>
              {feedback.data.responses.map((reply, index) => (
                <tr key={reply.updatedAt + index}>
                  <Td>{formatDateTime(reply.updatedAt)}</Td>
                  <Td>{reply.score} / 10</Td>
                  <Td className="max-w-lg break-words whitespace-pre-wrap">{reply.comment || '—'}</Td>
                </tr>
              ))}
            </Table>
          </Card>
        </>
      )}
    </>
  );
}
