import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LuArchive, LuCopy, LuLibraryBig, LuPencil, LuPlus, LuTrash2 } from 'react-icons/lu';
import { CoachingPlanInput, ExerciseInput, type CoachingPlan, type Exercise, type PlanKind } from '@gymos/shared';
import { Button, Card, Empty, ErrorBox, Field, Input, Loading, Modal, Select, Textarea } from '../../../components/ui';
import { api } from '../../../lib/api';
import { formatDate, todayISO } from '../../../lib/format';
import { CoachingTools, type CoachingTool } from './CoachingTools';
import { useGym } from '../GymApp';

const KIND = {
  WORKOUT: { path: 'workouts', label: 'Workout plans' },
  DIET: { path: 'diet', label: 'Nutrition plans' },
  TRAINING: { path: 'training', label: 'Training packs' },
} as const;
const exercisesPath = '/admin/coaching/workouts/exercises';

export function MemberCoaching({ memberId, kind }: { memberId: string; kind: PlanKind }) {
  const cache = useQueryClient();
  const { can } = useGym();
  const [adding, setAdding] = useState(false);
  const [replacing, setReplacing] = useState<CoachingPlan>();
  const [exerciseForm, setExerciseForm] = useState(false);
  const [archive, setArchive] = useState<CoachingPlan>();
  const [session, setSession] = useState<CoachingPlan>();
  const [tool, setTool] = useState<CoachingTool>();
  const path = '/admin/coaching/' + KIND[kind].path + '/members/' + memberId;
  const plans = useQuery({
    queryKey: ['coaching', path],
    queryFn: () => api.get<CoachingPlan[]>(path),
  });
  const library = useQuery({
    queryKey: ['exercise-library'],
    queryFn: () => api.get<Exercise[]>(exercisesPath),
    enabled: kind === 'WORKOUT',
  });
  const refresh = () => cache.invalidateQueries({ queryKey: ['coaching', path] });
  const changes = useMutation({
    mutationFn: ({ tail, body, replace }: { tail: string; body?: unknown; replace?: boolean }) =>
      replace ? api.put(path + tail, body) : api.post(path + tail, body),
    onSuccess: async () => {
      await refresh();
      setAdding(false);
      setReplacing(undefined);
      setArchive(undefined);
      setSession(undefined);
      await cache.invalidateQueries({ queryKey: ['coaching-templates'] });
    },
  });
  const addExercise = useMutation({
    mutationFn: (form: FormData) =>
      api.post(
        exercisesPath,
        ExerciseInput.parse({
          ...Object.fromEntries(form),
          videoUrl: form.get('videoUrl') || undefined,
        }),
      ),
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: ['exercise-library'] });
      setExerciseForm(false);
    },
  });
  const open = (next: () => void) => {
    changes.reset();
    next();
  };
  return (
    <>
      <Card
        title={KIND[kind].label}
        actions={
          <div className="flex flex-wrap gap-2">
            {kind !== 'TRAINING' && (
              <>
                <Button variant="secondary" size="sm" onClick={() => setTool('templates')}>
                  <LuCopy aria-hidden /> Templates
                </Button>
                <Button variant="secondary" size="sm" onClick={() => setTool('journal')}>
                  Member journal
                </Button>
                {can('members.write') && (
                  <Button variant="secondary" size="sm" onClick={() => setTool('trainer')}>
                    Assign trainer
                  </Button>
                )}
              </>
            )}
            {kind === 'DIET' && (
              <Button variant="secondary" size="sm" onClick={() => setTool('foods')}>
                <LuLibraryBig aria-hidden /> Food library
              </Button>
            )}
            {kind === 'WORKOUT' && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  addExercise.reset();
                  setExerciseForm(true);
                }}
              >
                Add exercise
              </Button>
            )}
            <Button
              size="sm"
              disabled={kind === 'WORKOUT' && !library.data?.length}
              onClick={() => open(() => setAdding(true))}
            >
              <LuPlus aria-hidden /> Assign plan
            </Button>
          </div>
        }
      >
        {kind !== 'TRAINING' && (
          <section className="mb-4 rounded-2xl bg-[#17201b] p-4 text-white">
            <h3 className="font-bold">Assign a 7-day plan</h3>
            <p className="my-2 text-sm text-stone-200">
              {kind === 'DIET' ? 'Vegetarian Indian menu with four meals per day' : 'Strength, movement and rest days'}{' '}
              · Starts today
            </p>
            <div className="flex flex-wrap gap-2">
              {(['BEGINNER', 'GAIN', 'LOSS'] as const).map((goal) => (
                <button
                  key={goal}
                  type="button"
                  disabled={changes.isPending}
                  onClick={() => changes.mutate({ tail: '/weekly', body: { goal } })}
                  className="rounded-xl bg-lime-300 px-4 py-3 text-sm font-bold text-stone-950 hover:bg-lime-200 disabled:opacity-60"
                >
                  {goal === 'BEGINNER' ? 'Beginner' : goal === 'GAIN' ? 'Weight gain' : 'Weight loss'}
                </button>
              ))}
            </div>
            {changes.isSuccess && changes.variables.tail === '/weekly' && (
              <p role="status" className="mt-3 text-sm">
                {(changes.data as { alreadyAssigned: boolean }).alreadyAssigned
                  ? 'This plan is already active.'
                  : '7-day plan assigned.'}
              </p>
            )}
            {changes.error && changes.variables?.tail === '/weekly' && (
              <div className="mt-3">
                <ErrorBox error={changes.error} />
              </div>
            )}
          </section>
        )}
        {library.error && <ErrorBox error={library.error} />}
        {kind === 'WORKOUT' && library.data?.length === 0 && (
          <p className="mb-3 text-sm text-slate-600">Add an exercise to the library to build a workout plan.</p>
        )}
        {plans.error ? (
          <ErrorBox error={plans.error} />
        ) : plans.isPending ? (
          <Loading />
        ) : !plans.data.length ? (
          <Empty title="No plans assigned" />
        ) : (
          <ul className="divide-y divide-slate-200">
            {plans.data.map((plan) => (
              <li key={plan.id} className="flex flex-wrap items-start gap-4 py-4">
                <div className="min-w-48 flex-1">
                  <h3 className="font-semibold">
                    {plan.name}
                    {plan.personal ? ' (personal)' : ''}
                  </h3>
                  <p className="mt-1 text-sm text-slate-600">
                    {formatDate(plan.startsOn)} – {formatDate(plan.endsOn)}
                  </p>
                  <PlanDetails plan={plan} />
                </div>
                <div className="flex flex-wrap gap-2">
                  {kind !== 'TRAINING' && !plan.personal && (
                    <>
                      <Button variant="ghost" size="sm" onClick={() => open(() => setReplacing(plan))}>
                        <LuPencil aria-hidden /> Edit
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        loading={changes.isPending}
                        onClick={() => changes.mutate({ tail: '/' + plan.id + '/template' })}
                      >
                        <LuCopy aria-hidden /> Save as template
                      </Button>
                    </>
                  )}
                  {plan.details.kind === 'TRAINING' && plan.usedSessions < plan.details.totalSessions && (
                    <Button variant="secondary" size="sm" onClick={() => open(() => setSession(plan))}>
                      Log session
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" onClick={() => open(() => setArchive(plan))}>
                    <LuArchive aria-hidden /> Archive
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {changes.error && changes.variables?.tail !== '/weekly' && !adding && !replacing && !archive && !session && (
          <ErrorBox error={changes.error} />
        )}
        {changes.isSuccess && changes.variables.tail.endsWith('/template') && <p role="status">Template saved.</p>}
      </Card>
      <Modal
        open={exerciseForm}
        title="Add an exercise"
        onClose={() => {
          if (!addExercise.isPending) setExerciseForm(false);
        }}
      >
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            addExercise.mutate(new FormData(event.currentTarget));
          }}
        >
          <Field label="Exercise name">
            <Input name="name" minLength={2} maxLength={120} required />
          </Field>
          <Field label="Muscle group">
            <Input name="muscleGroup" placeholder="Example: Quadriceps" minLength={2} maxLength={120} required />
          </Field>
          <Field label="Instructions">
            <Textarea name="instructions" maxLength={1000} />
          </Field>
          <Field label="Exercise video (HTTPS URL)">
            <Input name="videoUrl" type="url" maxLength={500} />
          </Field>
          {addExercise.error && <ErrorBox error={addExercise.error} />}
          <Button loading={addExercise.isPending}>Save exercise</Button>
        </form>
      </Modal>
      {tool && kind !== 'TRAINING' && (
        <CoachingTools
          tool={tool}
          module={KIND[kind].path as 'workouts' | 'diet'}
          memberId={memberId}
          onClose={() => setTool(undefined)}
        />
      )}
      <Modal
        open={adding || Boolean(replacing)}
        title={replacing ? 'Edit assigned plan' : 'Assign plan'}
        wide
        onClose={() => {
          if (!changes.isPending) {
            setAdding(false);
            setReplacing(undefined);
          }
        }}
      >
        {(adding || replacing) && (
          <PlanForm
            key={replacing?.id ?? 'new'}
            kind={kind}
            initial={replacing}
            exercises={library.data ?? []}
            pending={changes.isPending}
            error={changes.error}
            onSubmit={(body) =>
              changes.mutate(replacing ? { tail: '/' + replacing.id, body, replace: true } : { tail: '', body })
            }
          />
        )}
      </Modal>
      <Modal
        open={Boolean(archive)}
        title="Archive plan"
        onClose={() => {
          if (!changes.isPending) setArchive(undefined);
        }}
      >
        <p className="mb-4 text-sm text-slate-600">{archive?.name} will be removed from the member's active plans.</p>
        {changes.error && <ErrorBox error={changes.error} />}
        <Button
          variant="danger"
          loading={changes.isPending}
          onClick={() => {
            if (archive) changes.mutate({ tail: '/' + archive.id + '/archive' });
          }}
        >
          Archive plan
        </Button>
      </Modal>
      <Modal
        open={Boolean(session)}
        title="Log training session"
        onClose={() => {
          if (!changes.isPending) setSession(undefined);
        }}
      >
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (session)
              changes.mutate({
                tail: '/' + session.id + '/sessions',
                body: Object.fromEntries(new FormData(event.currentTarget)),
              });
          }}
        >
          <Field label="Session date">
            <Input
              type="date"
              name="date"
              min={session?.startsOn}
              max={session?.endsOn}
              defaultValue={todayISO()}
              required
            />
          </Field>
          <Field label="Notes">
            <Textarea name="notes" maxLength={1000} />
          </Field>
          {changes.error && <ErrorBox error={changes.error} />}
          <Button loading={changes.isPending}>Log session</Button>
        </form>
      </Modal>
    </>
  );
}

function PlanDetails({ plan }: { plan: CoachingPlan }) {
  const details = plan.details;
  if (details.kind === 'TRAINING')
    return (
      <p className="mt-2 text-sm">
        {details.trainer} · {plan.usedSessions} / {details.totalSessions} used
      </p>
    );
  if (details.kind === 'DIET' && details.meals.some((meal) => meal.day)) {
    return (
      <div className="mt-3 space-y-1">
        <p className="mb-2 text-sm text-stone-600">{details.instructions}</p>
        {[1, 2, 3, 4, 5, 6, 7].map((day) => {
          const meals = details.meals.filter((meal) => !meal.day || meal.day === day);
          return (
            <details key={day} className="rounded-lg bg-stone-50 p-2 text-sm">
              <summary className="cursor-pointer font-semibold">
                Day {day} · {meals.length} meals · {Math.round(meals.reduce((sum, meal) => sum + meal.kcal, 0))} kcal
              </summary>
              {meals.map((meal, index) => (
                <p key={index} className="mt-2">
                  <strong>{meal.name}</strong> · {meal.foods} · {meal.kcal} kcal · {meal.proteinG} g protein
                </p>
              ))}
            </details>
          );
        })}
      </div>
    );
  }
  return (
    <ul className="mt-2 space-y-1 text-sm text-slate-600">
      {details.kind === 'WORKOUT'
        ? details.exercises.map((item, index) => (
            <li key={index}>
              Day {item.day} · {item.name} · {item.sets} × {item.reps}
              {item.notes && <span> · {item.notes}</span>}
            </li>
          ))
        : details.meals.map((item, index) => (
            <li key={index}>
              {item.name} · {item.foods} · {item.kcal} kcal · {item.proteinG} g protein
              {item.carbsG !== undefined && <> · {item.carbsG} g carbs</>}
              {item.fatG !== undefined && <> · {item.fatG} g fat</>}
            </li>
          ))}
    </ul>
  );
}

function PlanForm({
  kind,
  initial,
  exercises,
  pending,
  error,
  onSubmit,
}: {
  kind: PlanKind;
  initial?: CoachingPlan;
  exercises: Exercise[];
  pending: boolean;
  error: unknown;
  onSubmit: (input: CoachingPlanInput) => void;
}) {
  const initialExercises = initial?.details.kind === 'WORKOUT' ? initial.details.exercises : [];
  const initialMeals = initial?.details.kind === 'DIET' ? initial.details.meals : [];
  const [rows, setRows] = useState(() =>
    Array.from({ length: initialExercises.length || initialMeals.length || 1 }, (_, i) => i),
  );
  const [nextRow, setNextRow] = useState(rows.length);
  const [fieldError, setFieldError] = useState('');
  const foods = useQuery({
    queryKey: ['coaching-foods'],
    enabled: kind === 'DIET',
    queryFn: () => api.get<import('@gymos/shared').CoachingFood[]>('/admin/coaching/diet/foods'),
  });
  const [portions, setPortions] = useState<
    Record<
      number,
      {
        foods: string;
        kcal: number;
        proteinG: number;
        carbsG: number;
        fatG: number;
      }
    >
  >({});
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const base = {
          kind,
          name: data.get('name'),
          startsOn: data.get('startsOn'),
          endsOn: data.get('endsOn'),
        };
        const result = CoachingPlanInput.safeParse(
          kind === 'WORKOUT'
            ? {
                ...base,
                exercises: rows.map((row) => ({
                  exerciseId: data.get('exercise-' + row),
                  day: Number(data.get('day-' + row)),
                  sets: Number(data.get('sets-' + row)),
                  reps: Number(data.get('reps-' + row)),
                  notes: data.get('notes-' + row),
                })),
              }
            : kind === 'DIET'
              ? {
                  ...base,
                  instructions: data.get('instructions'),
                  meals: rows.map((row) => ({
                    day: Number(data.get('mealDay-' + row)) || undefined,
                    name: data.get('meal-' + row),
                    foods: data.get('foods-' + row),
                    kcal: Number(data.get('kcal-' + row)),
                    proteinG: Number(data.get('protein-' + row)),
                    carbsG: data.get('carbs-' + row) === '' ? undefined : Number(data.get('carbs-' + row)),
                    fatG: data.get('fat-' + row) === '' ? undefined : Number(data.get('fat-' + row)),
                  })),
                }
              : {
                  ...base,
                  trainer: data.get('trainer'),
                  totalSessions: Number(data.get('sessions')),
                  instructions: data.get('instructions'),
                },
        );
        if (!result.success) {
          setFieldError(result.error.issues[0]?.message ?? 'Check the plan fields');
          return;
        }
        setFieldError('');
        onSubmit(result.data);
      }}
    >
      <Field label="Plan name">
        <Input name="name" required minLength={2} maxLength={120} defaultValue={initial?.name} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Starts on">
          <Input type="date" name="startsOn" defaultValue={initial?.startsOn ?? todayISO()} required />
        </Field>
        <Field label="Ends on">
          <Input type="date" name="endsOn" defaultValue={initial?.endsOn} required />
        </Field>
      </div>
      {kind === 'TRAINING' ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Trainer">
            <Input name="trainer" required minLength={2} maxLength={120} />
          </Field>
          <Field label="Total sessions">
            <Input type="number" name="sessions" min={1} max={100} defaultValue={8} required />
          </Field>
        </div>
      ) : (
        <>
          {rows.map((row, index) => (
            <fieldset key={row} className="space-y-3 rounded-lg border border-slate-200 p-3">
              <legend className="px-2 text-sm font-semibold">
                {kind === 'WORKOUT' ? 'Exercise' : 'Meal'} {index + 1}
              </legend>
              {kind === 'WORKOUT' ? (
                <>
                  <Field label="Exercise">
                    <Select
                      required
                      defaultValue={
                        initialExercises[row]?.exerciseId ??
                        exercises.find((item) => item.name === initialExercises[row]?.name)?.id ??
                        ''
                      }
                      name={'exercise-' + row}
                    >
                      <option value="">Select exercise</option>
                      {exercises.map((item) => (
                        <option value={item.id} key={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <div className="grid grid-cols-3 gap-2">
                    <Field label="Day">
                      <Input
                        type="number"
                        min={1}
                        max={7}
                        required
                        defaultValue={initialExercises[row]?.day ?? 1}
                        name={'day-' + row}
                      />
                    </Field>
                    <Field label="Sets">
                      <Input
                        type="number"
                        min={1}
                        max={20}
                        required
                        defaultValue={initialExercises[row]?.sets ?? 3}
                        name={'sets-' + row}
                      />
                    </Field>
                    <Field label="Reps">
                      <Input
                        type="number"
                        min={1}
                        max={500}
                        required
                        defaultValue={initialExercises[row]?.reps ?? 12}
                        name={'reps-' + row}
                      />
                    </Field>
                  </div>
                  <Field label="Coaching notes">
                    <Input name={'notes-' + row} maxLength={1000} defaultValue={initialExercises[row]?.notes} />
                  </Field>
                </>
              ) : (
                <>
                  <Field label="Schedule">
                    <Select name={'mealDay-' + row} defaultValue={initialMeals[row]?.day ?? ''}>
                      <option value="">Every day</option>
                      {[1, 2, 3, 4, 5, 6, 7].map((day) => (
                        <option key={day} value={day}>
                          Day {day}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Meal name">
                    <Input
                      name={'meal-' + row}
                      required
                      minLength={2}
                      maxLength={120}
                      defaultValue={initialMeals[row]?.name}
                    />
                  </Field>
                  <Field label="Add a standard portion from the food library">
                    <Select
                      value=""
                      onChange={(event) => {
                        const food = foods.data?.find((item) => item.id === event.target.value);
                        if (!food) return;
                        const form = event.currentTarget.form;
                        if (!form) return;
                        const value = (name: string) =>
                          (form.elements.namedItem(name + '-' + row) as HTMLInputElement).value;
                        const label = food.name + ' (' + food.serving + ')';
                        const round = (number: number) => Math.round(number * 10) / 10;
                        const description = [value('foods'), label].filter(Boolean).join(', ');
                        if (description.length > 500) {
                          setFieldError(
                            'Shorten the meal description before adding another portion. No nutrients were added.',
                          );
                          return;
                        }
                        setFieldError('');
                        setPortions({
                          ...portions,
                          [row]: {
                            foods: description,
                            kcal: round(Number(value('kcal')) + food.kcal),
                            proteinG: round(Number(value('protein')) + food.proteinG),
                            carbsG: round(Number(value('carbs')) + food.carbsG),
                            fatG: round(Number(value('fat')) + food.fatG),
                          },
                        });
                      }}
                    >
                      <option value="">Choose a food</option>
                      {foods.data?.map((food) => (
                        <option key={food.id} value={food.id}>
                          {food.name} · {food.serving}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  {foods.error && <ErrorBox error={foods.error} />}
                  <div key={JSON.stringify(portions[row])} className="space-y-3">
                    <Field label="Foods and portions">
                      <Textarea
                        name={'foods-' + row}
                        required
                        minLength={2}
                        maxLength={500}
                        defaultValue={(portions[row] ?? initialMeals[row])?.foods}
                      />
                    </Field>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      <Field label="Calories (kcal)">
                        <Input
                          type="number"
                          step="0.1"
                          min={0}
                          max={3500}
                          required
                          name={'kcal-' + row}
                          defaultValue={(portions[row] ?? initialMeals[row])?.kcal}
                        />
                      </Field>
                      <Field label="Protein (g)">
                        <Input
                          type="number"
                          step="0.1"
                          min={0}
                          max={300}
                          required
                          name={'protein-' + row}
                          defaultValue={(portions[row] ?? initialMeals[row])?.proteinG}
                        />
                      </Field>
                      <Field label="Carbs (g)">
                        <Input
                          type="number"
                          step="0.1"
                          min={0}
                          max={800}
                          name={'carbs-' + row}
                          defaultValue={(portions[row] ?? initialMeals[row])?.carbsG}
                        />
                      </Field>
                      <Field label="Fat (g)">
                        <Input
                          type="number"
                          step="0.1"
                          min={0}
                          max={400}
                          name={'fat-' + row}
                          defaultValue={(portions[row] ?? initialMeals[row])?.fatG}
                        />
                      </Field>
                    </div>
                  </div>
                </>
              )}
              {rows.length > 1 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setRows(rows.filter((item) => item !== row))}
                >
                  <LuTrash2 aria-hidden /> Remove
                </Button>
              )}
            </fieldset>
          ))}
          <Button
            type="button"
            variant="secondary"
            disabled={rows.length >= (kind === 'WORKOUT' ? 40 : 28)}
            onClick={() => {
              setRows([...rows, nextRow]);
              setNextRow(nextRow + 1);
            }}
          >
            <LuPlus aria-hidden /> Add {kind === 'WORKOUT' ? 'exercise' : 'meal'}
          </Button>
        </>
      )}
      {kind !== 'WORKOUT' && (
        <Field label="Instructions">
          <Textarea
            name="instructions"
            maxLength={1000}
            defaultValue={initial?.details.kind === 'DIET' ? initial.details.instructions : undefined}
          />
        </Field>
      )}
      {fieldError && <ErrorBox error={fieldError} />}
      {error ? <ErrorBox error={error} /> : null}
      <div>
        <Button loading={pending}>{initial ? 'Save revised plan' : 'Assign plan'}</Button>
      </div>
    </form>
  );
}
