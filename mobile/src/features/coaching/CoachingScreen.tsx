import { useState } from 'react';
import { ActivityIndicator, Linking, Pressable, Text, View } from 'react-native';
import type {
  CoachingJournal,
  CoachingPlan,
  DietJournalEntry,
  DietJournalInput,
  WorkoutJournalEntry,
  WorkoutJournalInput,
} from '../../../../backend/shared/src/coaching';
import type { MemberTrainingBooking } from '../../../../backend/shared/src/engagement';
import { request } from '../../api';
import { Action, Input, Panel, ResourceError } from '../../components/MemberUi';
import { styles } from '../../design/theme';
import { useResource } from '../../lib/useResource';
import { FoodDiary, PersonalWorkout } from './CoachingForms';
import { shiftDate, useCoachingChange, validNumber } from './coachingState';

type Entry = DietJournalEntry | WorkoutJournalEntry;
type EntryInput = DietJournalInput | WorkoutJournalInput;
type SaveEntry = (input: EntryInput) => Promise<void>;
function entryKey(entry: Entry) {
  if (!('kind' in entry)) return [entry.planId, entry.exercise, entry.set].join(':');
  if (entry.kind === 'MEAL') return entry.planId + ':' + entry.meal;
  return entry.kind === 'FOOD' ? entry.foodId : 'water';
}

export function CoachingScreen({ module }: { module: 'workouts' | 'diet' | 'training' }) {
  const path = '/me/coaching/' + module;
  if (module === 'training') return <TrainingPlans path={path} />;
  return <MemberCoaching key={module} path={path} module={module} />;
}

export function TodaysWorkout({ onOpen }: { onOpen: () => void }) {
  const plans = useResource<CoachingPlan[]>('/me/coaching/workouts');
  const journal = useResource<CoachingJournal<WorkoutJournalEntry>>('/me/coaching/workouts/journal');
  if (plans.error || journal.error)
    return (
      <Panel title="Today's workout">
        <ResourceError
          error={plans.error || journal.error}
          retry={() => {
            plans.reload();
            journal.reload();
          }}
        />
      </Panel>
    );
  if (!plans.data || !journal.data) return null;
  const { today, entries } = journal.data;
  const scheduled = plans.data.flatMap((plan) => {
    if (plan.details.kind !== 'WORKOUT' || plan.startsOn > today || plan.endsOn < today) return [];
    return plan.details.exercises.filter((item) => item.day === planDay(today, plan.startsOn));
  });
  return (
    <Panel title="Today's workout">
      <Text style={styles.subtitle}>
        {scheduled.length
          ? scheduled.length + ' exercises scheduled · ' + entries.length + ' sets logged'
          : 'No exercises scheduled today.'}
      </Text>
      {scheduled.slice(0, 3).map((item, index) => (
        <Text key={index}>
          {item.name} · {item.sets} × {item.reps}
        </Text>
      ))}
      <Action title="Open workout journal" onPress={onOpen} />
    </Panel>
  );
}

function TrainingPlans({ path }: { path: string }) {
  const plans = useResource<CoachingPlan[]>(path);
  const sessions = useResource<MemberTrainingBooking[]>('/me/training');
  if (plans.error) return <ResourceError error={plans.error} retry={plans.reload} />;
  if (!plans.data) return <ActivityIndicator />;
  return (
    <>
      {sessions.error ? (
        <ResourceError error={sessions.error} retry={sessions.reload} />
      ) : (
        !!sessions.data?.length && (
          <Panel title="Upcoming sessions">
            {sessions.data.map((item) => (
              <View key={item.id}>
                <Text style={styles.tabText}>
                  {new Date(item.startsAt).toLocaleString('en-IN', {
                    weekday: 'short',
                    day: 'numeric',
                    month: 'short',
                    hour: 'numeric',
                    minute: '2-digit',
                  })}
                </Text>
                <Text style={styles.subtitle}>
                  {item.trainerName} · {item.planName}
                </Text>
              </View>
            ))}
          </Panel>
        )
      )}
      {!plans.data.length && (
        <Panel title="No training packs">
          <Text>Your gym can assign a training pack.</Text>
        </Panel>
      )}
      {plans.data.map(
        (plan) =>
          plan.details.kind === 'TRAINING' && (
            <Panel key={plan.id} title={plan.name}>
              <Text style={styles.subtitle}>
                {plan.startsOn} to {plan.endsOn}
              </Text>
              <Text>
                {plan.details.trainer} · {plan.usedSessions} of {plan.details.totalSessions} sessions used
              </Text>
              {!!plan.details.instructions && <Text>{plan.details.instructions}</Text>}
            </Panel>
          ),
      )}
      <Action
        title="Refresh training"
        onPress={() => {
          plans.reload();
          sessions.reload();
        }}
      />
    </>
  );
}

