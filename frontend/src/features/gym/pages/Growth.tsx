import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LuPlus } from 'react-icons/lu';
import { Link } from 'react-router';
import { ChallengeInput, type Challenge, type ChallengeRank, type Referral } from '@gymos/shared';
import {
  Badge,
  Button,
  Card,
  Empty,
  ErrorBox,
  Field,
  Input,
  Loading,
  Modal,
  PageHeader,
  Table,
  Td,
} from '../../../components/ui';
import { api } from '../../../lib/api';
import { formatDate, todayISO } from '../../../lib/format';

const REFERRAL_STATE = {
  WAITING_PAYMENT: ['Waiting for full payment', 'amber'],
  REFERRER_INACTIVE: ['Referrer has no running plan', 'slate'],
  READY: ['Ready to reward', 'blue'],
  AWARDED: ['Rewarded', 'green'],
} as const;

export function ReferralsPage() {
  const cache = useQueryClient();
  const [days, setDays] = useState('');
  const list = useQuery({
    queryKey: ['referrals'],
    queryFn: () => api.get<{ bonusDays: number; referrals: Referral[] }>('/admin/referrals'),
  });
  const saved = list.data?.bonusDays;
  useEffect(() => {
    if (saved !== undefined) setDays(String(saved));
  }, [saved]);
  const refresh = () => cache.invalidateQueries({ queryKey: ['referrals'] });
  const save = useMutation({
    mutationFn: () => api.put('/admin/referrals/settings', { bonusDays: Number(days) }),
    onSuccess: refresh,
  });
  const reward = useMutation({
    mutationFn: (id: string) => api.post('/admin/referrals/' + id + '/reward'),
    onSuccess: async () => {
      await refresh();
      await cache.invalidateQueries({ queryKey: ['members'] });
    },
  });
  if (list.error) return <ErrorBox error={list.error} />;
  if (!list.data) return <Loading />;
  return (
    <>
      <PageHeader
        title="Referrals"
        subtitle="Give members extra days when someone they brought in pays for a membership."
      />
      <Card title="Reward" className="mb-4">
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <Field label="Bonus days per referral">
            <Input
              type="number"
              min={0}
              max={90}
              required
              className="w-32"
              value={days}
              onChange={(event) => setDays(event.target.value)}
            />
          </Field>
          <Button loading={save.isPending} disabled={days === String(saved)}>
            Save
          </Button>
        </form>
        {!saved && <p className="mt-3 text-sm text-muted-foreground">Rewards are off while this is 0.</p>}
        {save.error && <ErrorBox error={save.error} />}
      </Card>
      <Card title="Referred members">
        {reward.error && <ErrorBox error={reward.error} />}
        {list.data.referrals.length ? (
          <Table head={['New member', 'Referred by', 'Joined', 'Status', '']}>
            {list.data.referrals.map((item) => {
              const [label, color] = REFERRAL_STATE[item.state];
              return (
                <tr key={item.memberId}>
                  <Td>
                    <Link className="font-medium hover:underline" to={'/members/' + item.memberId}>
                      {item.memberName}
                    </Link>
                  </Td>
                  <Td>
                    <Link className="hover:underline" to={'/members/' + item.referrerId}>
                      {item.referrerName}
                    </Link>
                  </Td>
                  <Td>{formatDate(item.joinedAt)}</Td>
                  <Td>
                    <Badge color={color}>{item.bonusDays ? `${label}: +${item.bonusDays} days` : label}</Badge>
                  </Td>
                  <Td>
                    {item.state === 'READY' && (
                      <Button
                        size="sm"
                        disabled={!saved || reward.isPending}
                        loading={reward.isPending && reward.variables === item.memberId}
                        onClick={() => reward.mutate(item.memberId)}
                      >
                        Give {saved || ''} days
                      </Button>
                    )}
                  </Td>
                </tr>
              );
            })}
          </Table>
        ) : (
          <Empty title="No referrals yet">Choose “Referred by” when you add a member.</Empty>
        )}
      </Card>
    </>
  );
}

