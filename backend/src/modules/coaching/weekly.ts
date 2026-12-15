import type { CoachingPayload, Exercise } from '@gymos/shared';

export const weeklyGoals = ['BEGINNER', 'GAIN', 'LOSS'] as const;
export type WeeklyGoal = (typeof weeklyGoals)[number];
type Meal = [foods: string, kcal: number, proteinG: number];

// Approximate values per example serving. Each menu starts on the gym's local date.
const menu: [Meal, Meal, Meal, Meal][] = [
  [
    ['2 moong chillas, 1 bowl curd and mint chutney', 390, 21],
    ['2 rotis, 1 cup dal, bhindi and salad', 550, 21],
    ['1 apple and 30 g roasted chana', 210, 7],
    ['1 cup rice, 1 cup rajma and cucumber raita', 580, 24],
  ],
  [
    ['1 bowl vegetable poha, sprouts and curd', 410, 16],
    ['1 cup rice, 1 cup chole and salad', 560, 20],
    ['1 banana and 1 cup milk', 240, 9],
    ['2 rotis, 100 g paneer bhurji and vegetables', 590, 27],
  ],
  [
    ['3 idlis, 1 cup sambar and curd', 400, 18],
    ['2 rotis, 1 cup lobia and cabbage sabzi', 530, 22],
    ['1 guava and 1 bowl plain yogurt', 190, 9],
    ['1 bowl vegetable khichdi, tofu and raita', 570, 26],
  ],
  [
    ['1 bowl oats with milk, banana and seeds', 440, 16],
    ['2 rotis, 1 bowl palak paneer and salad', 590, 25],
    ['1 cup sprout chaat with lemon', 190, 11],
    ['1 cup rice, 1 bowl dal and mixed vegetables', 540, 19],
  ],
  [
    ['2 besan chillas, tomato chutney and curd', 420, 20],
    ['1 bowl vegetable pulao, chickpeas and raita', 560, 21],
    ['1 orange and 30 g roasted chana', 180, 7],
    ['2 rotis, 1 bowl soya curry and salad', 540, 28],
  ],
  [
    ['2 dosas, 1 cup sambar and chutney', 470, 15],
    ['2 rotis, 1 bowl mixed dal and beans', 520, 21],
    ['1 bowl yogurt with papaya', 180, 9],
    ['1 cup rice, 1 bowl tofu stir-fry and soup', 550, 24],
  ],
  [
    ['1 bowl vegetable upma, curd and sprouts', 410, 16],
    ['1 cup rice, 1 bowl kadhi, dal and salad', 570, 20],
    ['1 pear and 30 g roasted chana', 210, 7],
    ['2 rotis, 1 bowl matar paneer and carrots', 590, 25],
  ],
];
// Reuse a short shopping list and alternate simple breakfasts and snacks.
const beginnerBreakfasts: Meal[] = [
  ['1 bowl oats with milk and banana', 380, 13],
  ['1 bowl vegetable poha and 1 bowl curd', 360, 12],
  ['3 idlis with 1 cup sambar and curd', 400, 18],
];
const beginnerSnacks: Meal[] = [
  ['1 banana and 1 bowl plain curd', 220, 8],
  ['1 apple and 30 g roasted chana', 210, 7],
];
const extras: Meal[] = [
  ['1 glass milk', 140, 8],
  ['1 extra roti', 105, 3],
  ['30 g mixed nuts', 180, 5],
  ['100 g curd', 61, 3.5],
];
const mealNames = ['Breakfast', 'Lunch', 'Snack', 'Dinner'];

export const starterExercises: Exercise[] = [
  ['Chair squat', 'Legs', 'Sit back towards a steady chair and stand at a controlled pace.'],
  ['Wall push-up', 'Chest', 'Place hands on a wall at shoulder height and bend your elbows slowly.'],
  ['Glute bridge', 'Glutes', 'Lie on your back with knees bent. Lift and lower your hips slowly.'],
  [
    'Supported dumbbell row',
    'Back',
    'Support one hand on a bench. Pull a light weight towards your hip. Repeat on each side.',
  ],
  ['Standing calf raise', 'Calves', 'Hold a support, lift your heels and lower slowly.'],
  ['Bird dog', 'Core', 'From hands and knees, extend opposite arm and leg. Alternate sides.'],
  ['Low step-up', 'Legs', 'Step onto a low stable platform. Alternate the leading foot.'],
  ['Standing march', 'Cardio', 'March at a comfortable pace. Count each step as one rep.'],
  ['Shoulder circles', 'Shoulders', 'Circle your shoulders gently in both directions.'],
].map(([name, muscleGroup, instructions], index) => ({
  id: 'eace0000-0000-4000-8000-' + String(index + 1).padStart(12, '0'),
  name: name!,
  muscleGroup: muscleGroup!,
  instructions: instructions!,
}));

export function weeklyPlan(kind: 'DIET' | 'WORKOUT', goal: WeeklyGoal): CoachingPayload {
  const gain = goal === 'GAIN';
  const beginner = goal === 'BEGINNER';
  if (kind === 'DIET')
    return {
      kind,
      instructions:
        (beginner ? 'Start with familiar foods. Prepare dal and chopped vegetables ahead of time. ' : '') +
        'Vegetarian sample menu for adults. Adjust portions for your needs. Check ingredients for allergies. Calories and protein are estimates.',
      meals: menu.flatMap((day, d) =>
        day.map((meal, slot) => {
          if (beginner && slot === 0) meal = beginnerBreakfasts[d % beginnerBreakfasts.length]!;
          if (beginner && slot === 2) meal = beginnerSnacks[d % beginnerSnacks.length]!;
          const [foods, kcal, proteinG] = meal;
          const extra = gain ? extras[slot] : undefined;
          return {
            day: d + 1,
            name: mealNames[slot]!,
            foods: extra ? foods + ', ' + extra[0] : foods,
            kcal: kcal + (extra?.[1] ?? 0),
            proteinG: proteinG + (extra?.[2] ?? 0),
          };
        }),
      ),
    };
  const schedule = beginner
    ? [[7, 0, 1], [8, 7], [], [7, 0, 4, 1], [8, 7], [7, 0, 1, 2], []]
    : gain
      ? [[0, 1, 3, 2], [8, 5], [6, 3, 4, 1], [], [0, 3, 2, 1], [7, 8], []]
      : [[7, 0, 1, 3], [7, 6, 8], [2, 3, 5], [8, 7], [6, 0, 1, 3], [7, 4, 5], []];
  return {
    kind,
    exercises: schedule.flatMap((day, d) =>
      day.map((index) => {
        const { id, name, muscleGroup, instructions } = starterExercises[index]!;
        const light = index >= 7;
        return {
          exerciseId: id,
          name,
          muscleGroup,
          instructions,
          day: d + 1,
          sets: beginner ? 1 : light ? 2 : gain ? 3 : 2,
          reps: beginner ? (index === 7 ? 20 : 5) : index === 7 ? 40 : gain ? 8 : 10,
          notes: beginner
            ? 'Start slowly. Rest between movements and stop if you feel pain.'
            : light
              ? 'Keep a comfortable pace.'
              : 'Use controlled movements and rest between sets.',
        };
      }),
    ),
  };
}