function MemberCoaching({ path, module }: { path: string; module: 'workouts' | 'diet' }) {
  const [date, setDate] = useState('');
  const [weekMessage, setWeekMessage] = useState('');
  const [personal, setPersonal] = useState(false);
  const journal = useResource<CoachingJournal<Entry>>(path + '/journal' + (date ? '?date=' + date : ''));
  const plans = useResource<CoachingPlan[]>(path + (date ? '?date=' + date : ''));
  const changes = useCoachingChange();
  if (journal.error || plans.error)
    return (
      <ResourceError
        error={journal.error || plans.error}
        retry={() => {
          journal.reload();
          plans.reload();
        }}
      />
    );
  if (!journal.data || !plans.data || (date && date !== journal.data.date)) return <ActivityIndicator />;
  const { date: day, today, entries } = journal.data;
  const visiblePlans = plans.data.filter((plan) => plan.startsOn <= day && day <= plan.endsOn);
  const save: SaveEntry = async (input) => {
    const saved = await request<Entry>(path + '/journal', input, 'PUT');
    journal.update((current) => ({
      ...current,
      entries: [...current.entries.filter((entry) => entryKey(entry) !== entryKey(saved)), saved],
    }));
  };
  const dateLabel = new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }).format(new Date(day + 'T12:00:00Z'));
  return (
    <>
      <Panel title={module === 'workouts' ? 'Workout journal' : 'Nutrition journal'}>
        <Text style={styles.subtitle}>
          {dateLabel}
          {day === today ? ' · Today' : ''}
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Action title="Previous day" onPress={() => setDate(shiftDate(day, -1))} />
          <Action title="Next day" disabled={day >= today} onPress={() => setDate(shiftDate(day, 1))} />
          {day !== today && <Action title="Today" onPress={() => setDate(today)} />}
        </View>
        {module === 'workouts' && (
          <>
            <Text>{entries.length} sets logged</Text>
            {entries.map(
              (entry) =>
                !('kind' in entry) && (
                  <Text key={entryKey(entry)} style={styles.subtitle}>
                    {entry.exerciseName} · Set {entry.set} · {entry.reps} reps · {entry.weightKg} kg
                  </Text>
                ),
            )}
          </>
        )}
      </Panel>
      {day === today && (
        <Panel title="Start a 7-day plan">
          <Text style={styles.subtitle}>
            {module === 'diet' ? 'Vegetarian Indian meals · 4 per day' : 'Strength, movement and rest days'} · Starts
            today
          </Text>
          <View style={styles.quickActions}>
            {(['BEGINNER', 'GAIN', 'LOSS'] as const).map((goal) => (
              <Action
                key={goal}
                title={goal === 'BEGINNER' ? 'Beginner' : goal === 'GAIN' ? 'Weight gain' : 'Weight loss'}
                disabled={changes.busy}
                onPress={() => {
                  setWeekMessage('');
                  void changes.run(async () => {
                    const result = await request<{ alreadyAssigned: boolean }>(path + '/weekly', { goal });
                    setWeekMessage(
                      result.alreadyAssigned ? 'This plan is already active.' : 'Your 7-day plan is ready.',
                    );
                    plans.reload();
                  });
                }}
              />
            ))}
          </View>
          {!!weekMessage && <Text accessibilityLiveRegion="polite">{weekMessage}</Text>}
          {!!changes.error && (
            <Text accessibilityRole="alert" style={styles.error}>
              {changes.error}
            </Text>
          )}
        </Panel>
      )}
      {module === 'workouts' && (
        <>
          <Action
            title={personal ? 'Close plan builder' : 'Create personal workout'}
            onPress={() => setPersonal(!personal)}
          />
          {personal && (
            <PersonalWorkout
              path={path}
              today={today}
              onDone={() => {
                setPersonal(false);
                setDate(today);
                plans.reload();
              }}
            />
          )}
        </>
      )}
      {visiblePlans.length === 0 && (
        <Panel title="No plans for this date">
          <Text>Your gym can assign a plan to your account.</Text>
          {plans.data
            .filter((plan) => plan.startsOn > day)
            .map((plan) => (
              <Text key={plan.id} style={styles.subtitle}>
                {plan.name} starts {plan.startsOn}
              </Text>
            ))}
        </Panel>
      )}
      {visiblePlans.map((plan) => (
        <Panel key={plan.id + ':' + day} title={plan.name}>
          <Text style={styles.subtitle}>
            {plan.startsOn} to {plan.endsOn}
            {plan.personal ? ' · Personal plan' : ''}
          </Text>
          {plan.details.kind === 'WORKOUT' && (
            <WorkoutDetails
              plan={plan}
              date={day}
              entries={entries.filter((item): item is WorkoutJournalEntry => !('kind' in item))}
              save={save}
            />
          )}
          {plan.details.kind === 'DIET' && (
            <MealPlan
              plan={plan}
              date={day}
              entries={entries.filter((item): item is DietJournalEntry => 'kind' in item)}
              save={save}
            />
          )}
          {plan.personal && day === today && (
            <Action
              title="Archive personal plan"
              disabled={changes.busy}
              onPress={() =>
                void changes.run(async () => {
                  await request(path + '/' + plan.id + '/archive', {}, 'POST');
                  setWeekMessage('');
                  plans.reload();
                })
              }
            />
          )}
        </Panel>
      ))}
      {day !== today && changes.error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {changes.error}
        </Text>
      )}
      {module === 'diet' && (
        <FoodDiary
          key={day}
          date={day}
          entries={entries.filter((item): item is DietJournalEntry => 'kind' in item)}
          save={save}
        />
      )}
      <Action
        title="Refresh plans and journal"
        onPress={() => {
          plans.reload();
          journal.reload();
        }}
      />
    </>
  );
}

