import React, { useMemo, useState } from 'react';
import {
  Plus,
  Check,
  Trash2,
  Pencil,
  X,
  Search,
  ChevronDown,
  ChevronUp,
  ShoppingBasket,
  UtensilsCrossed,
} from 'lucide-react';
import { GroceryAisle, GroceryItem } from '../types';
import { VALIDATION_LIMITS } from '../firebase';
import {
  GROCERY_AISLES,
  GROCERY_AISLE_MAP,
  inferGroceryAisle,
} from '../utils/mealsAndGroceries';

interface GroceryListTabProps {
  items: GroceryItem[];
  onAddItem: (name: string, aisle: GroceryAisle) => Promise<void>;
  onToggleItem: (item: GroceryItem) => Promise<void>;
  onUpdateItem: (
    item: GroceryItem,
    updates: { name: string; aisle: GroceryAisle }
  ) => Promise<void>;
  onDeleteItem: (item: GroceryItem) => Promise<void>;
  onClearChecked: () => Promise<void>;
  onGoToMeals: () => void;
}

export const GroceryListTab: React.FC<GroceryListTabProps> = ({
  items,
  onAddItem,
  onToggleItem,
  onUpdateItem,
  onDeleteItem,
  onClearChecked,
  onGoToMeals,
}) => {
  const [newName, setNewName] = useState('');
  const [selectedAisle, setSelectedAisle] = useState<'auto' | GroceryAisle>(
    'auto'
  );
  const [isAdding, setIsAdding] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [checkedExpanded, setCheckedExpanded] = useState(true);
  const [isClearingChecked, setIsClearingChecked] = useState(false);

  // Inline editing state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editAisle, setEditAisle] = useState<GroceryAisle>('household');
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  const detectedAisle = useMemo(
    () => (newName.trim() ? inferGroceryAisle(newName) : null),
    [newName]
  );

  const normalizedSearch = searchQuery.trim().toLowerCase();

  const { activeByAisle, activeCount, checkedItems, totalFilteredActive } =
    useMemo(() => {
      const grouped: Record<GroceryAisle, GroceryItem[]> = {
        produce: [],
        dairy: [],
        meat: [],
        bakery: [],
        pantry: [],
        frozen: [],
        beverages: [],
        household: [],
      };
      const checked: GroceryItem[] = [];
      let totalActive = 0;

      for (const item of items) {
        if (item.isChecked) {
          if (
            !normalizedSearch ||
            item.name.toLowerCase().includes(normalizedSearch) ||
            (item.sourceMealTitle || '').toLowerCase().includes(normalizedSearch)
          ) {
            checked.push(item);
          }
          continue;
        }
        totalActive++;
        if (
          normalizedSearch &&
          !item.name.toLowerCase().includes(normalizedSearch) &&
          !(item.sourceMealTitle || '').toLowerCase().includes(normalizedSearch)
        ) {
          continue;
        }
        const safeAisle: GroceryAisle =
          item.aisle in grouped ? item.aisle : 'household';
        grouped[safeAisle].push(item);
      }

      let filteredActive = 0;
      for (const aisle of GROCERY_AISLES) {
        grouped[aisle.id].sort((a, b) => a.name.localeCompare(b.name));
        filteredActive += grouped[aisle.id].length;
      }
      checked.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());

      return {
        activeByAisle: grouped,
        activeCount: totalActive,
        checkedItems: checked,
        totalFilteredActive: filteredActive,
      };
    }, [items, normalizedSearch]);

  const totalCheckedCount = useMemo(
    () => items.filter((i) => i.isChecked).length,
    [items]
  );

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newName
      .trim()
      .slice(0, VALIDATION_LIMITS.MAX_GROCERY_NAME_LENGTH);
    if (!clean || isAdding) return;

    const targetAisle: GroceryAisle =
      selectedAisle === 'auto' ? inferGroceryAisle(clean) : selectedAisle;

    setIsAdding(true);
    try {
      await onAddItem(clean, targetAisle);
      setNewName('');
    } finally {
      setIsAdding(false);
    }
  };

  const startEditing = (item: GroceryItem) => {
    setEditingId(item.id);
    setEditName(item.name);
    setEditAisle(item.aisle);
  };

  const cancelEditing = () => {
    setEditingId(null);
    setEditName('');
  };

  const handleSaveEdit = async (item: GroceryItem) => {
    const clean = editName
      .trim()
      .slice(0, VALIDATION_LIMITS.MAX_GROCERY_NAME_LENGTH);
    if (!clean || isSavingEdit) return;
    setIsSavingEdit(true);
    try {
      await onUpdateItem(item, { name: clean, aisle: editAisle });
      setEditingId(null);
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleClearCheckedClick = async () => {
    if (isClearingChecked || totalCheckedCount === 0) return;
    setIsClearingChecked(true);
    try {
      await onClearChecked();
    } finally {
      setIsClearingChecked(false);
    }
  };

  const nonEmptyAisles = GROCERY_AISLES.filter(
    (aisle) => activeByAisle[aisle.id].length > 0
  );

  return (
    <div className="space-y-3.5 pb-20">
      {/* Quick-Add Grocery Bar */}
      <form
        onSubmit={handleQuickAdd}
        className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-3.5 space-y-2.5"
      >
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <input
            type="text"
            value={newName}
            maxLength={VALIDATION_LIMITS.MAX_GROCERY_NAME_LENGTH}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Add grocery item (e.g., 2 avocados, Greek yogurt)..."
            className="flex-1 min-h-[44px] rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] focus:border-[var(--accent-terracotta)] focus:outline-none px-3.5 py-2 text-[15px] text-[var(--text-primary)]"
          />

          <div className="flex items-center gap-2">
            <select
              aria-label="Store aisle"
              value={selectedAisle}
              onChange={(e) =>
                setSelectedAisle(e.target.value as 'auto' | GroceryAisle)
              }
              className="flex-1 sm:flex-none sm:w-48 min-h-[44px] rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] px-3 py-2 text-sm font-semibold text-[var(--text-primary)]"
            >
              <option value="auto">
                {detectedAisle
                  ? `Auto (${GROCERY_AISLE_MAP[detectedAisle].shortLabel})`
                  : 'Auto Aisle'}
              </option>
              {GROCERY_AISLES.map((aisle) => (
                <option key={aisle.id} value={aisle.id}>
                  {aisle.label}
                </option>
              ))}
            </select>

            <button
              type="submit"
              disabled={isAdding || !newName.trim()}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-[15px] font-bold inline-flex items-center justify-center gap-1.5 hover:opacity-95 transition-opacity cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Plus className="w-4 h-4" />
              <span>Add</span>
            </button>
          </div>
        </div>

        {/* Compact Status & Filter Row */}
        {items.length > 0 && (
          <div className="pt-2 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm text-[var(--text-secondary)] tabular-nums">
              <span className="font-bold text-[var(--text-primary)]">
                {activeCount}
              </span>{' '}
              {activeCount === 1 ? 'item' : 'items'} to buy
              {totalCheckedCount > 0 && (
                <>
                  {' '}
                  ·{' '}
                  <span className="font-bold text-[var(--accent-sage)]">
                    {totalCheckedCount}
                  </span>{' '}
                  in cart
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {items.length >= 6 && (
                <div className="relative">
                  <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter list..."
                    className="w-44 sm:w-52 min-h-[38px] rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] focus:border-[var(--accent-terracotta)] focus:outline-none pl-9 pr-8 py-1.5 text-sm text-[var(--text-primary)]"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear filter"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] p-1 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}

              {totalCheckedCount > 0 && (
                <button
                  type="button"
                  disabled={isClearingChecked}
                  onClick={() => void handleClearCheckedClick()}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] hover:border-[#B93829] text-sm font-bold text-[#B93829] dark:text-[#F3A78C] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                >
                  <Trash2 className="w-4 h-4" />
                  Clear Checked ({totalCheckedCount})
                </button>
              )}
            </div>
          </div>
        )}
      </form>

      {/* Empty State */}
      {items.length === 0 ? (
        <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-8 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-[var(--bg-container)] border border-[var(--border-subtle)] mx-auto flex items-center justify-center text-[var(--accent-terracotta)]">
            <ShoppingBasket className="w-6 h-6" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h3 className="text-lg font-display font-semibold text-[var(--text-primary)]">
              Your household grocery list is empty
            </h3>
            <p className="text-sm text-[var(--text-secondary)] leading-snug">
              Add items above (they sort into store sections automatically), or
              send ingredients in one click from any meal in your weekly plan.
            </p>
          </div>
          <button
            type="button"
            onClick={onGoToMeals}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] hover:border-[var(--accent-terracotta)] text-sm font-bold text-[var(--text-primary)] inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
          >
            <UtensilsCrossed className="w-4 h-4 text-[var(--accent-terracotta)]" />
            Open Weekly Meals
          </button>
        </div>
      ) : (
        <>
          {/* Active Items Grouped by Store Section / Aisle */}
          {nonEmptyAisles.length > 0 ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
              {nonEmptyAisles.map((aisle) => {
                const aisleItems = activeByAisle[aisle.id];
                return (
                  <section
                    key={aisle.id}
                    aria-label={aisle.label}
                    className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] overflow-hidden"
                  >
                    <div className="px-3.5 py-2.5 bg-[var(--bg-container)]/60 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
                      <h3 className="text-[15px] font-display font-semibold text-[var(--text-primary)]">
                        {aisle.label}
                      </h3>
                      <span className="text-sm font-bold text-[var(--text-muted)] tabular-nums">
                        {aisleItems.length}
                      </span>
                    </div>

                    <ul className="divide-y divide-[var(--border-subtle)]">
                      {aisleItems.map((item) => {
                        const isEditing = editingId === item.id;
                        if (isEditing) {
                          return (
                            <li
                              key={item.id}
                              className="p-2.5 bg-[var(--bg-container)]/40 space-y-2"
                            >
                              <div className="flex flex-col sm:flex-row gap-2">
                                <input
                                  type="text"
                                  autoFocus
                                  maxLength={
                                    VALIDATION_LIMITS.MAX_GROCERY_NAME_LENGTH
                                  }
                                  value={editName}
                                  onChange={(e) => setEditName(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      void handleSaveEdit(item);
                                    } else if (e.key === 'Escape') {
                                      cancelEditing();
                                    }
                                  }}
                                  className="flex-1 min-h-[42px] rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] px-3 py-1.5 text-[15px] text-[var(--text-primary)]"
                                />
                                <select
                                  value={editAisle}
                                  onChange={(e) =>
                                    setEditAisle(e.target.value as GroceryAisle)
                                  }
                                  className="min-h-[42px] rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] px-2.5 py-1.5 text-sm font-semibold text-[var(--text-primary)]"
                                >
                                  {GROCERY_AISLES.map((opt) => (
                                    <option key={opt.id} value={opt.id}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={cancelEditing}
                                  className="min-h-[38px] px-3 py-1 rounded-lg bg-[var(--bg-card)] border border-[var(--border-subtle)] text-sm font-bold text-[var(--text-secondary)] cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={isSavingEdit || !editName.trim()}
                                  onClick={() => void handleSaveEdit(item)}
                                  className="min-h-[38px] px-3.5 py-1 rounded-lg bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-sm font-bold cursor-pointer disabled:opacity-50"
                                >
                                  Save
                                </button>
                              </div>
                            </li>
                          );
                        }

                        return (
                          <li
                            key={item.id}
                            className="flex items-center gap-1.5 px-2 py-1 hover:bg-[var(--bg-container)]/40 transition-colors"
                          >
                            <button
                              type="button"
                              onClick={() => void onToggleItem(item)}
                              aria-label={`Mark ${item.name} as picked up`}
                              className="min-h-[44px] flex-1 flex items-center gap-3 px-1.5 py-1.5 text-left cursor-pointer group min-w-0"
                            >
                              <span className="w-6 h-6 rounded-lg border-2 border-[var(--border-subtle)] group-hover:border-[var(--accent-sage)] flex items-center justify-center shrink-0 transition-colors" />
                              <span className="min-w-0 flex-1">
                                <span className="block text-[15px] font-semibold text-[var(--text-primary)] leading-snug break-words">
                                  {item.name}
                                </span>
                                {item.sourceMealTitle && (
                                  <span className="block text-sm text-[var(--text-muted)] truncate leading-tight">
                                    from {item.sourceMealTitle}
                                  </span>
                                )}
                              </span>
                            </button>

                            <div className="flex items-center shrink-0">
                              <button
                                type="button"
                                onClick={() => startEditing(item)}
                                aria-label={`Edit ${item.name}`}
                                className="min-h-[40px] min-w-[40px] rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-container)] flex items-center justify-center transition-colors cursor-pointer"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void onDeleteItem(item)}
                                aria-label={`Remove ${item.name}`}
                                className="min-h-[40px] min-w-[40px] rounded-xl text-[var(--text-muted)] hover:text-[#B93829] hover:bg-[var(--bg-container)] flex items-center justify-center transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                );
              })}
            </div>
          ) : normalizedSearch ? (
            <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-6 text-center text-sm text-[var(--text-secondary)]">
              No active grocery items match &ldquo;{searchQuery}&rdquo;.
            </div>
          ) : totalFilteredActive === 0 && totalCheckedCount > 0 ? (
            <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-5 text-center text-[15px] font-semibold text-[var(--accent-sage)]">
              Everything on the list is in your cart!
            </div>
          ) : null}

          {/* Checked / In Cart Section */}
          {checkedItems.length > 0 && (
            <section
              aria-label="Checked grocery items"
              className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] overflow-hidden"
            >
              <button
                type="button"
                onClick={() => setCheckedExpanded((prev) => !prev)}
                className="w-full min-h-[48px] px-3.5 py-2.5 bg-[var(--bg-container)]/50 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 text-left cursor-pointer"
              >
                <span className="text-[15px] font-display font-semibold text-[var(--text-secondary)] tabular-nums">
                  In Cart · Checked ({checkedItems.length})
                </span>
                {checkedExpanded ? (
                  <ChevronUp className="w-4 h-4 text-[var(--text-muted)]" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" />
                )}
              </button>

              {checkedExpanded && (
                <ul className="divide-y divide-[var(--border-subtle)]">
                  {checkedItems.map((item) => (
                    <li
                      key={item.id}
                      className="flex items-center gap-1.5 px-2 py-1 opacity-75 hover:opacity-100 transition-opacity"
                    >
                      <button
                        type="button"
                        onClick={() => void onToggleItem(item)}
                        aria-label={`Uncheck ${item.name}`}
                        className="min-h-[44px] flex-1 flex items-center gap-3 px-1.5 py-1.5 text-left cursor-pointer min-w-0"
                      >
                        <span className="w-6 h-6 rounded-lg bg-[var(--accent-sage)] text-white dark:text-[#181412] flex items-center justify-center shrink-0">
                          <Check className="w-4 h-4" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-[15px] text-[var(--text-secondary)] line-through break-words">
                            {item.name}
                          </span>
                          <span className="block text-sm text-[var(--text-muted)] truncate leading-tight">
                            {GROCERY_AISLE_MAP[item.aisle]?.shortLabel ||
                              'Other'}
                            {item.sourceMealTitle
                              ? ` · from ${item.sourceMealTitle}`
                              : ''}
                          </span>
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void onDeleteItem(item)}
                        aria-label={`Delete ${item.name}`}
                        className="min-h-[40px] min-w-[40px] rounded-xl text-[var(--text-muted)] hover:text-[#B93829] hover:bg-[var(--bg-container)] flex items-center justify-center transition-colors cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
};
