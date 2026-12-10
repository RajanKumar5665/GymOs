import { useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import type {
  CoachingFood,
  DietJournalEntry,
  DietJournalInput,
  Exercise,
} from '../../../../backend/shared/src/coaching';
import { request } from '../../api';
import { Action, Input, Panel, ResourceError } from '../../components/MemberUi';
import { styles } from '../../design/theme';
import { useResource } from '../../lib/useResource';
import { shiftDate, useCoachingChange, validNumber } from './coachingState';

export function FoodDiary({
  date,
  entries,
  save,
}: {
  date: string;
  entries: DietJournalEntry[];
  save: (input: DietJournalInput) => Promise<void>;
}) {
  const foods = useResource<CoachingFood[]>('/me/coaching/diet/foods');
  const [search, setSearch] = useState('');
  const [choice, setChoice] = useState<CoachingFood>();
  const [servings, setServings] = useState('1');
  const [water, setWater] = useState('');
  const [editingWater, setEditingWater] = useState(false);
  const change = useCoachingChange();
  const intake = entries.find((row) => row.kind === 'WATER')?.ml ?? 0;
  const eaten = entries.filter(
    (row): row is Extract<DietJournalEntry, { kind: 'FOOD' }> => row.kind === 'FOOD' && row.servings > 0,
  );
  const totals = eaten.reduce(
    (sum, item) => ({
      kcal: sum.kcal + item.food.kcal * item.servings,
      protein: sum.protein + item.food.proteinG * item.servings,
    }),
    { kcal: 0, protein: 0 },
  );
  return (
    <>
      <Panel title="Water intake">
        <Text style={styles.title}>{intake} mL logged</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {[250, 500].map((ml) => (
            <Action
              key={ml}
              title={'Add ' + ml + ' mL'}
              disabled={change.busy || intake + ml > 10000}
              onPress={() => void change.run(() => save({ kind: 'WATER', date, ml: intake + ml }))}
            />
          ))}
          <Action
            title={editingWater ? 'Cancel edit' : 'Edit total'}
            onPress={() => {
              setWater(String(intake));
              setEditingWater(!editingWater);
            }}
          />
        </View>
        {editingWater && (
          <>
            <Input label="Total water in mL" value={water} keyboardType="number-pad" onChange={setWater} />
            <Action
              title="Save water total"
              disabled={change.busy || !validNumber(water, 10000, true)}
              onPress={() =>
                void change.run(async () => {
                  await save({ kind: 'WATER', date, ml: Number(water) });
                  setEditingWater(false);
                })
              }
            />
          </>
        )}
      </Panel>
      <Panel title="Food log">
        <Text style={styles.subtitle}>
          {Math.round(totals.kcal)} kcal · {Math.round(totals.protein)} g protein from foods logged below
        </Text>
        {eaten.map(({ food, servings: amount }) => (
          <View key={food.id} style={styles.invoice}>
            <Text style={styles.title}>{food.name}</Text>
            <Text>
              {amount} × {food.serving}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Action
                title="Edit portions"
                onPress={() => {
                  setChoice(food);
                  setServings(String(amount));
                }}
              />
              <Action
                title="Remove food"
                disabled={change.busy}
                onPress={() => void change.run(() => save({ kind: 'FOOD', date, foodId: food.id, servings: 0 }))}
              />
            </View>
          </View>
        ))}
        {foods.error && <ResourceError error={foods.error} retry={foods.reload} />}
        {!foods.error && !foods.data && <ActivityIndicator />}
        <Input label="Find a food" value={search} onChange={setSearch} placeholder="Search roti, idli, paneer…" />
        {!!search.trim() &&
          foods.data
            ?.filter((item) => item.name.toLowerCase().includes(search.trim().toLowerCase()))
            .slice(0, 8)
            .map((food) => (
              <Action
                key={food.id}
                title={food.name + ' · ' + food.serving}
                onPress={() => {
                  setChoice(food);
                  setServings(String(eaten.find((item) => item.foodId === food.id)?.servings ?? 1));
                  setSearch('');
                }}
              />
            ))}
        {!!search.trim() &&
          foods.data?.every((item) => !item.name.toLowerCase().includes(search.trim().toLowerCase())) && (
            <Text style={styles.subtitle}>No matching foods.</Text>
          )}
        {choice && (
          <View style={styles.invoice}>
            <Text style={styles.title}>{choice.name}</Text>
            <Text>
              {choice.kcal} kcal per {choice.serving}
            </Text>
            <Input label="Portions" onChange={setServings} value={servings} keyboardType="decimal-pad" />
            <Action
              title="Save food entry"
              disabled={change.busy || !validNumber(servings, 30) || Number(servings) <= 0}
              onPress={() =>
                void change.run(async () => {
                  await save({
                    kind: 'FOOD',
                    date,
                    foodId: choice.id,
                    servings: Number(servings),
                  });
                  setChoice(undefined);
                })
              }
            />
            <Action title="Cancel" disabled={change.busy} onPress={() => setChoice(undefined)} />
          </View>
        )}
        {change.error && (
          <Text accessibilityRole="alert" style={styles.error}>
            {change.error}
          </Text>
        )}
      </Panel>
    </>
  );
}

export function PersonalWorkout({ path, today, onDone }: { path: string; today: string; onDone: () => void }) {
  const [name, setName] = useState('');
  const [endsOn, setEndsOn] = useState(shiftDate(today, 27));
  const [search, setSearch] = useState('');
  const [exercise, setExercise] = useState<Exercise>();
  const [day, setDay] = useState('1');
  const [sets, setSets] = useState('3');
  const [reps, setReps] = useState('10');
  const [rows, setRows] = useState<
    {
      exerciseId: string;
      name: string;
      day: number;
      sets: number;
      reps: number;
    }[]
  >([]);
  const library = useResource<Exercise[]>(path + '/exercises');
  const change = useCoachingChange();
  const entries = library.data
    ?.filter((item) => item.name.toLowerCase().includes(search.trim().toLowerCase()))
    .slice(0, 8);
  return (
    <Panel title="Personal workout builder">
      <Input label="Workout name" value={name} onChange={setName} maxLength={120} />
      <Input label="Ends on (YYYY-MM-DD)" value={endsOn} onChange={setEndsOn} maxLength={10} />
      {rows.map((row, index) => (
        <View key={index} style={styles.invoice}>
          <Text>
            {row.name} · Day {row.day} · {row.sets} sets × {row.reps} reps
          </Text>
          <Action title={'Remove ' + row.name} onPress={() => setRows(rows.filter((_, i) => i !== index))} />
        </View>
      ))}
      <Input label="Find an exercise" value={search} onChange={setSearch} />
      {library.error && <ResourceError error={library.error} retry={library.reload} />}
      {!library.data && !library.error && <ActivityIndicator />}
      {!entries?.length && library.data && (
        <Text style={styles.subtitle}>
          {library.data.length ? 'No matching exercises.' : 'Your gym can add exercises to the library.'}
        </Text>
      )}
      {!exercise &&
        entries?.map((item) => <Action key={item.id} title={item.name} onPress={() => setExercise(item)} />)}
      {exercise && (
        <View style={styles.invoice}>
          <Text style={styles.title}>{exercise.name}</Text>
          <Input label="Workout day (1–7)" value={day} onChange={setDay} keyboardType="number-pad" />
          <Input label="Sets" value={sets} onChange={setSets} keyboardType="number-pad" />
          <Input label="Reps" value={reps} onChange={setReps} keyboardType="number-pad" />
          <Action
            title="Add to workout"
            disabled={
              rows.length >= 40 ||
              !validNumber(day, 7, true) ||
              !validNumber(sets, 20, true) ||
              !validNumber(reps, 500, true) ||
              Math.min(Number(day), Number(sets), Number(reps)) < 1
            }
            onPress={() => {
              setRows([
                ...rows,
                {
                  exerciseId: exercise.id,
                  name: exercise.name,
                  day: Number(day),
                  sets: Number(sets),
                  reps: Number(reps),
                },
              ]);
              setExercise(undefined);
            }}
          />
          <Action title="Cancel exercise" onPress={() => setExercise(undefined)} />
        </View>
      )}
      <Action
        title={change.busy ? 'Saving plan…' : 'Save personal workout'}
        disabled={
          change.busy || !rows.length || name.trim().length < 2 || !/^\d{4}-\d{2}-\d{2}$/.test(endsOn) || endsOn < today
        }
        onPress={() =>
          void change.run(async () => {
            await request(path, {
              kind: 'WORKOUT',
              name,
              startsOn: today,
              endsOn,
              exercises: rows.map(({ exerciseId, day, sets, reps }) => ({
                exerciseId,
                day,
                sets,
                reps,
              })),
            });
            onDone();
          })
        }
      />
      {change.error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {change.error}
        </Text>
      )}
    </Panel>
  );
}
