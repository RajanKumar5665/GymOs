import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LuCalendarPlus } from 'react-icons/lu';
import {
  formatINR,
  rupeesToPaise,
  TrainingBookingInput,
  TrainingPeriod,
  type CoachingPlan,
  type TrainerEarning,
  type TrainingBooking,
  type TrainingDiary,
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
  Table,
  Td,
} from '../../../components/ui';
import { api } from '../../../lib/api';
import { formatDate, formatDateTime, formatTime, todayISO } from '../../../lib/format';
import { useGym } from '../GymApp';
import { MemberPicker, type PickedMember } from '../MemberPicker';

const STATUS = {
  BOOKED: ['Booked', 'blue'],
  COMPLETED: ['Completed', 'green'],
  CANCELLED: ['Cancelled', 'slate'],
  NO_SHOW: ['No-show', 'red'],
} as const;

/** First and last day of the current month. */
function thisMonth() {
  const [year, month] = todayISO().split('-').map(Number) as [number, number];
  const prefix = todayISO().slice(0, 8);
  return {
    from: prefix + '01',
    to: prefix + new Date(year, month, 0).getDate(),
  };
}

export function TrainingPage() {
  const { can } = useGym();
  const cache = useQueryClient();
  const [period, setPeriod] = useState(thisMonth);
  const [adding, setAdding] = useState(false);
  const [rating, setRating] = useState<TrainerEarning | null>(null);
  const valid = TrainingPeriod.safeParse(period);
  const diary = useQuery({
    queryKey: ['training-diary', period],
    queryFn: () => api.get<TrainingDiary>('/admin/training', period),
    enabled: valid.success,
  });
  const refresh = () => cache.invalidateQueries({ queryKey: ['training-diary'] });
  const close = useMutation({
    mutationFn: ({ id, status }: { id: string; status: TrainingBooking['status'] }) =>
      api.post('/admin/training/' + id + '/close', { status }),
    onSuccess: refresh,
  });
  const rate = useMutation({
    mutationFn: (form: FormData) =>
      api.put('/admin/training/trainers/' + rating!.trainerId + '/rate', {
        sessionPaise: rupeesToPaise(String(form.get('rate'))),
      }),
    onSuccess: async () => {
      await refresh();
      setRating(null);
    },
  });
  return (
    <>
      <PageHeader
        title="Personal training"
        subtitle="Book sessions from a member’s training pack and track trainer commission."
        actions={
          <Button disabled={!diary.data} onClick={() => setAdding(true)}>
            <LuCalendarPlus aria-hidden /> Book session
          </Button>
        }
      />
      <div className="mb-4 flex flex-wrap gap-3">
        {(['from', 'to'] as const).map((key) => (
          <Field key={key} label={key === 'from' ? 'From' : 'To'}>
            <Input type="date" value={period[key]} onChange={(e) => setPeriod({ ...period, [key]: e.target.value })} />
          </Field>
        ))}
      </div>
      {!valid.success && <ErrorBox error={valid.error.issues[0]?.message} />}
      {diary.error ? (
        <ErrorBox error={diary.error} />
      ) : !diary.data ? (
        valid.success && <Loading />
      ) : (
        <div className="space-y-4">
          <Card title="Sessions">
            {close.error && <ErrorBox error={close.error} />}
            <Table head={['When', 'Member', 'Trainer', 'Status', '']} empty={!diary.data.bookings.length}>
              {diary.data.bookings.map((item) => {
                const [label, color] = STATUS[item.status];
                const started = Date.parse(item.startsAt) <= Date.now();
                return (
                  <tr key={item.id}>
                    <Td>
                      {formatDateTime(item.startsAt)} – {formatTime(item.endsAt)}
                    </Td>
                    <Td>
                      <span className="font-medium">{item.memberName}</span>
                      <p className="text-xs text-muted-foreground">{item.planName}</p>
                    </Td>
                    <Td>{item.trainerName}</Td>
                    <Td>
                      <Badge color={color}>{label}</Badge>
                    </Td>
                    <Td>
                      {item.status === 'BOOKED' && (
                        <div className="flex flex-wrap gap-1">
                          {started && (
                            <>
                              <Button
                                size="sm"
                                disabled={close.isPending}
                                onClick={() =>
                                  close.mutate({
                                    id: item.id,
                                    status: 'COMPLETED',
                                  })
                                }
                              >
                                Complete
                              </Button>
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={close.isPending}
                                onClick={() =>
                                  close.mutate({
                                    id: item.id,
                                    status: 'NO_SHOW',
                                  })
                                }
                              >
                                No-show
                              </Button>
                            </>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={close.isPending}
                            onClick={() => close.mutate({ id: item.id, status: 'CANCELLED' })}
                          >
                            Cancel
                          </Button>
                        </div>
                      )}
                    </Td>
                  </tr>
                );
              })}
            </Table>
          </Card>
          <Card title="Trainer commission">
            <p className="mb-3 text-sm text-muted-foreground">
              Commission is fixed when a session is completed. Changing a rate affects later sessions only.
            </p>
            <Table
              head={['Trainer', 'Per session', 'Completed', 'Earned in this period', '']}
              empty={!diary.data.trainers.length}
            >
              {diary.data.trainers.map((item) => (
                <tr key={item.trainerId}>
                  <Td className="font-medium">{item.trainerName}</Td>
                  <Td>{formatINR(item.sessionPaise)}</Td>
                  <Td>{item.completed}</Td>
                  <Td>{formatINR(item.earnedPaise)}</Td>
                  <Td>
                    {can('staff.manage') && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          rate.reset();
                          setRating(item);
                        }}
                      >
                        Set rate
                      </Button>
                    )}
                  </Td>
                </tr>
              ))}
            </Table>
          </Card>
        </div>
      )}
      {adding && diary.data && (
        <BookSession
          trainers={diary.data.trainers}
          onClose={() => setAdding(false)}
          onBooked={async () => {
            await refresh();
            setAdding(false);
          }}
        />
      )}
      <Modal
        open={Boolean(rating)}
        title={'Commission for ' + (rating?.trainerName ?? 'trainer')}
        onClose={() => !rate.isPending && setRating(null)}
      >
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            rate.mutate(new FormData(event.currentTarget));
          }}
        >
          <Field label="Amount per completed session (₹)">
            <Input
              name="rate"
              type="number"
              min={0}
              max={100000}
              step="0.01"
              required
              defaultValue={(rating?.sessionPaise ?? 0) / 100}
            />
          </Field>
          {rate.error && <ErrorBox error={rate.error} />}
          <Button loading={rate.isPending}>Save rate</Button>
        </form>
      </Modal>
    </>
  );
}

