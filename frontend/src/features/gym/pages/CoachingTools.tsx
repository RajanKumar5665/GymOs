import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LuSearch, LuTrash2 } from 'react-icons/lu';
import {
  FoodInput,
  TemplateAssignment,
  type CoachingFood,
  type CoachingJournal,
  type CoachingTemplate,
  type DietJournalEntry,
  type CoachingMember,
  type TrainerAssignment,
  type WorkoutJournalEntry,
} from '@gymos/shared';
import { Button, Empty, ErrorBox, Field, Input, Loading, Modal, Select } from '../../../components/ui';
import { api } from '../../../lib/api';
import { todayISO } from '../../../lib/format';

export type CoachingTool = 'foods' | 'templates' | 'journal' | 'trainer';
const foodPath = '/admin/coaching/diet/foods';
const templateKey = ['coaching-templates'];
const nutritionFields = [
  ['kcal', 'Calories (kcal)'],
  ['proteinG', 'Protein (g)'],
  ['carbsG', 'Carbs (g)'],
  ['fatG', 'Fat (g)'],
] as const;

export function CoachingTools({
  tool,
  module,
  memberId,
  onClose,
}: {
  tool: CoachingTool;
  module: 'workouts' | 'diet';
  memberId: string;
  onClose: () => void;
}) {
  const path = '/admin/coaching/' + module;
  return (
    <Modal
      open
      wide
      title={
        {
          foods: 'Food library',
          journal: 'Member journal',
          templates: 'Plan templates',
          trainer: 'Assigned trainer',
        }[tool]
      }
      onClose={onClose}
    >
      {tool === 'foods' ? (
        <FoodLibrary />
      ) : tool === 'templates' ? (
        <Templates path={path} memberId={memberId} />
      ) : tool === 'trainer' ? (
        <TrainerForm memberId={memberId} />
      ) : (
        <Journal path={path + '/members/' + memberId} />
      )}
    </Modal>
  );
}

function TrainerForm({ memberId }: { memberId: string }) {
  const path = '/admin/coaching/members/' + memberId + '/trainer';
  const cache = useQueryClient();
  const assignment = useQuery({
    queryKey: ['coaching-trainer', memberId],
    queryFn: () => api.get<TrainerAssignment>(path),
  });
  const [selection, setSelection] = useState<string>();
  const save = useMutation({
    mutationFn: (trainerId: string | null) => api.put(path, { trainerId }),
    onSuccess: () => cache.invalidateQueries({ queryKey: ['coaching-trainer', memberId] }),
  });
  if (assignment.error) return <ErrorBox error={assignment.error} />;
  if (!assignment.data) return <Loading />;
  const { trainerId, trainers } = assignment.data;
  const chosen = selection ?? trainerId ?? '';
  const unavailable = trainerId && !trainers.some((trainer) => trainer.id === trainerId);
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate(chosen || null);
      }}
    >
      <Field label="Trainer">
        <Select
          value={chosen}
          onChange={(event) => {
            setSelection(event.target.value);
            save.reset();
          }}
        >
          <option value="">Unassigned</option>
          {unavailable && (
            <option value={trainerId} disabled>
              Previously assigned trainer unavailable
            </option>
          )}
          {trainers.map((trainer) => (
            <option value={trainer.id} key={trainer.id}>
              {trainer.fullName}
            </option>
          ))}
        </Select>
      </Field>
      {!trainers.length && <p className="text-sm text-slate-600">Add an active trainer for this branch from Staff.</p>}
      {save.error && <ErrorBox error={save.error} />}
      {save.isSuccess && <p role="status">Trainer assignment saved.</p>}
      <Button disabled={chosen === (trainerId ?? '')} loading={save.isPending}>
        Save assignment
      </Button>
    </form>
  );
}

