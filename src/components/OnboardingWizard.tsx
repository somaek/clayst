import React, { useState, useEffect, useRef } from 'react';
import { User } from 'firebase/auth';
import {
  Calendar,
  CalendarPlus,
  Folder,
  FolderPlus,
  Users,
  UserPlus,
  Trash2,
  Check,
  Copy,
  RefreshCw,
  KeyRound,
  ArrowRight,
  ArrowLeft,
  LogOut,
  Upload,
  ExternalLink,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import {
  BackupPayload,
  CalendarListEntry,
  DriveFolderEntry,
  HouseholdCalendarMode,
  HouseholdRole,
  WorkspaceShareOutcome,
} from '../types';
import {
  createDriveFolder,
  createGoogleCalendar,
  listDriveFolders,
  listUserCalendars,
  parseBackupJsonFile,
} from '../services/googleWorkspace';
import { ConfirmDialog } from './ConfirmDialog';
import { VALIDATION_LIMITS } from '../firebase';

export interface OnboardingInviteDraft {
  id: string;
  label: string;
  name: string;
  email: string;
  role: HouseholdRole;
}

export interface CompleteOnboardingPayload {
  householdName: string;
  calendarMode: HouseholdCalendarMode;
  sharedCalendarId: string;
  sharedCalendarName: string;
  sharedDriveFolderId: string;
  sharedDriveFolderName: string;
  invites: Array<{
    name: string;
    email: string;
    role: HouseholdRole;
  }>;
  importedBackup?: BackupPayload | null;
}

export interface OnboardingCompletionResult {
  householdId: string;
  householdName: string;
  inviteUrl: string;
  shareOutcomes: WorkspaceShareOutcome[];
}

interface OnboardingWizardProps {
  user: User;
  accessToken: string | null;
  onConnectWorkspace: () => Promise<string | null>;
  onCompleteOnboarding: (
    payload: CompleteOnboardingPayload
  ) => Promise<OnboardingCompletionResult>;
  onEnterWorkspace: () => void;
  onSignOut: () => Promise<void>;
  onWorkspaceError: (err: unknown) => void;
}

type WizardStep = 1 | 2 | 3 | 4;

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const OnboardingWizard: React.FC<OnboardingWizardProps> = ({
  user,
  accessToken,
  onConnectWorkspace,
  onCompleteOnboarding,
  onEnterWorkspace,
  onSignOut,
  onWorkspaceError,
}) => {
  const firstName =
    user.displayName?.trim().split(' ')[0] ||
    user.email?.split('@')[0] ||
    'My';

  const [step, setStep] = useState<WizardStep>(1);

  // Step 1: Household Name & Calendar Mode
  const [householdName, setHouseholdName] = useState(
    `${firstName}'s Household`
  );
  const [householdCalendarMode, setHouseholdCalendarMode] =
    useState<HouseholdCalendarMode>('shared');
  const [calendarMode, setCalendarMode] = useState<'existing' | 'create'>(
    'existing'
  );
  const [calendars, setCalendars] = useState<CalendarListEntry[]>([]);
  const [selectedCalendarId, setSelectedCalendarId] = useState('primary');
  const [selectedCalendarName, setSelectedCalendarName] = useState(
    'Primary Google Calendar'
  );
  const [newCalendarName, setNewCalendarName] = useState(
    `${firstName}'s Household Calendar`
  );
  const [newCalendarDescription, setNewCalendarDescription] = useState(
    'Shared household tasks and schedule synced with Clay St.'
  );
  const [isCreatingCalendar, setIsCreatingCalendar] = useState(false);
  const [showCreateCalendarConfirm, setShowCreateCalendarConfirm] =
    useState(false);

  // Step 2: Shared Google Drive Folder
  const [driveMode, setDriveMode] = useState<'existing' | 'create'>('existing');
  const [folders, setFolders] = useState<DriveFolderEntry[]>([]);
  const [selectedFolderId, setSelectedFolderId] = useState('');
  const [selectedFolderName, setSelectedFolderName] = useState('');
  const [newFolderName, setNewFolderName] = useState(
    `${firstName}'s Household Shared Files`
  );
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  const [showCreateFolderConfirm, setShowCreateFolderConfirm] = useState(false);

  // Step 3: Spouse & Additional Household Members
  const [spouseName, setSpouseName] = useState('');
  const [spouseEmail, setSpouseEmail] = useState('');
  const [spouseRole, setSpouseRole] = useState<HouseholdRole>('admin');
  const [additionalMembers, setAdditionalMembers] = useState<
    OnboardingInviteDraft[]
  >([]);

  // Optional JSON backup import during onboarding
  const [importedBackup, setImportedBackup] = useState<BackupPayload | null>(
    null
  );
  const [importError, setImportError] = useState('');
  const jsonFileInputRef = useRef<HTMLInputElement | null>(null);

  // Loading & submission state
  const [isLoadingLists, setIsLoadingLists] = useState(false);
  const [stepError, setStepError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showFinishConfirm, setShowFinishConfirm] = useState(false);
  const [completionResult, setCompletionResult] =
    useState<OnboardingCompletionResult | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const fetchWorkspaceLists = async (tokenOverride?: string | null) => {
    const token = tokenOverride || accessToken;
    if (!token) return;
    setIsLoadingLists(true);
    try {
      const [calList, folderList] = await Promise.all([
        listUserCalendars(token),
        listDriveFolders(token),
      ]);
      setCalendars(calList);
      setFolders(folderList);
      const primaryCal = calList.find((c) => c.primary) || calList[0];
      if (primaryCal && selectedCalendarId === 'primary') {
        setSelectedCalendarId(primaryCal.id);
        setSelectedCalendarName(primaryCal.summary);
      }
    } catch (err) {
      onWorkspaceError(err);
    } finally {
      setIsLoadingLists(false);
    }
  };

  useEffect(() => {
    if (accessToken) {
      void fetchWorkspaceLists(accessToken);
    }
  }, [accessToken]);

  const ensureToken = async (): Promise<string | null> => {
    if (accessToken) return accessToken;
    const token = await onConnectWorkspace();
    if (token) {
      await fetchWorkspaceLists(token);
    }
    return token;
  };

  const handleConfirmCreateCalendar = async () => {
    setShowCreateCalendarConfirm(false);
    const token = await ensureToken();
    if (!token) return;
    setIsCreatingCalendar(true);
    setStepError('');
    try {
      const created = await createGoogleCalendar(
        token,
        newCalendarName,
        newCalendarDescription
      );
      setCalendars((prev) => [created, ...prev]);
      setSelectedCalendarId(created.id);
      setSelectedCalendarName(created.summary);
      setCalendarMode('existing');
    } catch (err) {
      onWorkspaceError(err);
      setStepError(
        err instanceof Error
          ? err.message
          : 'Could not create Google Calendar.'
      );
    } finally {
      setIsCreatingCalendar(false);
    }
  };

  const handleConfirmCreateFolder = async () => {
    setShowCreateFolderConfirm(false);
    const token = await ensureToken();
    if (!token) return;
    setIsCreatingFolder(true);
    setStepError('');
    try {
      const created = await createDriveFolder(token, newFolderName);
      setFolders((prev) => [created, ...prev]);
      setSelectedFolderId(created.id);
      setSelectedFolderName(created.name);
      setDriveMode('existing');
    } catch (err) {
      onWorkspaceError(err);
      setStepError(
        err instanceof Error
          ? err.message
          : 'Could not create Google Drive folder.'
      );
    } finally {
      setIsCreatingFolder(false);
    }
  };

  const handleImportJsonPick = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportError('');
    try {
      const parsed = await parseBackupJsonFile(file);
      setImportedBackup(parsed);
      if (parsed.household) {
        if (parsed.household.name) setHouseholdName(parsed.household.name);
        if (parsed.household.calendarMode) {
          setHouseholdCalendarMode(parsed.household.calendarMode);
        }
        if (parsed.household.sharedCalendarId) {
          setSelectedCalendarId(parsed.household.sharedCalendarId);
          setSelectedCalendarName(
            parsed.household.sharedCalendarName ||
              parsed.household.sharedCalendarId
          );
        }
        if (parsed.household.sharedDriveFolderId) {
          setSelectedFolderId(parsed.household.sharedDriveFolderId);
          setSelectedFolderName(
            parsed.household.sharedDriveFolderName ||
              parsed.household.sharedDriveFolderId
          );
        }
        const myEmail = (user.email || '').toLowerCase();
        const otherMembers = (parsed.household.members || []).filter(
          (m) => m.email.toLowerCase() !== myEmail
        );
        if (otherMembers.length > 0) {
          setSpouseName(otherMembers[0].displayName);
          setSpouseEmail(otherMembers[0].email);
          setSpouseRole(otherMembers[0].role);
          setAdditionalMembers(
            otherMembers.slice(1).map((m, idx) => ({
              id: `imp_${idx}_${Date.now()}`,
              label: `Member ${idx + 3}`,
              name: m.displayName,
              email: m.email,
              role: m.role,
            }))
          );
        }
      }
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'Invalid JSON backup file.'
      );
    }
  };

  const addExtraMemberRow = () => {
    setAdditionalMembers((prev) => [
      ...prev,
      {
        id: `extra_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        label: `Member ${prev.length + 3}`,
        name: '',
        email: '',
        role: 'member',
      },
    ]);
  };

  const updateExtraMember = (
    id: string,
    patch: Partial<OnboardingInviteDraft>
  ) => {
    setAdditionalMembers((prev) =>
      prev.map((row) => (row.id === id ? { ...row, ...patch } : row))
    );
  };

  const removeExtraMember = (id: string) => {
    setAdditionalMembers((prev) => prev.filter((row) => row.id !== id));
  };

  const collectValidatedInvites = (): {
    invites: Array<{ name: string; email: string; role: HouseholdRole }>;
    error: string | null;
  } => {
    const myEmail = (user.email || '').trim().toLowerCase();
    const seen = new Set<string>([myEmail]);
    const list: Array<{ name: string; email: string; role: HouseholdRole }> = [];

    const cleanSpouseEmail = spouseEmail.trim().toLowerCase();
    if (cleanSpouseEmail) {
      if (!EMAIL_REGEX.test(cleanSpouseEmail)) {
        return {
          invites: [],
          error: 'Please enter a valid Google email address for your spouse.',
        };
      }
      if (seen.has(cleanSpouseEmail)) {
        return {
          invites: [],
          error: 'Spouse email cannot be the same as your own email address.',
        };
      }
      seen.add(cleanSpouseEmail);
      list.push({
        name:
          spouseName.trim() || cleanSpouseEmail.split('@')[0] || 'Spouse',
        email: cleanSpouseEmail,
        role: spouseRole,
      });
    }

    for (const row of additionalMembers) {
      const cleanEmail = row.email.trim().toLowerCase();
      if (!cleanEmail) continue;
      if (!EMAIL_REGEX.test(cleanEmail)) {
        return {
          invites: [],
          error: `"${row.email}" is not a valid email address.`,
        };
      }
      if (seen.has(cleanEmail)) {
        return {
          invites: [],
          error: `Duplicate email address: ${cleanEmail}.`,
        };
      }
      seen.add(cleanEmail);
      list.push({
        name: row.name.trim() || cleanEmail.split('@')[0] || 'Member',
        email: cleanEmail,
        role: row.role,
      });
    }

    return { invites: list, error: null };
  };

  const handleRequestFinish = () => {
    setStepError('');
    if (!householdName.trim()) {
      setStepError('Please enter a name for your household.');
      return;
    }
    const { invites, error } = collectValidatedInvites();
    if (error) {
      setStepError(error);
      return;
    }
    if (invites.length > 0) {
      setShowFinishConfirm(true);
    } else {
      void executeFinish();
    }
  };

  const executeFinish = async () => {
    setShowFinishConfirm(false);
    const { invites, error } = collectValidatedInvites();
    if (error) {
      setStepError(error);
      return;
    }

    setIsSubmitting(true);
    setStepError('');
    try {
      const res = await onCompleteOnboarding({
        householdName: householdName
          .trim()
          .slice(0, VALIDATION_LIMITS.MAX_HOUSEHOLD_NAME_LENGTH),
        calendarMode: householdCalendarMode,
        sharedCalendarId: selectedCalendarId.trim() || 'primary',
        sharedCalendarName:
          selectedCalendarName.trim() || selectedCalendarId.trim() || 'Primary Calendar',
        sharedDriveFolderId: selectedFolderId.trim(),
        sharedDriveFolderName: selectedFolderName.trim(),
        invites,
        importedBackup,
      });
      setCompletionResult(res);
      setStep(4);
    } catch (err) {
      setStepError(
        err instanceof Error
          ? err.message
          : 'Could not finish household setup. Please try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCopyInviteLink = async () => {
    if (!completionResult?.inviteUrl) return;
    try {
      await navigator.clipboard.writeText(completionResult.inviteUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // ignore clipboard errors
    }
  };

  const pendingInviteCount = collectValidatedInvites().invites.length;

  const stepsMeta = [
    {
      num: 1 as WizardStep,
      title: 'Calendar Setup',
      subtitle:
        householdCalendarMode === 'primary'
          ? 'Each member uses their Primary Calendar'
          : 'Pick or create your shared calendar',
    },
    {
      num: 2 as WizardStep,
      title: 'Shared Drive Folder',
      subtitle: 'Store attachments & JSON backups',
    },
    {
      num: 3 as WizardStep,
      title: 'Invite Household',
      subtitle: 'Add spouse & additional members',
    },
  ];

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col">
      {/* Compact Header */}
      <header className="sticky top-0 z-20 bg-[var(--bg-canvas)]/90 backdrop-blur-md border-b border-[var(--border-subtle)] px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <img
            src="/assets/aistudio/image_04dd6c6e.png"
            alt="Clay St logo"
            referrerPolicy="no-referrer"
            className="w-8 h-8 rounded-xl object-cover border border-[var(--border-subtle)]"
          />
          <span className="text-lg font-display font-bold text-[var(--text-primary)]">
            Clay St
          </span>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <span className="hidden sm:inline text-sm text-[var(--text-secondary)] truncate max-w-[240px]">
            {user.email}
          </span>
          <button
            type="button"
            onClick={() => void onSignOut()}
            className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] text-sm font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 hover:border-[var(--accent-terracotta)] transition-colors cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
      </header>

      {/* Main 2-Column Desktop / Single-Column Mobile Layout */}
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-5 lg:py-7">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Rail: Welcome & Step Progress */}
          <aside className="lg:col-span-4 space-y-4">
            <div>
              <h1 className="text-2xl sm:text-3xl font-display font-bold text-[var(--text-primary)] leading-tight">
                Set up your household
              </h1>
              <p className="text-[15px] text-[var(--text-secondary)] mt-1.5 leading-snug">
                You&apos;re starting as User 1 (Admin). Connect a shared Google
                Calendar and Drive folder, then invite your spouse and any
                additional household members.
              </p>
            </div>

            {/* Clean Step List */}
            <ol className="space-y-2">
              {stepsMeta.map((item) => {
                const isActive = step === item.num;
                const isDone = step > item.num;
                return (
                  <li
                    key={item.num}
                    className={`rounded-2xl border p-3 transition-colors flex items-start gap-2.5 ${
                      isActive
                        ? 'bg-[var(--bg-card)] border-[var(--accent-terracotta)]'
                        : 'bg-[var(--bg-container)]/60 border-[var(--border-subtle)]'
                    }`}
                  >
                    <div
                      className={`w-7 h-7 rounded-xl flex items-center justify-center text-sm font-bold tabular-nums shrink-0 mt-0.5 ${
                        isDone
                          ? 'bg-[var(--accent-sage)] text-white dark:text-[#181412]'
                          : isActive
                          ? 'bg-[var(--accent-terracotta)] text-white dark:text-[#181412]'
                          : 'bg-[var(--bg-card)] text-[var(--text-secondary)] border border-[var(--border-subtle)]'
                      }`}
                    >
                      {isDone ? <Check className="w-4 h-4" /> : item.num}
                    </div>
                    <div className="min-w-0">
                      <div className="text-[15px] font-display font-semibold text-[var(--text-primary)]">
                        {item.title}
                      </div>
                      <div className="text-sm text-[var(--text-secondary)]">
                        {item.subtitle}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>

            {/* Optional Restore from JSON Backup during initial Vercel migration */}
            {step < 4 && (
              <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-3.5 space-y-2">
                <div className="text-sm font-bold text-[var(--text-primary)]">
                  Migrating from another instance?
                </div>
                <p className="text-sm text-[var(--text-secondary)] leading-snug">
                  Import a Clay St <code className="font-mono">.json</code>{' '}
                  backup file to prefill your household settings, members, and
                  tasks.
                </p>
                <input
                  ref={jsonFileInputRef}
                  type="file"
                  accept="application/json,.json"
                  onChange={handleImportJsonPick}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => jsonFileInputRef.current?.click()}
                  className="w-full min-h-[40px] px-3.5 py-2 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] hover:border-[var(--accent-terracotta)] text-sm font-bold text-[var(--text-primary)] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Upload className="w-4 h-4 text-[var(--accent-terracotta)]" />
                  {importedBackup
                    ? `Loaded: ${importedBackup.tasks.length} tasks`
                    : 'Import .json Backup'}
                </button>
                {importedBackup && (
                  <div className="text-sm text-[var(--accent-sage)] font-semibold">
                    Ready to restore {importedBackup.tasks.length} tasks on finish.
                  </div>
                )}
                {importError && (
                  <div className="text-sm text-[#B93829] dark:text-[#F3A78C] font-semibold">
                    {importError}
                  </div>
                )}
              </div>
            )}
          </aside>

          {/* Right Panel: Active Step Card */}
          <section className="lg:col-span-8 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-4 sm:p-6 space-y-4">
            {/* Workspace Token Helper Bar */}
            {step < 4 && !accessToken && (
              <div className="rounded-xl bg-[var(--accent-ochre-bg)] border border-[var(--accent-ochre-border)] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="text-sm text-[var(--text-primary)] leading-snug">
                  <span className="font-bold text-[var(--accent-ochre)]">
                    Connect Google Calendar &amp; Drive:
                  </span>{' '}
                  Grant access to browse or create your shared Calendar and Drive
                  folder.
                </div>
                <button
                  type="button"
                  onClick={() => void ensureToken()}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-sm font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <KeyRound className="w-4 h-4" />
                  Connect Google
                </button>
              </div>
            )}

            {stepError && (
              <div className="rounded-xl bg-[#B93829]/10 border border-[#B93829]/30 p-3 text-sm font-semibold text-[#B93829] dark:text-[#F3A78C] flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{stepError}</span>
              </div>
            )}

            {/* STEP 1: Household Name & Calendar Setup */}
            {step === 1 && (
              <div className="space-y-4">
                <div>
                  <h2 className="text-xl font-display font-semibold text-[var(--text-primary)]">
                    1. Name your household &amp; choose Calendar mode
                  </h2>
                  <p className="text-sm text-[var(--text-secondary)] mt-1 leading-snug">
                    Choose whether Clay St tasks sync to one shared Google
                    Calendar or populate each member&apos;s own Primary Google
                    Calendar. You can switch later in Settings.
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="onboarding-household-name"
                    className="block text-sm font-bold text-[var(--text-secondary)] mb-1"
                  >
                    Household Name
                  </label>
                  <input
                    id="onboarding-household-name"
                    type="text"
                    maxLength={VALIDATION_LIMITS.MAX_HOUSEHOLD_NAME_LENGTH}
                    value={householdName}
                    onChange={(e) => setHouseholdName(e.target.value)}
                    placeholder="e.g., The Yates Household or Clay St Home"
                    className="w-full min-h-[44px] rounded-xl bg-[var(--bg-input)] border border-[var(--border-input)] px-3.5 py-2 text-[15px] font-semibold text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-terracotta)]"
                  />
                </div>

                {/* Household Calendar Mode Selector */}
                <div className="space-y-2">
                  <span className="text-sm font-bold text-[var(--text-secondary)] inline-flex items-center gap-1.5">
                    <Calendar className="w-4 h-4 text-[var(--accent-terracotta)]" />
                    How should tasks sync with Google Calendar?
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setHouseholdCalendarMode('shared')}
                      className={`text-left rounded-xl border p-3.5 transition-colors cursor-pointer space-y-1 ${
                        householdCalendarMode === 'shared'
                          ? 'bg-[var(--accent-ochre-bg)] border-[var(--accent-terracotta)]'
                          : 'bg-[var(--bg-container)] border-[var(--border-subtle)] hover:border-[var(--border-input)]'
                      }`}
                    >
                      <div className="text-[15px] font-bold text-[var(--text-primary)]">
                        Shared Household Calendar
                      </div>
                      <p className="text-sm text-[var(--text-secondary)] leading-snug">
                        All shared tasks sync to one shared Google Calendar that
                        everyone in the household sees together.
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setHouseholdCalendarMode('primary')}
                      className={`text-left rounded-xl border p-3.5 transition-colors cursor-pointer space-y-1 ${
                        householdCalendarMode === 'primary'
                          ? 'bg-[var(--accent-ochre-bg)] border-[var(--accent-terracotta)]'
                          : 'bg-[var(--bg-container)] border-[var(--border-subtle)] hover:border-[var(--border-input)]'
                      }`}
                    >
                      <div className="text-[15px] font-bold text-[var(--text-primary)]">
                        Each Member&apos;s Primary Calendar
                      </div>
                      <p className="text-sm text-[var(--text-secondary)] leading-snug">
                        Shared tasks populate each member&apos;s own Primary
                        Calendar. Schedule shows Clay St tasks plus only your
                        own personal events.
                      </p>
                    </button>
                  </div>
                </div>

                {householdCalendarMode === 'primary' ? (
                  <div className="rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] p-3.5 space-y-1.5 text-sm text-[var(--text-secondary)] leading-snug">
                    <div className="font-bold text-[var(--text-primary)]">
                      No shared Google Calendar needed
                    </div>
                    <p>
                      Each member automatically syncs dated household tasks (and
                      their own private tasks) directly to their own Primary
                      Google Calendar when using Clay St. Your partner&apos;s
                      personal primary calendar events remain completely private.
                    </p>
                  </div>
                ) : (
                /* Segmented Mode Toggle: Pick Existing vs Create New Calendar */
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-bold text-[var(--text-secondary)] inline-flex items-center gap-1.5">
                      <Calendar className="w-4 h-4 text-[var(--accent-terracotta)]" />
                      Shared Google Calendar
                    </span>
                    <div className="inline-flex p-1 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)]">
                      <button
                        type="button"
                        onClick={() => setCalendarMode('existing')}
                        className={`min-h-[34px] px-3 py-1 rounded-lg text-sm font-bold transition-colors cursor-pointer whitespace-nowrap ${
                          calendarMode === 'existing'
                            ? 'bg-[var(--bg-card)] text-[var(--text-primary)] shadow-xs'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        Use Existing
                      </button>
                      <button
                        type="button"
                        onClick={() => setCalendarMode('create')}
                        className={`min-h-[34px] px-3 py-1 rounded-lg text-sm font-bold transition-colors cursor-pointer whitespace-nowrap ${
                          calendarMode === 'create'
                            ? 'bg-[var(--bg-card)] text-[var(--accent-terracotta)] shadow-xs'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        Create New Calendar
                      </button>
                    </div>
                  </div>

                  {calendarMode === 'existing' ? (
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-2">
                        <select
                          value={
                            calendars.some((c) => c.id === selectedCalendarId)
                              ? selectedCalendarId
                              : ''
                          }
                          onChange={(e) => {
                            const found = calendars.find(
                              (c) => c.id === e.target.value
                            );
                            if (found) {
                              setSelectedCalendarId(found.id);
                              setSelectedCalendarName(found.summary);
                            }
                          }}
                          className="flex-1 min-h-[44px] rounded-xl bg-[var(--bg-input)] border border-[var(--border-input)] px-3.5 py-2 text-[15px] text-[var(--text-primary)]"
                        >
                          <option value="">
                            {calendars.length > 0
                              ? '— Select a Google Calendar —'
                              : 'Connect Google to load your calendars'}
                          </option>
                          {calendars.map((cal) => (
                            <option key={cal.id} value={cal.id}>
                              {cal.summary} {cal.primary ? '(Primary)' : ''}
                            </option>
                          ))}
                        </select>
                        {accessToken && (
                          <button
                            type="button"
                            disabled={isLoadingLists}
                            onClick={() => void fetchWorkspaceLists()}
                            aria-label="Refresh calendar list"
                            className="min-h-[44px] min-w-[44px] rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--text-primary)] hover:border-[var(--accent-terracotta)] cursor-pointer"
                          >
                            <RefreshCw
                              className={`w-4 h-4 ${
                                isLoadingLists ? 'animate-spin' : ''
                              }`}
                            />
                          </button>
                        )}
                      </div>

                      <div>
                        <label
                          htmlFor="onboarding-cal-id"
                          className="block text-sm text-[var(--text-muted)] mb-1"
                        >
                          Selected Calendar ID (or paste manually)
                        </label>
                        <input
                          id="onboarding-cal-id"
                          type="text"
                          value={selectedCalendarId}
                          onChange={(e) => {
                            setSelectedCalendarId(e.target.value);
                            setSelectedCalendarName(e.target.value);
                          }}
                          placeholder="primary or ...@group.calendar.google.com"
                          className="w-full min-h-[42px] rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] px-3.5 py-2 text-sm font-mono text-[var(--text-primary)]"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] p-3.5 space-y-3">
                      <div>
                        <label
                          htmlFor="new-cal-name"
                          className="block text-sm font-bold text-[var(--text-secondary)] mb-1"
                        >
                          New Shared Calendar Name
                        </label>
                        <input
                          id="new-cal-name"
                          type="text"
                          value={newCalendarName}
                          onChange={(e) => setNewCalendarName(e.target.value)}
                          placeholder="e.g., Family Shared Calendar"
                          className="w-full min-h-[42px] rounded-xl bg-[var(--bg-input)] border border-[var(--border-input)] px-3.5 py-2 text-[15px] text-[var(--text-primary)]"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="new-cal-desc"
                          className="block text-sm font-bold text-[var(--text-secondary)] mb-1"
                        >
                          Description (optional)
                        </label>
                        <input
                          id="new-cal-desc"
                          type="text"
                          value={newCalendarDescription}
                          onChange={(e) =>
                            setNewCalendarDescription(e.target.value)
                          }
                          className="w-full min-h-[42px] rounded-xl bg-[var(--bg-input)] border border-[var(--border-input)] px-3.5 py-2 text-[15px] text-[var(--text-primary)]"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={isCreatingCalendar || !newCalendarName.trim()}
                        onClick={() => setShowCreateCalendarConfirm(true)}
                        className="min-h-[44px] px-4 py-2 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-sm font-bold inline-flex items-center gap-2 hover:opacity-95 transition-opacity cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <CalendarPlus className="w-4 h-4" />
                        {isCreatingCalendar
                          ? 'Creating Calendar...'
                          : 'Create New Shared Calendar'}
                      </button>
                    </div>
                  )}
                </div>
                )}

                <div className="pt-3 border-t border-[var(--border-subtle)] flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      setStepError('');
                      if (!householdName.trim()) {
                        setStepError('Please enter a household name.');
                        return;
                      }
                      setStep(2);
                    }}
                    className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-[15px] font-bold inline-flex items-center gap-2 hover:opacity-95 transition-opacity cursor-pointer whitespace-nowrap"
                  >
                    Next: Drive Folder
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* STEP 2: Shared Google Drive Folder */}
            {step === 2 && (
              <div className="space-y-4">
                <div>
                  <h2 className="text-xl font-display font-semibold text-[var(--text-primary)]">
                    2. Choose or create a shared Google Drive folder
                  </h2>
                  <p className="text-sm text-[var(--text-secondary)] mt-1 leading-snug">
                    Task receipts, photos, manuals, and automatic weekly JSON
                    backups live cleanly in this shared Drive folder.
                  </p>
                </div>

                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-bold text-[var(--text-secondary)] inline-flex items-center gap-1.5">
                      <Folder className="w-4 h-4 text-[var(--accent-sage)]" />
                      Shared Drive Folder
                    </span>
                    <div className="inline-flex p-1 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)]">
                      <button
                        type="button"
                        onClick={() => setDriveMode('existing')}
                        className={`min-h-[34px] px-3 py-1 rounded-lg text-sm font-bold transition-colors cursor-pointer whitespace-nowrap ${
                          driveMode === 'existing'
                            ? 'bg-[var(--bg-card)] text-[var(--text-primary)] shadow-xs'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        Use Existing
                      </button>
                      <button
                        type="button"
                        onClick={() => setDriveMode('create')}
                        className={`min-h-[34px] px-3 py-1 rounded-lg text-sm font-bold transition-colors cursor-pointer whitespace-nowrap ${
                          driveMode === 'create'
                            ? 'bg-[var(--bg-card)] text-[var(--accent-terracotta)] shadow-xs'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        Create New Folder
                      </button>
                    </div>
                  </div>

                  {driveMode === 'existing' ? (
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-2">
                        <select
                          value={
                            folders.some((f) => f.id === selectedFolderId)
                              ? selectedFolderId
                              : ''
                          }
                          onChange={(e) => {
                            const found = folders.find(
                              (f) => f.id === e.target.value
                            );
                            if (found) {
                              setSelectedFolderId(found.id);
                              setSelectedFolderName(found.name);
                            } else {
                              setSelectedFolderId('');
                              setSelectedFolderName('');
                            }
                          }}
                          className="flex-1 min-h-[44px] rounded-xl bg-[var(--bg-input)] border border-[var(--border-input)] px-3.5 py-2 text-[15px] text-[var(--text-primary)]"
                        >
                          <option value="">
                            {folders.length > 0
                              ? '— Select a Google Drive folder (optional) —'
                              : 'Connect Google to load your Drive folders'}
                          </option>
                          {folders.map((folder) => (
                            <option key={folder.id} value={folder.id}>
                              {folder.name}
                            </option>
                          ))}
                        </select>
                        {accessToken && (
                          <button
                            type="button"
                            disabled={isLoadingLists}
                            onClick={() => void fetchWorkspaceLists()}
                            aria-label="Refresh folder list"
                            className="min-h-[44px] min-w-[44px] rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--text-primary)] hover:border-[var(--accent-terracotta)] cursor-pointer"
                          >
                            <RefreshCw
                              className={`w-4 h-4 ${
                                isLoadingLists ? 'animate-spin' : ''
                              }`}
                            />
                          </button>
                        )}
                      </div>

                      <div>
                        <label
                          htmlFor="onboarding-folder-id"
                          className="block text-sm text-[var(--text-muted)] mb-1"
                        >
                          Selected Drive Folder ID (leave blank to set up later)
                        </label>
                        <input
                          id="onboarding-folder-id"
                          type="text"
                          value={selectedFolderId}
                          onChange={(e) => {
                            setSelectedFolderId(e.target.value);
                            setSelectedFolderName(e.target.value);
                          }}
                          placeholder="Paste Google Drive Folder ID or leave empty"
                          className="w-full min-h-[42px] rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] px-3.5 py-2 text-sm font-mono text-[var(--text-primary)]"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] p-3.5 space-y-3">
                      <div>
                        <label
                          htmlFor="new-drive-folder-name"
                          className="block text-sm font-bold text-[var(--text-secondary)] mb-1"
                        >
                          New Shared Folder Name
                        </label>
                        <input
                          id="new-drive-folder-name"
                          type="text"
                          value={newFolderName}
                          onChange={(e) => setNewFolderName(e.target.value)}
                          placeholder="e.g., Clay St Shared Household"
                          className="w-full min-h-[42px] rounded-xl bg-[var(--bg-input)] border border-[var(--border-input)] px-3.5 py-2 text-[15px] text-[var(--text-primary)]"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={isCreatingFolder || !newFolderName.trim()}
                        onClick={() => setShowCreateFolderConfirm(true)}
                        className="min-h-[44px] px-4 py-2 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-sm font-bold inline-flex items-center gap-2 hover:opacity-95 transition-opacity cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <FolderPlus className="w-4 h-4" />
                        {isCreatingFolder
                          ? 'Creating Folder...'
                          : 'Create New Shared Folder'}
                      </button>
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-[var(--border-subtle)] flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-[var(--bg-container)] text-sm font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    Back
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStepError('');
                      setStep(3);
                    }}
                    className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-[15px] font-bold inline-flex items-center gap-2 hover:opacity-95 transition-opacity cursor-pointer whitespace-nowrap"
                  >
                    Next: Invite Spouse
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* STEP 3: Invite Spouse & Additional Members */}
            {step === 3 && (
              <div className="space-y-4">
                <div>
                  <h2 className="text-xl font-display font-semibold text-[var(--text-primary)]">
                    3. Invite your spouse &amp; additional members
                  </h2>
                  <p className="text-sm text-[var(--text-secondary)] mt-1 leading-snug">
                    Invited people automatically join when they sign in with
                    their Google email—or via your copyable invite link.{' '}
                    {householdCalendarMode === 'primary'
                      ? selectedFolderId.trim()
                        ? "We'll also share your Drive folder with them after you confirm (each member uses their own Primary Calendar)."
                        : 'Each member will sync household tasks to their own Primary Google Calendar.'
                      : "We'll also share your Calendar and Drive folder with them after you confirm."}
                  </p>
                </div>

                {/* Primary Spouse / Partner Section */}
                <div className="rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-[var(--accent-terracotta)] inline-flex items-center gap-1.5">
                      <Users className="w-4 h-4" />
                      Spouse / Partner (Optional — you can invite later too)
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                    <div className="sm:col-span-4">
                      <label className="block text-sm text-[var(--text-secondary)] mb-1">
                        Short Name
                      </label>
                      <input
                        type="text"
                        value={spouseName}
                        onChange={(e) => setSpouseName(e.target.value)}
                        placeholder="e.g., Alex"
                        className="w-full min-h-[42px] rounded-xl bg-[var(--bg-input)] border border-[var(--border-input)] px-3 py-2 text-[15px] text-[var(--text-primary)]"
                      />
                    </div>
                    <div className="sm:col-span-5">
                      <label className="block text-sm text-[var(--text-secondary)] mb-1">
                        Google Email Address
                      </label>
                      <input
                        type="email"
                        value={spouseEmail}
                        onChange={(e) => setSpouseEmail(e.target.value)}
                        placeholder="spouse@gmail.com"
                        className="w-full min-h-[42px] rounded-xl bg-[var(--bg-input)] border border-[var(--border-input)] px-3 py-2 text-[15px] text-[var(--text-primary)]"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-sm text-[var(--text-secondary)] mb-1">
                        Role
                      </label>
                      <select
                        value={spouseRole}
                        onChange={(e) =>
                          setSpouseRole(e.target.value as HouseholdRole)
                        }
                        className="w-full min-h-[42px] rounded-xl bg-[var(--bg-input)] border border-[var(--border-input)] px-2.5 py-2 text-sm font-bold text-[var(--text-primary)]"
                      >
                        <option value="admin">Admin</option>
                        <option value="member">Member</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* Additional Household Members */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-[var(--text-secondary)]">
                      Additional Household Members
                    </span>
                    <button
                      type="button"
                      onClick={addExtraMemberRow}
                      className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] hover:border-[var(--accent-terracotta)] text-sm font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <UserPlus className="w-4 h-4 text-[var(--accent-sage)]" />
                      Add Another Member
                    </button>
                  </div>

                  {additionalMembers.length === 0 ? (
                    <p className="text-sm text-[var(--text-muted)]">
                      Need to include family members, roommates, or helpers?
                      Add them here or anytime in Settings.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {additionalMembers.map((row) => (
                        <div
                          key={row.id}
                          className="rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] p-3 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
                        >
                          <div className="sm:col-span-3">
                            <label className="block text-sm text-[var(--text-secondary)] mb-1">
                              Name
                            </label>
                            <input
                              type="text"
                              value={row.name}
                              onChange={(e) =>
                                updateExtraMember(row.id, {
                                  name: e.target.value,
                                })
                              }
                              placeholder="Name"
                              className="w-full min-h-[40px] rounded-xl bg-[var(--bg-input)] border border-[var(--border-input)] px-3 py-1.5 text-[15px] text-[var(--text-primary)]"
                            />
                          </div>
                          <div className="sm:col-span-5">
                            <label className="block text-sm text-[var(--text-secondary)] mb-1">
                              Google Email
                            </label>
                            <input
                              type="email"
                              value={row.email}
                              onChange={(e) =>
                                updateExtraMember(row.id, {
                                  email: e.target.value,
                                })
                              }
                              placeholder="member@gmail.com"
                              className="w-full min-h-[40px] rounded-xl bg-[var(--bg-input)] border border-[var(--border-input)] px-3 py-1.5 text-[15px] text-[var(--text-primary)]"
                            />
                          </div>
                          <div className="sm:col-span-3">
                            <label className="block text-sm text-[var(--text-secondary)] mb-1">
                              Role
                            </label>
                            <select
                              value={row.role}
                              onChange={(e) =>
                                updateExtraMember(row.id, {
                                  role: e.target.value as HouseholdRole,
                                })
                              }
                              className="w-full min-h-[40px] rounded-xl bg-[var(--bg-input)] border border-[var(--border-input)] px-2.5 py-1.5 text-sm font-bold text-[var(--text-primary)]"
                            >
                              <option value="member">Member</option>
                              <option value="admin">Admin</option>
                            </select>
                          </div>
                          <div className="sm:col-span-1 flex justify-end">
                            <button
                              type="button"
                              onClick={() => removeExtraMember(row.id)}
                              aria-label="Remove member row"
                              className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-[var(--text-muted)] hover:text-[#B93829] cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Role Explanation Footnote */}
                <p className="text-sm text-[var(--text-muted)] leading-snug">
                  Admins can manage the shared Calendar, Drive folder, household
                  members, and full JSON restores. Standard Members collaborate
                  on tasks, schedule, and attachments.
                </p>

                <div className="pt-3 border-t border-[var(--border-subtle)] flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-[var(--bg-container)] text-sm font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    Back
                  </button>
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={handleRequestFinish}
                    className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-[15px] font-bold inline-flex items-center gap-2 hover:opacity-95 transition-opacity cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <Check className="w-4 h-4" />
                    {isSubmitting
                      ? 'Creating Household...'
                      : pendingInviteCount > 0
                      ? 'Create Household & Share'
                      : 'Create Household'}
                  </button>
                </div>
              </div>
            )}

            {/* STEP 4: Setup Complete & Copyable Invite Link */}
            {step === 4 && completionResult && (
              <div className="space-y-4">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[var(--accent-sage)]/15 text-[var(--accent-sage)] flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-6 h-6" />
                  </div>
                  <div>
                    <h2 className="text-xl font-display font-semibold text-[var(--text-primary)]">
                      {completionResult.householdName} is ready
                    </h2>
                    <p className="text-sm text-[var(--text-secondary)] mt-1 leading-snug">
                      Share this invite link with invited household members, or
                      have them open the app and sign in with their invited
                      Google email to join automatically.
                    </p>
                  </div>
                </div>

                {/* Copyable Invite Link Box */}
                <div className="rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] p-3.5 space-y-2">
                  <div className="text-sm font-bold text-[var(--text-secondary)]">
                    Shareable Household Invite Link
                  </div>
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={completionResult.inviteUrl}
                      className="flex-1 min-h-[42px] rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] px-3 py-2 text-sm font-mono text-[var(--text-primary)] select-all"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCopyInviteLink()}
                      className="min-h-[42px] px-4 py-2 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-sm font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {copiedLink ? (
                        <>
                          <Check className="w-4 h-4" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-4 h-4" />
                          Copy Link
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Sharing Results per Invited Member */}
                {completionResult.shareOutcomes.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-sm font-bold text-[var(--text-secondary)]">
                      Google Calendar &amp; Drive Sharing Summary
                    </div>
                    <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-container)]/50">
                      {completionResult.shareOutcomes.map((outcome) => (
                        <div
                          key={outcome.email}
                          className="p-3 text-sm space-y-1"
                        >
                          <div className="font-bold text-[var(--text-primary)]">
                            {outcome.email}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[var(--text-secondary)]">
                            <span
                              className={
                                outcome.calendarShared
                                  ? 'text-[var(--accent-sage)] font-semibold'
                                  : 'text-[var(--accent-ochre)] font-semibold'
                              }
                            >
                              {householdCalendarMode === 'primary'
                                ? 'Uses own Primary Calendar'
                                : outcome.calendarShared
                                ? 'Calendar shared'
                                : 'Calendar manual share needed'}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={
                                outcome.driveShared
                                  ? 'text-[var(--accent-sage)] font-semibold'
                                  : 'text-[var(--accent-ochre)] font-semibold'
                              }
                            >
                              {outcome.driveShared
                                ? 'Drive folder shared'
                                : 'Drive manual share needed'}
                            </span>
                          </div>
                          {(!outcome.calendarShared || !outcome.driveShared) && (
                            <div className="flex flex-wrap items-center gap-3 pt-1">
                              {!outcome.calendarShared &&
                                outcome.calendarManualUrl && (
                                  <a
                                    href={outcome.calendarManualUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-sm font-bold text-[var(--accent-terracotta)] underline inline-flex items-center gap-1"
                                  >
                                    Share Calendar in Google
                                    <ExternalLink className="w-3.5 h-3.5" />
                                  </a>
                                )}
                              {!outcome.driveShared &&
                                outcome.driveManualUrl && (
                                  <a
                                    href={outcome.driveManualUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-sm font-bold text-[var(--accent-terracotta)] underline inline-flex items-center gap-1"
                                  >
                                    Share Folder in Drive
                                    <ExternalLink className="w-3.5 h-3.5" />
                                  </a>
                                )}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="pt-3 border-t border-[var(--border-subtle)] flex justify-end">
                  <button
                    type="button"
                    onClick={onEnterWorkspace}
                    className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-[15px] font-bold inline-flex items-center gap-2 hover:opacity-95 transition-opacity cursor-pointer whitespace-nowrap"
                  >
                    Enter Household Workspace
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      </main>

      {/* Confirmation Dialog: Create New Google Calendar */}
      <ConfirmDialog
        isOpen={showCreateCalendarConfirm}
        title={`Create Google Calendar "${newCalendarName.trim()}"?`}
        description="This will create a new secondary calendar in your Google Calendar account and connect it as your shared household calendar."
        confirmLabel="Create Calendar"
        onCancel={() => setShowCreateCalendarConfirm(false)}
        onConfirm={() => void handleConfirmCreateCalendar()}
      />

      {/* Confirmation Dialog: Create New Google Drive Folder */}
      <ConfirmDialog
        isOpen={showCreateFolderConfirm}
        title={`Create Google Drive Folder "${newFolderName.trim()}"?`}
        description="This will create a new folder in your Google Drive for shared household attachments and JSON backups."
        confirmLabel="Create Folder"
        onCancel={() => setShowCreateFolderConfirm(false)}
        onConfirm={() => void handleConfirmCreateFolder()}
      />

      {/* Confirmation Dialog: Invite & Auto-Share Workspace Resources */}
      <ConfirmDialog
        isOpen={showFinishConfirm}
        title={`Invite ${pendingInviteCount} ${
          pendingInviteCount === 1 ? 'person' : 'people'
        }${
          householdCalendarMode === 'primary' && !selectedFolderId.trim()
            ? ' & Create Household?'
            : ' & Share Google Resources?'
        }`}
        description={
          householdCalendarMode === 'primary'
            ? `Clay St will invite ${collectValidatedInvites()
                .invites.map((i) => i.email)
                .join(', ')} to "${householdName.trim()}"${
                selectedFolderId.trim()
                  ? ' and share your selected Google Drive folder with edit access'
                  : ''
              }. Each member will sync tasks to their own Primary Google Calendar.`
            : `Clay St will invite ${collectValidatedInvites()
                .invites.map((i) => i.email)
                .join(', ')} to "${householdName.trim()}" and automatically share your selected Google Calendar${
                selectedFolderId.trim() ? ' and Google Drive folder' : ''
              } with edit access.`
        }
        confirmLabel={
          householdCalendarMode === 'primary' && !selectedFolderId.trim()
            ? 'Confirm & Create'
            : 'Confirm & Share'
        }
        onCancel={() => setShowFinishConfirm(false)}
        onConfirm={() => void executeFinish()}
      />
    </div>
  );
};
