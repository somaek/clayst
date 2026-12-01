import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  CheckCircle2,
  Circle,
  Sparkles,
  Calendar,
  Clock,
  Plus,
  Trash2,
  Upload,
  Link2,
  ExternalLink,
  Download,
  FileText,
  Check,
  RefreshCw,
  UserCheck,
  Lock,
} from 'lucide-react';
import {
  AssigneeType,
  HouseholdMember,
  HouseholdSettings,
  HouseholdTask,
  Subtask,
  TaskAttachment,
} from '../types';
import { VALIDATION_LIMITS } from '../firebase';
import { toLocalYyyyMmDd } from '../services/googleWorkspace';
import { ConfirmDialog } from './ConfirmDialog';

interface TaskDetailDrawerProps {
  task: HouseholdTask | null;
  isNew: boolean;
  isOpen: boolean;
  settings: HouseholdSettings;
  members: HouseholdMember[];
  currentUserEmail: string;
  hasWorkspaceToken: boolean;
  hasPrimaryLink?: boolean;
  onClose: () => void;
  onSaveTask: (
    taskData: Omit<HouseholdTask, 'createdAt' | 'updatedAt'>,
    syncWithCalendar: boolean
  ) => Promise<void>;
  onDeleteTask: (
    task: HouseholdTask,
    removeCalendarEvent: boolean
  ) => Promise<void>;
  onClaimTask?: (task: HouseholdTask) => Promise<void>;
  onUploadAttachment: (file: File, isPrivate: boolean) => Promise<TaskAttachment>;
  onDownloadAttachment: (attachment: TaskAttachment) => Promise<void>;
}

function toDateInputString(date: Date | null): string {
  return date ? toLocalYyyyMmDd(date) : '';
}

function getCalendarMutationDialogCopy(params: {
  title: string;
  wasPrivate: boolean;
  isPrivate: boolean;
  isPrimaryMode: boolean;
  willSync: boolean;
  settings: HouseholdSettings;
}): { title: string; description: string } {
  const { title, wasPrivate, isPrivate, isPrimaryMode, willSync, settings } =
    params;
  const sharedCalLabel =
    settings.sharedCalendarName ||
    settings.sharedCalendarId ||
    'your shared Google Calendar';
  const isDistinctCal =
    !isPrimaryMode && (settings.sharedCalendarId || 'primary') !== 'primary';
  const isMovingToPrimary =
    !wasPrivate && isPrivate && willSync && isDistinctCal;
  const isMovingToShared =
    wasPrivate && !isPrivate && willSync && isDistinctCal;

  if (isPrimaryMode && wasPrivate !== isPrivate && willSync) {
    return {
      title: isPrivate
        ? 'Make Private & Update Primary Calendar?'
        : 'Share Task & Update Primary Calendar?',
      description: isPrivate
        ? `Making "${title}" private hides it from your household and keeps its linked event on your Primary Google Calendar.`
        : `Sharing "${title}" makes it visible to your household and keeps its linked event on your Primary Google Calendar.`,
    };
  }
  if (isMovingToPrimary) {
    return {
      title: 'Move Event to Primary Google Calendar?',
      description: `Making "${title}" private will move its linked event from ${sharedCalLabel} to your Primary Google Calendar so other household members can no longer see it.`,
    };
  }
  if (isMovingToShared) {
    return {
      title: 'Move Event to Shared Google Calendar?',
      description: `Making "${title}" shared will move its linked event from your Primary Google Calendar to ${sharedCalLabel}.`,
    };
  }
  if (!willSync) {
    return {
      title:
        wasPrivate || isPrimaryMode
          ? 'Remove Event from Primary Google Calendar?'
          : 'Remove Event from Shared Google Calendar?',
      description: `You unchecked Calendar Sync or cleared the due date. Saving will remove the linked event for "${title}" from ${
        wasPrivate || isPrimaryMode
          ? 'your Primary Google Calendar'
          : sharedCalLabel
      }.`,
    };
  }
  return {
    title:
      isPrivate || isPrimaryMode
        ? 'Update Primary Google Calendar Event?'
        : 'Update Shared Google Calendar Event?',
    description:
      isPrivate || isPrimaryMode
        ? `Saving changes to "${title}" will also update the linked event on your Primary Google Calendar.${
            isPrimaryMode && !isPrivate
              ? ' Other household members will sync this change to their Primary Calendars when they use Clay St.'
              : ''
          }`
        : `Saving changes to "${title}" will also update the linked event on ${sharedCalLabel}.`,
  };
}

