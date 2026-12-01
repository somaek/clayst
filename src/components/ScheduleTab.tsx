import React, { useMemo, useState } from 'react';
import {
  Calendar,
  RefreshCw,
  CheckCircle2,
  Circle,
  Sparkles,
  PlusCircle,
  ExternalLink,
  Clock,
  UserCheck,
  Lock,
  Users,
  X,
} from 'lucide-react';
import {
  CalendarEventItem,
  HouseholdMember,
  HouseholdSettings,
  HouseholdTask,
} from '../types';
import { getAssigneeDisplayLabel } from '../services/googleWorkspace';

interface ScheduleTabProps {
  tasks: HouseholdTask[];
  calendarEvents: CalendarEventItem[];
  linkedEventIds?: Set<string>;
  primaryLinkTaskIds?: Set<string>;
  settings: HouseholdSettings;
  members: HouseholdMember[];
  isSyncingCalendar: boolean;
  lastCalendarSyncAt: Date | null;
  hasWorkspaceToken: boolean;
  onSyncCalendar: () => Promise<void>;
  onSelectTask: (task: HouseholdTask) => void;
  onToggleTaskComplete: (task: HouseholdTask) => Promise<void>;
  onClaimTask: (task: HouseholdTask) => Promise<void>;
  onTrackCalendarEvent: (
    event: CalendarEventItem,
    targetPrivacy?: 'private' | 'shared'
  ) => Promise<void>;
}

type AgendaItem =
  | {
      kind: 'task';
      date: Date;
      isAllDay: boolean;
      task: HouseholdTask;
    }
  | {
      kind: 'calendar_event';
      date: Date;
      isAllDay: boolean;
      event: CalendarEventItem;
    };

interface DayGroup {
  dayKey: string;
  heading: string;
  subHeading: string;
  isOverdueGroup?: boolean;
  items: AgendaItem[];
}

function getDayKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export const ScheduleTab: React.FC<ScheduleTabProps> = ({
  tasks,
  calendarEvents,
  linkedEventIds: externalLinkedEventIds,
  primaryLinkTaskIds,
  settings,
  members,
  isSyncingCalendar,
  lastCalendarSyncAt,
  hasWorkspaceToken,
  onSyncCalendar,
  onSelectTask,
  onToggleTaskComplete,
  onClaimTask,
  onTrackCalendarEvent,
}) => {
  const [trackingEventId, setTrackingEventId] = useState<string | null>(null);
  const [claimingTaskId, setClaimingTaskId] = useState<string | null>(null);
  const [pendingTrackEvent, setPendingTrackEvent] =
    useState<CalendarEventItem | null>(null);

  const isPrimaryMode = settings.calendarMode === 'primary';

  const linkedEventIds = useMemo(() => {
    if (externalLinkedEventIds) return externalLinkedEventIds;
    const set = new Set<string>();
    tasks.forEach((t) => {
      if (t.calendarEventId) {
        set.add(t.calendarEventId);
      }
    });
    return set;
  }, [tasks, externalLinkedEventIds]);

  const dayGroups = useMemo<DayGroup[]>(() => {
    const datedActiveTasks = tasks.filter((t) => !t.isCompleted && t.dueDate);
    const unlinkedEvents = calendarEvents.filter(
      (ev) => !linkedEventIds.has(ev.id)
    );

    const allItems: AgendaItem[] = [
      ...datedActiveTasks.map((t) => ({
        kind: 'task' as const,
        date: t.dueDate!,
        isAllDay: t.isAllDay,
        task: t,
      })),
      ...unlinkedEvents.map((ev) => ({
        kind: 'calendar_event' as const,
        date: ev.start,
        isAllDay: ev.isAllDay,
        event: ev,
      })),
    ];

    allItems.sort((a, b) => a.date.getTime() - b.date.getTime());

    const now = new Date();
    const todayStart = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate()
    );
    const todayKey = getDayKey(todayStart);

    const tomorrowDate = new Date(todayStart);
    tomorrowDate.setDate(tomorrowDate.getDate() + 1);
    const tomorrowKey = getDayKey(tomorrowDate);

    const groupsMap = new Map<string, DayGroup>();

    for (const item of allItems) {
      const itemDay = new Date(
        item.date.getFullYear(),
        item.date.getMonth(),
        item.date.getDate()
      );
      const isPast = itemDay.getTime() < todayStart.getTime();

      if (isPast && item.kind === 'calendar_event') {
        const diffDays =
          (todayStart.getTime() - itemDay.getTime()) / (1000 * 60 * 60 * 24);
        if (diffDays > 1) continue;
      }

      const key =
        isPast && item.kind === 'task' ? '0000-OVERDUE' : getDayKey(itemDay);

      if (!groupsMap.has(key)) {
        if (key === '0000-OVERDUE') {
          groupsMap.set(key, {
            dayKey: key,
            heading: 'Overdue',
            subHeading: 'Needs attention',
            isOverdueGroup: true,
            items: [],
          });
        } else {
          let heading = itemDay.toLocaleDateString(undefined, {
            weekday: 'long',
          });
          if (key === todayKey) heading = 'Today';
          else if (key === tomorrowKey) heading = 'Tomorrow';

          const subHeading = itemDay.toLocaleDateString(undefined, {
            month: 'short',
            day: 'numeric',
            year:
              itemDay.getFullYear() !== todayStart.getFullYear()
                ? 'numeric'
                : undefined,
          });

          groupsMap.set(key, {
            dayKey: key,
            heading,
            subHeading,
            items: [],
          });
        }
      }

      groupsMap.get(key)!.items.push(item);
    }

    return Array.from(groupsMap.values());
  }, [tasks, calendarEvents, linkedEventIds]);

  const executeTrackEvent = async (
    ev: CalendarEventItem,
    targetPrivacy: 'private' | 'shared'
  ) => {
    setPendingTrackEvent(null);
    setTrackingEventId(ev.id);
    try {
      await onTrackCalendarEvent(ev, targetPrivacy);
    } finally {
      setTrackingEventId(null);
    }
  };

  const handleTrackClick = (ev: CalendarEventItem) => {
    if (isPrimaryMode) {
      setPendingTrackEvent(ev);
      return;
    }
    void executeTrackEvent(ev, 'shared');
  };

  return (
    <div className="space-y-4 pb-20">
      {/* Agenda Header & Manual Sync Bar */}
      <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-display font-semibold text-[var(--text-primary)] leading-tight">
            {isPrimaryMode
              ? 'Your Schedule & Clay St Tasks'
              : 'Shared Household Schedule'}
          </h2>
          <p className="text-sm text-[var(--text-secondary)] mt-0.5 tabular-nums truncate">
            {isPrimaryMode ? (
              <>
                Calendar:{' '}
                <span className="font-semibold text-[var(--text-primary)]">
                  Your Primary Google Calendar
                </span>
                {' · '}
                <span>Partner&apos;s personal events stay private</span>
              </>
            ) : (
              <>
                Calendar:{' '}
                <span className="font-semibold text-[var(--text-primary)]">
                  {settings.sharedCalendarName ||
                    settings.sharedCalendarId ||
                    'primary'}
                </span>
              </>
            )}
            {lastCalendarSyncAt && (
              <>
                {' '}
                · Last synced{' '}
                {lastCalendarSyncAt.toLocaleTimeString(undefined, {
                  hour: 'numeric',
                  minute: '2-digit',
                })}
                {!hasWorkspaceToken ? ' · Cached' : ''}
              </>
            )}
          </p>
        </div>

        <button
          type="button"
          disabled={isSyncingCalendar}
          onClick={() => void onSyncCalendar()}
          className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] hover:border-[var(--accent-terracotta)] text-sm font-bold text-[var(--text-primary)] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 shrink-0"
        >
          <RefreshCw
            className={`w-4 h-4 text-[var(--accent-terracotta)] ${
              isSyncingCalendar ? 'animate-spin' : ''
            }`}
          />
          {isSyncingCalendar ? 'Syncing Calendar...' : 'Sync Calendar'}
        </button>
      </div>

      {/* Chronological Day Groups */}
      {dayGroups.length === 0 ? (
        <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-6 text-center max-w-lg mx-auto my-4">
          <div className="w-11 h-11 rounded-xl bg-[var(--bg-container)] flex items-center justify-center text-[var(--accent-terracotta)] mx-auto mb-2.5">
            <Calendar className="w-6 h-6" />
          </div>
          <h3 className="text-xl font-display font-semibold text-[var(--text-primary)]">
            Nothing scheduled on the horizon
          </h3>
          <p className="text-[15px] text-[var(--text-secondary)] mt-1.5 leading-snug">
            {isPrimaryMode
              ? 'Dated Clay St tasks, your private tasks, and events from your Primary Google Calendar will appear here in a chronological day-by-day agenda.'
              : 'Dated household tasks and shared Google Calendar events will appear here in a chronological day-by-day agenda.'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {dayGroups.map((group) => (
            <section key={group.dayKey} className="space-y-2">
              <div className="flex items-baseline gap-2 px-1">
                <h3
                  className={`text-lg font-display font-semibold ${
                    group.isOverdueGroup
                      ? 'text-[#B93829] dark:text-[#F3A78C]'
                      : 'text-[var(--text-primary)]'
                  }`}
                >
                  {group.heading}
                </h3>
                <span className="text-sm font-semibold text-[var(--text-muted)] tabular-nums">
                  · {group.subHeading}
                </span>
              </div>

              <div className="space-y-2">
                {group.items.map((item) => {
                  if (item.kind === 'task') {
                    const task = item.task;
                    const assigneeLabel = getAssigneeDisplayLabel(
                      task.assignee,
                      settings,
                      members
                    );
                    const timeStr = task.isAllDay
                      ? 'All day'
                      : task.dueDate!.toLocaleTimeString(undefined, {
                          hour: 'numeric',
                          minute: '2-digit',
                        });

                    return (
                      <div
                        key={`task_${task.id}`}
                        onClick={() => onSelectTask(task)}
                        className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] hover:border-[var(--accent-terracotta)] p-3 sm:p-3.5 transition-colors cursor-pointer"
                      >
                        <div className="flex items-start gap-2.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void onToggleTaskComplete(task);
                            }}
                            aria-label={`Complete ${task.title}`}
                            className="min-h-[40px] min-w-[40px] -ml-1.5 -mt-1.5 rounded-xl flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--accent-sage)] transition-colors cursor-pointer shrink-0"
                          >
                            {task.isCompleted ? (
                              <CheckCircle2 className="w-5 h-5 text-[var(--accent-sage)]" />
                            ) : (
                              <Circle className="w-5 h-5" />
                            )}
                          </button>

                          <div className="flex-1 min-w-0">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <h4 className="text-[17px] font-display font-semibold text-[var(--text-primary)] leading-snug">
                                {task.title}
                              </h4>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="text-sm font-semibold text-[var(--text-secondary)] tabular-nums inline-flex items-center gap-1">
                                  <Clock className="w-4 h-4 text-[var(--accent-terracotta)]" />
                                  {timeStr}
                                </span>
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
                                      className="min-h-[36px] px-3 py-1 rounded-xl bg-[var(--accent-ochre-bg)] border border-[var(--accent-ochre-border)] hover:border-[var(--accent-terracotta)] text-sm font-bold text-[var(--accent-ochre)] hover:text-[var(--accent-terracotta)] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                                    >
                                      <UserCheck className="w-4 h-4" />
                                      <span>
                                        {claimingTaskId === task.id
                                          ? 'Claiming...'
                                          : 'Claim'}
                                      </span>
                                    </button>
                                  )}
                              </div>
                            </div>

                            {task.nextStep && (
                              <div className="mt-1.5 rounded-xl bg-[var(--accent-ochre-bg)] border border-[var(--accent-ochre-border)] px-2.5 py-1.5 flex items-center gap-1.5 text-sm">
                                <Sparkles className="w-4 h-4 text-[var(--accent-ochre)] shrink-0" />
                                <span className="font-bold text-[var(--accent-ochre)] shrink-0">
                                  Next Step:
                                </span>
                                <span className="text-[var(--text-primary)] truncate">
                                  {task.nextStep}
                                </span>
                              </div>
                            )}

                            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-[var(--text-secondary)]">
                              {task.isPrivate ? (
                                <span className="font-bold text-[var(--accent-sage)] inline-flex items-center gap-1">
                                  <Lock className="w-3.5 h-3.5" />
                                  Private Task
                                </span>
                              ) : (
                                <>
                                  <span className="font-bold text-[var(--accent-terracotta)]">
                                    Clay St Task
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span>{assigneeLabel}</span>
                                </>
                              )}
                              {task.isPrivate ? (
                                task.calendarEventId && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>Linked to Primary Calendar</span>
                                  </>
                                )
                              ) : isPrimaryMode ? (
                                primaryLinkTaskIds?.has(task.id) ? (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>On Your Primary Calendar</span>
                                  </>
                                ) : null
                              ) : (
                                task.calendarEventId && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>Linked to Calendar</span>
                                  </>
                                )
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  }

                  const ev = item.event;
                  const timeStr = ev.isAllDay
                    ? 'All day'
                    : ev.start.toLocaleTimeString(undefined, {
                        hour: 'numeric',
                        minute: '2-digit',
                      });

                  return (
                    <div
                      key={`cal_${ev.id}`}
                      className="rounded-2xl bg-[var(--bg-container)] border border-[var(--border-subtle)] p-3 sm:p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Calendar className="w-4 h-4 text-[var(--accent-sage)] shrink-0" />
                          <h4 className="text-base font-display font-semibold text-[var(--text-primary)] truncate">
                            {ev.summary}
                          </h4>
                          <span className="text-sm text-[var(--text-secondary)] tabular-nums">
                            · {timeStr}
                          </span>
                        </div>

                        {ev.description && (
                          <p className="text-sm text-[var(--text-secondary)] mt-1 line-clamp-2 leading-snug">
                            {ev.description}
                          </p>
                        )}

                        <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-[var(--text-muted)]">
                          <span className="font-semibold text-[var(--accent-sage)] inline-flex items-center gap-1">
                            {isPrimaryMode && <Lock className="w-3.5 h-3.5" />}
                            {isPrimaryMode
                              ? 'Primary Calendar Event (Only You)'
                              : 'Shared Calendar Event (Unlinked)'}
                          </span>
                          {ev.htmlLink && (
                            <>
                              <span aria-hidden="true">·</span>
                              <a
                                href={ev.htmlLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 hover:text-[var(--text-primary)] underline"
                              >
                                View in Calendar
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            </>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={trackingEventId === ev.id}
                        onClick={() => handleTrackClick(ev)}
                        className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] hover:border-[var(--accent-terracotta)] text-sm font-bold text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                      >
                        <PlusCircle className="w-4 h-4 text-[var(--accent-terracotta)]" />
                        {trackingEventId === ev.id
                          ? 'Tracking...'
                          : 'Track as Task'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Primary Calendar Mode: Choose Private vs Shared Task when tracking a personal event */}
      {pendingTrackEvent && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          onClick={() => setPendingTrackEvent(null)}
        >
          <div
            className="max-w-md w-full rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-5 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-lg font-display font-semibold text-[var(--text-primary)] leading-snug">
                  Track &ldquo;{pendingTrackEvent.summary}&rdquo;
                </h3>
                <p className="text-sm text-[var(--text-secondary)] mt-1 leading-snug">
                  This event comes from your personal Primary Google Calendar.
                  Choose whether to keep it private or share it with your
                  household.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPendingTrackEvent(null)}
                aria-label="Close modal"
                className="min-h-[36px] min-w-[36px] rounded-xl flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => void executeTrackEvent(pendingTrackEvent, 'private')}
                className="w-full text-left rounded-xl bg-[var(--accent-sage)]/10 border border-[var(--accent-sage)]/50 hover:border-[var(--accent-sage)] p-3.5 transition-colors cursor-pointer space-y-1"
              >
                <div className="flex items-center gap-2 text-[15px] font-bold text-[var(--text-primary)]">
                  <Lock className="w-4 h-4 text-[var(--accent-sage)] shrink-0" />
                  <span>Track as Private Task (Recommended)</span>
                </div>
                <p className="text-sm text-[var(--text-secondary)] leading-snug">
                  Visible only to you in Clay St. Stays linked to this event on
                  your Primary Google Calendar.
                </p>
              </button>

              <button
                type="button"
                onClick={() => void executeTrackEvent(pendingTrackEvent, 'shared')}
                className="w-full text-left rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] hover:border-[var(--accent-terracotta)] p-3.5 transition-colors cursor-pointer space-y-1"
              >
                <div className="flex items-center gap-2 text-[15px] font-bold text-[var(--text-primary)]">
                  <Users className="w-4 h-4 text-[var(--accent-terracotta)] shrink-0" />
                  <span>Track as Shared Household Task</span>
                </div>
                <p className="text-sm text-[var(--text-secondary)] leading-snug">
                  Visible to everyone in {settings.householdName} and syncs to
                  their Primary Google Calendars on their next sync.
                </p>
              </button>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setPendingTrackEvent(null)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[var(--bg-container)] text-sm font-bold text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
