import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  ExternalLink,
  ShoppingCart,
  Trash2,
  Check,
  AlertCircle,
  Link2,
  UtensilsCrossed,
  ArrowLeftRight,
  Copy,
} from 'lucide-react';
import { MealPlanEntry, MealSlot } from '../types';
import { VALIDATION_LIMITS } from '../firebase';
import {
  MEAL_SLOT_META,
  formatLocalDateKey,
  getWeekDays,
  isSafeHttpUrl,
  normalizeRecipeUrl,
  parseIngredientsToGroceryLines,
  parseLocalDateKey,
} from '../utils/mealsAndGroceries';

export interface MealDraftInput {
  dateKey: string;
  slot: MealSlot;
  title: string;
  ingredients: string;
  recipeUrl: string | null;
}

interface MealDetailDrawerProps {
  isOpen: boolean;
  dateKey: string | null;
  slot: MealSlot | null;
  existingMeal: MealPlanEntry | null;
  enabledSlots: MealSlot[];
  onClose: () => void;
  onSaveMeal: (draft: MealDraftInput) => Promise<void>;
  onDeleteMeal: (meal: MealPlanEntry) => Promise<void>;
  onRelocateMeal: (
    sourceMeal: MealPlanEntry,
    targetDateKey: string,
    targetSlot: MealSlot,
    mode: 'move' | 'copy'
  ) => Promise<void>;
  onAddIngredientsToGroceries: (
    ingredientsText: string,
    mealTitle: string
  ) => Promise<{ added: number; skipped: number }>;
}