function FoodLibrary() {
  const cache = useQueryClient();
  const [search, setSearch] = useState('');
  const foods = useQuery({
    queryKey: ['coaching-foods'],
    queryFn: () => api.get<CoachingFood[]>(foodPath),
  });
  const add = useMutation({
    mutationFn: (form: FormData) =>
      api.post(
        foodPath,
        FoodInput.parse({
          name: form.get('name'),
          serving: form.get('serving'),
          ...Object.fromEntries(nutritionFields.map(([field]) => [field, Number(form.get(field))])),
        }),
      ),
    onSuccess: () => cache.invalidateQueries({ queryKey: ['coaching-foods'] }),
  });
  const rows = foods.data?.filter((food) => food.name.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <div className="space-y-4">
      <form
        className="space-y-3 rounded-lg border border-slate-200 p-3"
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          add.mutate(new FormData(form), { onSuccess: () => form.reset() });
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Food name">
            <Input name="name" required minLength={2} maxLength={120} />
          </Field>
          <Field label="Standard portion">
            <Input name="serving" required minLength={2} maxLength={80} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {nutritionFields.map(([field, label]) => (
            <Field key={field} label={label}>
              <Input name={field} type="number" min="0" step="0.1" required />
            </Field>
          ))}
        </div>
        {add.error && <ErrorBox error={add.error} />}
        <Button loading={add.isPending}>Save food</Button>
      </form>
      <Field label="Search foods">
        <Input value={search} onChange={(event) => setSearch(event.target.value)} />
      </Field>
      {foods.error ? (
        <ErrorBox error={foods.error} />
      ) : !rows ? (
        <Loading />
      ) : !rows.length ? (
        <Empty title="No matching foods" />
      ) : (
        <ul className="max-h-72 divide-y divide-slate-200 overflow-y-auto">
          {rows.map((food) => (
            <li key={food.id} className="py-2 text-sm">
              <strong>{food.name}</strong> · {food.serving} · {food.kcal} kcal · {food.proteinG} g protein ·{' '}
              {food.carbsG} g carbs · {food.fatG} g fat
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-slate-600">
        Starter values are estimates per listed portion. Add a custom entry for your recipe.
      </p>
    </div>
  );
}

function Templates({ path, memberId }: { path: string; memberId: string }) {
  const cache = useQueryClient();
  const [template, setTemplate] = useState('');
  const [confirmedDelete, setConfirmedDelete] = useState(false);
  const [search, setSearch] = useState('');
  const [submittedSearch, setSubmittedSearch] = useState('');
  const [selected, setSelected] = useState<CoachingMember[]>([]);
  const data = useQuery({
    queryKey: [...templateKey, path],
    queryFn: () => api.get<CoachingTemplate[]>(path + '/templates'),
  });
  const members = useQuery({
    queryKey: ['coaching-member-search', submittedSearch],
    queryFn: () => api.get<CoachingMember[]>('/admin/coaching/members', { q: submittedSearch }),
    enabled: Boolean(submittedSearch),
  });
  const assign = useMutation({
    mutationFn: (form: FormData) =>
      api.post<{ assigned: number; alreadyAssigned: number }>(
        path + '/templates/' + template + '/assign',
        TemplateAssignment.parse({
          startsOn: form.get('startsOn'),
          endsOn: form.get('endsOn'),
          memberIds: [memberId, ...selected.map((item) => item.id)],
        }),
      ),
    onSuccess: () => cache.invalidateQueries({ queryKey: ['coaching'] }),
  });
  const remove = useMutation({
    mutationFn: () => api.del(path + '/templates/' + template),
    onSuccess: async () => {
      setTemplate('');
      setConfirmedDelete(false);
      await cache.invalidateQueries({ queryKey: templateKey });
    },
  });
  if (data.error) return <ErrorBox error={data.error} />;
  if (!data.data) return <Loading />;
  if (!data.data.length)
    return <Empty title="No templates yet">Use Save as template on an assigned plan to reuse it here.</Empty>;
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        assign.mutate(new FormData(event.currentTarget));
      }}
    >
      <Field label="Template">
        <Select
          required
          value={template}
          onChange={(event) => {
            setTemplate(event.target.value);
            setConfirmedDelete(false);
            assign.reset();
            remove.reset();
          }}
        >
          <option value="">Choose a template</option>
          {data.data.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </Select>
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Starts on">
          <Input name="startsOn" type="date" defaultValue={todayISO()} required />
        </Field>
        <Field label="Ends on">
          <Input name="endsOn" type="date" required />
        </Field>
      </div>
      <p className="text-sm text-slate-700">Assign to this member and any additional members selected below.</p>
      <div className="flex items-end gap-2">
        <div className="flex-1">
          <Field label="Find additional members">
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  setSubmittedSearch(search.trim());
                }
              }}
            />
          </Field>
        </div>
        <Button type="button" variant="secondary" onClick={() => setSubmittedSearch(search.trim())}>
          <LuSearch aria-hidden /> Search
        </Button>
      </div>
      {members.error && <ErrorBox error={members.error} />}
      {members.isFetching && <Loading />}
      {members.data && (
        <div className="max-h-36 space-y-1 overflow-y-auto">
          {members.data
            .filter((item) => item.id !== memberId && !selected.some(({ id }) => id === item.id))
            .map((item) => (
              <Button
                key={item.id}
                type="button"
                size="sm"
                variant="ghost"
                disabled={selected.length >= 49}
                onClick={() => {
                  setSelected([...selected, item]);
                  assign.reset();
                }}
              >
                Add {item.fullName} · {item.phone}
              </Button>
            ))}
        </div>
      )}
      {selected.map((item) => (
        <Button
          type="button"
          size="sm"
          variant="secondary"
          key={item.id}
          onClick={() => {
            setSelected(selected.filter(({ id }) => id !== item.id));
            assign.reset();
          }}
        >
          <LuTrash2 aria-hidden /> Remove {item.fullName}
        </Button>
      ))}
      {assign.error && <ErrorBox error={assign.error} />}
      {remove.error && <ErrorBox error={remove.error} />}
      {assign.data && (
        <p role="status">
          {assign.data.assigned} new assignments.
          {!!assign.data.alreadyAssigned &&
            ' ' + assign.data.alreadyAssigned + ' already had this template for these dates.'}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button disabled={!template || assign.isSuccess} loading={assign.isPending}>
          Assign template
        </Button>
        {template && (
          <Button
            type="button"
            variant={confirmedDelete ? 'danger' : 'ghost'}
            loading={remove.isPending}
            onClick={() => {
              if (confirmedDelete) remove.mutate();
              else setConfirmedDelete(true);
            }}
          >
            {confirmedDelete ? 'Confirm template deletion' : 'Delete template'}
          </Button>
        )}
      </div>
    </form>
  );
}

function Journal({ path }: { path: string }) {
  const [date, setDate] = useState('');
  const journal = useQuery({
    queryKey: ['coaching-journal', path, date],
    queryFn: () => api.get<CoachingJournal<DietJournalEntry | WorkoutJournalEntry>>(path + '/journal', { date }),
  });
  const entries = journal.data?.entries.filter(
    (entry) =>
      !('kind' in entry) || (entry.kind === 'MEAL' ? entry.eaten : entry.kind !== 'FOOD' || entry.servings > 0),
  );
  return (
    <div className="space-y-4">
      <Field label="Journal date">
        <Input
          type="date"
          value={date || journal.data?.date || ''}
          max={journal.data?.today ?? todayISO()}
          onChange={(event) => setDate(event.target.value)}
        />
      </Field>
      {journal.error ? (
        <ErrorBox error={journal.error} />
      ) : !entries ? (
        <Loading />
      ) : !entries.length ? (
        <Empty title="No journal entries for this date" />
      ) : (
        <ul className="divide-y divide-slate-200">
          {entries.map((entry) => {
            if ('kind' in entry) {
              if (entry.kind === 'WATER')
                return (
                  <li className="py-2" key="water">
                    Water · {entry.ml} mL
                  </li>
                );
              if (entry.kind === 'FOOD')
                return (
                  <li className="py-2" key={entry.foodId}>
                    {entry.food.name} · {entry.servings} portions
                  </li>
                );
              return (
                <li className="py-2" key={entry.planId + ':' + entry.meal}>
                  {entry.mealName} · Eaten
                </li>
              );
            }
            return (
              <li className="py-2" key={[entry.planId, entry.exercise, entry.set].join(':')}>
                {entry.exerciseName} · Set {entry.set} · {entry.reps} reps · {entry.weightKg} kg
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
