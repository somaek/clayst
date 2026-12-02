import React, { useState, useEffect, useRef } from 'react';
import {
  Sun,
  Moon,
  Monitor,
  LogOut,
  KeyRound,
  RefreshCw,
  FolderPlus,
  CalendarPlus,
  HardDriveDownload,
  HardDriveUpload,
  Download,
  Upload,
  Check,
  Copy,
  Users,
  UserPlus,
  UserMinus,
  Shield,
  Calendar,
  Folder,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  AlertCircle,
  X,
  Globe,
  Trash2,
  UtensilsCrossed,
} from 'lucide-react';
import { User } from 'firebase/auth';
import {
  AppearanceMode,
  BackupPayload,
  CalendarListEntry,
  DriveBackupFile,
  DriveFolderEntry,
  Household,
  HouseholdCalendarMode,
  HouseholdInvite,
  HouseholdMember,
  HouseholdRole,
  MealSlot,
  WorkspaceShareOutcome,
} from '../types';
import {
  ALL_MEAL_SLOTS,
  MEAL_SLOT_META,
  normalizeMealSlots,
} from '../utils/mealsAndGroceries';
import {
  createDriveFolder,
  createGoogleCalendar,
  fetchDriveBackupPayload,
  listDriveBackups,
  listDriveFolders,
  listUserCalendars,
  parseBackupJsonFile,
} from '../services/googleWorkspace';
import {
  buildHouseholdInviteUrl,
  EMAIL_REGEX,
  isSilentRefreshConfigured,
  VALIDATION_LIMITS,
} from '../firebase';
import { ConfirmDialog } from './ConfirmDialog';
import { PWAInstallCard } from './PWAInstallUI';
import { PWAInstallState } from '../hooks/usePWAInstall';

export interface HouseholdConfigUpdate {
  name: string;
  calendarMode: HouseholdCalendarMode;
  sharedCalendarId: string;
  sharedCalendarName: string;
  sharedDriveFolderId: string;
  sharedDriveFolderName: string;
  autoDailyBackup: boolean;
}

export interface RestoreResultSummary {
  added: number;
  updated: number;
  skipped: number;
  mealsRestored?: number;
  groceriesRestored?: number;
  settingsUpdated?: boolean;
  invitesCreated?: number;
}

interface SettingsTabProps {
  user: User;
  household: Household;
  members: HouseholdMember[];
  invites: HouseholdInvite[];
  currentMemberRole: HouseholdRole;
  tasksCount: number;
  mealPlansCount: number;
  groceryItemsCount: number;
  appearance: AppearanceMode;
  hasWorkspaceToken: boolean;
  accessToken: string | null;
  isBackingUp: boolean;
  onChangeAppearance: (mode: AppearanceMode) => void;
  onSaveHouseholdConfig: (updated: HouseholdConfigUpdate) => Promise<void>;
  onUpdateMealSlots: (slots: MealSlot[]) => Promise<void>;
  onInviteMember: (draft: {
    name: string;
    email: string;
    role: HouseholdRole;
  }) => Promise<WorkspaceShareOutcome>;
  onRetryShareInvite: (invite: HouseholdInvite) => Promise<WorkspaceShareOutcome>;
  onRevokeInvite: (invite: HouseholdInvite) => Promise<void>;
  onUpdateMemberRole: (
    member: HouseholdMember,
    nextRole: HouseholdRole
  ) => Promise<void>;
  onRemoveMember: (member: HouseholdMember) => Promise<void>;
  onLeaveHousehold: () => Promise<void>;
  onConnectWorkspace: () => Promise<string | null>;
  onReauthorizePermissions: () => Promise<string | null>;
  onRunBackupNow: () => Promise<void>;
  onDownloadLocalBackup: () => void;
  onRestoreBackupPayload: (
    payload: BackupPayload,
    mode: 'merge' | 'full'
  ) => Promise<RestoreResultSummary>;
  onSignOut: () => Promise<void>;
  onWorkspaceError: (err: unknown) => void;
  pwaInstall: PWAInstallState;
  onAppInstalled?: () => void;
}

