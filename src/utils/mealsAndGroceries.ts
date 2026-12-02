import { GroceryAisle, MealSlot } from '../types';
import { VALIDATION_LIMITS } from '../firebase';

export const ALL_MEAL_SLOTS: readonly MealSlot[] = [
  'breakfast',
  'lunch',
  'dinner',
  'snacks',
] as const;

export const DEFAULT_MEAL_SLOTS: MealSlot[] = ['lunch', 'dinner'];

export interface MealSlotMeta {
  id: MealSlot;
  label: string;
  placeholder: string;
}

export const MEAL_SLOT_META: Record<MealSlot, MealSlotMeta> = {
  breakfast: {
    id: 'breakfast',
    label: 'Breakfast',
    placeholder: 'e.g., Sourdough toast & scrambled eggs',
  },
  lunch: {
    id: 'lunch',
    label: 'Lunch',
    placeholder: 'e.g., Turkey avocado wraps',
  },
  dinner: {
    id: 'dinner',
    label: 'Dinner',
    placeholder: 'e.g., Sheet-pan lemon herb salmon',
  },
  snacks: {
    id: 'snacks',
    label: 'Snacks',
    placeholder: 'e.g., Apple slices & almond butter',
  },
};

export function isMealSlot(value: unknown): value is MealSlot {
  return (
    value === 'breakfast' ||
    value === 'lunch' ||
    value === 'dinner' ||
    value === 'snacks'
  );
}

/**
 * Returns enabled meal slots in canonical daily order (Breakfast -> Lunch -> Dinner -> Snacks).
 * Falls back to ['lunch', 'dinner'] if empty or unset.
 */
export function normalizeMealSlots(raw?: unknown): MealSlot[] {
  if (!Array.isArray(raw)) return [...DEFAULT_MEAL_SLOTS];
  const validSet = new Set<MealSlot>();
  for (const item of raw) {
    if (isMealSlot(item)) {
      validSet.add(item);
    }
  }
  const ordered = ALL_MEAL_SLOTS.filter((slot) => validSet.has(slot));
  return ordered.length > 0 ? ordered : [...DEFAULT_MEAL_SLOTS];
}

export interface GroceryAisleMeta {
  id: GroceryAisle;
  label: string;
  shortLabel: string;
}

export const GROCERY_AISLES: readonly GroceryAisleMeta[] = [
  { id: 'produce', label: 'Produce', shortLabel: 'Produce' },
  { id: 'dairy', label: 'Dairy & Eggs', shortLabel: 'Dairy & Eggs' },
  { id: 'meat', label: 'Meat & Seafood', shortLabel: 'Meat & Seafood' },
  { id: 'bakery', label: 'Bakery & Bread', shortLabel: 'Bakery' },
  { id: 'pantry', label: 'Pantry & Dry Goods', shortLabel: 'Pantry' },
  { id: 'frozen', label: 'Frozen', shortLabel: 'Frozen' },
  { id: 'beverages', label: 'Beverages', shortLabel: 'Beverages' },
  { id: 'household', label: 'Household & Other', shortLabel: 'Household & Other' },
] as const;

export const GROCERY_AISLE_MAP: Record<GroceryAisle, GroceryAisleMeta> =
  GROCERY_AISLES.reduce(
    (acc, item) => {
      acc[item.id] = item;
      return acc;
    },
    {} as Record<GroceryAisle, GroceryAisleMeta>
  );

export function isGroceryAisle(value: unknown): value is GroceryAisle {
  return typeof value === 'string' && value in GROCERY_AISLE_MAP;
}

