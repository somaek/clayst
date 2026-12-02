import React, { useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  ExternalLink,
  ShoppingCart,
  Check,
  SlidersHorizontal,
} from 'lucide-react';
import { MealPlanEntry, MealSlot } from '../types';
import {
  MEAL_SLOT_META,
  buildMealDocId,
  getWeekDays,
  isSafeHttpUrl,
  parseIngredientsToGroceryLines,
} from '../utils/mealsAndGroceries';

interface MealPlanTabProps {
  mealPlans: MealPlanEntry[];
  enabledSlots: MealSlot[];
  onOpenMealSlot: (
    dateKey: string,
    slot: MealSlot,
    existingMeal: MealPlanEntry | null
  ) => void;
  onAddMealToGroceries: (
    meal: MealPlanEntry
  ) => Promise<{ added: number; skipped: number }>;
  onOpenMealSettings: () => void;
}

export const MealPlanTab: React.FC<MealPlanTabProps> = ({
  mealPlans,
  enabledSlots,
  onOpenMealSlot,
  onAddMealToGroceries,
  onOpenMealSettings,
}) => {
  const [weekOffset, setWeekOffset] = useState(0);
  const [addingMealId, setAddingMealId] = useState<string | null>(null);
  const [addedFeedbackMap, setAddedFeedbackMap] = useState<
    Record<string, string>
  >({});

  const { days, rangeLabel } = useMemo(
    () => getWeekDays(weekOffset),
    [weekOffset]
  );

  const mealLookup = useMemo(() => {
    const map = new Map<string, MealPlanEntry>();
    for (const entry of mealPlans) {
      map.set(entry.id, entry);
      map.set(buildMealDocId(entry.dateKey, entry.slot), entry);
    }
    return map;
  }, [mealPlans]);

  const totalWeekSlots = days.length * enabledSlots.length;
  const plannedWeekCount = useMemo(() => {
    let count = 0;
    for (const day of days) {
      for (const slot of enabledSlots) {
        if (mealLookup.has(buildMealDocId(day.dateKey, slot))) {
          count++;
        }
      }
    }
    return count;
  }, [days, enabledSlots, mealLookup]);

  const handleQuickAddGroceries = async (
    e: React.MouseEvent,
    meal: MealPlanEntry
  ) => {
    e.stopPropagation();
    if (addingMealId) return;
    setAddingMealId(meal.id);
    try {
      const res = await onAddMealToGroceries(meal);
      const label =
        res.added > 0 ? `Added ${res.added}` : 'On list';
      setAddedFeedbackMap((prev) => ({ ...prev, [meal.id]: label }));
      window.setTimeout(() => {
        setAddedFeedbackMap((prev) => {
          const next = { ...prev };
          delete next[meal.id];
          return next;
        });
      }, 2400);
    } finally {
      setAddingMealId(null);
    }
  };

  return (
    <div className="space-y-3.5 pb-20">
      {/* Compact Week Control Header */}
      <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <h2 className="text-lg font-display font-semibold text-[var(--text-primary)] leading-tight">
              {weekOffset === 0
                ? 'This Week'
                : weekOffset === 1
                ? 'Next Week'
                : weekOffset === -1
                ? 'Last Week'
                : rangeLabel}
            </h2>
            <span className="text-sm font-semibold text-[var(--text-secondary)] tabular-nums">
              · {rangeLabel}
            </span>
          </div>
          <div className="text-sm text-[var(--text-muted)] mt-0.5 tabular-nums flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>
              {plannedWeekCount} of {totalWeekSlots} meals planned
            </span>
            <span>·</span>
            <button
              type="button"
              onClick={onOpenMealSettings}
              className="inline-flex items-center gap-1 font-bold text-[var(--accent-terracotta)] hover:underline cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>
                {enabledSlots.map((s) => MEAL_SLOT_META[s].label).join(' · ')}
              </span>
            </button>
          </div>
        </div>

        {/* Week Navigation: This Week / Next Week + Prev/Next arrows */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex p-1 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)]">
            <button
              type="button"
              onClick={() => setWeekOffset(0)}
              className={`min-h-[40px] px-3.5 py-1.5 rounded-lg text-sm font-bold transition-colors cursor-pointer whitespace-nowrap ${
                weekOffset === 0
                  ? 'bg-[var(--bg-card)] text-[var(--accent-terracotta)] shadow-xs border border-[var(--border-subtle)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              This Week
            </button>
            <button
              type="button"
              onClick={() => setWeekOffset(1)}
              className={`min-h-[40px] px-3.5 py-1.5 rounded-lg text-sm font-bold transition-colors cursor-pointer whitespace-nowrap ${
                weekOffset === 1
                  ? 'bg-[var(--bg-card)] text-[var(--accent-terracotta)] shadow-xs border border-[var(--border-subtle)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Next Week
            </button>
          </div>

          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() => setWeekOffset((w) => w - 1)}
              aria-label="Previous week"
              className="min-h-[44px] min-w-[44px] rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] hover:border-[var(--accent-terracotta)] text-[var(--text-primary)] flex items-center justify-center transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setWeekOffset((w) => w + 1)}
              aria-label="Following week"
              className="min-h-[44px] min-w-[44px] rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] hover:border-[var(--accent-terracotta)] text-[var(--text-primary)] flex items-center justify-center transition-colors cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Sun–Sat 7-Day Weekly Meal Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {days.map((day) => {
          return (
            <section
              key={day.dateKey}
              aria-label={`${day.dayName}, ${day.monthDayLabel}`}
              className={`rounded-2xl bg-[var(--bg-card)] border transition-colors flex flex-col overflow-hidden ${
                day.isToday
                  ? 'border-[var(--accent-terracotta)] shadow-xs'
                  : 'border-[var(--border-subtle)]'
              }`}
            >
              {/* Day Header */}
              <div
                className={`px-3.5 py-2.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 ${
                  day.isToday
                    ? 'bg-[var(--accent-ochre-bg)]'
                    : 'bg-[var(--bg-container)]/50'
                }`}
              >
                <div className="flex items-baseline gap-2 min-w-0">
                  <h3 className="text-[16px] font-display font-semibold text-[var(--text-primary)] truncate">
                    {day.dayName}
                  </h3>
                  <span className="text-sm font-semibold text-[var(--text-secondary)] tabular-nums shrink-0">
                    {day.monthDayLabel}
                  </span>
                </div>
                {day.isToday && (
                  <span className="text-sm font-bold text-[var(--accent-terracotta)] shrink-0">
                    Today
                  </span>
                )}
              </div>

              {/* Enabled Meal Slots */}
              <div className="p-2.5 space-y-2 flex-1">
                {enabledSlots.map((slot) => {
                  const slotMeta = MEAL_SLOT_META[slot];
                  const mealId = buildMealDocId(day.dateKey, slot);
                  const meal = mealLookup.get(mealId) || null;
                  const ingredientList = meal
                    ? parseIngredientsToGroceryLines(meal.ingredients)
                    : [];
                  const hasRecipe = Boolean(
                    meal?.recipeUrl && isSafeHttpUrl(meal.recipeUrl)
                  );
                  const feedback = meal ? addedFeedbackMap[meal.id] : undefined;

                  if (!meal) {
                    return (
                      <button
                        key={slot}
                        type="button"
                        onClick={() => onOpenMealSlot(day.dateKey, slot, null)}
                        className="w-full min-h-[48px] px-3 py-2 rounded-xl border border-dashed border-[var(--border-subtle)] hover:border-[var(--accent-terracotta)] hover:bg-[var(--bg-container)]/60 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer group"
                      >
                        <span className="text-sm font-bold text-[var(--text-muted)] group-hover:text-[var(--text-primary)]">
                          {slotMeta.label}
                        </span>
                        <span className="text-sm font-semibold text-[var(--text-muted)] group-hover:text-[var(--accent-terracotta)] inline-flex items-center gap-1 whitespace-nowrap">
                          <Plus className="w-4 h-4" />
                          Plan
                        </span>
                      </button>
                    );
                  }

                  return (
                    <div
                      key={slot}
                      onClick={() => onOpenMealSlot(day.dateKey, slot, meal)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onOpenMealSlot(day.dateKey, slot, meal);
                        }
                      }}
                      role="button"
                      tabIndex={0}
                      className="w-full rounded-xl bg-[var(--bg-container)]/65 hover:bg-[var(--bg-container)] border border-[var(--border-subtle)] hover:border-[var(--accent-terracotta)] px-3 py-2.5 text-left transition-colors cursor-pointer space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-bold text-[var(--accent-terracotta)] leading-tight">
                            {slotMeta.label}
                          </div>
                          <div className="text-[15px] font-bold text-[var(--text-primary)] leading-snug break-words mt-0.5">
                            {meal.title}
                          </div>
                        </div>

                        {ingredientList.length > 0 && (
                          <button
                            type="button"
                            disabled={addingMealId === meal.id}
                            onClick={(e) => void handleQuickAddGroceries(e, meal)}
                            title="Add ingredients to Grocery List"
                            className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-subtle)] hover:border-[var(--accent-sage)] text-sm font-bold text-[var(--accent-sage)] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                          >
                            {feedback ? (
                              <>
                                <Check className="w-4 h-4" />
                                <span>{feedback}</span>
                              </>
                            ) : (
                              <>
                                <ShoppingCart className="w-4 h-4" />
                                <span>Add</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>

                      {(ingredientList.length > 0 || hasRecipe) && (
                        <div className="text-sm text-[var(--text-secondary)] flex flex-wrap items-center gap-x-2 gap-y-0.5 leading-snug">
                          {ingredientList.length > 0 && (
                            <span className="tabular-nums">
                              {ingredientList.length}{' '}
                              {ingredientList.length === 1
                                ? 'ingredient'
                                : 'ingredients'}
                            </span>
                          )}
                          {ingredientList.length > 0 && hasRecipe && (
                            <span aria-hidden="true">·</span>
                          )}
                          {hasRecipe && meal.recipeUrl && (
                            <a
                              href={meal.recipeUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-1 font-bold text-[var(--accent-terracotta)] hover:underline"
                            >
                              Recipe
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
};