export const MealDetailDrawer: React.FC<MealDetailDrawerProps> = ({
  isOpen,
  dateKey,
  slot,
  existingMeal,
  enabledSlots,
  onClose,
  onSaveMeal,
  onDeleteMeal,
  onRelocateMeal,
  onAddIngredientsToGroceries,
}) => {
  const [title, setTitle] = useState('');
  const [ingredients, setIngredients] = useState('');
  const [recipeUrlInput, setRecipeUrlInput] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isAddingGroceries, setIsAddingGroceries] = useState(false);
  const [justAddedCount, setJustAddedCount] = useState<number | null>(null);

  // Move / Duplicate panel state inside drawer
  const [showRelocatePanel, setShowRelocatePanel] = useState(false);
  const [targetDateKey, setTargetDateKey] = useState('');
  const [targetSlot, setTargetSlot] = useState<MealSlot>('dinner');
  const titleInputRef = useRef<HTMLInputElement | null>(null);

  const upcomingDays = useMemo(() => {
    const thisWeek = getWeekDays(0).days;
    const nextWeek = getWeekDays(1).days;
    return [...thisWeek, ...nextWeek];
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    setTitle(existingMeal?.title || '');
    setIngredients(existingMeal?.ingredients || '');
    setRecipeUrlInput(existingMeal?.recipeUrl || '');
    setErrorMsg('');
    setJustAddedCount(null);
    setShowRelocatePanel(false);

    if (dateKey && slot) {
      const currentDay = parseLocalDateKey(dateKey);
      const nextDay = new Date(currentDay);
      nextDay.setDate(currentDay.getDate() + 1);
      setTargetDateKey(formatLocalDateKey(nextDay));
      setTargetSlot(slot);
    }

    const timer = window.setTimeout(() => {
      titleInputRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [isOpen, dateKey, slot, existingMeal]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  if (!isOpen || !dateKey || !slot) return null;

  const slotMeta = MEAL_SLOT_META[slot];
  const dayDate = parseLocalDateKey(dateKey);
  const formattedDay = dayDate.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });

  const parsedIngredients = parseIngredientsToGroceryLines(ingredients);
  const liveNormalizedUrl = normalizeRecipeUrl(recipeUrlInput);
  const canOpenPreviewLink =
    Boolean(recipeUrlInput.trim()) &&
    !liveNormalizedUrl.error &&
    isSafeHttpUrl(liveNormalizedUrl.url);

  const buildCurrentMealSnapshot = (): MealPlanEntry | null => {
    if (!existingMeal) return null;
    const cleanTitle =
      title.trim().slice(0, VALIDATION_LIMITS.MAX_MEAL_TITLE_LENGTH) ||
      existingMeal.title;
    const urlCheck = normalizeRecipeUrl(recipeUrlInput);
    return {
      ...existingMeal,
      title: cleanTitle,
      ingredients: ingredients
        .trim()
        .slice(0, VALIDATION_LIMITS.MAX_MEAL_INGREDIENTS_LENGTH),
      recipeUrl: urlCheck.error ? existingMeal.recipeUrl : urlCheck.url,
    };
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    const cleanTitle = title
      .trim()
      .slice(0, VALIDATION_LIMITS.MAX_MEAL_TITLE_LENGTH);
    if (!cleanTitle) {
      setErrorMsg('Please enter a meal title.');
      return;
    }

    const urlCheck = normalizeRecipeUrl(recipeUrlInput);
    if (urlCheck.error) {
      setErrorMsg(urlCheck.error);
      return;
    }

    setIsSaving(true);
    try {
      await onSaveMeal({
        dateKey,
        slot,
        title: cleanTitle,
        ingredients: ingredients
          .trim()
          .slice(0, VALIDATION_LIMITS.MAX_MEAL_INGREDIENTS_LENGTH),
        recipeUrl: urlCheck.url,
      });
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not save meal.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleAddToGroceries = async () => {
    setErrorMsg('');
    if (parsedIngredients.length === 0) {
      setErrorMsg('Add at least one ingredient before sending to Groceries.');
      return;
    }

    setIsAddingGroceries(true);
    try {
      const cleanTitle = title
        .trim()
        .slice(0, VALIDATION_LIMITS.MAX_MEAL_TITLE_LENGTH);
      if (cleanTitle) {
        const urlCheck = normalizeRecipeUrl(recipeUrlInput);
        if (!urlCheck.error) {
          await onSaveMeal({
            dateKey,
            slot,
            title: cleanTitle,
            ingredients: ingredients
              .trim()
              .slice(0, VALIDATION_LIMITS.MAX_MEAL_INGREDIENTS_LENGTH),
            recipeUrl: urlCheck.url,
          });
        }
      }

      const result = await onAddIngredientsToGroceries(
        ingredients,
        cleanTitle || `${slotMeta.label} (${formattedDay})`
      );
      setJustAddedCount(result.added);
      window.setTimeout(() => setJustAddedCount(null), 2600);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Could not add ingredients to Groceries.'
      );
    } finally {
      setIsAddingGroceries(false);
    }
  };

  const handleRelocateFromDrawer = async (mode: 'move' | 'copy') => {
    const snapshot = buildCurrentMealSnapshot();
    if (!snapshot) return;
    if (targetDateKey === dateKey && targetSlot === slot) {
      setErrorMsg('Choose a different day or meal slot.');
      return;
    }
    setErrorMsg('');
    setIsSaving(true);
    try {
      await onRelocateMeal(snapshot, targetDateKey, targetSlot, mode);
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not relocate meal.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!existingMeal) return;
    setIsSaving(true);
    try {
      await onDeleteMeal(existingMeal);
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not remove meal.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end md:items-stretch md:justify-end bg-black/50 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="meal-drawer-title"
      onClick={onClose}
    >
      <div
        className="w-full md:max-w-lg max-h-[92vh] md:max-h-none md:h-full bg-[var(--bg-card)] border-t md:border-t-0 md:border-l border-[var(--border-subtle)] rounded-t-3xl md:rounded-none shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile grab handle */}
        <div className="md:hidden flex justify-center pt-2.5 pb-1">
          <div className="w-10 h-1.5 rounded-full bg-[var(--border-subtle)]" />
        </div>

        {/* Header */}
        <div className="px-4 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm font-bold text-[var(--accent-terracotta)] flex items-center gap-1.5">
              <UtensilsCrossed className="w-4 h-4 shrink-0" />
              <span>{slotMeta.label}</span>
              <span>·</span>
              <span className="truncate">{formattedDay}</span>
            </div>
            <h2
              id="meal-drawer-title"
              className="text-xl font-display font-semibold text-[var(--text-primary)] leading-tight mt-0.5"
            >
              {existingMeal ? 'Edit Planned Meal' : `Plan ${slotMeta.label}`}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close meal editor"
            className="min-h-[44px] min-w-[44px] rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form
          id="meal-editor-form"
          onSubmit={handleSubmit}
          className="flex-1 overflow-y-auto px-4 py-4 space-y-4"
        >
          {errorMsg && (
            <div className="rounded-xl bg-[#B93829]/10 border border-[#B93829]/30 p-3 text-sm font-semibold text-[#B93829] dark:text-[#F3A78C] flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Meal Title */}
          <div>
            <label
              htmlFor="meal-title-input"
              className="block text-sm font-bold text-[var(--text-secondary)] mb-1.5"
            >
              Meal Title
            </label>
            <input
              id="meal-title-input"
              ref={titleInputRef}
              type="text"
              required
              maxLength={VALIDATION_LIMITS.MAX_MEAL_TITLE_LENGTH}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={slotMeta.placeholder}
              className="w-full min-h-[44px] rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] focus:border-[var(--accent-terracotta)] focus:outline-none px-3.5 py-2.5 text-[15px] font-semibold text-[var(--text-primary)]"
            />
          </div>

          {/* Ingredients Box */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="meal-ingredients-input"
                className="text-sm font-bold text-[var(--text-secondary)]"
              >
                Ingredients
              </label>
              <span className="text-sm text-[var(--text-muted)] tabular-nums">
                {parsedIngredients.length === 0
                  ? 'One item per line'
                  : `${parsedIngredients.length} ${
                      parsedIngredients.length === 1 ? 'item' : 'items'
                    } ready`}
              </span>
            </div>
            <textarea
              id="meal-ingredients-input"
              rows={6}
              maxLength={VALIDATION_LIMITS.MAX_MEAL_INGREDIENTS_LENGTH}
              value={ingredients}
              onChange={(e) => setIngredients(e.target.value)}
              placeholder={
                'One ingredient per line (or comma-separated):\n2 lbs chicken thighs\n1 bunch cilantro\n2 limes\nCorn tortillas'
              }
              className="w-full rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] focus:border-[var(--accent-terracotta)] focus:outline-none px-3.5 py-2.5 text-[15px] text-[var(--text-primary)] leading-snug resize-y min-h-[140px]"
            />
            {parsedIngredients.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm text-[var(--text-muted)]">
                  Auto-sorted into store aisles when added.
                </span>
                <button
                  type="button"
                  disabled={isAddingGroceries || isSaving}
                  onClick={() => void handleAddToGroceries()}
                  className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[var(--accent-sage)] text-white dark:text-[#181412] text-sm font-bold inline-flex items-center gap-1.5 hover:opacity-95 transition-opacity cursor-pointer whitespace-nowrap disabled:opacity-50"
                >
                  {justAddedCount !== null ? (
                    <>
                      <Check className="w-4 h-4" />
                      {justAddedCount > 0
                        ? `Added ${justAddedCount} to Groceries`
                        : 'Already on Groceries'}
                    </>
                  ) : (
                    <>
                      <ShoppingCart className="w-4 h-4" />
                      {isAddingGroceries
                        ? 'Adding...'
                        : `Add ${parsedIngredients.length} to Groceries`}
                    </>
                  )}
                </button>
              </div>
            )}
          </div>

          {/* Recipe Link */}
          <div>
            <label
              htmlFor="meal-recipe-url-input"
              className="block text-sm font-bold text-[var(--text-secondary)] mb-1.5"
            >
              Recipe Link (Optional)
            </label>
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Link2 className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="meal-recipe-url-input"
                  type="text"
                  inputMode="url"
                  maxLength={VALIDATION_LIMITS.MAX_RECIPE_URL_LENGTH}
                  value={recipeUrlInput}
                  onChange={(e) => setRecipeUrlInput(e.target.value)}
                  placeholder="https://cooking.nytimes.com/..."
                  className="w-full min-h-[44px] rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] focus:border-[var(--accent-terracotta)] focus:outline-none pl-9 pr-3 py-2 text-[15px] text-[var(--text-primary)]"
                />
              </div>
              {canOpenPreviewLink && liveNormalizedUrl.url && (
                <a
                  href={liveNormalizedUrl.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] hover:border-[var(--accent-terracotta)] text-sm font-bold text-[var(--accent-terracotta)] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  Open
                  <ExternalLink className="w-4 h-4" />
                </a>
              )}
            </div>
          </div>

          {/* Move / Swap / Duplicate to Another Day & Slot */}
          {existingMeal && (
            <div className="rounded-xl bg-[var(--bg-container)]/60 border border-[var(--border-subtle)] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                  <ArrowLeftRight className="w-4 h-4 text-[var(--accent-terracotta)]" />
                  Move, Swap, or Duplicate Meal
                </span>
                <button
                  type="button"
                  onClick={() => setShowRelocatePanel((prev) => !prev)}
                  className="min-h-[36px] px-3 py-1 rounded-lg bg-[var(--bg-card)] border border-[var(--border-subtle)] text-sm font-bold text-[var(--accent-terracotta)] cursor-pointer whitespace-nowrap"
                >
                  {showRelocatePanel ? 'Hide' : 'Choose Day & Slot'}
                </button>
              </div>

              {showRelocatePanel && (
                <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="block text-sm text-[var(--text-secondary)] mb-1">
                        Target Day
                      </label>
                      <select
                        value={targetDateKey}
                        onChange={(e) => setTargetDateKey(e.target.value)}
                        className="w-full min-h-[42px] rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] px-3 py-1.5 text-sm font-semibold text-[var(--text-primary)]"
                      >
                        {upcomingDays.map((d) => (
                          <option key={d.dateKey} value={d.dateKey}>
                            {d.dayName}, {d.monthDayLabel}
                            {d.isToday ? ' (Today)' : ''}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-sm text-[var(--text-secondary)] mb-1">
                        Target Meal Slot
                      </label>
                      <select
                        value={targetSlot}
                        onChange={(e) =>
                          setTargetSlot(e.target.value as MealSlot)
                        }
                        className="w-full min-h-[42px] rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] px-3 py-1.5 text-sm font-semibold text-[var(--text-primary)]"
                      >
                        {enabledSlots.map((s) => (
                          <option key={s} value={s}>
                            {MEAL_SLOT_META[s].label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={
                        isSaving ||
                        (targetDateKey === dateKey && targetSlot === slot)
                      }
                      onClick={() => void handleRelocateFromDrawer('move')}
                      className="flex-1 min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-sm font-bold inline-flex items-center justify-center gap-1.5 hover:opacity-95 transition-opacity cursor-pointer whitespace-nowrap disabled:opacity-50"
                    >
                      <ArrowLeftRight className="w-4 h-4" />
                      Move / Swap Here
                    </button>
                    <button
                      type="button"
                      disabled={
                        isSaving ||
                        (targetDateKey === dateKey && targetSlot === slot)
                      }
                      onClick={() => void handleRelocateFromDrawer('copy')}
                      className="flex-1 min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] hover:border-[var(--accent-sage)] text-sm font-bold text-[var(--accent-sage)] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                    >
                      <Copy className="w-4 h-4" />
                      Duplicate Copy
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </form>

        {/* Footer Actions */}
        <div className="px-4 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-card)] flex flex-wrap items-center justify-between gap-2">
          <div>
            {existingMeal && (
              <button
                type="button"
                disabled={isSaving}
                onClick={() => void handleDelete()}
                className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] hover:border-[#B93829] text-sm font-bold text-[#B93829] dark:text-[#F3A78C] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                <Trash2 className="w-4 h-4" />
                Clear Meal
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-[var(--bg-container)] text-sm font-bold text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="meal-editor-form"
              disabled={isSaving || !title.trim()}
              className="min-h-[44px] px-5 py-2 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-[15px] font-bold inline-flex items-center gap-1.5 hover:opacity-95 transition-opacity cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              <Check className="w-4 h-4" />
              {isSaving ? 'Saving...' : 'Save Meal'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