function WeekDays({ day, select }: { day: number; select: (day: number) => void }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
      {[1, 2, 3, 4, 5, 6, 7].map((value) => (
        <Pressable
          key={value}
          accessibilityRole="button"
          accessibilityLabel={'Day ' + value}
          accessibilityState={{ selected: day === value }}
          onPress={() => select(value)}
          style={[
            styles.tab,
            { backgroundColor: '#edf1eb', justifyContent: 'center', alignItems: 'center', minWidth: 38 },
            day === value && styles.activeTab,
          ]}
        >
          <Text style={day === value ? styles.activeTabText : styles.tabText}>{value}</Text>
        </Pressable>
      ))}
    </View>
  );
}
function WorkoutDetails({
  plan,
  date,
  entries,
  save,
}: {
  plan: CoachingPlan;
  date: string;
  entries: WorkoutJournalInput[];
  save: SaveEntry;
}) {
  const initialDay = planDay(date, plan.startsOn);
  const [day, setDay] = useState(initialDay);
  if (plan.details.kind !== 'WORKOUT') return null;
  const exercises = plan.details.exercises;
  const weekly = 'weeklyGoal' in plan.details;
  const scheduledDays = [...new Set(exercises.map((exercise) => exercise.day))].sort((a, b) => a - b);
  return (
    <>
      <Text style={styles.title}>
        Day {day}
        {day === initialDay ? ' · Selected date' : ' · Preview'}
      </Text>
      <WeekDays day={day} select={setDay} />
      {!scheduledDays.includes(day) && (
        <Text style={styles.subtitle}>Rest day. Choose a workout day to view its exercises.</Text>
      )}
      {exercises.map(
        (item, index) =>
          item.day === day && (
            <View key={index} style={styles.invoice}>
              <Text style={styles.title}>{item.name}</Text>
              <Text style={styles.subtitle}>
                {item.muscleGroup} · {item.sets} sets × {item.reps} reps
              </Text>
              {!!item.instructions && <Text>{item.instructions}</Text>}
              {!!item.notes && <Text>{item.notes}</Text>}
              {item.videoUrl?.startsWith('https://') && <VideoLink url={item.videoUrl} />}
              {(!weekly || day === initialDay) &&
                Array.from({ length: item.sets }, (_, offset) => offset + 1).map((set) => (
                  <WorkoutSet
                    key={set}
                    previous={entries.find(
                      (entry) => entry.planId === plan.id && entry.exercise === index && entry.set === set,
                    )}
                    onSave={(reps, weightKg) =>
                      save({
                        date,
                        planId: plan.id,
                        exercise: index,
                        set,
                        reps,
                        weightKg,
                      })
                    }
                    target={item.reps}
                    set={set}
                  />
                ))}
            </View>
          ),
      )}
    </>
  );
}

