import React, { useState, useMemo } from 'react';
import {
  Search,
  Plus,
  CheckCircle2,
  Circle,
  Sparkles,
  Calendar,
  Paperclip,
  ListChecks,
  X,
  UserCheck,
  Lock,
} from 'lucide-react';
import {
  HouseholdMember,
  HouseholdSettings,
  HouseholdTask,
} from '../types';
import {
  getAssigneeDisplayLabel,
  isTaskAssignedToEmail,
} from '../services/googleWorkspace';

interface TasksTabProps {
  tasks: HouseholdTask[];
  settings: HouseholdSettings;
  members: HouseholdMember[];
  currentUserEmail: string;
  onSelectTask: (task: HouseholdTask) => void;
  onCreateNewTask: () => void;
  onToggleTaskComplete: (task: HouseholdTask) => Promise<void>;
  onClaimTask: (task: HouseholdTask) => Promise<void>;
}

type StatusFilter = 'ACTIVE' | 'COMPLETED';

export const TasksTab: React.FC<TasksTabProps> = ({
  tasks,
  settings,
  members,
  currentUserEmail,
  onSelectTask,
  onCreateNewTask,
  onToggleTaskComplete,
  onClaimTask,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  // 'ALL' | 'MINE' | 'UNCLAIMED' | `member:<email>`
  const [ownerFilter, setOwnerFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ACTIVE');
  const [claimingTaskId, setClaimingTaskId] = useState<string | null>(null);

  const myEmailLower = currentUserEmail.trim().toLowerCase();

  const otherMembers = useMemo(() => {
    return members.filter((m) => m.email.toLowerCase() !== myEmailLower);
  }, [members, myEmailLower]);

  // Active unclaimed task badge count (excludes private tasks)
  const activeUnclaimedCount = useMemo(() => {
    return tasks.filter(
      (t) => !t.isCompleted && !t.isPrivate && t.assignee === 'EITHER'
    ).length;
  }, [tasks]);

  // Active private task badge count
  const activePrivateCount = useMemo(() => {
    return tasks.filter((t) => !t.isCompleted && Boolean(t.isPrivate)).length;
  }, [tasks]);

  // Filtered and sorted tasks (Due soonest first, then most recently updated)
  const visibleTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return tasks
      .filter((t) => {
        if (statusFilter === 'ACTIVE' && t.isCompleted) return false;
        if (statusFilter === 'COMPLETED' && !t.isCompleted) return false;

        if (ownerFilter === 'MINE') {
          if (
            !t.isPrivate &&
            !isTaskAssignedToEmail(t.assignee, myEmailLower, settings)
          ) {
            return false;
          }
        } else if (ownerFilter === 'PRIVATE') {
          if (!t.isPrivate) return false;
        } else if (ownerFilter === 'UNCLAIMED') {
          if (t.isPrivate || t.assignee !== 'EITHER') return false;
        } else if (ownerFilter.startsWith('member:')) {
          const targetEmail = ownerFilter.slice('member:'.length);
          if (
            t.isPrivate ||
            !isTaskAssignedToEmail(t.assignee, targetEmail, settings)
          ) {
            return false;
          }
        }

        if (q) {
          const inTitle = t.title.toLowerCase().includes(q);
          const inNext = (t.nextStep || '').toLowerCase().includes(q);
          const inDesc = (t.description || '').toLowerCase().includes(q);
          const inSubs = t.subtasks.some((s) =>
            s.title.toLowerCase().includes(q)
          );
          return inTitle || inNext || inDesc || inSubs;
        }
        return true;
      })
      .sort((a, b) => {
        if (!a.isCompleted && !b.isCompleted) {
          if (a.dueDate && b.dueDate) {
            const diff = a.dueDate.getTime() - b.dueDate.getTime();
            if (diff !== 0) return diff;
          } else if (a.dueDate && !b.dueDate) {
            return -1;
          } else if (!a.dueDate && b.dueDate) {
            return 1;
          }
        }
        return b.updatedAt.getTime() - a.updatedAt.getTime();
      });
  }, [tasks, searchQuery, ownerFilter, statusFilter, myEmailLower, settings]);

  const formatDueLabel = (
    task: HouseholdTask
  ): { text: string; isOverdue: boolean } | null => {
    if (!task.dueDate) return null;
    const now = new Date();
    const todayStart = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate()
    );
    const taskDay = new Date(
      task.dueDate.getFullYear(),
      task.dueDate.getMonth(),
      task.dueDate.getDate()
    );
    const diffDays = Math.round(
      (taskDay.getTime() - todayStart.getTime()) / (1000 * 60 * 60 * 24)
    );

    let dayPart = task.dueDate.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
    });
    if (diffDays === 0) dayPart = 'Today';
    else if (diffDays === 1) dayPart = 'Tomorrow';
    else if (diffDays === -1) dayPart = 'Yesterday';

    const timePart = task.isAllDay
      ? ''
      : ` at ${task.dueDate.toLocaleTimeString(undefined, {
          hour: 'numeric',
          minute: '2-digit',
        })}`;

    return {
      text: `${dayPart}${timePart}`,
      isOverdue: !task.isCompleted && diffDays < 0,
    };
  };

  const filterTabs: Array<{
    id: string;
    label: string;
    count?: number;
    isPrivateTab?: boolean;
  }> = [
    { id: 'ALL', label: 'All' },
    { id: 'MINE', label: 'Mine' },
    ...otherMembers.map((m) => ({
      id: `member:${m.email.toLowerCase()}`,
      label: m.displayName.split(' ')[0] || m.displayName,
    })),
    {
      id: 'UNCLAIMED',
      label: 'Unclaimed',
      count: activeUnclaimedCount,
    },
    {
      id: 'PRIVATE',
      label: 'Private',
      count: activePrivateCount,
      isPrivateTab: true,
    },
  ];

  return (
    <div className="space-y-3.5 pb-20">
      {/* Search Bar & Primary "+ New Task" Action */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search household tasks, next steps, or notes..."
            className="w-full min-h-[42px] rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] pl-10 pr-10 py-2 text-[15px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-terracotta)]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 min-h-[32px] min-w-[32px] rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={onCreateNewTask}
          className="hidden sm:inline-flex min-h-[42px] px-4 py-2 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-[15px] font-bold items-center justify-center gap-1.5 hover:opacity-95 transition-opacity cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          New Task
        </button>
      </div>

      {/* Filter Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        {/* Dynamic Multi-Member / Unclaimed / Private Filter Controls */}
        <div className="flex items-center gap-1 p-1 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] overflow-x-auto max-w-full">
          {filterTabs.map((tab) => {
            const active = ownerFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setOwnerFilter(tab.id)}
                className={`min-h-[38px] px-3 py-1 rounded-lg text-sm font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[var(--bg-card)] text-[var(--text-primary)] shadow-xs border border-[var(--border-subtle)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tab.isPrivateTab && (
                  <Lock className="w-3.5 h-3.5 text-[var(--accent-sage)]" />
                )}
                <span>{tab.label}</span>
                {typeof tab.count === 'number' && tab.count > 0 && (
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-sm leading-none font-bold tabular-nums ${
                      tab.isPrivateTab
                        ? active
                          ? 'bg-[var(--accent-sage)] text-white dark:text-[#181412]'
                          : 'bg-[var(--bg-card)] text-[var(--accent-sage)]'
                        : active
                        ? 'bg-[var(--accent-terracotta)] text-white dark:text-[#181412]'
                        : 'bg-[var(--bg-card)] text-[var(--accent-terracotta)]'
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Active / Completed Status Controls */}
        <div className="flex items-center gap-1 p-1 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)]">
          {(
            [
              { id: 'ACTIVE', label: 'Active' },
              { id: 'COMPLETED', label: 'Completed' },
            ] as { id: StatusFilter; label: string }[]
          ).map((st) => {
            const active = statusFilter === st.id;
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => setStatusFilter(st.id)}
                className={`min-h-[38px] px-3 py-1 rounded-lg text-sm font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[var(--bg-card)] text-[var(--text-primary)] shadow-xs border border-[var(--border-subtle)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {st.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Task Cards List or Cozy Empty State */}
      {visibleTasks.length === 0 ? (
        <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-6 text-center max-w-lg mx-auto my-4">
          <img
            src="/assets/aistudio/image_04dd6c6e.png"
            alt="Clay St mascot holding checklist"
            referrerPolicy="no-referrer"
            className="w-24 h-24 rounded-2xl mx-auto mb-3 object-cover shadow-xs"
          />
          <h3 className="text-xl font-display font-semibold text-[var(--text-primary)]">
            {searchQuery
              ? 'No matching tasks found'
              : statusFilter === 'COMPLETED'
              ? 'No completed tasks yet'
              : ownerFilter === 'PRIVATE'
              ? 'No private tasks yet'
              : ownerFilter === 'UNCLAIMED'
              ? 'All unclaimed tasks are taken care of!'
              : 'Your household list is calm & clear'}
          </h3>
          <p className="text-[15px] text-[var(--text-secondary)] mt-1.5 mb-4 leading-snug">
            {searchQuery
              ? 'Try clearing your search or switching filter tabs.'
              : ownerFilter === 'PRIVATE'
              ? 'Check "Private Task" at the bottom of a new task to keep personal items hidden from other household members and synced to your Primary Calendar.'
              : 'Add a household task with an immediate next step so everyone stays effortlessly in sync.'}
          </p>
          <button
            type="button"
            onClick={onCreateNewTask}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-[15px] font-bold inline-flex items-center gap-2 hover:opacity-95 transition-opacity cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            New Task
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          {visibleTasks.map((task) => {
            const assigneeLabel = getAssigneeDisplayLabel(
              task.assignee,
              settings,
              members
            );
            const isAssignedToMe = isTaskAssignedToEmail(
              task.assignee,
              myEmailLower,
              settings
            );
            const dueInfo = formatDueLabel(task);
            const doneSubtasks = task.subtasks.filter(
              (s) => s.isCompleted
            ).length;

            return (
              <div
                key={task.id}
                onClick={() => onSelectTask(task)}
                className="group rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] hover:border-[var(--accent-terracotta)] p-3 sm:p-3.5 transition-colors cursor-pointer"
              >
                <div className="flex items-start gap-2.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void onToggleTaskComplete(task);
                    }}
                    aria-label={
                      task.isCompleted
                        ? `Mark "${task.title}" active`
                        : `Complete "${task.title}"`
                    }
                    className="min-h-[40px] min-w-[40px] -ml-1.5 -mt-1.5 rounded-xl flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--accent-sage)] transition-colors cursor-pointer shrink-0"
                  >
                    {task.isCompleted ? (
                      <CheckCircle2 className="w-5 h-5 text-[var(--accent-sage)]" />
                    ) : (
                      <Circle className="w-5 h-5" />
                    )}
                  </button>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2.5">
                      <h3
                        className={`text-[17px] font-display font-semibold leading-snug ${
                          task.isCompleted
                            ? 'line-through text-[var(--text-muted)]'
                            : 'text-[var(--text-primary)]'
                        }`}
                      >
                        {task.title}
                      </h3>

                      {!task.isCompleted &&
                        !task.isPrivate &&
                        task.assignee === 'EITHER' && (
                        <button
                          type="button"
                          disabled={claimingTaskId === task.id}
                          onClick={async (e) => {
                            e.stopPropagation();
                            setClaimingTaskId(task.id);
                            try {
                              await onClaimTask(task);
                            } finally {
                              setClaimingTaskId(null);
                            }
                          }}
                          aria-label={`Claim "${task.title}"`}
                          className="min-h-[36px] px-3 py-1 -mt-0.5 rounded-xl bg-[var(--accent-ochre-bg)] border border-[var(--accent-ochre-border)] hover:border-[var(--accent-terracotta)] text-sm font-bold text-[var(--accent-ochre)] hover:text-[var(--accent-terracotta)] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                        >
                          <UserCheck className="w-4 h-4" />
                          <span>
                            {claimingTaskId === task.id ? 'Claiming...' : 'Claim'}
                          </span>
                        </button>
                      )}
                    </div>

                    {task.nextStep && !task.isCompleted && (
                      <div className="mt-1.5 rounded-xl bg-[var(--accent-ochre-bg)] border border-[var(--accent-ochre-border)] px-2.5 py-1.5 flex items-center gap-2 text-sm">
                        <Sparkles className="w-4 h-4 text-[var(--accent-ochre)] shrink-0" />
                        <span className="font-bold text-[var(--accent-ochre)] shrink-0">
                          Next Step:
                        </span>
                        <span className="font-semibold text-[var(--text-primary)] truncate">
                          {task.nextStep}
                        </span>
                      </div>
                    )}

                    {/* Clean Unboxed Metadata Row with · Separators */}
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-[var(--text-secondary)]">
                      {task.isPrivate ? (
                        <span className="inline-flex items-center gap-1 font-bold text-[var(--accent-sage)]">
                          <Lock className="w-3.5 h-3.5" />
                          Private
                        </span>
                      ) : (
                        <span
                          className={`font-bold ${
                            task.assignee === 'EITHER'
                              ? 'text-[var(--accent-ochre)]'
                              : isAssignedToMe
                              ? 'text-[var(--accent-terracotta)]'
                              : 'text-[var(--accent-sage)]'
                          }`}
                        >
                          {assigneeLabel}
                        </span>
                      )}

                      {dueInfo && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span
                            className={`inline-flex items-center gap-1 tabular-nums ${
                              dueInfo.isOverdue
                                ? 'text-[#B93829] dark:text-[#F3A78C] font-bold'
                                : ''
                            }`}
                          >
                            <Calendar className="w-4 h-4" />
                            {dueInfo.text}
                            {task.calendarEventId &&
                              (task.isPrivate ? ' (Primary Cal)' : ' (Synced)')}
                          </span>
                        </>
                      )}

                      {task.subtasks.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <ListChecks className="w-4 h-4" />
                            {doneSubtasks}/{task.subtasks.length} subtasks
                          </span>
                        </>
                      )}

                      {task.attachments.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Paperclip className="w-4 h-4" />
                            {task.attachments.length}{' '}
                            {task.attachments.length === 1 ? 'file' : 'files'}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Floating "+ New Task" Button */}
      <button
        type="button"
        onClick={onCreateNewTask}
        aria-label="Create new task"
        className="fixed right-4 bottom-20 md:bottom-6 z-30 min-h-[48px] px-4 py-2.5 rounded-2xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] font-display font-semibold text-[15px] shadow-lg inline-flex items-center gap-2 hover:opacity-95 active:scale-95 transition-all cursor-pointer"
      >
        <Plus className="w-5 h-5" />
        <span>New Task</span>
      </button>
    </div>
  );
};