function toTimeInputString(date: Date | null): string {
  if (!date) return '09:00';
  const h = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${h}:${min}`;
}

function normalizeAssigneeForMembers(
  raw: AssigneeType,
  settings: HouseholdSettings,
  members: HouseholdMember[]
): AssigneeType {
  if (!raw || raw === 'EITHER') return 'EITHER';
  if (raw === 'USER_1' && settings.user1Email) {
    return settings.user1Email.toLowerCase();
  }
  if (raw === 'USER_2' && settings.user2Email) {
    return settings.user2Email.toLowerCase();
  }
  const lower = raw.toLowerCase();
  const match = members.find((m) => m.email.toLowerCase() === lower);
  return match ? match.email.toLowerCase() : raw;
}

export const TaskDetailDrawer: React.FC<TaskDetailDrawerProps> = ({
  task,
  isNew,
  isOpen,
  settings,
  members,
  currentUserEmail,
  hasWorkspaceToken,
  hasPrimaryLink = false,
  onClose,
  onSaveTask,
  onDeleteTask,
  onClaimTask,
  onUploadAttachment,
  onDownloadAttachment,
}) => {
  const [title, setTitle] = useState('');
  const [nextStep, setNextStep] = useState('');
  const [assignee, setAssignee] = useState<AssigneeType>('EITHER');
  const [dueDateStr, setDueDateStr] = useState('');
  const [dueTimeStr, setDueTimeStr] = useState('09:00');
  const [isAllDay, setIsAllDay] = useState(true);
  const [syncToCalendar, setSyncToCalendar] = useState(true);
  const [description, setDescription] = useState('');
  const [subtasks, setSubtasks] = useState<Subtask[]>([]);
  const [newSubtaskTitle, setNewSubtaskTitle] = useState('');
  const [attachments, setAttachments] = useState<TaskAttachment[]>([]);
  const [isCompleted, setIsCompleted] = useState(false);
  const [isPrivate, setIsPrivate] = useState(false);

  // Add URL modal/inline state
  const [showUrlInput, setShowUrlInput] = useState(false);
  const [urlName, setUrlName] = useState('');
  const [urlHref, setUrlHref] = useState('');
  const [urlError, setUrlError] = useState('');

  // Status & confirmation dialogs
  const [isSaving, setIsSaving] = useState(false);
  const [isClaiming, setIsClaiming] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [formError, setFormError] = useState('');
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showCalendarMutationConfirm, setShowCalendarMutationConfirm] =
    useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const lastSharedAssigneeRef = useRef<AssigneeType>('EITHER');

  useEffect(() => {
    if (task && isOpen) {
      const initialPrivate = Boolean(task.isPrivate);
      const normalizedAssignee = normalizeAssigneeForMembers(
        task.assignee,
        settings,
        members
      );
      lastSharedAssigneeRef.current = initialPrivate
        ? 'EITHER'
        : normalizedAssignee;
      setTitle(task.title);
      setNextStep(task.nextStep || '');
      setIsPrivate(initialPrivate);
      setAssignee(
        initialPrivate ? currentUserEmail.toLowerCase() : normalizedAssignee
      );
      setDueDateStr(toDateInputString(task.dueDate));
      setDueTimeStr(toTimeInputString(task.dueDate));
      setIsAllDay(task.isAllDay);
      const isPrimaryModeInit = settings.calendarMode === 'primary';
      const currentlyLinkedInit = Boolean(
        initialPrivate
          ? task.calendarEventId
          : isPrimaryModeInit
          ? hasPrimaryLink
          : task.calendarEventId
      );
      setSyncToCalendar(isNew ? true : currentlyLinkedInit);
      setDescription(task.description || '');
      setSubtasks(task.subtasks || []);
      setAttachments(task.attachments || []);
      setIsCompleted(task.isCompleted);
      setFormError('');
      setShowUrlInput(false);
      setUrlName('');
      setUrlHref('');
      setUrlError('');
    }
  }, [task, isOpen, isNew, settings, members, currentUserEmail, hasPrimaryLink]);

  useEffect(() => {
    if (isOpen && isNew) {
      const frame = requestAnimationFrame(() => {
        titleInputRef.current?.focus();
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [isOpen, isNew, task?.id]);

  if (!isOpen || !task) return null;

  const assigneeOptions: Array<{ value: AssigneeType; label: string }> = [
    ...members.map((m) => ({
      value: m.email.toLowerCase(),
      label: m.displayName.split(' ')[0] || m.displayName,
    })),
    { value: 'EITHER', label: 'Unclaimed' },
  ];

  // Ensure current assignee value is selectable if it belonged to a removed member
  if (
    assignee !== 'EITHER' &&
    !assigneeOptions.some(
      (opt) => opt.value.toLowerCase() === assignee.toLowerCase()
    )
  ) {
    assigneeOptions.unshift({
      value: assignee,
      label: assignee.includes('@') ? assignee.split('@')[0] : assignee,
    });
  }

  const buildCombinedDueDate = (): Date | null => {
    if (!dueDateStr.trim()) return null;
    const [y, m, d] = dueDateStr.split('-').map(Number);
    if (!y || !m || !d) return null;
    if (isAllDay) {
      return new Date(y, m - 1, d, 9, 0, 0);
    }
    const [hh, mm] = (dueTimeStr || '09:00').split(':').map(Number);
    return new Date(y, m - 1, d, hh || 0, mm || 0, 0);
  };

  const handleAddSubtask = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = newSubtaskTitle.trim();
    if (!trimmed) return;
    if (subtasks.length >= VALIDATION_LIMITS.MAX_SUBTASKS) {
      setFormError(
        `Maximum of ${VALIDATION_LIMITS.MAX_SUBTASKS} subtasks allowed.`
      );
      return;
    }
    setSubtasks((prev) => [
      ...prev,
      {
        id: `sub_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        title: trimmed.slice(0, 200),
        isCompleted: false,
      },
    ]);
    setNewSubtaskTitle('');
  };

  const handleToggleSubtask = (subId: string) => {
    setSubtasks((prev) =>
      prev.map((s) =>
        s.id === subId ? { ...s, isCompleted: !s.isCompleted } : s
      )
    );
  };

  const handleRemoveSubtask = (subId: string) => {
    setSubtasks((prev) => prev.filter((s) => s.id !== subId));
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    if (attachments.length >= VALIDATION_LIMITS.MAX_ATTACHMENTS) {
      setFormError(
        `Maximum of ${VALIDATION_LIMITS.MAX_ATTACHMENTS} attachments reached.`
      );
      return;
    }

    setIsUploading(true);
    setFormError('');
    try {
      const uploaded = await onUploadAttachment(file, isPrivate);
      setAttachments((prev) => [...prev, uploaded]);
    } catch (err: any) {
      setFormError(
        err?.message ||
          (isPrivate
            ? 'Failed to upload file to your personal Google Drive.'
            : 'Failed to upload file to shared Google Drive folder.')
      );
    } finally {
      setIsUploading(false);
    }
  };

  const handleAddUrlAttachment = () => {
    setUrlError('');
    const cleanHref = urlHref.trim();
    if (!/^https?:\/\/.+/i.test(cleanHref)) {
      setUrlError('Please enter a valid http:// or https:// web link.');
      return;
    }
    if (attachments.length >= VALIDATION_LIMITS.MAX_ATTACHMENTS) {
      setUrlError(
        `Maximum of ${VALIDATION_LIMITS.MAX_ATTACHMENTS} attachments reached.`
      );
      return;
    }

    const displayTitle =
      urlName.trim() ||
      cleanHref.replace(/^https?:\/\/(www\.)?/i, '').slice(0, 60);

    const newAtt: TaskAttachment = {
      id: `link_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: displayTitle,
      mimeType: 'text/uri-list',
      driveFileId: null,
      webViewLink: cleanHref,
      uploadedBy: currentUserEmail,
    };

    setAttachments((prev) => [...prev, newAtt]);
    setUrlName('');
    setUrlHref('');
    setShowUrlInput(false);
  };

  const handleRemoveAttachment = (attId: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== attId));
  };

  const executeSave = async () => {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setFormError('Please enter a task title.');
      return;
    }

    setIsSaving(true);
    setFormError('');
    try {
      const dueDate = buildCombinedDueDate();
      await onSaveTask(
        {
          id: task.id,
          title: trimmedTitle.slice(0, VALIDATION_LIMITS.MAX_TITLE_LENGTH),
          description: description.slice(
            0,
            VALIDATION_LIMITS.MAX_DESCRIPTION_LENGTH
          ),
          nextStep: nextStep
            .trim()
            .slice(0, VALIDATION_LIMITS.MAX_NEXT_STEP_LENGTH),
          assignee: isPrivate ? currentUserEmail.toLowerCase() : assignee,
          dueDate,
          isAllDay,
          subtasks: subtasks.slice(0, VALIDATION_LIMITS.MAX_SUBTASKS),
          attachments: attachments.slice(0, VALIDATION_LIMITS.MAX_ATTACHMENTS),
          calendarEventId: task.calendarEventId,
          isCompleted,
          isPrivate,
          ownerUid: isPrivate ? task.ownerUid || null : null,
          householdId: task.householdId,
          createdBy: task.createdBy || currentUserEmail,
        },
        Boolean(syncToCalendar && dueDate)
      );
      setShowCalendarMutationConfirm(false);
      onClose();
    } catch (err: any) {
      setFormError(err?.message || 'Could not save task.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleTogglePrivate = (nextPrivate: boolean) => {
    setIsPrivate(nextPrivate);
    if (nextPrivate) {
      lastSharedAssigneeRef.current = assignee;
      setAssignee(currentUserEmail.toLowerCase());
    } else {
      setAssignee(
        lastSharedAssigneeRef.current || currentUserEmail.toLowerCase()
      );
    }
  };

  const isPrimaryMode = settings.calendarMode === 'primary';
  const isCurrentlyLinked = Boolean(
    task.isPrivate
      ? task.calendarEventId
      : isPrimaryMode
      ? hasPrimaryLink
      : task.calendarEventId
  );

  const handlePrimarySaveClick = () => {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setFormError('Please enter a task title.');
      return;
    }
    const willModifyExistingCalendarEvent = isCurrentlyLinked;

    if (willModifyExistingCalendarEvent) {
      setShowCalendarMutationConfirm(true);
      return;
    }

    void executeSave();
  };

  const completedSubtasks = subtasks.filter((s) => s.isCompleted).length;

  return (
    <>
      <div
        className="fixed inset-0 z-40 bg-black/40 backdrop-blur-xs flex justify-end"
        onClick={onClose}
      >
        <div
          className="w-full md:max-w-xl h-full bg-[var(--bg-card)] border-l border-[var(--border-subtle)] flex flex-col shadow-2xl overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Sticky Header */}
          <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2.5 bg-[var(--bg-card)]">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setIsCompleted((prev) => !prev)}
                className={`min-h-[40px] px-3 py-1.5 rounded-xl border text-sm font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  isCompleted
                    ? 'bg-[var(--accent-sage)]/15 border-[var(--accent-sage)] text-[var(--accent-sage)]'
                    : 'bg-[var(--bg-container)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {isCompleted ? (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    Completed
                  </>
                ) : (
                  <>
                    <Circle className="w-4 h-4" />
                    Mark Complete
                  </>
                )}
              </button>

              {!isNew &&
                !isCompleted &&
                !isPrivate &&
                assignee === 'EITHER' &&
                onClaimTask && (
                  <button
                    type="button"
                    disabled={isClaiming}
                    onClick={async () => {
                      setIsClaiming(true);
                      try {
                        await onClaimTask(task);
                        setAssignee(currentUserEmail.toLowerCase());
                      } finally {
                        setIsClaiming(false);
                      }
                    }}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[var(--accent-ochre-bg)] border border-[var(--accent-ochre-border)] hover:border-[var(--accent-terracotta)] text-sm font-bold text-[var(--accent-ochre)] hover:text-[var(--accent-terracotta)] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    <UserCheck className="w-4 h-4" />
                    <span>{isClaiming ? 'Claiming...' : 'Claim for Me'}</span>
                  </button>
                )}

              <span className="text-sm text-[var(--text-muted)] hidden sm:inline-flex items-center gap-1.5">
                {isPrivate && <Lock className="w-3.5 h-3.5 text-[var(--accent-sage)]" />}
                {isNew
                  ? isPrivate
                    ? 'New Private Task'
                    : 'New Household Task'
                  : isPrivate
                  ? 'Private Task'
                  : 'Task Detail'}
              </span>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close task detail"
              className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-container)] transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Scrollable Form Body */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
            {formError && (
              <div className="rounded-xl bg-[#B93829]/10 border border-[#B93829]/30 p-3 text-sm font-semibold text-[#B93829] dark:text-[#F3A78C]">
                {formError}
              </div>
            )}

            {/* Task Title */}
            <div>
              <label
                htmlFor="task-title-input"
                className="block text-sm font-bold text-[var(--text-secondary)] mb-1"
              >
                Task Title
              </label>
              <input
                ref={titleInputRef}
                id="task-title-input"
                type="text"
                value={title}
                maxLength={VALIDATION_LIMITS.MAX_TITLE_LENGTH}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Schedule furnace tune-up or pick up potting soil"
                className="w-full rounded-xl bg-[var(--bg-input)] border border-[var(--border-input)] shadow-xs px-3.5 py-2.5 text-lg font-display font-semibold text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-terracotta)] focus:ring-2 focus:ring-[var(--accent-terracotta)]/20 transition-[border-color,box-shadow]"
              />
            </div>

            {/* Highlighted IMMEDIATE NEXT STEP Callout */}
            <div className="rounded-xl bg-[var(--accent-ochre-bg)] border border-[var(--accent-ochre-border)] p-3">
              <label
                htmlFor="task-next-step-input"
                className="flex items-center gap-1.5 text-sm font-bold text-[var(--accent-ochre)] mb-1.5"
              >
                <Sparkles className="w-4 h-4" />
                Immediate Next Step
              </label>
              <input
                id="task-next-step-input"
                type="text"
                value={nextStep}
                maxLength={VALIDATION_LIMITS.MAX_NEXT_STEP_LENGTH}
                onChange={(e) => setNextStep(e.target.value)}
                placeholder="What is the very next physical action to move this forward?"
                className="w-full rounded-xl bg-[var(--bg-input)] border border-[var(--accent-ochre-border)] shadow-xs px-3 py-2 text-[15px] font-medium text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-ochre)] focus:ring-2 focus:ring-[var(--accent-ochre)]/20 transition-[border-color,box-shadow]"
              />
            </div>

            {/* Dynamic Multi-Member Assignee Selector (hidden/locked when Private) */}
            <div>
              <span className="block text-sm font-bold text-[var(--text-secondary)] mb-1.5">
                {isPrivate ? 'Visibility & Owner' : 'Assigned Household Member'}
              </span>
              {isPrivate ? (
                <div className="rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] px-3.5 py-2.5 flex items-center gap-2.5 text-sm text-[var(--text-secondary)]">
                  <Lock className="w-4 h-4 text-[var(--accent-sage)] shrink-0" />
                  <span>
                    <span className="font-bold text-[var(--text-primary)]">
                      Only you
                    </span>{' '}
                    · Private tasks stay hidden from other household members.
                  </span>
                </div>
              ) : (
                <div className="flex flex-wrap gap-1 p-1 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)]">
                  {assigneeOptions.map((option) => {
                    const active =
                      assignee.toLowerCase() === option.value.toLowerCase();
                    return (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => setAssignee(option.value)}
                        className={`flex-1 min-w-[90px] min-h-[40px] px-3 py-1.5 rounded-lg text-sm font-bold transition-all cursor-pointer truncate whitespace-nowrap ${
                          active
                            ? 'bg-[var(--accent-terracotta)] text-white dark:text-[#181412] shadow-xs'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Date / Time Picker + All-Day & Calendar Sync Toggles */}
            <div className="rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-[var(--text-secondary)] inline-flex items-center gap-1.5">
                  <Calendar className="w-4 h-4 text-[var(--accent-terracotta)]" />
                  {isPrivate || isPrimaryMode
                    ? 'Schedule & Primary Google Calendar'
                    : 'Schedule & Shared Google Calendar'}
                </span>
                {dueDateStr && (
                  <button
                    type="button"
                    onClick={() => setDueDateStr('')}
                    className="text-sm font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
                  >
                    Clear date
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label
                    htmlFor="task-due-date"
                    className="block text-sm text-[var(--text-secondary)] mb-1"
                  >
                    Due Date
                  </label>
                  <input
                    id="task-due-date"
                    type="date"
                    value={dueDateStr}
                    onChange={(e) => setDueDateStr(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl bg-[var(--bg-input)] border border-[var(--border-input)] shadow-xs px-3 py-2 text-[15px] text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-terracotta)] focus:ring-2 focus:ring-[var(--accent-terracotta)]/20 transition-[border-color,box-shadow]"
                  />
                </div>

                {!isAllDay && dueDateStr && (
                  <div>
                    <label
                      htmlFor="task-due-time"
                      className="block text-sm text-[var(--text-secondary)] mb-1"
                    >
                      Time
                    </label>
                    <input
                      id="task-due-time"
                      type="time"
                      value={dueTimeStr}
                      onChange={(e) => setDueTimeStr(e.target.value)}
                      className="w-full min-h-[42px] rounded-xl bg-[var(--bg-input)] border border-[var(--border-input)] shadow-xs px-3 py-2 text-[15px] text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-terracotta)] focus:ring-2 focus:ring-[var(--accent-terracotta)]/20 transition-[border-color,box-shadow]"
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--border-subtle)]">
                <label className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)] cursor-pointer min-h-[36px]">
                  <input
                    type="checkbox"
                    checked={isAllDay}
                    onChange={(e) => setIsAllDay(e.target.checked)}
                    className="w-4 h-4 accent-[var(--accent-terracotta)] rounded cursor-pointer"
                  />
                  <Clock className="w-4 h-4 text-[var(--text-secondary)]" />
                  All-day
                </label>

                <label className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)] cursor-pointer min-h-[36px]">
                  <input
                    type="checkbox"
                    checked={syncToCalendar}
                    onChange={(e) => setSyncToCalendar(e.target.checked)}
                    className="w-4 h-4 accent-[var(--accent-sage)] rounded cursor-pointer"
                  />
                  <span>
                    {isPrivate || isPrimaryMode
                      ? 'Sync with Primary Calendar'
                      : 'Sync with Shared Calendar'}
                  </span>
                </label>
              </div>

              {syncToCalendar && dueDateStr && (
                <p className="text-sm text-[var(--text-muted)] leading-snug">
                  {isPrimaryMode ? (
                    <>
                      {isCurrentlyLinked ? 'Linked to' : 'Will sync to'}{' '}
                      <span className="font-semibold text-[var(--text-secondary)]">
                        {isPrivate
                          ? 'your Primary Calendar (Personal)'
                          : 'your Primary Calendar'}
                      </span>
                      {!isPrivate
                        ? ' · Other members sync on their next visit'
                        : ''}
                    </>
                  ) : (
                    <>
                      {task.calendarEventId &&
                      Boolean(task.isPrivate) !== isPrivate
                        ? 'Will move calendar event to'
                        : task.calendarEventId
                        ? 'Linked to'
                        : 'Will sync to'}{' '}
                      <span className="font-semibold text-[var(--text-secondary)]">
                        {isPrivate
                          ? 'Primary Calendar (Personal)'
                          : settings.sharedCalendarName ||
                            settings.sharedCalendarId ||
                            'Primary Calendar'}
                      </span>
                    </>
                  )}
                  {!hasWorkspaceToken
                    ? ' · Google session will resume on save'
                    : ''}
                </p>
              )}
            </div>

            {/* Notes / Description */}
            <div>
              <label
                htmlFor="task-notes-input"
                className="block text-sm font-bold text-[var(--text-secondary)] mb-1"
              >
                Notes &amp; Household Details
              </label>
              <textarea
                id="task-notes-input"
                rows={3}
                value={description}
                maxLength={VALIDATION_LIMITS.MAX_DESCRIPTION_LENGTH}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Measurements, phone numbers, store aisles, or helpful context..."
                className="w-full rounded-xl bg-[var(--bg-input)] border border-[var(--border-input)] shadow-xs p-3 text-[15px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-terracotta)] focus:ring-2 focus:ring-[var(--accent-terracotta)]/20 transition-[border-color,box-shadow] leading-snug"
              />
            </div>

            {/* Inline Subtask Checklist */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-sm font-bold text-[var(--text-secondary)]">
                  Subtasks Checklist
                </span>
                {subtasks.length > 0 && (
                  <span className="text-sm font-semibold text-[var(--text-muted)] tabular-nums">
                    {completedSubtasks}/{subtasks.length} done
                  </span>
                )}
              </div>

              <div className="space-y-1.5 mb-2">
                {subtasks.map((sub) => (
                  <div
                    key={sub.id}
                    className="flex items-center justify-between gap-2 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] px-3 py-1.5"
                  >
                    <button
                      type="button"
                      onClick={() => handleToggleSubtask(sub.id)}
                      className="flex items-center gap-2.5 text-left flex-1 min-h-[36px] cursor-pointer"
                    >
                      {sub.isCompleted ? (
                        <CheckCircle2 className="w-4 h-4 text-[var(--accent-sage)] shrink-0" />
                      ) : (
                        <Circle className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                      )}
                      <span
                        className={`text-[15px] ${
                          sub.isCompleted
                            ? 'line-through text-[var(--text-muted)]'
                            : 'text-[var(--text-primary)]'
                        }`}
                      >
                        {sub.title}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveSubtask(sub.id)}
                      aria-label={`Remove subtask ${sub.title}`}
                      className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[#B93829] transition-colors cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={newSubtaskTitle}
                  onChange={(e) => setNewSubtaskTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddSubtask();
                    }
                  }}
                  placeholder="Add a step and press Enter..."
                  className="flex-1 min-h-[40px] rounded-xl bg-[var(--bg-input)] border border-[var(--border-input)] shadow-xs px-3 py-2 text-[15px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-terracotta)] focus:ring-2 focus:ring-[var(--accent-terracotta)]/20 transition-[border-color,box-shadow]"
                />
                <button
                  type="button"
                  onClick={() => handleAddSubtask()}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] text-sm font-bold text-[var(--text-primary)] hover:border-[var(--accent-terracotta)] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  Add
                </button>
              </div>
            </div>

            {/* Drive Upload + URL Attachments */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <span className="text-sm font-bold text-[var(--text-secondary)]">
                  {isPrivate
                    ? `Personal Drive Files & Links (${attachments.length})`
                    : `Shared Drive Files & Links (${attachments.length})`}
                </span>
                <div className="flex items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={isUploading}
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] text-sm font-bold text-[var(--text-primary)] hover:border-[var(--accent-terracotta)] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    {isUploading ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin" />
                        Uploading...
                      </>
                    ) : (
                      <>
                        <Upload className="w-4 h-4 text-[var(--accent-terracotta)]" />
                        {isPrivate ? 'Personal Drive' : 'Upload to Drive'}
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowUrlInput((prev) => !prev)}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] text-sm font-bold text-[var(--text-primary)] hover:border-[var(--accent-terracotta)] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Link2 className="w-4 h-4 text-[var(--accent-sage)]" />
                    Add URL
                  </button>
                </div>
              </div>

              {showUrlInput && (
                <div className="rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] p-3 mb-2.5 space-y-2">
                  <input
                    type="text"
                    value={urlName}
                    onChange={(e) => setUrlName(e.target.value)}
                    placeholder="Link title (optional, e.g., Paint Swatch PDF)"
                    className="w-full rounded-xl bg-[var(--bg-input)] border border-[var(--border-input)] shadow-xs px-3 py-2 text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-terracotta)] focus:ring-2 focus:ring-[var(--accent-terracotta)]/20 transition-[border-color,box-shadow]"
                  />
                  <div className="flex items-center gap-2">
                    <input
                      type="url"
                      value={urlHref}
                      onChange={(e) => setUrlHref(e.target.value)}
                      placeholder="https://example.com/manual.pdf"
                      className="flex-1 rounded-xl bg-[var(--bg-input)] border border-[var(--border-input)] shadow-xs px-3 py-2 text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-terracotta)] focus:ring-2 focus:ring-[var(--accent-terracotta)]/20 transition-[border-color,box-shadow]"
                    />
                    <button
                      type="button"
                      onClick={handleAddUrlAttachment}
                      className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-sm font-bold cursor-pointer whitespace-nowrap"
                    >
                      Save Link
                    </button>
                  </div>
                  {urlError && (
                    <p className="text-sm text-[#B93829] font-semibold">
                      {urlError}
                    </p>
                  )}
                </div>
              )}

              {attachments.length === 0 ? (
                <p className="text-sm text-[var(--text-muted)] italic">
                  No receipts, photos, or links attached yet.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {attachments.map((att) => (
                    <div
                      key={att.id}
                      className="flex items-center justify-between gap-2.5 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] px-3 py-2"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {att.driveFileId ? (
                          <FileText className="w-4 h-4 text-[var(--accent-terracotta)] shrink-0" />
                        ) : (
                          <Link2 className="w-4 h-4 text-[var(--accent-sage)] shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-[var(--text-primary)] truncate">
                            {att.name}
                          </div>
                          <div className="text-sm text-[var(--text-muted)] truncate">
                            {att.driveFileId ? 'Google Drive File' : 'Web Link'}{' '}
                            · {att.uploadedBy}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <a
                          href={att.webViewLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Open attachment"
                          className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-card)] transition-colors"
                        >
                          <ExternalLink className="w-4 h-4" />
                        </a>

                        {att.driveFileId && (
                          <button
                            type="button"
                            disabled={downloadingId === att.id}
                            onClick={async () => {
                              setDownloadingId(att.id);
                              try {
                                await onDownloadAttachment(att);
                              } finally {
                                setDownloadingId(null);
                              }
                            }}
                            title="Download from Drive"
                            className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-card)] transition-colors cursor-pointer"
                          >
                            <Download className="w-4 h-4" />
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => handleRemoveAttachment(att.id)}
                          title="Remove attachment from task"
                          className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[#B93829] transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Private Task Toggle Card (Very Bottom of Form) */}
            <div className="pt-2 border-t border-[var(--border-subtle)]">
              <label
                htmlFor="task-private-checkbox"
                className={`flex items-start gap-3 rounded-xl border p-3.5 transition-colors cursor-pointer min-h-[44px] ${
                  isPrivate
                    ? 'bg-[var(--accent-sage)]/10 border-[var(--accent-sage)]/50'
                    : 'bg-[var(--bg-container)] border-[var(--border-subtle)] hover:border-[var(--border-input)]'
                }`}
              >
                <input
                  id="task-private-checkbox"
                  type="checkbox"
                  checked={isPrivate}
                  onChange={(e) => handleTogglePrivate(e.target.checked)}
                  className="mt-1 w-4 h-4 accent-[var(--accent-sage)] rounded cursor-pointer shrink-0"
                />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-1.5 text-[15px] font-bold text-[var(--text-primary)]">
                    <Lock
                      className={`w-4 h-4 shrink-0 ${
                        isPrivate
                          ? 'text-[var(--accent-sage)]'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    />
                    <span>Private Task</span>
                  </div>
                  <p className="text-sm text-[var(--text-secondary)] leading-snug">
                    {isPrimaryMode
                      ? 'Hidden from other household members. Stays on your Primary Google Calendar only, saves uploads to personal Drive, and stays out of shared household backups.'
                      : 'Hidden from other household members. Syncs to your Primary Google Calendar, saves uploads to personal Drive, and stays out of shared household backups.'}
                  </p>
                  {!isNew &&
                    Boolean(task.isPrivate) !== isPrivate &&
                    attachments.some((a) => Boolean(a.driveFileId)) && (
                      <p className="text-sm font-semibold text-[var(--accent-ochre)] pt-0.5 leading-snug">
                        Note: Existing Google Drive attachments keep their
                        current Drive sharing permissions.
                      </p>
                    )}
                </div>
              </label>
            </div>
          </div>

          {/* Sticky Footer Actions */}
          <div className="px-4 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-card)] flex items-center justify-between gap-2.5">
            {!isNew ? (
              <button
                type="button"
                onClick={() => setShowDeleteConfirm(true)}
                className="min-h-[42px] px-3.5 py-2 rounded-xl text-sm font-bold text-[#B93829] dark:text-[#F3A78C] hover:bg-[#B93829]/10 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-4 h-4" />
                Delete
              </button>
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[var(--bg-container)] text-sm font-bold text-[var(--text-primary)] hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={handlePrimarySaveClick}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-[15px] font-bold inline-flex items-center gap-2 hover:opacity-95 transition-opacity cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                <Check className="w-4 h-4" />
                {isSaving ? 'Saving...' : isNew ? 'Create Task' : 'Save Changes'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Delete Task Confirmation Dialog */}
      <ConfirmDialog
        isOpen={showDeleteConfirm}
        title={`Delete "${task.title || 'this task'}"?`}
        description={
          isCurrentlyLinked
            ? task.isPrivate
              ? 'This will permanently delete this private task from Clay St and remove its linked event from your Primary Google Calendar.'
              : isPrimaryMode
              ? 'This will permanently delete the task from Clay St and remove its linked event from your Primary Google Calendar. Other members will remove it from their Primary Calendars on their next sync.'
              : 'This will permanently delete the task from Clay St and remove its linked event from your shared Google Calendar.'
            : task.isPrivate
            ? 'This will permanently remove this task from your private tasks.'
            : 'This will permanently remove this task from your shared household list.'
        }
        confirmLabel="Delete Task"
        isDestructive
        onCancel={() => setShowDeleteConfirm(false)}
        onConfirm={async () => {
          setShowDeleteConfirm(false);
          await onDeleteTask(task, isCurrentlyLinked);
          onClose();
        }}
      />

      {/* Calendar Event Mutation Confirmation Dialog */}
      {showCalendarMutationConfirm &&
        (() => {
          const copy = getCalendarMutationDialogCopy({
            title,
            wasPrivate: Boolean(task.isPrivate),
            isPrivate,
            isPrimaryMode,
            willSync: Boolean(syncToCalendar && dueDateStr),
            settings,
          });
          return (
            <ConfirmDialog
              isOpen={showCalendarMutationConfirm}
              title={copy.title}
              description={copy.description}
              confirmLabel="Confirm & Save"
              onCancel={() => setShowCalendarMutationConfirm(false)}
              onConfirm={() => {
                void executeSave();
              }}
            />
          );
        })()}
    </>
  );
};