const AISLE_KEYWORDS: Array<{ aisle: GroceryAisle; words: string[] }> = [
  {
    aisle: 'frozen',
    words: [
      'frozen',
      'ice cream',
      'gelato',
      'sorbet',
      'popsicle',
      'edamame',
      'tater tot',
      'frozen pizza',
      'waffle',
      'fries',
    ],
  },
  {
    aisle: 'produce',
    words: [
      'apple',
      'avocado',
      'banana',
      'basil',
      'bell pepper',
      'berry',
      'berries',
      'blackberry',
      'blueberry',
      'broccoli',
      'cabbage',
      'carrot',
      'cauliflower',
      'celery',
      'cherry',
      'cilantro',
      'corn',
      'cucumber',
      'dill',
      'garlic',
      'ginger',
      'grape',
      'green bean',
      'green onion',
      'jalapeno',
      'kale',
      'leek',
      'lemon',
      'lettuce',
      'lime',
      'mango',
      'mint',
      'mushroom',
      'onion',
      'orange',
      'parsley',
      'peach',
      'pear',
      'peas',
      'pepper',
      'pineapple',
      'potato',
      'produce',
      'radish',
      'raspberry',
      'romaine',
      'rosemary',
      'salad',
      'scallion',
      'shallot',
      'spinach',
      'squash',
      'strawberry',
      'sweet potato',
      'thyme',
      'tomato',
      'watermelon',
      'zucchini',
      'arugula',
      'asparagus',
      'bok choy',
      'brussels',
      'chive',
    ],
  },
  {
    aisle: 'dairy',
    words: [
      'butter',
      'buttermilk',
      'cheddar',
      'cheese',
      'cottage cheese',
      'cream',
      'cream cheese',
      'egg',
      'eggs',
      'feta',
      'goat cheese',
      'greek yogurt',
      'gruyere',
      'half and half',
      'heavy cream',
      'kefir',
      'milk',
      'mozzarella',
      'oat milk',
      'almond milk',
      'parmesan',
      'provolone',
      'ricotta',
      'sour cream',
      'swiss',
      'yogurt',
      'brie',
      'ghee',
      'monterey',
      'burrata',
    ],
  },
  {
    aisle: 'meat',
    words: [
      'bacon',
      'beef',
      'brisket',
      'chicken',
      'chorizo',
      'clam',
      'cod',
      'crab',
      'deli',
      'duck',
      'fish',
      'ground beef',
      'ground pork',
      'ground turkey',
      'halibut',
      'ham',
      'hot dog',
      'lamb',
      'lobster',
      'meatball',
      'mussel',
      'pork',
      'prawn',
      'prosciutto',
      'ribeye',
      'roast',
      'salami',
      'salmon',
      'sausage',
      'scallop',
      'seafood',
      'shrimp',
      'sirloin',
      'steak',
      'tilapia',
      'trout',
      'tuna',
      'turkey',
      'tofu',
      'tempeh',
    ],
  },
  {
    aisle: 'bakery',
    words: [
      'bagel',
      'baguette',
      'bread',
      'brioche',
      'bun',
      'buns',
      'ciabatta',
      'croissant',
      'english muffin',
      'flatbread',
      'focaccia',
      'naan',
      'pita',
      'roll',
      'rolls',
      'sourdough',
      'tortilla',
      'tortillas',
      'wrap',
      'wraps',
      'muffin',
      'pastry',
      'pie crust',
    ],
  },
  {
    aisle: 'beverages',
    words: [
      'beer',
      'champagne',
      'cider',
      'coffee',
      'cola',
      'espresso',
      'juice',
      'kombucha',
      'lemonade',
      'matcha',
      'seltzer',
      'soda',
      'sparkling water',
      'tea',
      'tonic',
      'water',
      'wine',
    ],
  },
  {
    aisle: 'pantry',
    words: [
      'almond',
      'baking',
      'barley',
      'bbq',
      'bean',
      'beans',
      'broth',
      'brown sugar',
      'canned',
      'canola',
      'capers',
      'cashew',
      'cereal',
      'chickpea',
      'chili',
      'chip',
      'chips',
      'chocolate',
      'cinnamon',
      'cocoa',
      'coconut milk',
      'cornstarch',
      'couscous',
      'cracker',
      'cumin',
      'curry',
      'dijon',
      'dressing',
      'farro',
      'flour',
      'granola',
      'honey',
      'hot sauce',
      'hummus',
      'jam',
      'jelly',
      'ketchup',
      'lentil',
      'macaroni',
      'maple syrup',
      'marinara',
      'mayo',
      'mayonnaise',
      'mustard',
      'noodle',
      'noodles',
      'nut',
      'nuts',
      'oat',
      'oats',
      'oil',
      'olive',
      'olive oil',
      'oregano',
      'paprika',
      'pasta',
      'peanut',
      'peanut butter',
      'almond butter',
      'pecan',
      'pesto',
      'pickle',
      'quinoa',
      'raisin',
      'ramen',
      'rice',
      'salsa',
      'salt',
      'sauce',
      'seasoning',
      'sesame',
      'soup',
      'soy sauce',
      'spaghetti',
      'spice',
      'stock',
      'sugar',
      'syrup',
      'tahini',
      'tomato paste',
      'tomato sauce',
      'vanilla',
      'vinegar',
      'walnut',
      'yeast',
    ],
  },
];

