import React, { useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  ExternalLink,
  ShoppingCart,
  Check,
  SlidersHorizontal,
  GripVertical,
  ArrowLeftRight,
  Copy,
  X,
} from 'lucide-react';
import { MealPlanEntry, MealSlot } from '../types';
import {
  MEAL_SLOT_META,
  buildMealDocId,
  getWeekDays,
  isSafeHttpUrl,
  parseIngredientsToGroceryLines,
  parseLocalDateKey,
} from '../utils/mealsAndGroceries';

interface MealPlanTabProps {
  mealPlans: MealPlanEntry[];
  enabledSlots: MealSlot[];
  onOpenMealSlot: (
    dateKey: string,
    slot: MealSlot,
    existingMeal: MealPlanEntry | null
  ) => void;
  onRelocateMeal: (
    sourceMeal: MealPlanEntry,
    targetDateKey: string,
    targetSlot: MealSlot,
    mode: 'move' | 'copy'
  ) => Promise<void>;
  onAddMealToGroceries: (
    meal: MealPlanEntry
  ) => Promise<{ added: number; skipped: number }>;
  onOpenMealSettings: () => void;
}

export const MealPlanTab: React.FC<MealPlanTabProps> = ({
  mealPlans,
  enabledSlots,
  onOpenMealSlot,
  onRelocateMeal,
  onAddMealToGroceries,
  onOpenMealSettings,
}) => {
  const [weekOffset, setWeekOffset] = useState(0);
  const [addingMealId, setAddingMealId] = useState<string | null>(null);
  const [addedFeedbackMap, setAddedFeedbackMap] = useState<
    Record<string, string>
  >({});

  // Desktop HTML5 Drag-and-Drop state
  const [draggedMeal, setDraggedMeal] = useState<MealPlanEntry | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<{
    dateKey: string;
    slot: MealSlot;
    isCopy: boolean;
  } | null>(null);
  const weekHoverTimerRef = useRef<number | null>(null);

  // Quick Move / Swap / Duplicate picker state (mobile & desktop)
  const [relocateSourceMeal, setRelocateSourceMeal] =
    useState<MealPlanEntry | null>(null);
  const [relocateMode, setRelocateMode] = useState<'move' | 'copy'>('move');
  const [relocateWeekOffset, setRelocateWeekOffset] = useState(0);
  const [isRelocating, setIsRelocating] = useState(false);

  const { days, rangeLabel } = useMemo(
    () => getWeekDays(weekOffset),
    [weekOffset]
  );

  const { days: pickerDays, rangeLabel: pickerRangeLabel } = useMemo(
    () => getWeekDays(relocateWeekOffset),
    [relocateWeekOffset]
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

  const clearWeekHoverTimer = () => {
    if (weekHoverTimerRef.current !== null) {
      window.clearTimeout(weekHoverTimerRef.current);
      weekHoverTimerRef.current = null;
    }
  };

  const handleWeekButtonDragOver = (
    e: React.DragEvent,
    targetOffset: number | 'prev' | 'next'
  ) => {
    if (!draggedMeal) return;
    e.preventDefault();
    if (weekHoverTimerRef.current !== null) return;
    weekHoverTimerRef.current = window.setTimeout(() => {
      weekHoverTimerRef.current = null;
      setWeekOffset((current) =>
        targetOffset === 'prev'
          ? current - 1
          : targetOffset === 'next'
          ? current + 1
          : targetOffset
      );
    }, 420);
  };

  const handleDragStart = (e: React.DragEvent, meal: MealPlanEntry) => {
    setDraggedMeal(meal);
    e.dataTransfer.effectAllowed = 'copyMove';
    e.dataTransfer.setData('text/plain', meal.id);
  };

  const handleDragEnd = () => {
    clearWeekHoverTimer();
    setDraggedMeal(null);
    setDragOverTarget(null);
  };

  const handleSlotDragOver = (
    e: React.DragEvent,
    dateKey: string,
    slot: MealSlot
  ) => {
    if (!draggedMeal) return;
    e.preventDefault();
    const isCopy = Boolean(e.altKey);
    e.dataTransfer.dropEffect = isCopy ? 'copy' : 'move';
    if (
      !dragOverTarget ||
      dragOverTarget.dateKey !== dateKey ||
      dragOverTarget.slot !== slot ||
      dragOverTarget.isCopy !== isCopy
    ) {
      setDragOverTarget({ dateKey, slot, isCopy });
    }
  };

  const handleSlotDrop = async (
    e: React.DragEvent,
    targetDateKey: string,
    targetSlot: MealSlot
  ) => {
    e.preventDefault();
    clearWeekHoverTimer();
    const source = draggedMeal;
    const isCopy = Boolean(e.altKey);
    setDraggedMeal(null);
    setDragOverTarget(null);

    if (!source) return;
    if (source.dateKey === targetDateKey && source.slot === targetSlot) {
      return;
    }

    await onRelocateMeal(
      source,
      targetDateKey,
      targetSlot,
      isCopy ? 'copy' : 'move'
    );
  };

  const handleQuickAddGroceries = async (
    e: React.MouseEvent,
    meal: MealPlanEntry
  ) => {
    e.stopPropagation();
    if (addingMealId) return;
    setAddingMealId(meal.id);
    try {
      const res = await onAddMealToGroceries(meal);
      const label = res.added > 0 ? `Added ${res.added}` : 'On list';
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

  const openRelocateModal = (
    e: React.MouseEvent,
    meal: MealPlanEntry,
    defaultMode: 'move' | 'copy' = 'move'
  ) => {
    e.stopPropagation();
    setRelocateSourceMeal(meal);
    setRelocateMode(defaultMode);
    setRelocateWeekOffset(weekOffset);
  };

  const handlePickRelocateSlot = async (
    targetDateKey: string,
    targetSlot: MealSlot
  ) => {
    if (!relocateSourceMeal || isRelocating) return;
    if (
      relocateSourceMeal.dateKey === targetDateKey &&
      relocateSourceMeal.slot === targetSlot
    ) {
      return;
    }
    setIsRelocating(true);
    try {
      await onRelocateMeal(
        relocateSourceMeal,
        targetDateKey,
        targetSlot,
        relocateMode
      );
      setRelocateSourceMeal(null);
    } finally {
      setIsRelocating(false);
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
            <span className="hidden md:inline text-[var(--text-muted)]">
              · Drag meals to move or swap (hold Alt/Option to duplicate)
            </span>
          </div>
        </div>

        {/* Week Navigation: This Week / Next Week + Prev/Next arrows (also hoverable while dragging!) */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex p-1 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)]">
            <button
              type="button"
              onClick={() => setWeekOffset(0)}
              onDragOver={(e) => handleWeekButtonDragOver(e, 0)}
              onDragLeave={clearWeekHoverTimer}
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
              onDragOver={(e) => handleWeekButtonDragOver(e, 1)}
              onDragLeave={clearWeekHoverTimer}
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
              onDragOver={(e) => handleWeekButtonDragOver(e, 'prev')}
              onDragLeave={clearWeekHoverTimer}
              aria-label="Previous week"
              className="min-h-[44px] min-w-[44px] rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] hover:border-[var(--accent-terracotta)] text-[var(--text-primary)] flex items-center justify-center transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setWeekOffset((w) => w + 1)}
              onDragOver={(e) => handleWeekButtonDragOver(e, 'next')}
              onDragLeave={clearWeekHoverTimer}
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

                  const isDraggedSource = Boolean(
                    draggedMeal &&
                      draggedMeal.dateKey === day.dateKey &&
                      draggedMeal.slot === slot
                  );
                  const isDropTarget = Boolean(
                    draggedMeal &&
                      !isDraggedSource &&
                      dragOverTarget &&
                      dragOverTarget.dateKey === day.dateKey &&
                      dragOverTarget.slot === slot
                  );
                  const isDropCopy = Boolean(dragOverTarget?.isCopy);

                  if (!meal) {
                    return (
                      <button
                        key={slot}
                        type="button"
                        onClick={() => onOpenMealSlot(day.dateKey, slot, null)}
                        onDragOver={(e) =>
                          handleSlotDragOver(e, day.dateKey, slot)
                        }
                        onDragLeave={() => {
                          if (
                            dragOverTarget?.dateKey === day.dateKey &&
                            dragOverTarget?.slot === slot
                          ) {
                            setDragOverTarget(null);
                          }
                        }}
                        onDrop={(e) =>
                          void handleSlotDrop(e, day.dateKey, slot)
                        }
                        className={`w-full min-h-[48px] px-3 py-2 rounded-xl border border-dashed text-left flex items-center justify-between gap-2 transition-all cursor-pointer group ${
                          isDropTarget
                            ? isDropCopy
                              ? 'border-2 border-[var(--accent-sage)] bg-[var(--accent-sage)]/10'
                              : 'border-2 border-[var(--accent-terracotta)] bg-[var(--accent-ochre-bg)]'
                            : 'border-[var(--border-subtle)] hover:border-[var(--accent-terracotta)] hover:bg-[var(--bg-container)]/60'
                        }`}
                      >
                        <span className="text-sm font-bold text-[var(--text-muted)] group-hover:text-[var(--text-primary)]">
                          {slotMeta.label}
                        </span>
                        {isDropTarget && draggedMeal ? (
                          <span
                            className={`text-sm font-bold inline-flex items-center gap-1 whitespace-nowrap ${
                              isDropCopy
                                ? 'text-[var(--accent-sage)]'
                                : 'text-[var(--accent-terracotta)]'
                            }`}
                          >
                            {isDropCopy ? (
                              <>
                                <Copy className="w-4 h-4" />
                                Duplicate here
                              </>
                            ) : (
                              <>
                                <ArrowLeftRight className="w-4 h-4" />
                                Move here
                              </>
                            )}
                          </span>
                        ) : (
                          <span className="text-sm font-semibold text-[var(--text-muted)] group-hover:text-[var(--accent-terracotta)] inline-flex items-center gap-1 whitespace-nowrap">
                            <Plus className="w-4 h-4" />
                            Plan
                          </span>
                        )}
                      </button>
                    );
                  }

                  return (
                    <div
                      key={slot}
                      draggable
                      onDragStart={(e) => handleDragStart(e, meal)}
                      onDragEnd={handleDragEnd}
                      onDragOver={(e) =>
                        handleSlotDragOver(e, day.dateKey, slot)
                      }
                      onDragLeave={() => {
                        if (
                          dragOverTarget?.dateKey === day.dateKey &&
                          dragOverTarget?.slot === slot
                        ) {
                          setDragOverTarget(null);
                        }
                      }}
                      onDrop={(e) =>
                        void handleSlotDrop(e, day.dateKey, slot)
                      }
                      onClick={() => onOpenMealSlot(day.dateKey, slot, meal)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onOpenMealSlot(day.dateKey, slot, meal);
                        }
                      }}
                      role="button"
                      tabIndex={0}
                      className={`w-full rounded-xl border px-3 py-2.5 text-left transition-all cursor-grab active:cursor-grabbing space-y-1.5 ${
                        isDraggedSource
                          ? 'opacity-50 border-dashed border-[var(--accent-terracotta)] bg-[var(--bg-container)]/40'
                          : isDropTarget
                          ? isDropCopy
                            ? 'border-2 border-[var(--accent-sage)] bg-[var(--accent-sage)]/10 ring-2 ring-[var(--accent-sage)]/30'
                            : 'border-2 border-[var(--accent-terracotta)] bg-[var(--accent-ochre-bg)] ring-2 ring-[var(--accent-terracotta)]/30'
                          : 'bg-[var(--bg-container)]/65 hover:bg-[var(--bg-container)] border-[var(--border-subtle)] hover:border-[var(--accent-terracotta)]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1 flex items-start gap-1.5">
                          <GripVertical
                            aria-hidden="true"
                            className="w-4 h-4 text-[var(--text-muted)] shrink-0 mt-0.5 hidden sm:block"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-bold text-[var(--accent-terracotta)] leading-tight">
                                {slotMeta.label}
                              </span>
                              {isDropTarget && (
                                <span
                                  className={`text-sm font-bold inline-flex items-center gap-1 ${
                                    isDropCopy
                                      ? 'text-[var(--accent-sage)]'
                                      : 'text-[var(--accent-terracotta)]'
                                  }`}
                                >
                                  ·{' '}
                                  {isDropCopy
                                    ? 'Replace with copy'
                                    : 'Swap meals'}
                                </span>
                              )}
                            </div>
                            <div className="text-[15px] font-bold text-[var(--text-primary)] leading-snug break-words mt-0.5">
                              {meal.title}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => openRelocateModal(e, meal, 'move')}
                            title="Move, swap, or duplicate meal to another slot"
                            aria-label={`Move, swap, or duplicate ${meal.title}`}
                            className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-subtle)] hover:border-[var(--accent-terracotta)] text-sm font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <ArrowLeftRight className="w-3.5 h-3.5 text-[var(--accent-terracotta)]" />
                            <span className="md:hidden lg:inline">Move</span>
                          </button>

                          {ingredientList.length > 0 && (
                            <button
                              type="button"
                              disabled={addingMealId === meal.id}
                              onClick={(e) =>
                                void handleQuickAddGroceries(e, meal)
                              }
                              title="Add ingredients to Grocery List"
                              className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-subtle)] hover:border-[var(--accent-sage)] text-sm font-bold text-[var(--accent-sage)] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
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

      {/* Quick Move / Swap / Duplicate Picker Modal (Touch-Friendly for Mobile & Desktop) */}
      {relocateSourceMeal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/50 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="relocate-meal-title"
          onClick={() => setRelocateSourceMeal(null)}
        >
          <div
            className="w-full sm:max-w-xl max-h-[90vh] rounded-t-3xl sm:rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-4 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-bold text-[var(--accent-terracotta)] truncate">
                  {
                    MEAL_SLOT_META[relocateSourceMeal.slot].label
                  }{' '}
                  ·{' '}
                  {parseLocalDateKey(
                    relocateSourceMeal.dateKey
                  ).toLocaleDateString(undefined, {
                    weekday: 'short',
                    month: 'short',
                    day: 'numeric',
                  })}
                </div>
                <h3
                  id="relocate-meal-title"
                  className="text-lg font-display font-semibold text-[var(--text-primary)] truncate"
                >
                  {relocateSourceMeal.title}
                </h3>
              </div>

              <button
                type="button"
                onClick={() => setRelocateSourceMeal(null)}
                aria-label="Close move meal picker"
                className="min-h-[44px] min-w-[44px] rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Mode Toggle (Move / Swap vs Duplicate) + Week Switcher */}
            <div className="px-4 py-3 bg-[var(--bg-container)]/50 border-b border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="inline-flex p-1 rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)]">
                <button
                  type="button"
                  onClick={() => setRelocateMode('move')}
                  className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-sm font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                    relocateMode === 'move'
                      ? 'bg-[var(--accent-terracotta)] text-white dark:text-[#181412]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <ArrowLeftRight className="w-4 h-4" />
                  Move / Swap
                </button>
                <button
                  type="button"
                  onClick={() => setRelocateMode('copy')}
                  className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-sm font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                    relocateMode === 'copy'
                      ? 'bg-[var(--accent-sage)] text-white dark:text-[#181412]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Copy className="w-4 h-4" />
                  Duplicate (Copy)
                </button>
              </div>

              <div className="flex items-center justify-between sm:justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setRelocateWeekOffset((w) => w - 1)}
                  aria-label="Previous week"
                  className="min-h-[38px] min-w-[38px] rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--text-primary)] cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="text-sm font-bold text-[var(--text-primary)] px-2 tabular-nums whitespace-nowrap">
                  {pickerRangeLabel}
                </span>
                <button
                  type="button"
                  onClick={() => setRelocateWeekOffset((w) => w + 1)}
                  aria-label="Next week"
                  className="min-h-[38px] min-w-[38px] rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--text-primary)] cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Day & Slot Destination Grid */}
            <div className="p-4 overflow-y-auto space-y-2.5 flex-1">
              <p className="text-sm text-[var(--text-secondary)] leading-snug">
                {relocateMode === 'move'
                  ? 'Tap any slot below to move this meal there. If the slot already has a meal, the two meals will swap places.'
                  : 'Tap any slot below to place a duplicate copy of this meal (great for leftovers).'}
              </p>

              <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-container)]/35">
                {pickerDays.map((day) => (
                  <div
                    key={day.dateKey}
                    className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0">
                      <div className="text-[15px] font-bold text-[var(--text-primary)] flex items-center gap-2">
                        <span>{day.dayName}</span>
                        <span className="text-sm font-semibold text-[var(--text-secondary)] tabular-nums">
                          {day.monthDayLabel}
                        </span>
                        {day.isToday && (
                          <span className="text-sm font-bold text-[var(--accent-terracotta)]">
                            · Today
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap sm:justify-end">
                      {enabledSlots.map((slot) => {
                        const slotMeta = MEAL_SLOT_META[slot];
                        const isCurrentSlot =
                          relocateSourceMeal.dateKey === day.dateKey &&
                          relocateSourceMeal.slot === slot;
                        const targetMeal =
                          mealLookup.get(buildMealDocId(day.dateKey, slot)) ||
                          null;

                        if (isCurrentSlot) {
                          return (
                            <span
                              key={slot}
                              className="min-h-[42px] px-3 py-1.5 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] text-sm font-bold text-[var(--text-muted)] inline-flex items-center justify-center whitespace-nowrap opacity-60"
                            >
                              {slotMeta.label} (Current)
                            </span>
                          );
                        }

                        return (
                          <button
                            key={slot}
                            type="button"
                            disabled={isRelocating}
                            onClick={() =>
                              void handlePickRelocateSlot(day.dateKey, slot)
                            }
                            className={`min-h-[42px] px-3 py-1.5 rounded-xl border text-left transition-colors cursor-pointer disabled:opacity-50 ${
                              targetMeal
                                ? 'bg-[var(--accent-ochre-bg)] border-[var(--accent-ochre-border)] hover:border-[var(--accent-terracotta)]'
                                : 'bg-[var(--bg-card)] border-[var(--border-subtle)] hover:border-[var(--accent-terracotta)]'
                            }`}
                          >
                            <div className="text-sm font-bold text-[var(--text-primary)] whitespace-nowrap flex items-center gap-1">
                              <span>{slotMeta.label}</span>
                              {targetMeal ? (
                                <span className="text-[var(--accent-terracotta)]">
                                  · {relocateMode === 'move' ? 'Swap' : 'Replace'}
                                </span>
                              ) : (
                                <span className="text-[var(--accent-sage)]">
                                  · {relocateMode === 'move' ? 'Move' : 'Copy'}
                                </span>
                              )}
                            </div>
                            {targetMeal && (
                              <div className="text-sm text-[var(--text-secondary)] truncate max-w-[160px] leading-tight">
                                {targetMeal.title}
                              </div>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
