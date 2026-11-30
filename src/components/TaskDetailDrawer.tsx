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
import { ConfirmDialog } from './ConfirmDialog';

interface TaskDetailDrawerProps {
  task: HouseholdTask | null;
  isNew: boolean;
  isOpen: boolean;
  settings: HouseholdSettings;
  members: HouseholdMember[];
  currentUserEmail: string;
  hasWorkspaceToken: boolean;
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
  onUploadAttachment: (file: File) => Promise<TaskAttachment>;
  onDownloadAttachment: (attachment: TaskAttachment) => Promise<void>;
}

function toDateInputString(date: Date | null): string {
  if (!date) return '';
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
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

  useEffect(() => {
    if (task && isOpen) {
      setTitle(task.title);
      setNextStep(task.nextStep || '');
      setAssignee(normalizeAssigneeForMembers(task.assignee, settings, members));
      setDueDateStr(toDateInputString(task.dueDate));
      setDueTimeStr(toTimeInputString(task.dueDate));
      setIsAllDay(task.isAllDay);
      setSyncToCalendar(isNew ? true : Boolean(task.calendarEventId));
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
  }, [task, isOpen, isNew, settings, members]);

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
      const uploaded = await onUploadAttachment(file);
      setAttachments((prev) => [...prev, uploaded]);
    } catch (err: any) {
      setFormError(
        err?.message || 'Failed to upload file to shared Google Drive folder.'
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
          assignee,
          dueDate,
          isAllDay,
          subtasks: subtasks.slice(0, VALIDATION_LIMITS.MAX_SUBTASKS),
          attachments: attachments.slice(0, VALIDATION_LIMITS.MAX_ATTACHMENTS),
          calendarEventId: task.calendarEventId,
          isCompleted,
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

  const handlePrimarySaveClick = () => {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setFormError('Please enter a task title.');
      return;
    }
    const willModifyExistingCalendarEvent = Boolean(task.calendarEventId);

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
          <div className="px-6 py-4 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3 bg-[var(--bg-card)]">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setIsCompleted((prev) => !prev)}
                className={`min-h-[44px] px-3.5 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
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

              {!isNew && !isCompleted && assignee === 'EITHER' && onClaimTask && (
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
                  className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[var(--accent-ochre-bg)] border border-[var(--accent-ochre-border)] hover:border-[var(--accent-terracotta)] text-xs font-bold text-[var(--accent-ochre)] hover:text-[var(--accent-terracotta)] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                >
                  <UserCheck className="w-4 h-4" />
                  <span>{isClaiming ? 'Claiming...' : 'Claim for Me'}</span>
                </button>
              )}

              <span className="text-xs text-[var(--text-muted)] hidden sm:inline">
                {isNew ? 'New Household Task' : 'Task Detail'}
              </span>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close task detail"
              className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-container)] transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Scrollable Form Body */}
          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            {formError && (
              <div className="rounded-2xl bg-[#B93829]/10 border border-[#B93829]/30 p-3.5 text-xs font-semibold text-[#B93829] dark:text-[#F3A78C]">
                {formError}
              </div>
            )}

            {/* Task Title */}
            <div>
              <label
                htmlFor="task-title-input"
                className="block text-xs font-bold text-[var(--text-secondary)] mb-1.5"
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
                className="w-full rounded-2xl bg-[var(--bg-input)] border border-[var(--border-input)] shadow-xs px-4 py-3 text-base font-display font-semibold text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-terracotta)] focus:ring-2 focus:ring-[var(--accent-terracotta)]/20 transition-[border-color,box-shadow]"
              />
            </div>

            {/* Highlighted IMMEDIATE NEXT STEP Callout */}
            <div className="rounded-2xl bg-[var(--accent-ochre-bg)] border border-[var(--accent-ochre-border)] p-4">
              <label
                htmlFor="task-next-step-input"
                className="flex items-center gap-2 text-xs font-bold text-[var(--accent-ochre)] mb-2"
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
                className="w-full rounded-xl bg-[var(--bg-input)] border border-[var(--accent-ochre-border)] shadow-xs px-3.5 py-2.5 text-sm font-medium text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-ochre)] focus:ring-2 focus:ring-[var(--accent-ochre)]/20 transition-[border-color,box-shadow]"
              />
            </div>

            {/* Dynamic Multi-Member Assignee Selector */}
            <div>
              <span className="block text-xs font-bold text-[var(--text-secondary)] mb-2">
                Assigned Household Member
              </span>
              <div className="flex flex-wrap gap-1.5 p-1.5 rounded-2xl bg-[var(--bg-container)] border border-[var(--border-subtle)]">
                {assigneeOptions.map((option) => {
                  const active =
                    assignee.toLowerCase() === option.value.toLowerCase();
                  return (
                    <button
                      key={option.value}
                      type="button"
                      onClick={() => setAssignee(option.value)}
                      className={`flex-1 min-w-[90px] min-h-[42px] px-3 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer truncate whitespace-nowrap ${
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
            </div>

            {/* Date / Time Picker + All-Day & Calendar Sync Toggles */}
            <div className="rounded-2xl bg-[var(--bg-container)] border border-[var(--border-subtle)] p-4 space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[var(--text-secondary)] inline-flex items-center gap-1.5">
                  <Calendar className="w-4 h-4 text-[var(--accent-terracotta)]" />
                  Schedule &amp; Shared Google Calendar
                </span>
                {dueDateStr && (
                  <button
                    type="button"
                    onClick={() => setDueDateStr('')}
                    className="text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    Clear date
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="task-due-date"
                    className="block text-xs text-[var(--text-secondary)] mb-1"
                  >
                    Due Date
                  </label>
                  <input
                    id="task-due-date"
                    type="date"
                    value={dueDateStr}
                    onChange={(e) => setDueDateStr(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl bg-[var(--bg-input)] border border-[var(--border-input)] shadow-xs px-3 py-2 text-sm text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-terracotta)] focus:ring-2 focus:ring-[var(--accent-terracotta)]/20 transition-[border-color,box-shadow]"
                  />
                </div>

                {!isAllDay && dueDateStr && (
                  <div>
                    <label
                      htmlFor="task-due-time"
                      className="block text-xs text-[var(--text-secondary)] mb-1"
                    >
                      Time
                    </label>
                    <input
                      id="task-due-time"
                      type="time"
                      value={dueTimeStr}
                      onChange={(e) => setDueTimeStr(e.target.value)}
                      className="w-full min-h-[42px] rounded-xl bg-[var(--bg-input)] border border-[var(--border-input)] shadow-xs px-3 py-2 text-sm text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-terracotta)] focus:ring-2 focus:ring-[var(--accent-terracotta)]/20 transition-[border-color,box-shadow]"
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-[var(--border-subtle)]">
                <label className="inline-flex items-center gap-2.5 text-xs font-semibold text-[var(--text-primary)] cursor-pointer min-h-[36px]">
                  <input
                    type="checkbox"
                    checked={isAllDay}
                    onChange={(e) => setIsAllDay(e.target.checked)}
                    className="w-4 h-4 accent-[var(--accent-terracotta)] rounded cursor-pointer"
                  />
                  <Clock className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                  All-day
                </label>

                <label className="inline-flex items-center gap-2.5 text-xs font-semibold text-[var(--text-primary)] cursor-pointer min-h-[36px]">
                  <input
                    type="checkbox"
                    checked={syncToCalendar}
                    onChange={(e) => setSyncToCalendar(e.target.checked)}
                    className="w-4 h-4 accent-[var(--accent-sage)] rounded cursor-pointer"
                  />
                  <span>Sync with Shared Calendar</span>
                </label>
              </div>

              {syncToCalendar && dueDateStr && (
                <p className="text-[11px] text-[var(--text-muted)]">
                  {task.calendarEventId ? 'Linked to' : 'Will sync to'}{' '}
                  <span className="font-semibold text-[var(--text-secondary)]">
                    {settings.sharedCalendarName ||
                      settings.sharedCalendarId ||
                      'Primary Calendar'}
                  </span>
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
                className="block text-xs font-bold text-[var(--text-secondary)] mb-1.5"
              >
                Notes &amp; Household Details
              </label>
              <textarea
                id="task-notes-input"
                rows={4}
                value={description}
                maxLength={VALIDATION_LIMITS.MAX_DESCRIPTION_LENGTH}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Measurements, phone numbers, store aisles, or helpful context..."
                className="w-full rounded-2xl bg-[var(--bg-input)] border border-[var(--border-input)] shadow-xs p-3.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-terracotta)] focus:ring-2 focus:ring-[var(--accent-terracotta)]/20 transition-[border-color,box-shadow] leading-relaxed"
              />
            </div>

            {/* Inline Subtask Checklist */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold text-[var(--text-secondary)]">
                  Subtasks Checklist
                </span>
                {subtasks.length > 0 && (
                  <span className="text-xs font-semibold text-[var(--text-muted)] tabular-nums">
                    {completedSubtasks}/{subtasks.length} done
                  </span>
                )}
              </div>

              <div className="space-y-2 mb-3">
                {subtasks.map((sub) => (
                  <div
                    key={sub.id}
                    className="flex items-center justify-between gap-2 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] px-3 py-2"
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
                        className={`text-sm ${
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
                  className="flex-1 min-h-[42px] rounded-xl bg-[var(--bg-input)] border border-[var(--border-input)] shadow-xs px-3.5 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-terracotta)] focus:ring-2 focus:ring-[var(--accent-terracotta)]/20 transition-[border-color,box-shadow]"
                />
                <button
                  type="button"
                  onClick={() => handleAddSubtask()}
                  className="min-h-[42px] px-3.5 py-2 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)] hover:border-[var(--accent-terracotta)] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  Add
                </button>
              </div>
            </div>

            {/* Drive Upload + URL Attachments */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                <span className="text-xs font-bold text-[var(--text-secondary)]">
                  Shared Drive Files &amp; Links ({attachments.length})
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
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)] hover:border-[var(--accent-terracotta)] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    {isUploading ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        Uploading...
                      </>
                    ) : (
                      <>
                        <Upload className="w-3.5 h-3.5 text-[var(--accent-terracotta)]" />
                        Upload to Drive
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowUrlInput((prev) => !prev)}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)] hover:border-[var(--accent-terracotta)] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Link2 className="w-3.5 h-3.5 text-[var(--accent-sage)]" />
                    Add URL
                  </button>
                </div>
              </div>

              {showUrlInput && (
                <div className="rounded-2xl bg-[var(--bg-container)] border border-[var(--border-subtle)] p-3.5 mb-3 space-y-2.5">
                  <input
                    type="text"
                    value={urlName}
                    onChange={(e) => setUrlName(e.target.value)}
                    placeholder="Link title (optional, e.g., Paint Swatch PDF)"
                    className="w-full rounded-xl bg-[var(--bg-input)] border border-[var(--border-input)] shadow-xs px-3 py-2 text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-terracotta)] focus:ring-2 focus:ring-[var(--accent-terracotta)]/20 transition-[border-color,box-shadow]"
                  />
                  <div className="flex items-center gap-2">
                    <input
                      type="url"
                      value={urlHref}
                      onChange={(e) => setUrlHref(e.target.value)}
                      placeholder="https://example.com/manual.pdf"
                      className="flex-1 rounded-xl bg-[var(--bg-input)] border border-[var(--border-input)] shadow-xs px-3 py-2 text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-terracotta)] focus:ring-2 focus:ring-[var(--accent-terracotta)]/20 transition-[border-color,box-shadow]"
                    />
                    <button
                      type="button"
                      onClick={handleAddUrlAttachment}
                      className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-xs font-bold cursor-pointer whitespace-nowrap"
                    >
                      Save Link
                    </button>
                  </div>
                  {urlError && (
                    <p className="text-xs text-[#B93829] font-semibold">
                      {urlError}
                    </p>
                  )}
                </div>
              )}

              {attachments.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)] italic">
                  No receipts, photos, or links attached yet.
                </p>
              ) : (
                <div className="space-y-2">
                  {attachments.map((att) => (
                    <div
                      key={att.id}
                      className="flex items-center justify-between gap-3 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] px-3.5 py-2.5"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {att.driveFileId ? (
                          <FileText className="w-4 h-4 text-[var(--accent-terracotta)] shrink-0" />
                        ) : (
                          <Link2 className="w-4 h-4 text-[var(--accent-sage)] shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[var(--text-primary)] truncate">
                            {att.name}
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)] truncate">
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
          </div>

          {/* Sticky Footer Actions */}
          <div className="px-6 py-4 border-t border-[var(--border-subtle)] bg-[var(--bg-card)] flex items-center justify-between gap-3">
            {!isNew ? (
              <button
                type="button"
                onClick={() => setShowDeleteConfirm(true)}
                className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold text-[#B93829] dark:text-[#F3A78C] hover:bg-[#B93829]/10 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-4 h-4" />
                Delete
              </button>
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-[var(--bg-container)] text-xs font-bold text-[var(--text-primary)] hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={handlePrimarySaveClick}
                className="min-h-[44px] px-6 py-2.5 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-sm font-bold inline-flex items-center gap-2 hover:opacity-95 transition-opacity cursor-pointer whitespace-nowrap disabled:opacity-50"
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
          task.calendarEventId
            ? 'This will permanently delete the task from Clay St and remove its linked event from your shared Google Calendar.'
            : 'This will permanently remove this task from your shared household list.'
        }
        confirmLabel="Delete Task"
        isDestructive
        onCancel={() => setShowDeleteConfirm(false)}
        onConfirm={async () => {
          setShowDeleteConfirm(false);
          await onDeleteTask(task, Boolean(task.calendarEventId));
          onClose();
        }}
      />

      {/* Calendar Event Mutation Confirmation Dialog */}
      <ConfirmDialog
        isOpen={showCalendarMutationConfirm}
        title="Update Shared Google Calendar Event?"
        description={
          syncToCalendar && dueDateStr
            ? `Saving changes to "${title}" will also update the linked event on your shared Google Calendar.`
            : `You unchecked Calendar Sync or cleared the due date. Saving will remove the linked event for "${title}" from your shared Google Calendar.`
        }
        confirmLabel="Confirm & Save"
        onCancel={() => setShowCalendarMutationConfirm(false)}
        onConfirm={() => {
          void executeSave();
        }}
      />
    </>
  );
};