function BookSession({
  trainers,
  onClose,
  onBooked,
}: {
  trainers: TrainerEarning[];
  onClose: () => void;
  onBooked: () => Promise<void>;
}) {
  const [member, setMember] = useState<PickedMember | null>(null);
  const packs = useQuery({
    queryKey: ['training-packs', member?.id],
    queryFn: () => api.get<CoachingPlan[]>('/admin/coaching/training/members/' + member!.id),
    enabled: Boolean(member),
  });
  const open =
    packs.data?.filter((pack) => pack.details.kind === 'TRAINING' && pack.usedSessions < pack.details.totalSessions) ??
    [];
  const book = useMutation({
    mutationFn: async (form: FormData) =>
      api.post(
        '/admin/training',
        TrainingBookingInput.parse({
          memberId: member?.id,
          planId: form.get('planId'),
          trainerId: form.get('trainerId'),
          startsAt: new Date(String(form.get('startsAt'))).toISOString(),
          minutes: Number(form.get('minutes')),
        }),
      ),
    onSuccess: onBooked,
  });
  return (
    <Modal open title="Book a session" onClose={() => !book.isPending && onClose()}>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          book.mutate(new FormData(event.currentTarget));
        }}
      >
        <MemberPicker label="Member" value={member} onChange={setMember} />
        {packs.error && <ErrorBox error={packs.error} />}
        {member && packs.data && !open.length && (
          <p className="text-sm text-muted-foreground">
            This member has no training pack with sessions left. Assign one from the member’s Training tab.
          </p>
        )}
        {open.length > 0 && (
          <Field label="Training pack">
            <Select name="planId" required key={member?.id}>
              {open.map((pack) => (
                <option key={pack.id} value={pack.id}>
                  {pack.name} · {pack.details.kind === 'TRAINING' ? pack.details.totalSessions - pack.usedSessions : 0}{' '}
                  left · until {formatDate(pack.endsOn)}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Trainer">
          <Select name="trainerId" required>
            {trainers.map((trainer) => (
              <option key={trainer.trainerId} value={trainer.trainerId}>
                {trainer.trainerName}
              </option>
            ))}
          </Select>
        </Field>
        {!trainers.length && (
          <p className="text-sm text-muted-foreground">Invite a staff member with the Trainer role first.</p>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Starts">
            <Input name="startsAt" type="datetime-local" required />
          </Field>
          <Field label="Length">
            <Select name="minutes" defaultValue="60">
              {[30, 45, 60, 90].map((minutes) => (
                <option key={minutes} value={minutes}>
                  {minutes} minutes
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {book.error && <ErrorBox error={book.error} />}
        <Button loading={book.isPending} disabled={!open.length || !trainers.length}>
          Book session
        </Button>
      </form>
    </Modal>
  );
}
