import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge, Button, Card, ErrorBox, Field, Input, Loading, Select, Table, Td } from '../../components/ui';
import { api, errorMessage } from '../../lib/api';

type Mode = 'SHARED' | 'DEDICATED';
interface Move {
  id: string;
  state: 'QUEUED' | 'COPYING' | 'COMPLETE' | 'FAILED';
  toMode: Mode;
  reason: string;
  failure: string | null;
  repair: boolean;
  verification: Record<string, { rows: number; totalsPaise: Record<string, string> }> | null;
}
interface Residency {
  mode: Mode;
  profile: string | null;
  hostname: string | null;
  profiles: string[];
  manualConnections: { profile: string; label: string }[];
  readOnly: boolean;
  moves: Move[];
}
const pending = (move: Move) => move.state === 'QUEUED' || move.state === 'COPYING';

export function DataResidencyPanel({ tenantId, canMove }: { tenantId: string; canMove: boolean }) {
  const path = `/platform/tenants/${tenantId}/residency`;
  const key = [path];
  const cache = useQueryClient();
  const state = useQuery({
    queryKey: key,
    queryFn: () => api.get<Residency>(path),
    refetchInterval: (query) => (query.state.data?.moves.some(pending) ? 1500 : false),
  });
  const [operation, setOperation] = useState<'move' | 'repair'>('move');
  const [profile, setProfile] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [reason, setReason] = useState('');
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<unknown>();
  const mode = operation === 'repair' || state.data?.mode === 'SHARED' ? 'DEDICATED' : 'SHARED';
  const test = useMutation({
    mutationFn: (name: string) => api.post<{ initialized: boolean }>(`${path}/test-connection`, { profile: name }),
  });
  const move = useMutation({
    mutationFn: () =>
      api.post<Move>(`${path}/move`, {
        mode,
        profile: mode === 'DEDICATED' ? profile : undefined,
        confirmHostname: confirmation,
        reason,
        repair: operation === 'repair',
      }),
    onSuccess: (attempt) => {
      cache.setQueryData<Residency>(
        key,
        (previous) => previous && { ...previous, moves: [attempt, ...previous.moves] },
      );
      setConfirmation('');
      setReason('');
      void cache.invalidateQueries({ queryKey: key });
    },
  });
  const blocking = state.data?.moves.some(pending);
  const options = [
    ...(state.data?.manualConnections ?? []),
    ...(state.data?.profiles ?? []).map((name) => ({ profile: name, label: name })),
  ];
  const allowed = canMove && !blocking && (mode === 'SHARED' || options.length > 0);
  const error = state.error ?? move.error ?? test.error ?? saveError;

  return (
    <Card title="Data residency" className="mb-4">
      {error ? <ErrorBox error={errorMessage(error)} /> : null}
      {state.isLoading && <Loading />}
      {state.data && (
        <>
          <p className="mb-3 text-sm">
            Storage <Badge color="slate">{state.data.mode}</Badge>{' '}
            {options.find((item) => item.profile === state.data?.profile)?.label ?? state.data.profile}
          </p>
          {state.data.readOnly && (
            <p role="status" className="mb-3 text-sm">
              The gym can read its records while the move is verified.
            </p>
          )}
          {canMove && !blocking && mode === 'DEDICATED' && (
            <div className="mb-4 max-w-xl">
              {!adding ? (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setSaveError(undefined);
                    setAdding(true);
                  }}
                >
                  Add dedicated connection
                </Button>
              ) : (
                <form
                  className="grid gap-3 rounded-lg border border-slate-200 p-4"
                  onSubmit={async (event) => {
                    event.preventDefault();
                    const form = event.currentTarget;
                    const fields = new FormData(form);
                    setSaving(true);
                    setSaveError(undefined);
                    try {
                      const connection = await api.post<Residency['manualConnections'][number]>(path + '/connections', {
                        label: fields.get('label'),
                        databaseUrl: fields.get('databaseUrl'),
                      });
                      cache.setQueryData<Residency>(
                        key,
                        (previous) =>
                          previous && {
                            ...previous,
                            manualConnections: [connection, ...(previous.manualConnections ?? [])],
                          },
                      );
                      form.reset();
                      setProfile(connection.profile);
                      test.reset();
                      setAdding(false);
                      void cache.invalidateQueries({ queryKey: key });
                    } catch (failure) {
                      setSaveError(failure);
                    } finally {
                      setSaving(false);
                    }
                  }}
                >
                  <p className="text-sm text-slate-600">
                    Prepare the database manually for gym ID <code>{tenantId}</code>, then paste its{' '}
                    <code>gymos_app</code> URL.
                  </p>
                  <Field label="Connection name">
                    <Input
                      name="label"
                      defaultValue="Dedicated database"
                      minLength={2}
                      maxLength={80}
                      required
                      disabled={saving}
                    />
                  </Field>
                  <Field label="PostgreSQL connection string">
                    <Input
                      type="password"
                      name="databaseUrl"
                      autoComplete="new-password"
                      spellCheck={false}
                      maxLength={2048}
                      required
                      disabled={saving}
                    />
                  </Field>
                  <div className="flex flex-wrap gap-2">
                    <Button type="submit" size="sm" loading={saving}>
                      Verify and save
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={saving}
                      onClick={() => {
                        setSaveError(undefined);
                        setAdding(false);
                      }}
                    >
                      Cancel
                    </Button>
                  </div>
                </form>
              )}
            </div>
          )}
          {canMove && !blocking && (
            <form
              className="mb-4 grid gap-3 max-w-xl"
              onSubmit={(event) => {
                event.preventDefault();
                move.mutate();
              }}
            >
              <Field label="Operation">
                <Select
                  value={operation}
                  onChange={(event) => {
                    setOperation(event.target.value as typeof operation);
                    test.reset();
                  }}
                >
                  <option value="move">Move to {state.data.mode === 'SHARED' ? 'dedicated' : 'shared'} storage</option>
                  {state.data.mode === 'DEDICATED' && (
                    <option value="repair">Verify and repair dedicated pointer</option>
                  )}
                </Select>
              </Field>
              {mode === 'DEDICATED' && (
                <>
                  <Field label="Database profile">
                    <Select
                      value={profile}
                      onChange={(event) => {
                        setProfile(event.target.value);
                        test.reset();
                      }}
                    >
                      <option value="">Select a profile</option>
                      {options.map((value) => (
                        <option key={value.profile} value={value.profile}>
                          {value.label}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  {!options.length && (
                    <p className="text-sm text-slate-600">Add a prepared dedicated database connection to continue.</p>
                  )}
                  <div>
                    <Button
                      variant="secondary"
                      size="sm"
                      type="button"
                      disabled={!profile || saving}
                      loading={test.isPending}
                      onClick={() => test.mutate(profile)}
                    >
                      Test connection
                    </Button>
                  </div>
                  {test.data && (
                    <p role="status" className="text-sm">
                      Connection verified.{' '}
                      {test.data.initialized ? 'Database identity found.' : 'The worker will initialize this database.'}
                    </p>
                  )}
                </>
              )}
              {allowed && (
                <>
                  <Field label={`Type ${state.data.hostname ?? 'the gym hostname'} to confirm`}>
                    <Input required value={confirmation} onChange={(event) => setConfirmation(event.target.value)} />
                  </Field>
                  <Field label="Reason">
                    <Input
                      required
                      minLength={3}
                      maxLength={500}
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                    />
                  </Field>
                  <div>
                    <Button
                      type="submit"
                      loading={move.isPending}
                      disabled={
                        confirmation.trim().toLowerCase() !== state.data.hostname ||
                        reason.trim().length < 3 ||
                        saving ||
                        (mode === 'DEDICATED' && !profile)
                      }
                    >
                      {operation === 'repair' ? 'Verify and repair pointer' : 'Queue data move'}
                    </Button>
                  </div>
                </>
              )}
            </form>
          )}
          {!!state.data.moves.length && (
            <Table head={['Operation', 'Status', 'Reason', 'Verification']} empty={false}>
              {state.data.moves.map((item) => (
                <tr key={item.id}>
                  <Td>{item.repair ? 'Repair pointer' : `Move to ${item.toMode.toLowerCase()}`}</Td>
                  <Td>
                    <Badge color={item.state === 'FAILED' ? 'red' : item.state === 'COMPLETE' ? 'green' : 'amber'}>
                      {item.state}
                    </Badge>
                  </Td>
                  <Td>{item.reason}</Td>
                  <Td>
                    {item.failure ??
                      (item.verification ? (
                        <details>
                          <summary>{Object.keys(item.verification).length} tables verified</summary>
                          {Object.entries(item.verification).map(([table, summary]) => (
                            <p key={table}>
                              {table} — {summary.rows} rows
                              {Object.entries(summary.totalsPaise).map(([column, total]) => (
                                <span key={column}>
                                  {' '}
                                  · {column} {total}
                                </span>
                              ))}
                            </p>
                          ))}
                        </details>
                      ) : item.repair && item.state === 'COMPLETE' ? (
                        'Database identity verified'
                      ) : (
                        '—'
                      ))}
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </>
      )}
    </Card>
  );
}