/**
 * Infers the most likely store section/aisle for a grocery item using keyword matching.
 */
export function inferGroceryAisle(rawName: string): GroceryAisle {
  const text = rawName.trim().toLowerCase();
  if (!text) return 'household';

  for (const group of AISLE_KEYWORDS) {
    for (const kw of group.words) {
      if (kw.includes(' ')) {
        if (text.includes(kw)) return group.aisle;
      } else {
        const regex = new RegExp(`\\b${kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?\\b`, 'i');
        if (regex.test(text)) return group.aisle;
      }
    }
  }
  return 'household';
}

/**
 * Parses a meal's multi-line (or comma-separated) ingredients text into clean individual grocery item labels.
 */
export function parseIngredientsToGroceryLines(ingredientsText: string): string[] {
  const trimmed = (ingredientsText || '').trim();
  if (!trimmed) return [];

  const rawParts = trimmed.includes('\n')
    ? trimmed.split(/\r?\n/)
    : trimmed.split(',');

  const seen = new Set<string>();
  const result: string[] = [];

  for (const part of rawParts) {
    const cleaned = part
      .replace(/^\s*(?:[-*•▪◦‣–—]|\d+[.)])\s*/, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, VALIDATION_LIMITS.MAX_GROCERY_NAME_LENGTH);

    if (!cleaned) continue;
    const key = normalizeGroceryKey(cleaned);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }

  return result;
}

export function normalizeGroceryKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Validates and normalizes an optional recipe URL.
 * Only permits safe http:// and https:// URLs; auto-prepends https:// if the user typed a bare domain.
 */
export function normalizeRecipeUrl(raw: string): {
  url: string | null;
  error: string | null;
} {
  const trimmed = raw.trim();
  if (!trimmed) return { url: null, error: null };

  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    if (candidate.includes('.') && !/\s/.test(candidate)) {
      candidate = `https://${candidate}`;
    } else {
      return {
        url: null,
        error: 'Please enter a valid web address starting with https://',
      };
    }
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        url: null,
        error: 'Recipe links must start with http:// or https://',
      };
    }
    const finalUrl = parsed.toString();
    if (finalUrl.length > VALIDATION_LIMITS.MAX_RECIPE_URL_LENGTH) {
      return {
        url: null,
        error: `Recipe link must be under ${VALIDATION_LIMITS.MAX_RECIPE_URL_LENGTH} characters.`,
      };
    }
    return { url: finalUrl, error: null };
  } catch {
    return {
      url: null,
      error: 'Please enter a valid web address (e.g., https://example.com/recipe).',
    };
  }
}

export function isSafeHttpUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function formatLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseLocalDateKey(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0, 0);
}

export function buildMealDocId(dateKey: string, slot: MealSlot): string {
  return `${dateKey}_${slot}`;
}

export interface WeekDayInfo {
  dateKey: string;
  date: Date;
  dayName: string; // Sunday
  shortDay: string; // Sun
  monthDayLabel: string; // Dec 2
  isToday: boolean;
  isPast: boolean;
}

/**
 * Computes Sunday–Saturday days for the requested week offset (0 = This Week, 1 = Next Week).
 */
export function getWeekDays(weekOffset = 0, now: Date = new Date()): {
  days: WeekDayInfo[];
  rangeLabel: string;
} {
  const todayMid = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    12,
    0,
    0,
    0
  );
  const todayKey = formatLocalDateKey(todayMid);
  const sunday = new Date(todayMid);
  sunday.setDate(todayMid.getDate() - todayMid.getDay() + weekOffset * 7);

  const days: WeekDayInfo[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(sunday);
    d.setDate(sunday.getDate() + i);
    const key = formatLocalDateKey(d);
    days.push({
      dateKey: key,
      date: d,
      dayName: d.toLocaleDateString(undefined, { weekday: 'long' }),
      shortDay: d.toLocaleDateString(undefined, { weekday: 'short' }),
      monthDayLabel: d.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
      }),
      isToday: key === todayKey,
      isPast: key < todayKey,
    });
  }

  const first = days[0].date;
  const last = days[6].date;
  const sameMonth = first.getMonth() === last.getMonth();
  const rangeLabel = sameMonth
    ? `${first.toLocaleDateString(undefined, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      })} – ${last.toLocaleDateString(undefined, {
        weekday: 'short',
        day: 'numeric',
      })}`
    : `${first.toLocaleDateString(undefined, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      })} – ${last.toLocaleDateString(undefined, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      })}`;

  return { days, rangeLabel };
}
