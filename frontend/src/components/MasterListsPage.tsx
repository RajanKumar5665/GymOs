import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, errorMessage } from '../lib/api';
import { Button, Card, ErrorBox, Field, Input, Loading, PageHeader, Select, Table, Td } from './ui';

interface Definition {
  code: string;
  name: string;
  engineBacked: boolean;
}
interface Value {
  code: string;
  labels: { en: string; hi?: string };
  sortOrder: number;
  active: boolean;
  metadata: Record<string, unknown>;
}
const blank: Value = { code: '', labels: { en: '' }, sortOrder: 100, active: true, metadata: {} };

export function MasterListsPage({ platform = false, editable }: { platform?: boolean; editable: boolean }) {
  const base = platform ? '/platform/master-templates' : '/admin/master-lists';
  const cache = useQueryClient();
  const lists = useQuery({ queryKey: [base], queryFn: () => api.get<Definition[]>(base) });
  const [selected, setSelected] = useState('');
  const [fixedView, setFixedView] = useState(false);
  const [draft, setDraft] = useState<Value | null>(null);
  const [usageCode, setUsageCode] = useState('');
  const [syncMessage, setSyncMessage] = useState('');
  const list = selected || lists.data?.[0]?.code || '';
  const definition = lists.data?.find((item) => item.code === list);
  const path = `${base}/${list}/values`;
  const results = useQuery({ queryKey: [path], queryFn: () => api.get<Value[]>(path), enabled: !!list && !fixedView });
  const usage = useQuery({
    queryKey: [path, usageCode],
    queryFn: () => api.get<{ members: number }>(`${path}/${usageCode}/usage`),
    enabled: !platform && !!usageCode && !fixedView,
  });
  const fixed = useQuery({
    queryKey: [base, 'fixed'],
    queryFn: () => api.get<Record<string, string[]>>(`${base}/fixed`),
    enabled: fixedView && !platform,
  });
  const save = useMutation({
    mutationFn: (value: Value) =>
      api.put<Value>(`${path}/${value.code}`, {
        labels: value.labels,
        sortOrder: value.sortOrder,
        active: value.active,
        metadata: value.metadata,
      }),
    onSuccess: () => {
      setDraft(null);
      void cache.invalidateQueries({ queryKey: [path] });
    },
  });
  const reorder = useMutation({
    mutationFn: (codes: string[]) => api.post(`${base}/${list}/reorder`, { codes }),
    onSuccess: () => cache.invalidateQueries({ queryKey: [path] }),
  });
  const sync = useMutation({
    mutationFn: () => api.post<{ added: number }>(`${base}/sync`),
    onSuccess: (result) => {
      setSyncMessage(`${result.added} new values added.`);
      void cache.invalidateQueries({ queryKey: [path] });
    },
  });
  function move(index: number, offset: number) {
    const codes = results.data?.map((value) => value.code) ?? [];
    const first = codes[index];
    const second = codes[index + offset];
    if (!first || !second) return;
    codes[index] = second;
    codes[index + offset] = first;
    reorder.mutate(codes);
  }
  const error = lists.error ?? results.error ?? fixed.error ?? usage.error ?? save.error ?? sync.error ?? reorder.error;

  return (
    <>
      <PageHeader title={platform ? 'Master templates' : 'Master lists'} />
      {error && <ErrorBox error={errorMessage(error)} />}
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="List">
            <Select
              value={list}
              onChange={(event) => {
                setSelected(event.target.value);
                setFixedView(false);
                setUsageCode('');
                setDraft(null);
              }}
            >
              {lists.data?.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.name}
                </option>
              ))}
            </Select>
          </Field>
          {!platform && (
            <Button variant="secondary" onClick={() => setFixedView(!fixedView)}>
              {fixedView ? 'Editable lists' : 'Fixed statuses'}
            </Button>
          )}
          {!platform && editable && !fixedView && (
            <Button variant="secondary" loading={sync.isPending} onClick={() => sync.mutate()}>
              Add missing defaults
            </Button>
          )}
          {editable && !fixedView && definition && !definition.engineBacked && (
            <Button onClick={() => setDraft(blank)}>Add value</Button>
          )}
        </div>
        {syncMessage && (
          <p className="my-2 text-sm" role="status">
            {syncMessage}
          </p>
        )}
        {fixedView ? (
          fixed.isLoading ? (
            <Loading />
          ) : (
            Object.entries(fixed.data ?? {}).map(([name, codes]) => (
              <div className="my-3" key={name}>
                <h2 className="font-semibold capitalize">{name}</h2>
                <p>{codes.join(', ')}</p>
              </div>
            ))
          )
        ) : results.isLoading ? (
          <Loading />
        ) : (
          <Table head={['Code', 'English', 'Hindi', 'Active', 'Actions']} empty={!results.data?.length}>
            {results.data?.map((value, index) => (
              <tr key={value.code}>
                <Td>{value.code}</Td>
                <Td>{value.labels.en}</Td>
                <Td>{value.labels.hi || '—'}</Td>
                <Td>{value.active ? 'Yes' : 'No'}</Td>
                <Td>
                  <div className="flex flex-wrap gap-2">
                    {editable && (
                      <Button variant="secondary" size="sm" onClick={() => setDraft(value)}>
                        Edit
                      </Button>
                    )}
                    {!platform && (
                      <Button variant="secondary" size="sm" onClick={() => setUsageCode(value.code)}>
                        Usage
                      </Button>
                    )}
                    {!platform && editable && (
                      <>
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={index === 0 || reorder.isPending}
                          aria-label={`Move ${value.code} up`}
                          onClick={() => move(index, -1)}
                        >
                          ↑
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={index === (results.data?.length ?? 0) - 1 || reorder.isPending}
                          aria-label={`Move ${value.code} down`}
                          onClick={() => move(index, 1)}
                        >
                          ↓
                        </Button>
                      </>
                    )}
                  </div>
                </Td>
              </tr>
            ))}
          </Table>
        )}
        {usage.data && !fixedView && (
          <p role="status" className="mt-2 text-sm">
            {usageCode} is used by {usage.data.members} member records.
          </p>
        )}
      </Card>
      {draft && (
        <form
          className="mt-4 max-w-xl"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate(draft);
          }}
        >
          <Card title={results.data?.some((value) => value.code === draft.code) ? 'Edit value' : 'New value'}>
            <div className="space-y-3">
              <Field label="Code">
                <Input
                  required
                  pattern="[A-Z][A-Z0-9_]{1,39}"
                  value={draft.code}
                  readOnly={results.data?.some((value) => value.code === draft.code)}
                  onChange={(event) => setDraft({ ...draft, code: event.target.value.toUpperCase() })}
                />
              </Field>
              <Field label="English label">
                <Input
                  required
                  maxLength={120}
                  value={draft.labels.en}
                  onChange={(event) => setDraft({ ...draft, labels: { ...draft.labels, en: event.target.value } })}
                />
              </Field>
              <Field label="Hindi label">
                <Input
                  maxLength={120}
                  value={draft.labels.hi ?? ''}
                  onChange={(event) =>
                    setDraft({ ...draft, labels: { ...draft.labels, hi: event.target.value || undefined } })
                  }
                />
              </Field>
              <Field label="Sort order">
                <Input
                  type="number"
                  required
                  min={0}
                  max={100000}
                  value={draft.sortOrder}
                  onChange={(event) => setDraft({ ...draft, sortOrder: Number(event.target.value) })}
                />
              </Field>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={draft.active}
                  onChange={(event) => setDraft({ ...draft, active: event.target.checked })}
                />
                Active
              </label>
              <div className="flex gap-2">
                <Button type="submit" loading={save.isPending}>
                  Save value
                </Button>
                <Button variant="secondary" onClick={() => setDraft(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          </Card>
        </form>
      )}
    </>
  );
}