export const SettingsTab: React.FC<SettingsTabProps> = ({
  user,
  household,
  members,
  invites,
  currentMemberRole,
  tasksCount,
  mealPlansCount,
  groceryItemsCount,
  appearance,
  hasWorkspaceToken,
  accessToken,
  isBackingUp,
  onChangeAppearance,
  onSaveHouseholdConfig,
  onUpdateMealSlots,
  onInviteMember,
  onRetryShareInvite,
  onRevokeInvite,
  onUpdateMemberRole,
  onRemoveMember,
  onLeaveHousehold,
  onConnectWorkspace,
  onReauthorizePermissions,
  onRunBackupNow,
  onDownloadLocalBackup,
  onRestoreBackupPayload,
  onSignOut,
  onWorkspaceError,
  pwaInstall,
  onAppInstalled,
}) => {
  const isAdmin = currentMemberRole === 'admin';
  const savedCalendarMode: HouseholdCalendarMode =
    household.calendarMode || 'shared';
  const isHouseholdPrimaryMode = savedCalendarMode === 'primary';
  const adminCount = members.filter((m) => m.role === 'admin').length;
  const inviteUrl = buildHouseholdInviteUrl(household.id, household.inviteCode);
  const currentOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://your-app.vercel.app';

  // Editable household configuration fields (Admin)
  const [householdName, setHouseholdName] = useState(household.name);
  const [calendarMode, setCalendarMode] =
    useState<HouseholdCalendarMode>(savedCalendarMode);
  const [sharedCalendarId, setSharedCalendarId] = useState(
    household.sharedCalendarId
  );
  const [sharedCalendarName, setSharedCalendarName] = useState(
    household.sharedCalendarName || household.sharedCalendarId
  );
  const [sharedDriveFolderId, setSharedDriveFolderId] = useState(
    household.sharedDriveFolderId
  );
  const [sharedDriveFolderName, setSharedDriveFolderName] = useState(
    household.sharedDriveFolderName || household.sharedDriveFolderId
  );
  const [autoDailyBackup, setAutoDailyBackup] = useState(
    Boolean(household.autoDailyBackup)
  );

  // Google Workspace live pickers
  const [calendars, setCalendars] = useState<CalendarListEntry[]>([]);
  const [folders, setFolders] = useState<DriveFolderEntry[]>([]);
  const [isLoadingPickers, setIsLoadingPickers] = useState(false);

  // Copy link states
  const [copiedInviteLink, setCopiedInviteLink] = useState(false);
  const [copiedOrigin, setCopiedOrigin] = useState(false);

  // Invite form state (Admin)
  const [inviteName, setInviteName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<HouseholdRole>('admin');
  const [inviteError, setInviteError] = useState('');
  const [isInviting, setIsInviting] = useState(false);
  const [showInviteConfirm, setShowInviteConfirm] = useState(false);
  const [lastShareOutcome, setLastShareOutcome] =
    useState<WorkspaceShareOutcome | null>(null);

  // Member & Invite management confirmations
  const [pendingRevokeInvite, setPendingRevokeInvite] =
    useState<HouseholdInvite | null>(null);
  const [pendingRetryShareInvite, setPendingRetryShareInvite] =
    useState<HouseholdInvite | null>(null);
  const [retryingShareId, setRetryingShareId] = useState<string | null>(null);
  const [pendingRemoveMember, setPendingRemoveMember] =
    useState<HouseholdMember | null>(null);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const [updatingRoleUid, setUpdatingRoleUid] = useState<string | null>(null);

  // Create Calendar Modal & Confirm
  const [showCreateCalendarModal, setShowCreateCalendarModal] = useState(false);
  const [newCalendarName, setNewCalendarName] = useState(
    `${household.name} Calendar`
  );
  const [newCalendarDesc, setNewCalendarDesc] = useState(
    'Shared household schedule synced with Clay St.'
  );
  const [showCreateCalendarConfirm, setShowCreateCalendarConfirm] =
    useState(false);
  const [isCreatingCalendar, setIsCreatingCalendar] = useState(false);

  // Create Drive Folder Modal & Confirm
  const [showCreateFolderModal, setShowCreateFolderModal] = useState(false);
  const [newFolderName, setNewFolderName] = useState(
    `${household.name} Shared Files`
  );
  const [showCreateFolderConfirm, setShowCreateFolderConfirm] = useState(false);
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);

  // Drive Restore Modal
  const [showRestoreModal, setShowRestoreModal] = useState(false);
  const [backupFiles, setBackupFiles] = useState<DriveBackupFile[]>([]);
  const [isLoadingBackups, setIsLoadingBackups] = useState(false);
  const [selectedBackupId, setSelectedBackupId] = useState<string | null>(null);
  const [previewPayload, setPreviewPayload] = useState<BackupPayload | null>(
    null
  );
  const [isRestoring, setIsRestoring] = useState(false);
  const [restoreSummary, setRestoreSummary] = useState<string | null>(null);

  // Local JSON Import Modal
  const localJsonInputRef = useRef<HTMLInputElement | null>(null);
  const [localPayload, setLocalPayload] = useState<BackupPayload | null>(null);
  const [localImportError, setLocalImportError] = useState('');
  const [localRestoreSummary, setLocalRestoreSummary] = useState<string | null>(
    null
  );
  const [pendingFullRestoreTarget, setPendingFullRestoreTarget] = useState<{
    source: 'drive' | 'local';
    payload: BackupPayload;
  } | null>(null);

  // Confirmation before overwriting Drive backup
  const [showBackupConfirm, setShowBackupConfirm] = useState(false);

  // Vercel guide collapsible
  const [showVercelGuide, setShowVercelGuide] = useState(false);

  // Save state
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState('');
  const [isSavingMealSlots, setIsSavingMealSlots] = useState(false);
  const [mealSlotsFeedback, setMealSlotsFeedback] = useState('');

  const activeMealSlots = normalizeMealSlots(household.mealSlots);

  const handleToggleMealSlot = async (slot: MealSlot) => {
    if (isSavingMealSlots) return;
    const isCurrentlyOn = activeMealSlots.includes(slot);
    if (isCurrentlyOn && activeMealSlots.length <= 1) {
      setMealSlotsFeedback('Keep at least one meal slot enabled.');
      window.setTimeout(() => setMealSlotsFeedback(''), 2500);
      return;
    }
    const nextSlots = isCurrentlyOn
      ? activeMealSlots.filter((s) => s !== slot)
      : normalizeMealSlots([...activeMealSlots, slot]);

    setIsSavingMealSlots(true);
    setMealSlotsFeedback('');
    try {
      await onUpdateMealSlots(nextSlots);
      setMealSlotsFeedback('Meal slots updated.');
      window.setTimeout(() => setMealSlotsFeedback(''), 2400);
    } finally {
      setIsSavingMealSlots(false);
    }
  };

  useEffect(() => {
    setHouseholdName(household.name);
    setCalendarMode(household.calendarMode || 'shared');
    setSharedCalendarId(household.sharedCalendarId);
    setSharedCalendarName(
      household.sharedCalendarName || household.sharedCalendarId
    );
    setSharedDriveFolderId(household.sharedDriveFolderId);
    setSharedDriveFolderName(
      household.sharedDriveFolderName || household.sharedDriveFolderId
    );
    setAutoDailyBackup(Boolean(household.autoDailyBackup));
  }, [household]);

  const loadWorkspacePickers = async (tokenOverride?: string | null) => {
    const token = tokenOverride || accessToken;
    if (!token) return;
    setIsLoadingPickers(true);
    try {
      const [calList, folderList] = await Promise.all([
        listUserCalendars(token),
        listDriveFolders(token),
      ]);
      setCalendars(calList);
      setFolders(folderList);
    } catch (err) {
      onWorkspaceError(err);
    } finally {
      setIsLoadingPickers(false);
    }
  };

  useEffect(() => {
    if (accessToken) {
      void loadWorkspacePickers(accessToken);
    }
  }, [accessToken]);

  const handleCopyText = async (
    value: string,
    setter: (v: boolean) => void
  ) => {
    try {
      await navigator.clipboard.writeText(value);
      setter(true);
      setTimeout(() => setter(false), 2400);
    } catch {
      // Clipboard fallback ignored if blocked by iframe policy
    }
  };

  const buildHouseholdConfigUpdate = (
    overrides?: Partial<HouseholdConfigUpdate>
  ): HouseholdConfigUpdate => ({
    name:
      householdName
        .trim()
        .slice(0, VALIDATION_LIMITS.MAX_HOUSEHOLD_NAME_LENGTH) ||
      'Clay St Home',
    calendarMode,
    sharedCalendarId: sharedCalendarId.trim() || 'primary',
    sharedCalendarName:
      sharedCalendarName.trim() ||
      sharedCalendarId.trim() ||
      'Primary Calendar',
    sharedDriveFolderId: sharedDriveFolderId.trim(),
    sharedDriveFolderName: sharedDriveFolderName.trim(),
    autoDailyBackup,
    ...overrides,
  });

  const handleSaveHouseholdConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setIsSavingSettings(true);
    setSaveFeedback('');
    try {
      await onSaveHouseholdConfig(buildHouseholdConfigUpdate());
      setSaveFeedback('Household settings saved.');
      setTimeout(() => setSaveFeedback(''), 3000);
    } finally {
      setIsSavingSettings(false);
    }
  };

  const handleConfirmCreateCalendar = async () => {
    setShowCreateCalendarConfirm(false);
    const token = accessToken || (await onConnectWorkspace());
    if (!token) return;
    setIsCreatingCalendar(true);
    try {
      const created = await createGoogleCalendar(
        token,
        newCalendarName,
        newCalendarDesc
      );
      setCalendars((prev) => [created, ...prev]);
      setSharedCalendarId(created.id);
      setSharedCalendarName(created.summary);
      setShowCreateCalendarModal(false);
    } catch (err) {
      onWorkspaceError(err);
    } finally {
      setIsCreatingCalendar(false);
    }
  };

  const handleConfirmCreateFolder = async () => {
    setShowCreateFolderConfirm(false);
    const token = accessToken || (await onConnectWorkspace());
    if (!token) return;
    setIsCreatingFolder(true);
    try {
      const created = await createDriveFolder(token, newFolderName);
      setFolders((prev) => [created, ...prev]);
      setSharedDriveFolderId(created.id);
      setSharedDriveFolderName(created.name);
      setShowCreateFolderModal(false);
    } catch (err) {
      onWorkspaceError(err);
    } finally {
      setIsCreatingFolder(false);
    }
  };

  const handleRequestInviteSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setInviteError('');
    setLastShareOutcome(null);

    const cleanEmail = inviteEmail.trim().toLowerCase();
    if (!cleanEmail || !EMAIL_REGEX.test(cleanEmail)) {
      setInviteError('Please enter a valid Google email address.');
      return;
    }
    if (members.some((m) => m.email.toLowerCase() === cleanEmail)) {
      setInviteError('This email is already an active household member.');
      return;
    }
    if (
      invites.some(
        (inv) =>
          inv.status === 'pending' &&
          inv.inviteeEmail.toLowerCase() === cleanEmail
      )
    ) {
      setInviteError('A pending invitation already exists for this email.');
      return;
    }

    setShowInviteConfirm(true);
  };

  const handleConfirmInvite = async () => {
    setShowInviteConfirm(false);
    const cleanEmail = inviteEmail.trim().toLowerCase();
    const cleanName = inviteName.trim() || cleanEmail.split('@')[0] || 'Member';
    setIsInviting(true);
    setInviteError('');
    try {
      const outcome = await onInviteMember({
        name: cleanName,
        email: cleanEmail,
        role: inviteRole,
      });
      setLastShareOutcome(outcome);
      setInviteName('');
      setInviteEmail('');
      setInviteRole('member');
    } catch (err) {
      setInviteError(
        err instanceof Error ? err.message : 'Failed to create invitation.'
      );
    } finally {
      setIsInviting(false);
    }
  };

  const handleConfirmRetryShare = async () => {
    const target = pendingRetryShareInvite;
    setPendingRetryShareInvite(null);
    if (!target) return;
    setRetryingShareId(target.id);
    try {
      const outcome = await onRetryShareInvite(target);
      setLastShareOutcome(outcome);
    } catch (err) {
      onWorkspaceError(err);
    } finally {
      setRetryingShareId(null);
    }
  };

  const handleToggleMemberRole = async (member: HouseholdMember) => {
    if (!isAdmin) return;
    const nextRole: HouseholdRole =
      member.role === 'admin' ? 'member' : 'admin';
    if (member.role === 'admin' && adminCount <= 1) return;

    setUpdatingRoleUid(member.uid);
    try {
      await onUpdateMemberRole(member, nextRole);
    } finally {
      setUpdatingRoleUid(null);
    }
  };

  const openRestoreModal = async () => {
    const token = accessToken || (await onConnectWorkspace());
    if (!token) return;
    setShowRestoreModal(true);
    setRestoreSummary(null);
    setPreviewPayload(null);
    setSelectedBackupId(null);
    setIsLoadingBackups(true);
    try {
      const list = await listDriveBackups(token, sharedDriveFolderId);
      setBackupFiles(list);
      if (list.length > 0) {
        await handleSelectBackupFile(list[0].id, token);
      }
    } catch (err) {
      onWorkspaceError(err);
    } finally {
      setIsLoadingBackups(false);
    }
  };

  const handleSelectBackupFile = async (
    fileId: string,
    tokenOverride?: string
  ) => {
    const token = tokenOverride || accessToken;
    if (!token) return;
    setSelectedBackupId(fileId);
    setPreviewPayload(null);
    try {
      const payload = await fetchDriveBackupPayload(token, fileId);
      setPreviewPayload(payload);
    } catch (err) {
      onWorkspaceError(err);
    }
  };

  const executeRestore = async (
    payload: BackupPayload,
    mode: 'merge' | 'full',
    source: 'drive' | 'local'
  ) => {
    setIsRestoring(true);
    try {
      const res = await onRestoreBackupPayload(payload, mode);
      const parts = [
        `${res.added} tasks added`,
        `${res.updated} updated`,
        `${res.skipped} unchanged`,
      ];
      if (res.mealsRestored && res.mealsRestored > 0) {
        parts.push(`${res.mealsRestored} meals restored`);
      }
      if (res.groceriesRestored && res.groceriesRestored > 0) {
        parts.push(`${res.groceriesRestored} grocery items restored`);
      }
      if (res.settingsUpdated) parts.push('household settings restored');
      if (res.invitesCreated && res.invitesCreated > 0) {
        parts.push(`${res.invitesCreated} member invites created`);
      }
      const msg = `${
        mode === 'full' ? 'Full restore' : 'Smart merge'
      } complete: ${parts.join(', ')}.`;
      if (source === 'drive') {
        setRestoreSummary(msg);
      } else {
        setLocalRestoreSummary(msg);
      }
    } catch (err) {
      onWorkspaceError(err);
    } finally {
      setIsRestoring(false);
    }
  };

  const handleLocalFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLocalImportError('');
    setLocalRestoreSummary(null);
    try {
      const parsed = await parseBackupJsonFile(file);
      setLocalPayload(parsed);
    } catch (err) {
      setLocalImportError(
        err instanceof Error ? err.message : 'Invalid JSON backup file.'
      );
    }
  };

  const pendingInvites = invites.filter((inv) => inv.status === 'pending');

  return (
    <div className="space-y-4 pb-20">
      {/* 1. Account & Appearance Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
        <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-4 flex flex-col justify-between gap-3">
          <div>
            <h2 className="text-lg font-display font-semibold text-[var(--text-primary)]">
              Signed-In Member
            </h2>
            <div className="mt-3 flex items-center gap-3">
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName || 'Member avatar'}
                  referrerPolicy="no-referrer"
                  className="w-11 h-11 rounded-xl object-cover border border-[var(--border-subtle)]"
                />
              ) : (
                <div className="w-11 h-11 rounded-xl bg-[var(--bg-container)] flex items-center justify-center font-display font-bold text-lg text-[var(--accent-terracotta)]">
                  {(user.displayName || user.email || 'C')[0].toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <div className="font-display font-semibold text-[16px] text-[var(--text-primary)] truncate">
                  {user.displayName || 'Clay St Member'}
                </div>
                <div className="text-sm text-[var(--text-secondary)] truncate">
                  {user.email} · {user.emailVerified ? 'Verified' : 'Unverified'}{' '}
                  ·{' '}
                  <span className="font-bold text-[var(--text-primary)]">
                    {isAdmin ? 'Admin' : 'Member'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="pt-2.5 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2">
            <span className="text-sm text-[var(--text-muted)] truncate tabular-nums">
              {household.name} · {members.length}{' '}
              {members.length === 1 ? 'member' : 'members'}
            </span>
            <button
              type="button"
              onClick={() => void onSignOut()}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[var(--bg-container)] text-sm font-bold text-[var(--text-primary)] hover:opacity-90 inline-flex items-center gap-1.5 transition-opacity cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogOut className="w-4 h-4" />
              Sign Out
            </button>
          </div>
        </div>

        {/* Appearance Selector (Light / System / Dark) */}
        <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-4 flex flex-col justify-between gap-3">
          <div>
            <h2 className="text-lg font-display font-semibold text-[var(--text-primary)]">
              Appearance &amp; Theme
            </h2>
            <p className="text-sm text-[var(--text-secondary)] mt-1 leading-snug">
              Warm Clay St paper palette in Light mode or cozy kiln charcoal in
              Dark mode. Saved automatically on this device.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)]">
            {(
              [
                { id: 'light', label: 'Light', icon: Sun },
                { id: 'system', label: 'System', icon: Monitor },
                { id: 'dark', label: 'Dark', icon: Moon },
              ] as { id: AppearanceMode; label: string; icon: any }[]
            ).map((item) => {
              const Icon = item.icon;
              const active = appearance === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onChangeAppearance(item.id)}
                  className={`min-h-[42px] px-3 py-2 rounded-lg text-sm font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[var(--bg-card)] text-[var(--accent-terracotta)] shadow-xs border border-[var(--border-subtle)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 1b. Install Clay St PWA Card */}
      <PWAInstallCard pwa={pwaInstall} onInstalled={onAppInstalled} />

      {/* 1c. Weekly Meal Planning Slots Card */}
      <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <UtensilsCrossed className="w-4 h-4 text-[var(--accent-terracotta)] shrink-0" />
              <h2 className="text-lg font-display font-semibold text-[var(--text-primary)]">
                Weekly Meal Planning Slots
              </h2>
            </div>
            <p className="text-sm text-[var(--text-secondary)] mt-0.5 leading-snug">
              Choose which daily meals appear on your household&apos;s Meals
              tab. Default is Lunch and Dinner.
            </p>
          </div>
          {mealSlotsFeedback && (
            <span className="text-sm font-bold text-[var(--accent-sage)]">
              {mealSlotsFeedback}
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {ALL_MEAL_SLOTS.map((slot) => {
            const enabled = activeMealSlots.includes(slot);
            const meta = MEAL_SLOT_META[slot];
            return (
              <button
                key={slot}
                type="button"
                disabled={isSavingMealSlots}
                onClick={() => void handleToggleMealSlot(slot)}
                aria-pressed={enabled}
                className={`min-h-[48px] px-3.5 py-2 rounded-xl border text-[15px] font-bold flex items-center justify-between gap-2 transition-colors cursor-pointer disabled:opacity-60 ${
                  enabled
                    ? 'bg-[var(--accent-ochre-bg)] border-[var(--accent-terracotta)] text-[var(--text-primary)]'
                    : 'bg-[var(--bg-container)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span>{meta.label}</span>
                <span
                  className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 ${
                    enabled
                      ? 'bg-[var(--accent-terracotta)] text-white dark:text-[#181412]'
                      : 'border border-[var(--border-subtle)] bg-[var(--bg-card)]'
                  }`}
                >
                  {enabled && <Check className="w-3.5 h-3.5" />}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. Google Workspace OAuth Scopes Connect / Retry Card */}
      <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[var(--accent-terracotta)] shrink-0" />
              <h2 className="text-lg font-display font-semibold text-[var(--text-primary)]">
                Google Workspace Permissions (Calendar &amp; Drive)
              </h2>
            </div>
            <p className="text-sm text-[var(--text-secondary)] mt-1 leading-snug">
              Session:{' '}
              <span
                className={`font-bold ${
                  hasWorkspaceToken
                    ? 'text-[var(--accent-sage)]'
                    : 'text-[var(--text-primary)]'
                }`}
              >
                {hasWorkspaceToken
                  ? 'Live in memory (Calendar & Drive ready)'
                  : 'Ready on demand (cached schedule loaded)'}
              </span>
              {' · '}
              <span>
                {isSilentRefreshConfigured
                  ? 'Fast 1-click refresh (GIS)'
                  : 'Quick 1-click resume'}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {hasWorkspaceToken ? (
              <button
                type="button"
                disabled={isLoadingPickers}
                onClick={() => void loadWorkspacePickers()}
                className="min-h-[42px] px-3.5 py-2 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] text-sm font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 hover:border-[var(--accent-terracotta)] transition-colors cursor-pointer whitespace-nowrap"
              >
                <RefreshCw
                  className={`w-4 h-4 ${
                    isLoadingPickers ? 'animate-spin' : ''
                  }`}
                />
                Refresh Lists
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void onConnectWorkspace()}
                className="min-h-[42px] px-3.5 py-2 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-sm font-bold inline-flex items-center gap-1.5 hover:opacity-95 transition-opacity cursor-pointer whitespace-nowrap"
              >
                <KeyRound className="w-4 h-4" />
                Resume Google Session
              </button>
            )}
            <button
              type="button"
              onClick={() => void onReauthorizePermissions()}
              className="min-h-[42px] px-3.5 py-2 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] hover:border-[var(--accent-terracotta)] text-sm font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <KeyRound className="w-4 h-4 text-[var(--accent-terracotta)]" />
              Grant / Update Permissions
            </button>
          </div>
        </div>
      </div>

      {/* 3. Household Members, Roles & Invites Card */}
      <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-4 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div>
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-[var(--accent-terracotta)] shrink-0" />
              <h2 className="text-lg font-display font-semibold text-[var(--text-primary)]">
                Household Members &amp; Invitations
              </h2>
            </div>
            <p className="text-sm text-[var(--text-secondary)] mt-0.5 leading-snug">
              Invited people auto-join when signing in with their Google email,
              or by opening your household invite link below.
            </p>
          </div>

          {/* Leave Household button for Members or non-sole Admins */}
          {(!isAdmin || adminCount > 1) && (
            <button
              type="button"
              onClick={() => setShowLeaveConfirm(true)}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] hover:border-[#B93829] text-sm font-bold text-[#B93829] dark:text-[#F3A78C] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap self-start sm:self-auto"
            >
              <LogOut className="w-4 h-4" />
              Leave Household
            </button>
          )}
        </div>

        {/* Shareable Household Invite Link */}
        <div className="rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] p-3.5 space-y-2">
          <div className="text-sm font-bold text-[var(--text-primary)]">
            Shareable Household Invite Link
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <input
              type="text"
              readOnly
              value={inviteUrl}
              onFocus={(e) => e.currentTarget.select()}
              className="flex-1 min-h-[42px] rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] px-3 py-2 text-sm font-mono text-[var(--text-primary)]"
            />
            <button
              type="button"
              onClick={() => void handleCopyText(inviteUrl, setCopiedInviteLink)}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-sm font-bold inline-flex items-center justify-center gap-1.5 hover:opacity-95 transition-opacity cursor-pointer whitespace-nowrap shrink-0"
            >
              {copiedInviteLink ? (
                <>
                  <Check className="w-4 h-4" />
                  Copied Link
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4" />
                  Copy Invite Link
                </>
              )}
            </button>
          </div>
          <p className="text-sm text-[var(--text-muted)] leading-snug">
            Dynamically uses this deployment&apos;s URL ({currentOrigin}). For
            security, invited emails must still be listed below before joining.
          </p>
        </div>

        {/* Active Members Hairline List */}
        <div className="space-y-1.5">
          <div className="text-sm font-bold text-[var(--text-secondary)] tabular-nums">
            Active Members ({members.length})
          </div>
          <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-container)]/50">
            {members.map((member) => {
              const isMe = member.uid === user.uid;
              const isSoleAdmin = member.role === 'admin' && adminCount <= 1;
              return (
                <div
                  key={member.uid}
                  className="p-3 sm:px-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {member.photoURL ? (
                      <img
                        src={member.photoURL}
                        alt={member.displayName}
                        referrerPolicy="no-referrer"
                        className="w-9 h-9 rounded-xl object-cover border border-[var(--border-subtle)] shrink-0"
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] flex items-center justify-center font-display font-bold text-sm text-[var(--accent-terracotta)] shrink-0">
                        {(member.displayName || member.email || 'M')[0].toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="text-[15px] font-bold text-[var(--text-primary)] truncate">
                        {member.displayName}
                        {isMe ? ' (You)' : ''}
                      </div>
                      <div className="text-sm text-[var(--text-secondary)] truncate">
                        {member.email} ·{' '}
                        <span
                          className={
                            member.role === 'admin'
                              ? 'font-bold text-[var(--accent-terracotta)]'
                              : 'font-semibold text-[var(--text-primary)]'
                          }
                        >
                          {member.role === 'admin' ? 'Admin' : 'Member'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {isAdmin && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={
                          isSoleAdmin || updatingRoleUid === member.uid
                        }
                        onClick={() => void handleToggleMemberRole(member)}
                        title={
                          isSoleAdmin
                            ? 'Promote another Admin before changing this role'
                            : `Change role to ${
                                member.role === 'admin' ? 'Member' : 'Admin'
                              }`
                        }
                        className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] hover:border-[var(--accent-terracotta)] text-sm font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
                      >
                        <Shield className="w-4 h-4 text-[var(--accent-terracotta)]" />
                        {updatingRoleUid === member.uid
                          ? 'Updating...'
                          : member.role === 'admin'
                          ? 'Make Member'
                          : 'Make Admin'}
                      </button>

                      {!isMe && (
                        <button
                          type="button"
                          onClick={() => setPendingRemoveMember(member)}
                          aria-label={`Remove ${member.displayName}`}
                          className="min-h-[38px] min-w-[38px] rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] hover:border-[#B93829] text-[var(--text-muted)] hover:text-[#B93829] flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <UserMinus className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Pending Invitations (Admin) */}
        {isAdmin && pendingInvites.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-sm font-bold text-[var(--text-secondary)] tabular-nums">
              Pending Invitations ({pendingInvites.length})
            </div>
            <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-container)]/50">
              {pendingInvites.map((inv) => {
                const needsShare =
                  (!isHouseholdPrimaryMode && !inv.calendarShared) ||
                  (Boolean(household.sharedDriveFolderId) && !inv.driveShared);
                return (
                  <div
                    key={inv.id}
                    className="p-3 sm:px-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0">
                      <div className="text-[15px] font-bold text-[var(--text-primary)] truncate">
                        {inv.inviteeName || inv.inviteeEmail}
                      </div>
                      <div className="text-sm text-[var(--text-secondary)] leading-snug">
                        {inv.inviteeEmail} ·{' '}
                        <span className="font-semibold text-[var(--text-primary)]">
                          {inv.role === 'admin' ? 'Admin' : 'Member'}
                        </span>{' '}
                        ·{' '}
                        <span
                          className={
                            isHouseholdPrimaryMode || inv.calendarShared
                              ? 'text-[var(--accent-sage)] font-semibold'
                              : 'text-[var(--accent-ochre)] font-semibold'
                          }
                        >
                          {isHouseholdPrimaryMode
                            ? 'Uses own Primary Calendar'
                            : inv.calendarShared
                            ? 'Calendar shared'
                            : 'Calendar needs share'}
                        </span>
                        {household.sharedDriveFolderId && (
                          <>
                            {' '}
                            ·{' '}
                            <span
                              className={
                                inv.driveShared
                                  ? 'text-[var(--accent-sage)] font-semibold'
                                  : 'text-[var(--accent-ochre)] font-semibold'
                              }
                            >
                              {inv.driveShared
                                ? 'Drive shared'
                                : 'Drive needs share'}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {needsShare && (
                        <button
                          type="button"
                          disabled={retryingShareId === inv.id}
                          onClick={() => setPendingRetryShareInvite(inv)}
                          className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] hover:border-[var(--accent-terracotta)] text-sm font-bold text-[var(--accent-terracotta)] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`w-4 h-4 ${
                              retryingShareId === inv.id ? 'animate-spin' : ''
                            }`}
                          />
                          {isHouseholdPrimaryMode
                            ? 'Share Drive'
                            : 'Share Cal/Drive'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setPendingRevokeInvite(inv)}
                        className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] hover:border-[#B93829] text-sm font-bold text-[var(--text-secondary)] hover:text-[#B93829] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <Trash2 className="w-4 h-4" />
                        Revoke
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Sharing Result Banner (partial/manual fallback links if needed) */}
        {lastShareOutcome && (
          <div className="rounded-xl bg-[var(--accent-ochre-bg)] border border-[var(--accent-ochre-border)] p-3.5 text-sm space-y-1">
            <div className="font-bold text-[var(--text-primary)]">
              Google Workspace Sharing Result for {lastShareOutcome.email}
            </div>
            <div className="text-[var(--text-secondary)]">
              Calendar:{' '}
              <span className="font-bold text-[var(--text-primary)]">
                {isHouseholdPrimaryMode
                  ? "Uses each member's Primary Calendar"
                  : lastShareOutcome.calendarShared
                  ? 'Shared automatically'
                  : lastShareOutcome.calendarNote || 'Manual share needed'}
              </span>
              {!lastShareOutcome.calendarShared &&
                lastShareOutcome.calendarManualUrl && (
                  <>
                    {' '}
                    <a
                      href={lastShareOutcome.calendarManualUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-bold text-[var(--accent-terracotta)] underline"
                    >
                      Open Calendar Settings
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </>
                )}
            </div>
            <div className="text-[var(--text-secondary)]">
              Drive Folder:{' '}
              <span className="font-bold text-[var(--text-primary)]">
                {lastShareOutcome.driveShared
                  ? 'Shared automatically'
                  : lastShareOutcome.driveNote || 'Manual share needed'}
              </span>
              {!lastShareOutcome.driveShared &&
                lastShareOutcome.driveManualUrl && (
                  <>
                    {' '}
                    <a
                      href={lastShareOutcome.driveManualUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-bold text-[var(--accent-terracotta)] underline"
                    >
                      Open Drive Folder
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </>
                )}
            </div>
          </div>
        )}

        {/* Admin-Only Invite New Member Form */}
        {isAdmin && (
          <form
            onSubmit={handleRequestInviteSubmit}
            className="rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] p-3.5 space-y-3"
          >
            <div className="flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-[var(--accent-terracotta)]" />
              <span className="text-sm font-bold text-[var(--text-primary)]">
                Invite Spouse or Additional Household Member
              </span>
            </div>

            {inviteError && (
              <div className="rounded-xl bg-[#B93829]/10 border border-[#B93829]/30 p-3 text-sm font-semibold text-[#B93829] dark:text-[#F3A78C] flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{inviteError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
              <div className="md:col-span-3">
                <label className="block text-sm text-[var(--text-secondary)] mb-1">
                  Display Name
                </label>
                <input
                  type="text"
                  value={inviteName}
                  onChange={(e) => setInviteName(e.target.value)}
                  placeholder="e.g., Alex"
                  className="w-full min-h-[42px] rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] px-3 py-2 text-[15px] text-[var(--text-primary)]"
                />
              </div>

              <div className="md:col-span-5">
                <label className="block text-sm text-[var(--text-secondary)] mb-1">
                  Google Email Address
                </label>
                <input
                  type="email"
                  required
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="member@gmail.com"
                  className="w-full min-h-[42px] rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] px-3 py-2 text-[15px] text-[var(--text-primary)]"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-sm text-[var(--text-secondary)] mb-1">
                  Role
                </label>
                <select
                  value={inviteRole}
                  onChange={(e) =>
                    setInviteRole(e.target.value as HouseholdRole)
                  }
                  className="w-full min-h-[42px] rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] px-3 py-2 text-[15px] text-[var(--text-primary)]"
                >
                  <option value="admin">Admin</option>
                  <option value="member">Member</option>
                </select>
              </div>

              <div className="md:col-span-2 flex items-end">
                <button
                  type="submit"
                  disabled={isInviting}
                  className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-sm font-bold inline-flex items-center justify-center gap-1.5 hover:opacity-95 transition-opacity cursor-pointer whitespace-nowrap disabled:opacity-50"
                >
                  <UserPlus className="w-4 h-4" />
                  {isInviting ? 'Inviting...' : 'Invite'}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>

      {/* 4. Calendar Mode & Drive Folder Configuration */}
      <form
        onSubmit={handleSaveHouseholdConfig}
        className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-4 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-display font-semibold text-[var(--text-primary)]">
              Calendar Mode &amp; Google Drive Folder
            </h2>
            <p className="text-sm text-[var(--text-secondary)] mt-0.5 leading-snug">
              {isAdmin
                ? 'Choose between a shared household Calendar or individual Primary Calendars, and manage your shared Drive folder.'
                : 'Managed by your household Admins. You can open the linked resources directly.'}
            </p>
          </div>
          {saveFeedback && (
            <span className="text-sm font-bold text-[var(--accent-sage)]">
              {saveFeedback}
            </span>
          )}
        </div>

        {isAdmin ? (
          <>
            {/* Household Name */}
            <div>
              <label className="block text-sm font-bold text-[var(--text-secondary)] mb-1">
                Household Name
              </label>
              <input
                type="text"
                maxLength={VALIDATION_LIMITS.MAX_HOUSEHOLD_NAME_LENGTH}
                value={householdName}
                onChange={(e) => setHouseholdName(e.target.value)}
                placeholder="e.g., Clay St Home"
                className="w-full max-w-md min-h-[42px] rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] px-3.5 py-2 text-[15px] font-semibold text-[var(--text-primary)]"
              />
            </div>

            {/* Calendar Mode Selector (Shared Calendar vs Primary Calendars) */}
            <div className="rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-[var(--accent-terracotta)]" />
                  <span className="text-sm font-bold text-[var(--text-primary)]">
                    Household Calendar Mode
                  </span>
                </div>

                <div className="inline-flex p-1 rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)]">
                  <button
                    type="button"
                    onClick={() => setCalendarMode('shared')}
                    className={`min-h-[36px] px-3 py-1 rounded-lg text-sm font-bold transition-colors cursor-pointer whitespace-nowrap ${
                      calendarMode === 'shared'
                        ? 'bg-[var(--accent-terracotta)] text-white dark:text-[#181412] shadow-xs'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Shared Calendar
                  </button>
                  <button
                    type="button"
                    onClick={() => setCalendarMode('primary')}
                    className={`min-h-[36px] px-3 py-1 rounded-lg text-sm font-bold transition-colors cursor-pointer whitespace-nowrap ${
                      calendarMode === 'primary'
                        ? 'bg-[var(--accent-terracotta)] text-white dark:text-[#181412] shadow-xs'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Primary Calendars
                  </button>
                </div>
              </div>

              <p className="text-sm text-[var(--text-secondary)] leading-snug">
                {calendarMode === 'primary'
                  ? "Dated shared tasks (plus each member's private tasks) sync directly to each member's own Primary Google Calendar when they use Clay St. In Schedule, you see all Clay St tasks and your own personal primary calendar events—partners never see each other's personal primary calendar."
                  : 'All dated shared tasks sync to one shared Google Calendar visible to everyone in your household (private tasks still sync to your personal Primary Calendar).'}
              </p>

              {calendarMode !== savedCalendarMode && (
                <div className="rounded-xl bg-[var(--accent-ochre-bg)] border border-[var(--accent-ochre-border)] p-3 text-sm text-[var(--text-primary)] leading-snug">
                  <span className="font-bold text-[var(--accent-ochre)]">
                    Non-destructive switch:
                  </span>{' '}
                  Previously synced Google Calendar events will be kept as-is.
                  New task changes and syncs will follow{' '}
                  <span className="font-bold">
                    {calendarMode === 'primary'
                      ? 'Primary Calendars'
                      : 'Shared Calendar'}
                  </span>{' '}
                  mode once saved.
                </div>
              )}

              {calendarMode === 'shared' && (
                <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-bold text-[var(--text-secondary)]">
                      Shared Google Calendar
                    </span>

                    <button
                      type="button"
                      onClick={() => {
                        setNewCalendarName(
                          `${householdName.trim() || 'Clay St'} Calendar`
                        );
                        setShowCreateCalendarModal(true);
                      }}
                      className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] hover:border-[var(--accent-terracotta)] text-sm font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <CalendarPlus className="w-4 h-4 text-[var(--accent-terracotta)]" />
                      Create Calendar
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-sm text-[var(--text-secondary)] mb-1">
                        Choose from your Google Calendars
                      </label>
                      <select
                        value={
                          calendars.some((c) => c.id === sharedCalendarId)
                            ? sharedCalendarId
                            : ''
                        }
                        onChange={(e) => {
                          const found = calendars.find(
                            (c) => c.id === e.target.value
                          );
                          if (found) {
                            setSharedCalendarId(found.id);
                            setSharedCalendarName(found.summary);
                          }
                        }}
                        className="w-full min-h-[42px] rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] px-3 py-2 text-[15px] text-[var(--text-primary)]"
                      >
                        <option value="">
                          {calendars.length > 0
                            ? '— Select a calendar —'
                            : 'Connect Workspace to browse calendars'}
                        </option>
                        {calendars.map((cal) => (
                          <option key={cal.id} value={cal.id}>
                            {cal.summary} {cal.primary ? '(Primary)' : ''}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-sm text-[var(--text-secondary)] mb-1">
                        Manual Shared Calendar ID
                      </label>
                      <input
                        type="text"
                        value={sharedCalendarId}
                        onChange={(e) => {
                          setSharedCalendarId(e.target.value);
                          setSharedCalendarName(e.target.value);
                        }}
                        placeholder="primary or ...@group.calendar.google.com"
                        className="w-full min-h-[42px] rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] px-3 py-2 text-[15px] text-[var(--text-primary)]"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Shared Drive Folder Picker + Manual ID + Create Folder Button */}
            <div className="rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Folder className="w-4 h-4 text-[var(--accent-sage)]" />
                  <span className="text-sm font-bold text-[var(--text-primary)]">
                    Shared Google Drive Folder (Attachments &amp; Backups)
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setNewFolderName(`${householdName.trim() || 'Clay St'} Shared Files`);
                    setShowCreateFolderModal(true);
                  }}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] hover:border-[var(--accent-terracotta)] text-sm font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <FolderPlus className="w-4 h-4 text-[var(--accent-terracotta)]" />
                  Create Folder
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-sm text-[var(--text-secondary)] mb-1">
                    Choose from your Drive Folders
                  </label>
                  <select
                    value={
                      folders.some((f) => f.id === sharedDriveFolderId)
                        ? sharedDriveFolderId
                        : ''
                    }
                    onChange={(e) => {
                      const found = folders.find((f) => f.id === e.target.value);
                      if (found) {
                        setSharedDriveFolderId(found.id);
                        setSharedDriveFolderName(found.name);
                      } else {
                        setSharedDriveFolderId('');
                        setSharedDriveFolderName('');
                      }
                    }}
                    className="w-full min-h-[42px] rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] px-3 py-2 text-[15px] text-[var(--text-primary)]"
                  >
                    <option value="">
                      {folders.length > 0
                        ? '— Select a Drive folder —'
                        : 'Connect Workspace to browse Drive folders'}
                    </option>
                    {folders.map((folder) => (
                      <option key={folder.id} value={folder.id}>
                        {folder.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-sm text-[var(--text-secondary)] mb-1">
                    Manual Shared Drive Folder ID
                  </label>
                  <input
                    type="text"
                    value={sharedDriveFolderId}
                    onChange={(e) => {
                      setSharedDriveFolderId(e.target.value);
                      setSharedDriveFolderName(e.target.value);
                    }}
                    placeholder="Paste Drive Folder ID (or leave blank for root)"
                    className="w-full min-h-[42px] rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] px-3 py-2 text-[15px] text-[var(--text-primary)]"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isSavingSettings}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-[15px] font-bold inline-flex items-center gap-2 hover:opacity-95 transition-opacity cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                <Check className="w-4 h-4" />
                {isSavingSettings ? 'Saving...' : 'Save Household Settings'}
              </button>
            </div>
          </>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] p-3.5 space-y-1">
              <div className="flex items-center gap-2 text-sm font-bold text-[var(--text-primary)]">
                <Calendar className="w-4 h-4 text-[var(--accent-terracotta)]" />
                {isHouseholdPrimaryMode
                  ? 'Calendar Mode'
                  : 'Shared Calendar'}
              </div>
              <div className="text-[15px] font-semibold text-[var(--text-primary)] truncate">
                {isHouseholdPrimaryMode
                  ? 'Each Member’s Primary Calendar'
                  : household.sharedCalendarName || household.sharedCalendarId}
              </div>
              <a
                href="https://calendar.google.com"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-sm font-bold text-[var(--accent-terracotta)] hover:underline"
              >
                Open Google Calendar
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>

            <div className="rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] p-3.5 space-y-1">
              <div className="flex items-center gap-2 text-sm font-bold text-[var(--text-primary)]">
                <Folder className="w-4 h-4 text-[var(--accent-sage)]" />
                Shared Drive Folder
              </div>
              <div className="text-[15px] font-semibold text-[var(--text-primary)] truncate">
                {household.sharedDriveFolderName ||
                  household.sharedDriveFolderId ||
                  'Drive Root'}
              </div>
              <a
                href={
                  household.sharedDriveFolderId
                    ? `https://drive.google.com/drive/folders/${encodeURIComponent(
                        household.sharedDriveFolderId
                      )}`
                    : 'https://drive.google.com/drive/my-drive'
                }
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-sm font-bold text-[var(--accent-sage)] hover:underline"
              >
                Open Google Drive
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
        )}
      </form>

      {/* 5. Portable JSON Backups, Restore & Vercel Deployment Card */}
      <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-4 space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div>
            <h2 className="text-lg font-display font-semibold text-[var(--text-primary)]">
              Portable JSON Backups, Restore &amp; Vercel Portability
            </h2>
            <p className="text-sm text-[var(--text-secondary)] mt-0.5 leading-snug tabular-nums">
              {tasksCount} shared {tasksCount === 1 ? 'task' : 'tasks'} ·{' '}
              {mealPlansCount} planned{' '}
              {mealPlansCount === 1 ? 'meal' : 'meals'} · {groceryItemsCount}{' '}
              grocery {groceryItemsCount === 1 ? 'item' : 'items'} · Full
              snapshot includes household config, member roster, shared tasks,
              meal plans, and grocery list (private tasks are excluded).
              {household.lastBackupAt && (
                <>
                  {' '}
                  · Last Drive backup:{' '}
                  <span className="font-bold text-[var(--text-primary)]">
                    {household.lastBackupAt.toLocaleString()}
                  </span>
                </>
              )}
            </p>
          </div>

          {isAdmin && (
            <label className="inline-flex items-center gap-2 text-sm font-bold text-[var(--text-primary)] cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={autoDailyBackup}
                onChange={(e) => {
                  const nextVal = e.target.checked;
                  setAutoDailyBackup(nextVal);
                  void onSaveHouseholdConfig(
                    buildHouseholdConfigUpdate({
                      name: householdName.trim() || household.name,
                      autoDailyBackup: nextVal,
                    })
                  );
                }}
                className="w-4 h-4 accent-[var(--accent-sage)] rounded cursor-pointer"
              />
              <span>Auto Daily Drive Backup</span>
            </label>
          )}
        </div>

        <input
          ref={localJsonInputRef}
          type="file"
          accept="application/json,.json"
          onChange={handleLocalFileChange}
          className="hidden"
        />

        {localImportError && (
          <div className="rounded-xl bg-[#B93829]/10 border border-[#B93829]/30 p-3 text-sm font-semibold text-[#B93829] dark:text-[#F3A78C] flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{localImportError}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={isBackingUp}
            onClick={() => setShowBackupConfirm(true)}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-sm font-bold inline-flex items-center gap-2 hover:opacity-95 transition-opacity cursor-pointer whitespace-nowrap disabled:opacity-50"
          >
            <HardDriveUpload className="w-4 h-4" />
            {isBackingUp ? 'Backing Up to Drive...' : 'Back Up to Drive'}
          </button>

          <button
            type="button"
            onClick={() => void openRestoreModal()}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] hover:border-[var(--accent-terracotta)] text-sm font-bold text-[var(--text-primary)] inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
          >
            <HardDriveDownload className="w-4 h-4 text-[var(--accent-sage)]" />
            Restore from Drive
          </button>

          <button
            type="button"
            onClick={onDownloadLocalBackup}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] hover:border-[var(--accent-terracotta)] text-sm font-bold text-[var(--text-primary)] inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4 text-[var(--accent-terracotta)]" />
            Download .json Backup
          </button>

          <button
            type="button"
            onClick={() => localJsonInputRef.current?.click()}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] hover:border-[var(--accent-terracotta)] text-sm font-bold text-[var(--text-primary)] inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Upload className="w-4 h-4 text-[var(--accent-ochre)]" />
            Import .json File
          </button>
        </div>

        {/* Collapsible Vercel Deployment & Sharing Checklist */}
        <div className="pt-2.5 border-t border-[var(--border-subtle)]">
          <button
            type="button"
            onClick={() => setShowVercelGuide((prev) => !prev)}
            className="w-full min-h-[40px] flex items-center justify-between text-sm font-bold text-[var(--text-primary)] hover:text-[var(--accent-terracotta)] transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Globe className="w-4 h-4 text-[var(--accent-terracotta)]" />
              Deploy &amp; Share on Vercel Checklist
            </span>
            {showVercelGuide ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </button>

          {showVercelGuide && (
            <div className="mt-2.5 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] p-3.5 space-y-2.5 text-sm text-[var(--text-secondary)]">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-[var(--text-primary)]">
                    Current App Origin:
                  </span>{' '}
                  <code className="font-mono text-[var(--text-primary)]">
                    {currentOrigin}
                  </code>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void handleCopyText(currentOrigin, setCopiedOrigin)
                  }
                  className="min-h-[36px] px-3 py-1 rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] text-sm font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap self-start sm:self-auto"
                >
                  {copiedOrigin ? (
                    <>
                      <Check className="w-4 h-4 text-[var(--accent-sage)]" />
                      Copied Origin
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" />
                      Copy Origin
                    </>
                  )}
                </button>
              </div>
              <ol className="list-decimal list-inside space-y-1.5 leading-snug">
                <li>
                  In{' '}
                  <span className="font-bold text-[var(--text-primary)]">
                    Firebase Console → Authentication → Settings → Authorized
                    Domains
                  </span>
                  , add your Vercel domain (e.g.{' '}
                  <code className="font-mono">your-app.vercel.app</code>).
                </li>
                <li>
                  In{' '}
                  <span className="font-bold text-[var(--text-primary)]">
                    Google Cloud Console → Credentials → OAuth 2.0 Client
                  </span>
                  , add your Vercel origin under Authorized JavaScript Origins
                  so Google Calendar &amp; Drive sign-in popups succeed.
                </li>
                <li>
                  For fast 1-click Google Calendar &amp; Drive token refresh
                  without repeated consent screens, set{' '}
                  <code className="font-mono">VITE_GOOGLE_OAUTH_CLIENT_ID</code>{' '}
                  in Vercel to your Google Cloud OAuth 2.0 Web Client ID (status:{' '}
                  <span className="font-bold text-[var(--text-primary)]">
                    {isSilentRefreshConfigured ? 'Configured' : 'Not set'}
                  </span>
                  ).
                </li>
                <li>
                  Optional: Set{' '}
                  <code className="font-mono">VITE_FIREBASE_*</code> environment
                  variables in Vercel if connecting a separate Firebase project,
                  then import your downloaded{' '}
                  <code className="font-mono">.json</code> backup to migrate
                  tasks &amp; members.
                </li>
              </ol>
            </div>
          )}
        </div>
      </div>

      {/* Create Google Calendar Modal */}
      {showCreateCalendarModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-w-md w-full rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-5 shadow-xl space-y-3.5">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-display font-semibold text-[var(--text-primary)]">
                Create Shared Google Calendar
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateCalendarModal(false)}
                className="min-h-[36px] min-w-[36px] rounded-xl flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-sm text-[var(--text-secondary)] leading-snug">
              Creates a dedicated secondary calendar in your Google account and
              selects it for this household. Click Save Household Settings
              afterward to apply.
            </p>
            <div>
              <label className="block text-sm font-bold text-[var(--text-secondary)] mb-1">
                Calendar Name
              </label>
              <input
                type="text"
                required
                value={newCalendarName}
                onChange={(e) => setNewCalendarName(e.target.value)}
                className="w-full min-h-[42px] rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] px-3.5 py-2 text-[15px] text-[var(--text-primary)]"
              />
            </div>
            <div>
              <label className="block text-sm font-bold text-[var(--text-secondary)] mb-1">
                Description
              </label>
              <input
                type="text"
                value={newCalendarDesc}
                onChange={(e) => setNewCalendarDesc(e.target.value)}
                className="w-full min-h-[42px] rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] px-3.5 py-2 text-[15px] text-[var(--text-primary)]"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-1.5">
              <button
                type="button"
                onClick={() => setShowCreateCalendarModal(false)}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[var(--bg-container)] text-sm font-bold text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isCreatingCalendar || !newCalendarName.trim()}
                onClick={() => setShowCreateCalendarConfirm(true)}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-sm font-bold cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                {isCreatingCalendar
                  ? 'Creating...'
                  : 'Create & Select Calendar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create Drive Folder Modal */}
      {showCreateFolderModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-w-md w-full rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-5 shadow-xl space-y-3.5">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-display font-semibold text-[var(--text-primary)]">
                Create Shared Drive Folder
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateFolderModal(false)}
                className="min-h-[36px] min-w-[36px] rounded-xl flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-sm text-[var(--text-secondary)] leading-snug">
              Creates a new folder in your Google Drive and selects its ID for
              household attachments and JSON backups.
            </p>
            <div>
              <label className="block text-sm font-bold text-[var(--text-secondary)] mb-1">
                Folder Name
              </label>
              <input
                type="text"
                required
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                className="w-full min-h-[42px] rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] px-3.5 py-2 text-[15px] text-[var(--text-primary)]"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-1.5">
              <button
                type="button"
                onClick={() => setShowCreateFolderModal(false)}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[var(--bg-container)] text-sm font-bold text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isCreatingFolder || !newFolderName.trim()}
                onClick={() => setShowCreateFolderConfirm(true)}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-sm font-bold cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                {isCreatingFolder ? 'Creating...' : 'Create & Select Folder'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Restore from Google Drive Backup Modal */}
      {showRestoreModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-w-lg w-full rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-5 shadow-xl space-y-3.5">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-display font-semibold text-[var(--text-primary)]">
                Restore from Google Drive Backup
              </h3>
              <button
                type="button"
                onClick={() => setShowRestoreModal(false)}
                className="min-h-[36px] min-w-[36px] rounded-xl flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-sm text-[var(--text-secondary)] leading-snug">
              Smart Merge adds missing tasks and updates existing tasks only
              when the backup is newer. Admins can also restore household
              settings and member invitations from v2 snapshots.
            </p>

            {isLoadingBackups ? (
              <div className="py-6 text-center text-sm text-[var(--text-secondary)]">
                Searching shared Drive folder for backup snapshots...
              </div>
            ) : backupFiles.length === 0 ? (
              <div className="rounded-xl bg-[var(--bg-container)] p-4 text-center text-sm text-[var(--text-secondary)]">
                No <code className="font-mono">tasks_backup_*.json</code> files
                found in the selected Drive folder yet.
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="max-h-48 overflow-y-auto space-y-2 pr-1">
                  {backupFiles.map((file) => {
                    const active = selectedBackupId === file.id;
                    return (
                      <button
                        key={file.id}
                        type="button"
                        onClick={() => void handleSelectBackupFile(file.id)}
                        className={`w-full text-left rounded-xl border p-3 transition-colors cursor-pointer flex items-center justify-between gap-3 ${
                          active
                            ? 'bg-[var(--accent-ochre-bg)] border-[var(--accent-terracotta)]'
                            : 'bg-[var(--bg-container)] border-[var(--border-subtle)] hover:border-[var(--accent-terracotta)]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-[var(--text-primary)] truncate">
                            {file.name}
                          </div>
                          <div className="text-sm text-[var(--text-secondary)] tabular-nums">
                            Modified{' '}
                            {new Date(file.modifiedTime).toLocaleString()}
                          </div>
                        </div>
                        <span className="text-sm font-bold text-[var(--accent-terracotta)] shrink-0">
                          {active ? 'Selected' : 'Select'}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {previewPayload && (
                  <div className="rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] p-3 text-sm space-y-1">
                    <div className="font-bold text-[var(--text-primary)]">
                      Snapshot Preview
                      {previewPayload.household?.name
                        ? ` · ${previewPayload.household.name}`
                        : ''}
                    </div>
                    <div className="text-[var(--text-secondary)] tabular-nums">
                      Tasks: {previewPayload.tasks.length}
                      {previewPayload.mealPlans
                        ? ` · Meals: ${previewPayload.mealPlans.length}`
                        : ''}
                      {previewPayload.groceryItems
                        ? ` · Groceries: ${previewPayload.groceryItems.length}`
                        : ''}
                      {previewPayload.household?.members
                        ? ` · Members: ${previewPayload.household.members.length}`
                        : ''}{' '}
                      · Exported{' '}
                      {new Date(previewPayload.exportedAt).toLocaleString()}
                    </div>
                  </div>
                )}

                {restoreSummary && (
                  <div className="rounded-xl bg-[var(--accent-sage)]/15 border border-[var(--accent-sage)] p-3 text-sm font-bold text-[var(--accent-sage)]">
                    {restoreSummary}
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1.5">
              <button
                type="button"
                onClick={() => setShowRestoreModal(false)}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[var(--bg-container)] text-sm font-bold text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
              >
                Close
              </button>
              {previewPayload && (
                <>
                  <button
                    type="button"
                    disabled={isRestoring}
                    onClick={() =>
                      void executeRestore(previewPayload, 'merge', 'drive')
                    }
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-sm font-bold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    {isRestoring
                      ? 'Restoring...'
                      : `Smart Merge ${previewPayload.tasks.length} Tasks`}
                  </button>
                  {isAdmin && previewPayload.household && (
                    <button
                      type="button"
                      disabled={isRestoring}
                      onClick={() =>
                        setPendingFullRestoreTarget({
                          source: 'drive',
                          payload: previewPayload,
                        })
                      }
                      className="min-h-[42px] px-4 py-2 rounded-xl bg-[var(--bg-container)] border border-[var(--accent-terracotta)] text-sm font-bold text-[var(--accent-terracotta)] cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      Full Household Restore
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Local JSON File Import Preview Modal */}
      {localPayload && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-w-lg w-full rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-5 shadow-xl space-y-3.5">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-display font-semibold text-[var(--text-primary)]">
                Import Local JSON Backup
              </h3>
              <button
                type="button"
                onClick={() => {
                  setLocalPayload(null);
                  setLocalRestoreSummary(null);
                }}
                className="min-h-[36px] min-w-[36px] rounded-xl flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] p-3.5 text-sm space-y-1">
              <div className="font-bold text-[var(--text-primary)]">
                {localPayload.household?.name || 'Clay St Backup'} (v
                {localPayload.version})
              </div>
              <div className="text-[var(--text-secondary)] tabular-nums">
                {localPayload.tasks.length} tasks
                {localPayload.mealPlans
                  ? ` · ${localPayload.mealPlans.length} meals`
                  : ''}
                {localPayload.groceryItems
                  ? ` · ${localPayload.groceryItems.length} groceries`
                  : ''}{' '}
                · Exported {new Date(localPayload.exportedAt).toLocaleString()}{' '}
                by {localPayload.exportedBy}
              </div>
              {localPayload.household && (
                <div className="text-[var(--text-secondary)]">
                  Calendar:{' '}
                  {localPayload.household.calendarMode === 'primary'
                    ? 'Primary Calendars Mode'
                    : localPayload.household.sharedCalendarName ||
                      localPayload.household.sharedCalendarId}{' '}
                  · Members: {localPayload.household.members.length}
                </div>
              )}
            </div>

            {localRestoreSummary && (
              <div className="rounded-xl bg-[var(--accent-sage)]/15 border border-[var(--accent-sage)] p-3 text-sm font-bold text-[var(--accent-sage)]">
                {localRestoreSummary}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1.5">
              <button
                type="button"
                onClick={() => {
                  setLocalPayload(null);
                  setLocalRestoreSummary(null);
                }}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[var(--bg-container)] text-sm font-bold text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
              >
                Close
              </button>
              <button
                type="button"
                disabled={isRestoring}
                onClick={() =>
                  void executeRestore(localPayload, 'merge', 'local')
                }
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-sm font-bold cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                {isRestoring
                  ? 'Merging...'
                  : `Smart Merge ${localPayload.tasks.length} Tasks`}
              </button>
              {isAdmin && localPayload.household && (
                <button
                  type="button"
                  disabled={isRestoring}
                  onClick={() =>
                    setPendingFullRestoreTarget({
                      source: 'local',
                      payload: localPayload,
                    })
                  }
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-[var(--bg-container)] border border-[var(--accent-terracotta)] text-sm font-bold text-[var(--accent-terracotta)] cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  Full Household Restore
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Dialogs for All Mutating Google Workspace & Household Operations */}
      <ConfirmDialog
        isOpen={showCreateCalendarConfirm}
        title="Create New Google Calendar?"
        description={`This will create a new secondary Google Calendar named "${newCalendarName.trim()}" in your Google account.`}
        confirmLabel="Create Calendar"
        onCancel={() => setShowCreateCalendarConfirm(false)}
        onConfirm={() => void handleConfirmCreateCalendar()}
      />

      <ConfirmDialog
        isOpen={showCreateFolderConfirm}
        title="Create New Google Drive Folder?"
        description={`This will create a new folder named "${newFolderName.trim()}" in your Google Drive.`}
        confirmLabel="Create Folder"
        onCancel={() => setShowCreateFolderConfirm(false)}
        onConfirm={() => void handleConfirmCreateFolder()}
      />

      <ConfirmDialog
        isOpen={showInviteConfirm}
        title={`Invite ${inviteName.trim() || inviteEmail.trim()}${
          isHouseholdPrimaryMode && !household.sharedDriveFolderId
            ? '?'
            : ' & Share Google Resources?'
        }`}
        description={
          isHouseholdPrimaryMode
            ? `Clay St will invite ${inviteEmail
                .trim()
                .toLowerCase()} as ${
                inviteRole === 'admin' ? 'an Admin' : 'a Member'
              }${
                household.sharedDriveFolderId
                  ? ` and share your Google Drive folder (${
                      household.sharedDriveFolderName ||
                      household.sharedDriveFolderId
                    })`
                  : ''
              }. They will sync household tasks to their own Primary Google Calendar.`
            : `Clay St will invite ${inviteEmail
                .trim()
                .toLowerCase()} as ${
                inviteRole === 'admin' ? 'an Admin' : 'a Member'
              } and share your Google Calendar (${
                household.sharedCalendarName || household.sharedCalendarId
              })${
                household.sharedDriveFolderId
                  ? ` and Google Drive folder (${
                      household.sharedDriveFolderName ||
                      household.sharedDriveFolderId
                    })`
                  : ''
              } with them.`
        }
        confirmLabel={
          isHouseholdPrimaryMode && !household.sharedDriveFolderId
            ? 'Send Invite'
            : 'Invite & Share'
        }
        onCancel={() => setShowInviteConfirm(false)}
        onConfirm={() => void handleConfirmInvite()}
      />

      <ConfirmDialog
        isOpen={Boolean(pendingRetryShareInvite)}
        title={
          isHouseholdPrimaryMode
            ? 'Share Google Drive Folder?'
            : 'Share Google Calendar & Drive Folder?'
        }
        description={
          pendingRetryShareInvite
            ? isHouseholdPrimaryMode
              ? `Grant ${pendingRetryShareInvite.inviteeEmail} Google Drive folder access for ${household.name}?`
              : `Grant ${pendingRetryShareInvite.inviteeEmail} Google Calendar and Drive folder access for ${household.name}?`
            : ''
        }
        confirmLabel="Share Now"
        onCancel={() => setPendingRetryShareInvite(null)}
        onConfirm={() => void handleConfirmRetryShare()}
      />

      <ConfirmDialog
        isOpen={Boolean(pendingRevokeInvite)}
        title="Revoke Pending Invitation?"
        description={
          pendingRevokeInvite
            ? `Revoke the pending household invitation for ${pendingRevokeInvite.inviteeEmail}? They will no longer be able to join using this invite.`
            : ''
        }
        confirmLabel="Revoke Invite"
        isDestructive
        onCancel={() => setPendingRevokeInvite(null)}
        onConfirm={() => {
          const target = pendingRevokeInvite;
          setPendingRevokeInvite(null);
          if (target) void onRevokeInvite(target);
        }}
      />

      <ConfirmDialog
        isOpen={Boolean(pendingRemoveMember)}
        title="Remove Household Member?"
        description={
          pendingRemoveMember
            ? `Remove ${pendingRemoveMember.displayName} (${pendingRemoveMember.email}) from ${household.name}? They will immediately lose access to this household's tasks in Clay St.`
            : ''
        }
        confirmLabel="Remove Member"
        isDestructive
        onCancel={() => setPendingRemoveMember(null)}
        onConfirm={() => {
          const target = pendingRemoveMember;
          setPendingRemoveMember(null);
          if (target) void onRemoveMember(target);
        }}
      />

      <ConfirmDialog
        isOpen={showLeaveConfirm}
        title={`Leave ${household.name}?`}
        description="You will be removed from this household and taken back to household setup or pending invitations. Your tasks will remain with the household."
        confirmLabel="Leave Household"
        isDestructive
        onCancel={() => setShowLeaveConfirm(false)}
        onConfirm={() => {
          setShowLeaveConfirm(false);
          void onLeaveHousehold();
        }}
      />

      <ConfirmDialog
        isOpen={Boolean(pendingFullRestoreTarget)}
        title="Run Full Household Restore?"
        description="This will update your household name, shared Calendar ID, shared Drive folder ID, invite any missing members listed in the backup, and smart-merge all tasks."
        confirmLabel="Restore Household & Tasks"
        onCancel={() => setPendingFullRestoreTarget(null)}
        onConfirm={() => {
          const target = pendingFullRestoreTarget;
          setPendingFullRestoreTarget(null);
          if (target) {
            void executeRestore(target.payload, 'full', target.source);
          }
        }}
      />

      <ConfirmDialog
        isOpen={showBackupConfirm}
        title="Back Up Household to Google Drive?"
        description="This will write or update tasks_backup_latest.json and this week's snapshot file in your configured shared Google Drive folder."
        confirmLabel="Back Up Now"
        onCancel={() => setShowBackupConfirm(false)}
        onConfirm={() => {
          setShowBackupConfirm(false);
          void onRunBackupNow();
        }}
      />
    </div>
  );
};
