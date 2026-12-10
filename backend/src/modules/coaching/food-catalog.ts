import type { CoachingFood } from '@gymos/shared';

// Approximate values for the stated portions. Gyms can add recipe-specific entries.
const portions = [
  ['Cooked basmati rice', '100 g', 130, 2.7, 28, 0.3],
  ['Whole-wheat roti', '1 medium', 105, 3, 20, 1.5],
  ['Plain idli', '1 medium', 58, 2, 12, 0.4],
  ['Sambar', '1 cup', 130, 6, 20, 3],
  ['Cooked moong dal', '100 g', 105, 7, 19, 0.4],
  ['Boiled chickpeas', '100 g', 164, 8.9, 27.4, 2.6],
  ['Plain curd', '100 g', 61, 3.5, 4.7, 3.3],
  ['Paneer', '100 g', 265, 18, 3, 20],
  ['Poha', '1 cup', 190, 4, 34, 4],
  ['Plain dosa', '1 medium', 135, 3, 22, 4],
  ['Boiled egg', '1 large', 78, 6.3, 0.6, 5.3],
  ['Banana', '1 medium', 105, 1.3, 27, 0.4],
] as const;

export const starterFoods: CoachingFood[] = portions.map(([name, serving, kcal, proteinG, carbsG, fatG], index) => ({
  id: 'c0ac0000-0000-4000-8000-' + String(index + 1).padStart(12, '0'),
  name,
  serving,
  kcal,
  proteinG,
  carbsG,
  fatG,
}));