function WorkoutSet({
  previous,
  target,
  set,
  onSave,
}: {
  previous?: WorkoutJournalInput;
  target: number;
  set: number;
  onSave: (reps: number, weight: number) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [reps, setReps] = useState('');
  const [weight, setWeight] = useState('');
  const change = useCoachingChange();
  return (
    <View style={{ gap: 5, marginVertical: 4 }}>
      {editing ? (
        <>
          <Input label={'Reps for set ' + set} keyboardType="number-pad" value={reps} onChange={setReps} />
          <Input label={'Weight in kg for set ' + set} keyboardType="decimal-pad" value={weight} onChange={setWeight} />
          <Action
            title={change.busy ? 'Saving set…' : 'Save set'}
            disabled={change.busy || !validNumber(reps, 500, true) || !validNumber(weight, 2000)}
            onPress={() =>
              void change.run(async () => {
                await onSave(Number(reps), Number(weight));
                setEditing(false);
              })
            }
          />
          <Action title="Cancel" disabled={change.busy} onPress={() => setEditing(false)} />
          {change.error && (
            <Text accessibilityRole="alert" style={styles.error}>
              {change.error}
            </Text>
          )}
        </>
      ) : (
        <Action
          title={
            previous
              ? 'Set ' + set + ' · ' + previous.reps + ' reps · ' + previous.weightKg + ' kg · Edit'
              : 'Log set ' + set
          }
          onPress={() => {
            setReps(String(previous?.reps ?? target));
            setWeight(String(previous?.weightKg ?? 0));
            setEditing(true);
          }}
        />
      )}
    </View>
  );
}

function MealPlan({
  plan,
  date,
  entries,
  save,
}: {
  plan: CoachingPlan;
  date: string;
  entries: DietJournalEntry[];
  save: SaveEntry;
}) {
  const change = useCoachingChange();
  const currentDay = planDay(date, plan.startsOn);
  const [day, setDay] = useState(currentDay);
  if (plan.details.kind !== 'DIET') return null;
  const { meals: allMeals, instructions } = plan.details;
  const weekly = allMeals.some((meal) => meal.day !== undefined);
  const meals = allMeals.map((meal, index) => ({ ...meal, index })).filter((meal) => !meal.day || meal.day === day);
  const preview = day !== currentDay;
  const eatenMeals = new Set(
    entries.flatMap((entry) => (entry.kind === 'MEAL' && entry.planId === plan.id && entry.eaten ? [entry.meal] : [])),
  );
  const logged = meals.filter((meal) => eatenMeals.has(meal.index));
  const kcal = meals.reduce((sum, meal) => sum + meal.kcal, 0);
  const protein = meals.reduce((sum, meal) => sum + meal.proteinG, 0);
  return (
    <>
      <Text style={styles.subtitle}>
        Day {day}
        {preview ? ' · Preview' : ''} · {Math.round(kcal)} kcal · {Math.round(protein)} g protein
      </Text>
      {weekly && <WeekDays day={day} select={setDay} />}
      {!!instructions && <Text>{instructions}</Text>}
      {!preview && (
        <>
          <Text accessibilityLiveRegion="polite" style={styles.title}>
            {logged.length} of {meals.length} meals eaten
          </Text>
          <Text style={styles.subtitle}>
            {Math.round(logged.reduce((sum, meal) => sum + meal.kcal, 0))} kcal from planned meals logged
          </Text>
        </>
      )}
      {meals.map((meal) => {
        const index = meal.index;
        const eaten = eatenMeals.has(index);
        return (
          <View key={index} style={styles.invoice}>
            <Text style={styles.title}>{meal.name}</Text>
            <Text>{meal.foods}</Text>
            <Text style={styles.subtitle}>
              {meal.kcal} kcal · {meal.proteinG} g protein
              {meal.carbsG !== undefined ? ' · ' + meal.carbsG + ' g carbs' : ''}
              {meal.fatG !== undefined ? ' · ' + meal.fatG + ' g fat' : ''}
            </Text>
            {!preview && (
              <Action
                title={eaten ? 'Meal logged · Undo' : 'Mark as eaten'}
                disabled={change.busy}
                onPress={() =>
                  void change.run(() =>
                    save({
                      kind: 'MEAL',
                      date,
                      planId: plan.id,
                      meal: index,
                      eaten: !eaten,
                    }),
                  )
                }
              />
            )}
          </View>
        );
      })}
      {change.error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {change.error}
        </Text>
      )}
    </>
  );
}

function VideoLink({ url }: { url: string }) {
  const change = useCoachingChange();
  return (
    <>
      <Action
        title="Watch exercise demo"
        disabled={change.busy}
        onPress={() => void change.run(() => Linking.openURL(url))}
      />
      {change.error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {change.error}
        </Text>
      )}
    </>
  );
}

function planDay(date: string, start: string) {
  return (Math.round((Date.parse(date) - Date.parse(start)) / 86400000) % 7) + 1;
}