export function ChallengesPage() {
  const cache = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [board, setBoard] = useState<Challenge | null>(null);
  const [ending, setEnding] = useState<Challenge | null>(null);
  const list = useQuery({
    queryKey: ['challenges'],
    queryFn: () => api.get<Challenge[]>('/admin/challenges'),
  });
  const ranks = useQuery({
    queryKey: ['challenges', board?.id],
    queryFn: () => api.get<ChallengeRank[]>('/admin/challenges/' + board!.id + '/leaderboard'),
    enabled: Boolean(board),
  });
  const refresh = () => cache.invalidateQueries({ queryKey: ['challenges'] });
  const create = useMutation({
    mutationFn: async (form: FormData) => {
      const input = ChallengeInput.safeParse({
        name: form.get('name'),
        startsOn: form.get('startsOn'),
        endsOn: form.get('endsOn'),
        targetVisits: Number(form.get('targetVisits')),
      });
      if (!input.success) throw new Error(input.error.issues[0]?.message);
      return api.post('/admin/challenges', input.data);
    },
    onSuccess: async () => {
      await refresh();
      setAdding(false);
    },
  });
  const archive = useMutation({
    mutationFn: (id: string) => api.post('/admin/challenges/' + id + '/archive'),
    onSuccess: async () => {
      await refresh();
      setEnding(null);
    },
  });
  const today = todayISO();
  return (
    <>
      <PageHeader
        title="Challenges"
        subtitle="Members compete on days visited. Running challenges appear in the member app."
        actions={
          <Button
            onClick={() => {
              create.reset();
              setAdding(true);
            }}
          >
            <LuPlus aria-hidden /> New challenge
          </Button>
        }
      />
      <Card>
        {list.error ? (
          <ErrorBox error={list.error} />
        ) : !list.data ? (
          <Loading />
        ) : !list.data.length ? (
          <Empty title="No challenges yet">Start one, for example 20 visits in 30 days.</Empty>
        ) : (
          <Table head={['Challenge', 'Period', 'Target', 'Status', '']}>
            {list.data.map((item) => (
              <tr key={item.id}>
                <Td className="font-medium">{item.name}</Td>
                <Td>
                  {formatDate(item.startsOn)} – {formatDate(item.endsOn)}
                </Td>
                <Td>{item.targetVisits} visits</Td>
                <Td>
                  {item.startsOn > today ? (
                    <Badge color="blue">Upcoming</Badge>
                  ) : item.endsOn < today ? (
                    <Badge color="slate">Finished</Badge>
                  ) : (
                    <Badge color="green">Running</Badge>
                  )}
                </Td>
                <Td>
                  <div className="flex gap-1">
                    <Button size="sm" variant="secondary" onClick={() => setBoard(item)}>
                      Leaderboard
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        archive.reset();
                        setEnding(item);
                      }}
                    >
                      Remove
                    </Button>
                  </div>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Modal open={adding} title="New challenge" onClose={() => !create.isPending && setAdding(false)}>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            create.mutate(new FormData(event.currentTarget));
          }}
        >
          <Field label="Name">
            <Input name="name" required minLength={3} maxLength={100} placeholder="January consistency" />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Starts">
              <Input name="startsOn" type="date" defaultValue={today} required />
            </Field>
            <Field label="Ends">
              <Input name="endsOn" type="date" min={today} required />
            </Field>
          </div>
          <Field label="Target visits" hint="One visit is counted per day">
            <Input name="targetVisits" type="number" min={1} max={366} defaultValue={12} required />
          </Field>
          {create.error && <ErrorBox error={create.error} />}
          <Button loading={create.isPending}>Start challenge</Button>
        </form>
      </Modal>
      <Modal open={Boolean(board)} title={board?.name ?? 'Leaderboard'} onClose={() => setBoard(null)}>
        {ranks.error ? (
          <ErrorBox error={ranks.error} />
        ) : !ranks.data ? (
          <Loading />
        ) : (
          <Table head={['Rank', 'Member', 'Visits']} empty={!ranks.data.length}>
            {ranks.data.map((row) => (
              <tr key={row.memberId}>
                <Td>{row.rank}</Td>
                <Td>{row.name}</Td>
                <Td>
                  {row.visits} {board && row.visits >= board.targetVisits && <Badge color="green">Target met</Badge>}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Modal>
      <Modal open={Boolean(ending)} title="Remove challenge" onClose={() => !archive.isPending && setEnding(null)}>
        <div className="space-y-4">
          <p>Remove {ending?.name}? Members will no longer see it. Attendance records stay as they are.</p>
          {archive.error && <ErrorBox error={archive.error} />}
          <Button variant="danger" loading={archive.isPending} onClick={() => ending && archive.mutate(ending.id)}>
            Remove challenge
          </Button>
        </div>
      </Modal>
    </>
  );
}
