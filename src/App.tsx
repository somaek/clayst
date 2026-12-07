/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  where,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  serverTimestamp,
  Timestamp,
} from 'firebase/firestore';
import {
  CheckSquare,
  Calendar,
  Settings as SettingsIcon,
  LogOut,
  ShieldAlert,
  RefreshCw,
  CheckCircle2,
  UtensilsCrossed,
  ShoppingCart,
} from 'lucide-react';
import {
  buildHouseholdInviteUrl,
  db,
  generateInviteCode,
  generateSafeId,
  getAccessToken,
  googleSignIn,
  handleFirestoreError,
  initAuth,
  isGisReady,
  isSilentRefreshConfigured,
  logout,
  OperationType,
  preloadGisScript,
  requestGisTokenSync,
  sanitizeCalendarCacheDocId,
  sanitizeTaskId,
  VALIDATION_LIMITS,
} from './firebase';
import {
  AppearanceMode,
  BackupPayload,
  CalendarEventItem,
  GroceryAisle,
  GroceryItem,
  Household,
  HouseholdCalendarMode,
  HouseholdInvite,
  HouseholdMember,
  HouseholdRole,
  HouseholdSettings,
  HouseholdTask,
  MealPlanEntry,
  MealSlot,
  PendingPrimarySyncSummary,
  PrimaryCalendarLink,
  TaskAttachment,
  WorkspaceErrorInfo,
  WorkspaceShareOutcome,
} from './types';
import {
  MEAL_SLOT_META,
  buildMealDocId,
  inferGroceryAisle,
  isGroceryAisle,
  isMealSlot,
  isSafeHttpUrl,
  normalizeGroceryKey,
  normalizeMealSlots,
  parseIngredientsToGroceryLines,
  parseLocalDateKey,
} from './utils/mealsAndGroceries';
import {
  buildBackupPayload,
  createCalendarEvent,
  deleteCalendarEvent,
  downloadBackupJsonFile,
  downloadDriveFile,
  getAssigneeDisplayLabel,
  getCalendarEventById,
  parseCalendarDescription,
  runDriveBackup,
  shareHouseholdResourcesWithMember,
  syncCalendarEvents,
  updateCalendarEvent,
  uploadFileMultipartToDrive,
  WorkspaceApiError,
} from './services/googleWorkspace';
import { ErrorBoundary } from './components/ErrorBoundary';
import { WorkspaceErrorBanner } from './components/WorkspaceErrorBanner';
import { ConfirmDialog } from './components/ConfirmDialog';
import { TasksTab } from './components/TasksTab';
import { ScheduleTab } from './components/ScheduleTab';
import { MealPlanTab } from './components/MealPlanTab';
import {
  MealDetailDrawer,
  MealDraftInput,
} from './components/MealDetailDrawer';
import { GroceryListTab } from './components/GroceryListTab';
import {
  HouseholdConfigUpdate,
  RestoreResultSummary,
  SettingsTab,
} from './components/SettingsTab';
import { TaskDetailDrawer } from './components/TaskDetailDrawer';
import {
  CompleteOnboardingPayload,
  OnboardingCompletionResult,
  OnboardingWizard,
} from './components/OnboardingWizard';
import { InviteJoinCard } from './components/InviteJoinCard';
import { usePWAInstall } from './hooks/usePWAInstall';
import { PWAInstallBanner } from './components/PWAInstallUI';
import { OfflineIndicator } from './components/OfflineIndicator';

type NavTab = 'tasks' | 'schedule' | 'meals' | 'groceries' | 'settings';

interface ToastState {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

interface CachedCalendarDoc {
  docId: string;
  calendarId: string;
  event: CalendarEventItem;
  syncedAt: Date | null;
}

const APPEARANCE_STORAGE_KEY = 'clay_st_appearance';
const BOOTSTRAPPED_LEGACY_OWNER_EMAIL = 'ryansyates@gmail.com';
const LEGACY_HOUSEHOLD_ID = 'shared_home';

function toDateOrNull(val: any): Date | null {
  if (!val) return null;
  if (val instanceof Timestamp) return val.toDate();
  if (val instanceof Date) return val;
  if (typeof val === 'string' || typeof val === 'number') {
    const parsed = new Date(val);
    return isNaN(parsed.getTime()) ? null : parsed;
  }
  if (typeof val.toDate === 'function') return val.toDate();
  return null;
}

function getInitialUrlInviteParams(): {
  token: string | null;
  householdId: string | null;
} {
  if (typeof window === 'undefined') {
    return { token: null, householdId: null };
  }
  const params = new URLSearchParams(window.location.search);
  const token = params.get('invite');
  const householdId = params.get('household');
  return {
    token: token ? token.trim() : null,
    householdId: householdId ? householdId.trim() : null,
  };
}

function clearUrlInviteParams() {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (url.searchParams.has('invite') || url.searchParams.has('household')) {
    url.searchParams.delete('invite');
    url.searchParams.delete('household');
    window.history.replaceState({}, '', url.pathname + url.search + url.hash);
  }
}

function mapHouseholdDoc(id: string, data: any): Household {
  return {
    id: data.id || id,
    name: data.name || 'Clay St Home',
    createdByUid: data.createdByUid || '',
    calendarMode: data.calendarMode === 'primary' ? 'primary' : 'shared',
    mealSlots: normalizeMealSlots(data.mealSlots),
    sharedCalendarId: data.sharedCalendarId || 'primary',
    sharedCalendarName:
      data.sharedCalendarName || data.sharedCalendarId || 'Primary Calendar',
    sharedDriveFolderId: data.sharedDriveFolderId || '',
    sharedDriveFolderName:
      data.sharedDriveFolderName || data.sharedDriveFolderId || '',
    inviteCode: data.inviteCode || '',
    autoDailyBackup: Boolean(data.autoDailyBackup),
    lastBackupAt: toDateOrNull(data.lastBackupAt),
    lastCalendarSyncAt: toDateOrNull(data.lastCalendarSyncAt),
    createdAt: toDateOrNull(data.createdAt) || new Date(),
    updatedAt: toDateOrNull(data.updatedAt) || new Date(),
  };
}

function mapInviteDoc(id: string, data: any): HouseholdInvite {
  return {
    id: data.id || id,
    householdId: data.householdId || '',
    householdName: data.householdName || 'Clay St Home',
    inviteeEmail: (data.inviteeEmail || '').toLowerCase(),
    inviteeName: data.inviteeName || '',
    role: data.role === 'admin' ? 'admin' : 'member',
    inviteToken: data.inviteToken || '',
    invitedByUid: data.invitedByUid || '',
    invitedByEmail: data.invitedByEmail || '',
    invitedByName: data.invitedByName || 'Household Admin',
    adminUids: Array.isArray(data.adminUids) ? data.adminUids : [],
    calendarShared: Boolean(data.calendarShared),
    driveShared: Boolean(data.driveShared),
    status:
      data.status === 'accepted' || data.status === 'revoked'
        ? data.status
        : 'pending',
    acceptedByUid: data.acceptedByUid || null,
    createdAt: toDateOrNull(data.createdAt) || new Date(),
    updatedAt: toDateOrNull(data.updatedAt) || new Date(),
  };
}

function mapCalendarCacheDocs(
  docs: Array<{ id: string; data: () => any }>
): CachedCalendarDoc[] {
  const loaded: CachedCalendarDoc[] = [];
  for (const d of docs) {
    const raw = d.data();
    const start = toDateOrNull(raw.start);
    if (!start) continue;
    loaded.push({
      docId: d.id,
      calendarId: raw.calendarId || 'primary',
      syncedAt: toDateOrNull(raw.syncedAt),
      event: {
        id: raw.googleEventId || raw.id || d.id,
        summary: raw.summary || '(Untitled Event)',
        description: raw.description || '',
        start,
        end: toDateOrNull(raw.end),
        isAllDay: Boolean(raw.isAllDay),
        htmlLink: raw.htmlLink || undefined,
        updated: toDateOrNull(raw.updated) || start,
      },
    });
  }
  return loaded;
}

function computeEventEndDate(startDate: Date, isAllDay: boolean): Date {
  return isAllDay
    ? new Date(
        startDate.getFullYear(),
        startDate.getMonth(),
        startDate.getDate() + 1,
        17,
        0,
        0
      )
    : new Date(startDate.getTime() + 60 * 60 * 1000);
}

function buildCalendarCacheDocPayload(params: {
  docId: string;
  googleEventId: string;
  calendarId: string;
  summary: string;
  description: string;
  start: Date;
  end: Date | null;
  isAllDay: boolean;
  htmlLink?: string | null;
  updated: Date;
  ownerUid?: string;
}): Record<string, any> {
  const payload: Record<string, any> = {
    id: params.docId,
    googleEventId: params.googleEventId.slice(0, 256),
    calendarId: params.calendarId.slice(0, 256),
    summary: (params.summary || '(Untitled Event)').slice(
      0,
      VALIDATION_LIMITS.MAX_CALENDAR_SUMMARY_LENGTH
    ),
    description: (params.description || '').slice(
      0,
      VALIDATION_LIMITS.MAX_DESCRIPTION_LENGTH
    ),
    start: Timestamp.fromDate(params.start),
    end: params.end ? Timestamp.fromDate(params.end) : null,
    isAllDay: Boolean(params.isAllDay),
    htmlLink: params.htmlLink
      ? params.htmlLink.slice(0, VALIDATION_LIMITS.MAX_HTML_LINK_LENGTH)
      : null,
    updated: Timestamp.fromDate(params.updated),
    syncedAt: serverTimestamp(),
  };
  if (params.ownerUid) {
    payload.ownerUid = params.ownerUid;
  }
  return payload;
}

async function commitCalendarCacheSyncBatch(params: {
  events: CalendarEventItem[];
  deletedEventIds: string[];
  existingDocs: CachedCalendarDoc[];
  isFullWindowSync: boolean;
  calendarId: string;
  ownerUid?: string;
  getDocRef: (docId: string) => ReturnType<typeof doc>;
  errorPath: string;
}): Promise<void> {
  const seenDocIds = new Set<string>();
  const batchOps: Array<
    | { type: 'set'; docId: string; data: Record<string, any> }
    | { type: 'delete'; docId: string }
  > = [];

  for (const ev of params.events) {
    if (!ev.id) continue;
    const docId = sanitizeCalendarCacheDocId(ev.id);
    seenDocIds.add(docId);
    batchOps.push({
      type: 'set',
      docId,
      data: buildCalendarCacheDocPayload({
        docId,
        googleEventId: ev.id,
        calendarId: params.calendarId,
        summary: ev.summary,
        description: ev.description,
        start: ev.start,
        end: ev.end,
        isAllDay: ev.isAllDay,
        htmlLink: ev.htmlLink,
        updated: ev.updated,
        ownerUid: params.ownerUid,
      }),
    });
  }

  for (const delId of params.deletedEventIds) {
    if (!delId) continue;
    const docId = sanitizeCalendarCacheDocId(delId);
    if (!seenDocIds.has(docId)) {
      batchOps.push({ type: 'delete', docId });
    }
  }

  if (params.isFullWindowSync) {
    for (const existingDoc of params.existingDocs) {
      if (!seenDocIds.has(existingDoc.docId)) {
        batchOps.push({ type: 'delete', docId: existingDoc.docId });
      }
    }
  }

  const CHUNK_SIZE = 400;
  for (let i = 0; i < batchOps.length; i += CHUNK_SIZE) {
    const chunk = batchOps.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const op of chunk) {
      const ref = params.getDocRef(op.docId);
      if (op.type === 'set') {
        batch.set(ref, op.data);
      } else {
        batch.delete(ref);
      }
    }
    try {
      await batch.commit();
    } catch (cacheErr) {
      handleFirestoreError(cacheErr, OperationType.WRITE, params.errorPath);
    }
  }
}

function buildUserProfilePayload(
  user: User,
  emailLower: string,
  displayName: string,
  activeHouseholdId: string | null
) {
  return {
    uid: user.uid,
    email: emailLower,
    displayName,
    photoURL: user.photoURL || null,
    activeHouseholdId,
    updatedAt: serverTimestamp(),
  };
}

function sanitizeBackupTaskRecord(
  item: BackupPayload['tasks'][number],
  options: {
    cleanId: string;
    fallbackCreatedBy: string;
    existingTask?: HouseholdTask;
    incomingCreatedAt: Date;
    incomingUpdatedAt: Date;
  }
) {
  const incomingDueDate = item.dueDate ? new Date(item.dueDate) : null;
  return {
    id: options.cleanId,
    title: (item.title || 'Restored Task').slice(
      0,
      VALIDATION_LIMITS.MAX_TITLE_LENGTH
    ),
    description: (item.description || '').slice(
      0,
      VALIDATION_LIMITS.MAX_DESCRIPTION_LENGTH
    ),
    nextStep: (item.nextStep || '').slice(
      0,
      VALIDATION_LIMITS.MAX_NEXT_STEP_LENGTH
    ),
    assignee: item.assignee || 'EITHER',
    dueDate: incomingDueDate ? Timestamp.fromDate(incomingDueDate) : null,
    isAllDay: Boolean(item.isAllDay),
    subtasks: Array.isArray(item.subtasks)
      ? item.subtasks.slice(0, VALIDATION_LIMITS.MAX_SUBTASKS)
      : [],
    attachments: Array.isArray(item.attachments)
      ? item.attachments.slice(0, VALIDATION_LIMITS.MAX_ATTACHMENTS)
      : [],
    calendarEventId: item.calendarEventId || null,
    isCompleted: Boolean(item.isCompleted),
    createdBy:
      options.existingTask?.createdBy ||
      item.createdBy ||
      options.fallbackCreatedBy,
    createdAt: options.existingTask
      ? Timestamp.fromDate(options.existingTask.createdAt)
      : Timestamp.fromDate(options.incomingCreatedAt),
    updatedAt: Timestamp.fromDate(options.incomingUpdatedAt),
  };
}

function buildFallbackShareOutcome(params: {
  email: string;
  calendarMode: HouseholdCalendarMode;
  sharedDriveFolderId: string;
  reason: 'error' | 'no_token';
  sharedCalendarNoTokenNote?: string;
  driveNoTokenNote?: string;
}): WorkspaceShareOutcome {
  const isPrimary = params.calendarMode === 'primary';
  const driveManualUrl = params.sharedDriveFolderId
    ? `https://drive.google.com/drive/folders/${encodeURIComponent(
        params.sharedDriveFolderId
      )}`
    : 'https://drive.google.com/drive/my-drive';
  const calendarManualUrl = 'https://calendar.google.com/calendar/u/0/r/settings';

  if (params.reason === 'error') {
    return {
      email: params.email,
      calendarShared: isPrimary,
      calendarNote: isPrimary
        ? 'Primary Calendars mode — each member syncs to their own Primary Calendar.'
        : 'Reconnect Google Workspace to retry sharing.',
      calendarManualUrl,
      driveShared: false,
      driveNote: 'Reconnect Google Workspace to retry sharing.',
      driveManualUrl,
    };
  }

  return {
    email: params.email,
    calendarShared: isPrimary,
    calendarNote: isPrimary
      ? 'Primary Calendars mode — no shared calendar needed.'
      : params.sharedCalendarNoTokenNote ||
        'Google Workspace token not connected yet.',
    calendarManualUrl,
    driveShared: !params.sharedDriveFolderId,
    driveNote: params.sharedDriveFolderId
      ? params.driveNoTokenNote || 'Google Workspace token not connected yet.'
      : 'No shared Drive folder configured.',
    driveManualUrl,
  };
}

const WorkspaceSplashScreen: React.FC<{ message: string }> = ({ message }) => (
  <div className="min-h-screen flex items-center justify-center bg-[var(--bg-canvas)] p-6">
    <div className="text-center space-y-3">
      <img
        src="/assets/aistudio/image_04dd6c6e.png"
        alt="Clay St logo"
        referrerPolicy="no-referrer"
        className="w-20 h-20 rounded-3xl mx-auto object-cover shadow-xs"
      />
      <div className="font-display font-semibold text-base text-[var(--text-secondary)]">
        {message}
      </div>
    </div>
  </div>
);

function ClayStWorkspace() {
  // Appearance state (defaults to 'light')
  const [appearance, setAppearance] = useState<AppearanceMode>(() => {
    const saved = localStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (saved === 'light' || saved === 'system' || saved === 'dark') {
      return saved;
    }
    return 'light';
  });

  // Apply .dark class to <html>
  useEffect(() => {
    localStorage.setItem(APPEARANCE_STORAGE_KEY, appearance);
    const root = document.documentElement;
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');

    const applyTheme = () => {
      const shouldBeDark =
        appearance === 'dark' ||
        (appearance === 'system' && mediaQuery.matches);
      if (shouldBeDark) {
        root.classList.add('dark');
      } else {
        root.classList.remove('dark');
      }

      const themeColorMeta = document.querySelector<HTMLMetaElement>(
        'meta[name="theme-color"]'
      );
      if (themeColorMeta) {
        themeColorMeta.content = shouldBeDark ? '#181412' : '#FCF8F2';
      }
    };

    applyTheme();
    mediaQuery.addEventListener('change', applyTheme);
    return () => mediaQuery.removeEventListener('change', applyTheme);
  }, [appearance]);

  // PWA installability & mobile banner state
  const pwaInstall = usePWAInstall();

  // Deep-link invite params preserved across Google sign-in popup
  const [urlInviteParams] = useState(getInitialUrlInviteParams);

  // Auth & Workspace OAuth token state
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [loginError, setLoginError] = useState('');

  // Multi-user household resolution state
  const [sessionResolved, setSessionResolved] = useState(false);
  const [activeHouseholdId, setActiveHouseholdId] = useState<string | null>(
    null
  );
  const [pendingUserInvites, setPendingUserInvites] = useState<
    HouseholdInvite[]
  >([]);
  const [bypassInviteChoice, setBypassInviteChoice] = useState(false);
  const [holdOnboardingSummary, setHoldOnboardingSummary] = useState(false);

  // Live household workspace state
  const [household, setHousehold] = useState<Household | null>(null);
  const [householdLoaded, setHouseholdLoaded] = useState(false);
  const [members, setMembers] = useState<HouseholdMember[]>([]);
  const [membersLoaded, setMembersLoaded] = useState(false);
  const [householdInvites, setHouseholdInvites] = useState<HouseholdInvite[]>(
    []
  );
  const [tasks, setTasks] = useState<HouseholdTask[]>([]);
  const [tasksLoaded, setTasksLoaded] = useState(false);
  const [privateTasks, setPrivateTasks] = useState<HouseholdTask[]>([]);
  const [mealPlans, setMealPlans] = useState<MealPlanEntry[]>([]);
  const [groceryItems, setGroceryItems] = useState<GroceryItem[]>([]);

  // Navigation tab
  const [activeTab, setActiveTab] = useState<NavTab>('tasks');

  // Task Detail Drawer state
  const [selectedTask, setSelectedTask] = useState<HouseholdTask | null>(null);
  const [isNewTaskDrawer, setIsNewTaskDrawer] = useState(false);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);

  // Meal Detail Drawer state
  const [editingMealTarget, setEditingMealTarget] = useState<{
    dateKey: string;
    slot: MealSlot;
    existingMeal: MealPlanEntry | null;
  } | null>(null);

  // Google Calendar & Drive state (persisted in Firestore calendarCache / user-private primaryCalendarCache)
  const [cachedCalendarDocs, setCachedCalendarDocs] = useState<
    CachedCalendarDoc[]
  >([]);
  const [primaryCachedCalendarDocs, setPrimaryCachedCalendarDocs] = useState<
    CachedCalendarDoc[]
  >([]);
  const [primaryCalendarLinks, setPrimaryCalendarLinks] = useState<
    PrimaryCalendarLink[]
  >([]);
  const [isSyncingCalendar, setIsSyncingCalendar] = useState(false);
  const [isSyncingPrimaryPending, setIsSyncingPrimaryPending] = useState(false);
  const [showPendingPrimarySyncConfirm, setShowPendingPrimarySyncConfirm] =
    useState(false);
  const [lastCalendarSyncAt, setLastCalendarSyncAt] = useState<Date | null>(
    null
  );
  const [isBackingUp, setIsBackingUp] = useState(false);
  const [workspaceError, setWorkspaceError] =
    useState<WorkspaceErrorInfo | null>(null);
  const [lastRetryAction, setLastRetryAction] = useState<
    (() => Promise<void>) | null
  >(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [pendingCalendarClaimTask, setPendingCalendarClaimTask] =
    useState<HouseholdTask | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Derived current member & compatibility settings bridge
  const currentMember = useMemo(
    () => members.find((m) => m.uid === user?.uid) || null,
    [members, user?.uid]
  );
  const currentMemberRole: HouseholdRole = currentMember?.role || 'member';

  const activeCalendarMode: HouseholdCalendarMode =
    household?.calendarMode === 'primary' ? 'primary' : 'shared';

  const householdSettings: HouseholdSettings = useMemo(() => {
    const memberNames: Record<string, string> = {};
    members.forEach((m) => {
      memberNames[m.email] = m.displayName;
      memberNames[m.email.toLowerCase()] = m.displayName;
    });
    const sortedByJoin = [...members].sort(
      (a, b) => a.joinedAt.getTime() - b.joinedAt.getTime()
    );
    return {
      householdId: household?.id || activeHouseholdId || '',
      householdName: household?.name || 'Clay St Home',
      calendarMode: household?.calendarMode === 'primary' ? 'primary' : 'shared',
      sharedCalendarId: household?.sharedCalendarId || 'primary',
      sharedCalendarName:
        household?.sharedCalendarName ||
        household?.sharedCalendarId ||
        'Primary Calendar',
      sharedDriveFolderId: household?.sharedDriveFolderId || '',
      sharedDriveFolderName:
        household?.sharedDriveFolderName || household?.sharedDriveFolderId || '',
      inviteCode: household?.inviteCode || '',
      memberNames,
      user1Email:
        sortedByJoin[0]?.email ||
        user?.email?.toLowerCase() ||
        BOOTSTRAPPED_LEGACY_OWNER_EMAIL,
      user2Email: sortedByJoin[1]?.email || 'user2@gmail.com',
      autoDailyBackup: Boolean(household?.autoDailyBackup),
      lastBackupAt: household?.lastBackupAt || null,
      lastCalendarSyncAt: household?.lastCalendarSyncAt || null,
      updatedAt: household?.updatedAt || new Date(),
    };
  }, [household, activeHouseholdId, members, user?.email]);

  const activeCalendarId = household?.sharedCalendarId || 'primary';

  const calendarEvents = useMemo(() => {
    if (activeCalendarMode === 'primary') {
      return primaryCachedCalendarDocs.map((docItem) => docItem.event);
    }
    return cachedCalendarDocs
      .filter((docItem) => docItem.calendarId === activeCalendarId)
      .map((docItem) => docItem.event);
  }, [
    activeCalendarMode,
    primaryCachedCalendarDocs,
    cachedCalendarDocs,
    activeCalendarId,
  ]);

  const primaryLinksForHousehold = useMemo(
    () =>
      activeHouseholdId
        ? primaryCalendarLinks.filter((l) => l.householdId === activeHouseholdId)
        : [],
    [primaryCalendarLinks, activeHouseholdId]
  );

  const primaryLinksByTaskId = useMemo(() => {
    const map = new Map<string, PrimaryCalendarLink>();
    for (const link of primaryLinksForHousehold) {
      map.set(link.taskId, link);
    }
    return map;
  }, [primaryLinksForHousehold]);

  const primaryLinkTaskIds = useMemo(
    () => new Set<string>(primaryLinksByTaskId.keys()),
    [primaryLinksByTaskId]
  );

  const scheduleLinkedEventIds = useMemo(() => {
    const ids = new Set<string>();
    if (activeCalendarMode === 'primary') {
      for (const priv of privateTasks) {
        if (priv.calendarEventId) ids.add(priv.calendarEventId);
      }
      for (const link of primaryLinksForHousehold) {
        if (link.googleEventId) ids.add(link.googleEventId);
      }
    } else {
      for (const t of tasks) {
        if (t.calendarEventId) ids.add(t.calendarEventId);
      }
    }
    return ids;
  }, [activeCalendarMode, privateTasks, primaryLinksForHousehold, tasks]);

  const pendingPrimarySync: PendingPrimarySyncSummary = useMemo(() => {
    if (
      activeCalendarMode !== 'primary' ||
      !tasksLoaded ||
      !activeHouseholdId
    ) {
      return { toCreate: [], toUpdate: [], toDelete: [], totalCount: 0 };
    }

    const toCreate: HouseholdTask[] = [];
    const toUpdate: Array<{ task: HouseholdTask; link: PrimaryCalendarLink }> =
      [];
    const toDelete: PrimaryCalendarLink[] = [];
    const tasksById = new Map<string, HouseholdTask>();

    for (const t of tasks) {
      tasksById.set(t.id, t);
      if (t.isCompleted || !t.dueDate) continue;
      const link = primaryLinksByTaskId.get(t.id);
      if (!link) {
        toCreate.push(t);
      } else if (
        t.updatedAt.getTime() >
        link.lastSyncedTaskUpdatedAt.getTime() + 5000
      ) {
        toUpdate.push({ task: t, link });
      }
    }

    for (const link of primaryLinksForHousehold) {
      const matchingTask = tasksById.get(link.taskId);
      if (!matchingTask || !matchingTask.dueDate) {
        toDelete.push(link);
      }
    }

    return {
      toCreate,
      toUpdate,
      toDelete,
      totalCount: toCreate.length + toUpdate.length + toDelete.length,
    };
  }, [
    activeCalendarMode,
    tasksLoaded,
    activeHouseholdId,
    tasks,
    primaryLinksByTaskId,
    primaryLinksForHousehold,
  ]);

  const effectiveLastCalendarSyncAt = useMemo(() => {
    if (lastCalendarSyncAt) return lastCalendarSyncAt;
    if (activeCalendarMode === 'primary') {
      let newest: Date | null = null;
      for (const item of primaryCachedCalendarDocs) {
        if (item.syncedAt) {
          if (!newest || item.syncedAt.getTime() > newest.getTime()) {
            newest = item.syncedAt;
          }
        }
      }
      return newest;
    }
    if (household?.lastCalendarSyncAt) return household.lastCalendarSyncAt;
    let newest: Date | null = null;
    for (const item of cachedCalendarDocs) {
      if (item.calendarId === activeCalendarId && item.syncedAt) {
        if (!newest || item.syncedAt.getTime() > newest.getTime()) {
          newest = item.syncedAt;
        }
      }
    }
    return newest;
  }, [
    lastCalendarSyncAt,
    activeCalendarMode,
    primaryCachedCalendarDocs,
    household?.lastCalendarSyncAt,
    cachedCalendarDocs,
    activeCalendarId,
  ]);

  const allTasks = useMemo(
    () => [...tasks, ...privateTasks],
    [tasks, privateTasks]
  );

  const tasksRef = useRef<HouseholdTask[]>([]);
  tasksRef.current = tasks;
  const mealPlansRef = useRef<MealPlanEntry[]>([]);
  mealPlansRef.current = mealPlans;
  const groceryItemsRef = useRef<GroceryItem[]>([]);
  groceryItemsRef.current = groceryItems;
  const privateTasksRef = useRef<HouseholdTask[]>([]);
  privateTasksRef.current = privateTasks;
  const cachedCalendarDocsRef = useRef<CachedCalendarDoc[]>([]);
  cachedCalendarDocsRef.current = cachedCalendarDocs;
  const primaryCachedCalendarDocsRef = useRef<CachedCalendarDoc[]>([]);
  primaryCachedCalendarDocsRef.current = primaryCachedCalendarDocs;
  const primaryCalendarLinksRef = useRef<PrimaryCalendarLink[]>([]);
  primaryCalendarLinksRef.current = primaryCalendarLinks;
  const settingsRef = useRef<HouseholdSettings>(householdSettings);
  settingsRef.current = householdSettings;
  const householdRef = useRef<Household | null>(household);
  householdRef.current = household;
  const membersRef = useRef<HouseholdMember[]>(members);
  membersRef.current = members;
  const activeHouseholdIdRef = useRef<string | null>(activeHouseholdId);
  activeHouseholdIdRef.current = activeHouseholdId;

  const showToast = useCallback(
    (
      msg: string,
      options?: { actionLabel?: string; onAction?: () => void; durationMs?: number }
    ) => {
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
      setToast({
        message: msg,
        actionLabel: options?.actionLabel,
        onAction: options?.onAction,
      });
      const duration = options?.durationMs ?? (options?.actionLabel ? 6000 : 3800);
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
        toastTimerRef.current = null;
      }, duration);
    },
    []
  );

  const captureWorkspaceError = useCallback(
    (err: unknown, retryFn?: () => Promise<void>) => {
      if (retryFn) {
        setLastRetryAction(() => retryFn);
      }
      if (err instanceof WorkspaceApiError) {
        setWorkspaceError(err.info);
      } else if (err instanceof Error) {
        setWorkspaceError({
          service: 'calendar',
          status: 500,
          reason: 'other',
          title: 'Google Workspace Request Failed',
          message: err.message,
        });
      }
    },
    []
  );

  // Initialize Firebase Auth listener
  useEffect(() => {
    const unsub = initAuth((currentUser, memToken) => {
      setUser(currentUser);
      setAccessToken(memToken);
      setAuthReady(true);
      if (!currentUser) {
        setActiveHouseholdId(null);
        setHousehold(null);
        setMembers([]);
        setTasks([]);
        setPrivateTasks([]);
        setCachedCalendarDocs([]);
        setPrimaryCachedCalendarDocs([]);
        setPrimaryCalendarLinks([]);
        setLastCalendarSyncAt(null);
        setHouseholdInvites([]);
        setPendingUserInvites([]);
        setSessionResolved(false);
        setBypassInviteChoice(false);
        setHoldOnboardingSummary(false);
        didInitialCalendarSyncRef.current = null;
      }
    });
    return () => unsub();
  }, []);

  // Resolve user's household session, pending invites, and legacy shared_home migration
  useEffect(() => {
    if (!authReady || !user || !user.email || !user.emailVerified) {
      setSessionResolved(false);
      return;
    }

    let cancelled = false;
    const emailLower = user.email.trim().toLowerCase();
    const displayName = (
      user.displayName?.trim() ||
      emailLower.split('@')[0] ||
      'Member'
    ).slice(0, VALIDATION_LIMITS.MAX_DISPLAY_NAME_LENGTH);

    const resolveSession = async () => {
      setSessionResolved(false);
      try {
        // 1. Fetch private userProfile/{uid}
        const profileRef = doc(db, 'userProfiles', user.uid);
        const profileSnap = await getDoc(profileRef);
        let resolvedHid: string | null = profileSnap.exists()
          ? (profileSnap.data()?.activeHouseholdId as string | null) || null
          : null;

        // Verify user is still an active member of that household
        if (resolvedHid) {
          try {
            const memberSnap = await getDoc(
              doc(db, 'households', resolvedHid, 'members', user.uid)
            );
            if (!memberSnap.exists() && !memberSnap.metadata.fromCache) {
              resolvedHid = null;
              await setDoc(
                profileRef,
                buildUserProfilePayload(user, emailLower, displayName, null)
              );
            }
          } catch (memberErr: any) {
            // Only clear household if explicitly permission-denied (removed from household),
            // never on transient offline or unavailable errors.
            const code = String(memberErr?.code || '').toLowerCase();
            if (code.includes('permission-denied')) {
              resolvedHid = null;
              await setDoc(
                profileRef,
                buildUserProfilePayload(user, emailLower, displayName, null)
              );
            }
          }
        }

        // 2. Legacy shared_home auto-migration for bootstrapped owner
        if (
          !resolvedHid &&
          emailLower === BOOTSTRAPPED_LEGACY_OWNER_EMAIL
        ) {
          try {
            const legacyRootRef = doc(db, 'households', LEGACY_HOUSEHOLD_ID);
            const legacyRootSnap = await getDoc(legacyRootRef);
            if (legacyRootSnap.exists()) {
              // Ensure member doc exists for owner
              const ownerMemberRef = doc(
                db,
                'households',
                LEGACY_HOUSEHOLD_ID,
                'members',
                user.uid
              );
              const batch = writeBatch(db);
              batch.set(ownerMemberRef, {
                uid: user.uid,
                email: emailLower,
                displayName,
                photoURL: user.photoURL || null,
                role: 'admin',
                inviteId: null,
                invitedByUid: null,
                joinedAt: serverTimestamp(),
              });
              batch.set(
                profileRef,
                buildUserProfilePayload(
                  user,
                  emailLower,
                  displayName,
                  LEGACY_HOUSEHOLD_ID
                )
              );
              await batch.commit();
              resolvedHid = LEGACY_HOUSEHOLD_ID;
            } else {
              const legacyConfigSnap = await getDoc(
                doc(db, 'households', LEGACY_HOUSEHOLD_ID, 'config', 'settings')
              );
              if (legacyConfigSnap.exists()) {
                const legacyData = legacyConfigSnap.data();
                const batch = writeBatch(db);
                batch.set(legacyRootRef, {
                  id: LEGACY_HOUSEHOLD_ID,
                  name: 'Clay St Home',
                  createdByUid: user.uid,
                  calendarMode: 'shared',
                  sharedCalendarId: legacyData.sharedCalendarId || 'primary',
                  sharedCalendarName:
                    legacyData.sharedCalendarId || 'Primary Calendar',
                  sharedDriveFolderId: legacyData.sharedDriveFolderId || '',
                  sharedDriveFolderName: legacyData.sharedDriveFolderId || '',
                  inviteCode: generateInviteCode(),
                  autoDailyBackup: Boolean(legacyData.autoDailyBackup),
                  lastBackupAt: legacyData.lastBackupAt || null,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
                batch.set(
                  doc(
                    db,
                    'households',
                    LEGACY_HOUSEHOLD_ID,
                    'members',
                    user.uid
                  ),
                  {
                    uid: user.uid,
                    email: emailLower,
                    displayName:
                      legacyData.memberNames?.[emailLower] ||
                      legacyData.memberNames?.[user.email || emailLower] ||
                      displayName,
                    photoURL: user.photoURL || null,
                    role: 'admin',
                    inviteId: null,
                    invitedByUid: null,
                    joinedAt: serverTimestamp(),
                  }
                );
                batch.set(
                  profileRef,
                  buildUserProfilePayload(
                    user,
                    emailLower,
                    displayName,
                    LEGACY_HOUSEHOLD_ID
                  )
                );
                await batch.commit();
                resolvedHid = LEGACY_HOUSEHOLD_ID;
              }
            }
          } catch (migErr) {
            console.warn('Legacy shared_home migration check skipped:', migErr);
          }
        }

        // 3. Query pending invites addressed to this verified email if not yet in a household
        let matchedInvites: HouseholdInvite[] = [];
        if (!resolvedHid) {
          try {
            const inviteQuery = query(
              collection(db, 'householdInvites'),
              where('inviteeEmail', '==', emailLower),
              where('status', '==', 'pending')
            );
            const invSnap = await getDocs(inviteQuery);
            matchedInvites = invSnap.docs.map((d) =>
              mapInviteDoc(d.id, d.data())
            );
          } catch (invErr) {
            console.warn('Pending invite lookup skipped while offline:', invErr);
          }
        }

        if (!cancelled) {
          setActiveHouseholdId(resolvedHid);
          setPendingUserInvites(matchedInvites);
          setSessionResolved(true);
        }
      } catch (err: any) {
        if (!cancelled) {
          const code = String(err?.code || '').toLowerCase();
          const msg = String(err?.message || '').toLowerCase();
          if (code.includes('unavailable') || msg.includes('offline')) {
            console.warn(
              'Firestore session check running in offline mode:',
              err
            );
          } else {
            console.error('Failed to resolve household session:', err);
          }
          setSessionResolved(true);
        }
      }
    };

    void resolveSession();
    return () => {
      cancelled = true;
    };
  }, [authReady, user]);

  // Subscribe to active household, members, tasks, and persisted calendarCache
  useEffect(() => {
    if (!authReady || !user || !activeHouseholdId) {
      setHousehold(null);
      setHouseholdLoaded(false);
      setMembers([]);
      setMembersLoaded(false);
      setTasks([]);
      setTasksLoaded(false);
      setPrivateTasks([]);
      setMealPlans([]);
      setGroceryItems([]);
      setCachedCalendarDocs([]);
      setPrimaryCachedCalendarDocs([]);
      setPrimaryCalendarLinks([]);
      setLastCalendarSyncAt(null);
      setHouseholdInvites([]);
      return;
    }

    const hid = activeHouseholdId;
    const householdDocPath = `households/${hid}`;
    const membersColPath = `households/${hid}/members`;
    const tasksColPath = `households/${hid}/tasks`;
    const mealPlansColPath = `households/${hid}/mealPlans`;
    const groceryItemsColPath = `households/${hid}/groceryItems`;
    const calendarCacheColPath = `households/${hid}/calendarCache`;

    const unsubHousehold = onSnapshot(
      doc(db, 'households', hid),
      (snap) => {
        if (snap.exists()) {
          setHousehold(mapHouseholdDoc(snap.id, snap.data()));
          setHouseholdLoaded(true);
        } else {
          setHousehold(null);
          setHouseholdLoaded(true);
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, householdDocPath);
      }
    );

    const unsubMembers = onSnapshot(
      collection(db, 'households', hid, 'members'),
      (snap) => {
        const list: HouseholdMember[] = snap.docs.map((d) => {
          const raw = d.data();
          return {
            uid: raw.uid || d.id,
            email: (raw.email || '').toLowerCase(),
            displayName: raw.displayName || 'Member',
            photoURL: raw.photoURL || null,
            role: raw.role === 'admin' ? 'admin' : 'member',
            inviteId: raw.inviteId || null,
            invitedByUid: raw.invitedByUid || null,
            joinedAt: toDateOrNull(raw.joinedAt) || new Date(),
          };
        });
        list.sort((a, b) => a.joinedAt.getTime() - b.joinedAt.getTime());
        setMembers(list);
        setMembersLoaded(true);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, membersColPath);
      }
    );

    const unsubTasks = onSnapshot(
      collection(db, 'households', hid, 'tasks'),
      (snap) => {
        const loaded: HouseholdTask[] = snap.docs.map((d) => {
          const raw = d.data();
          return {
            id: raw.id || d.id,
            title: raw.title || 'Untitled Task',
            description: raw.description || '',
            nextStep: raw.nextStep || '',
            assignee: raw.assignee || 'EITHER',
            dueDate: toDateOrNull(raw.dueDate),
            isAllDay: Boolean(raw.isAllDay),
            subtasks: Array.isArray(raw.subtasks) ? raw.subtasks : [],
            attachments: Array.isArray(raw.attachments) ? raw.attachments : [],
            calendarEventId: raw.calendarEventId || null,
            isCompleted: Boolean(raw.isCompleted),
            isPrivate: false,
            ownerUid: null,
            householdId: hid,
            createdBy: raw.createdBy || '',
            createdAt: toDateOrNull(raw.createdAt) || new Date(),
            updatedAt: toDateOrNull(raw.updatedAt) || new Date(),
          };
        });
        setTasks(loaded);
        setTasksLoaded(true);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, tasksColPath);
      }
    );

    const privateTasksColPath = `userProfiles/${user.uid}/privateTasks`;
    const privateTasksQuery = query(
      collection(db, 'userProfiles', user.uid, 'privateTasks'),
      where('ownerUid', '==', user.uid)
    );
    const unsubPrivateTasks = onSnapshot(
      privateTasksQuery,
      (snap) => {
        const loadedPrivate: HouseholdTask[] = [];
        for (const d of snap.docs) {
          const raw = d.data();
          if (raw.householdId && raw.householdId !== hid) continue;
          loadedPrivate.push({
            id: raw.id || d.id,
            title: raw.title || 'Untitled Task',
            description: raw.description || '',
            nextStep: raw.nextStep || '',
            assignee: raw.assignee || user.email?.toLowerCase() || '',
            dueDate: toDateOrNull(raw.dueDate),
            isAllDay: Boolean(raw.isAllDay),
            subtasks: Array.isArray(raw.subtasks) ? raw.subtasks : [],
            attachments: Array.isArray(raw.attachments) ? raw.attachments : [],
            calendarEventId: raw.calendarEventId || null,
            isCompleted: Boolean(raw.isCompleted),
            isPrivate: true,
            ownerUid: raw.ownerUid || user.uid,
            householdId: raw.householdId || hid,
            createdBy: raw.createdBy || user.email?.toLowerCase() || '',
            createdAt: toDateOrNull(raw.createdAt) || new Date(),
            updatedAt: toDateOrNull(raw.updatedAt) || new Date(),
          });
        }
        setPrivateTasks(loadedPrivate);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, privateTasksColPath);
      }
    );

    const unsubCalendarCache = onSnapshot(
      collection(db, 'households', hid, 'calendarCache'),
      (snap) => {
        setCachedCalendarDocs(mapCalendarCacheDocs(snap.docs));
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, calendarCacheColPath);
      }
    );

    const primaryCalendarCacheColPath = `userProfiles/${user.uid}/primaryCalendarCache`;
    const primaryCalendarCacheQuery = query(
      collection(db, 'userProfiles', user.uid, 'primaryCalendarCache'),
      where('ownerUid', '==', user.uid)
    );
    const unsubPrimaryCalendarCache = onSnapshot(
      primaryCalendarCacheQuery,
      (snap) => {
        setPrimaryCachedCalendarDocs(mapCalendarCacheDocs(snap.docs));
      },
      (err) => {
        handleFirestoreError(
          err,
          OperationType.LIST,
          primaryCalendarCacheColPath
        );
      }
    );

    const primaryCalendarLinksColPath = `userProfiles/${user.uid}/primaryCalendarLinks`;
    const primaryCalendarLinksQuery = query(
      collection(db, 'userProfiles', user.uid, 'primaryCalendarLinks'),
      where('ownerUid', '==', user.uid)
    );
    const unsubPrimaryCalendarLinks = onSnapshot(
      primaryCalendarLinksQuery,
      (snap) => {
        const loaded: PrimaryCalendarLink[] = [];
        for (const d of snap.docs) {
          const raw = d.data();
          if (!raw.googleEventId) continue;
          loaded.push({
            taskId: raw.taskId || d.id,
            householdId: raw.householdId || hid,
            ownerUid: raw.ownerUid || user.uid,
            googleEventId: raw.googleEventId,
            lastSyncedTaskUpdatedAt:
              toDateOrNull(raw.lastSyncedTaskUpdatedAt) || new Date(0),
            updatedAt: toDateOrNull(raw.updatedAt) || new Date(),
          });
        }
        setPrimaryCalendarLinks(loaded);
      },
      (err) => {
        handleFirestoreError(
          err,
          OperationType.LIST,
          primaryCalendarLinksColPath
        );
      }
    );

    const unsubMealPlans = onSnapshot(
      collection(db, 'households', hid, 'mealPlans'),
      (snap) => {
        const loaded: MealPlanEntry[] = [];
        for (const d of snap.docs) {
          const raw = d.data();
          if (!raw.dateKey || !isMealSlot(raw.slot) || !raw.title) continue;
          loaded.push({
            id: raw.id || d.id,
            dateKey: String(raw.dateKey),
            slot: raw.slot,
            title: String(raw.title),
            ingredients: typeof raw.ingredients === 'string' ? raw.ingredients : '',
            recipeUrl:
              typeof raw.recipeUrl === 'string' && isSafeHttpUrl(raw.recipeUrl)
                ? raw.recipeUrl
                : null,
            createdBy: String(raw.createdBy || ''),
            createdAt: toDateOrNull(raw.createdAt) || new Date(),
            updatedAt: toDateOrNull(raw.updatedAt) || new Date(),
          });
        }
        setMealPlans(loaded);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, mealPlansColPath);
      }
    );

    const unsubGroceryItems = onSnapshot(
      collection(db, 'households', hid, 'groceryItems'),
      (snap) => {
        const loaded: GroceryItem[] = [];
        for (const d of snap.docs) {
          const raw = d.data();
          if (!raw.name) continue;
          loaded.push({
            id: raw.id || d.id,
            name: String(raw.name),
            aisle: isGroceryAisle(raw.aisle) ? raw.aisle : 'household',
            isChecked: Boolean(raw.isChecked),
            sourceMealTitle:
              typeof raw.sourceMealTitle === 'string' && raw.sourceMealTitle
                ? raw.sourceMealTitle
                : null,
            addedBy: String(raw.addedBy || ''),
            createdAt: toDateOrNull(raw.createdAt) || new Date(),
            updatedAt: toDateOrNull(raw.updatedAt) || new Date(),
          });
        }
        setGroceryItems(loaded);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, groceryItemsColPath);
      }
    );

    return () => {
      unsubHousehold();
      unsubMembers();
      unsubTasks();
      unsubPrivateTasks();
      unsubCalendarCache();
      unsubPrimaryCalendarCache();
      unsubPrimaryCalendarLinks();
      unsubMealPlans();
      unsubGroceryItems();
    };
  }, [authReady, user, activeHouseholdId]);

  // Subscribe to householdInvites when current user is an Admin
  useEffect(() => {
    if (
      !authReady ||
      !user ||
      !activeHouseholdId ||
      !membersLoaded ||
      currentMemberRole !== 'admin'
    ) {
      setHouseholdInvites([]);
      return;
    }

    const q = query(
      collection(db, 'householdInvites'),
      where('householdId', '==', activeHouseholdId),
      where('adminUids', 'array-contains', user.uid)
    );

    const unsubInvites = onSnapshot(
      q,
      (snap) => {
        const loaded = snap.docs
          .map((d) => mapInviteDoc(d.id, d.data()))
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        setHouseholdInvites(loaded);
      },
      (err) => {
        console.warn('Could not list household invites:', err);
      }
    );

    return () => unsubInvites();
  }, [authReady, user, activeHouseholdId, membersLoaded, currentMemberRole]);

  // Sign in / Reconnect Google Workspace scopes (defaults to no-consent fallback with login_hint)
  const handleGoogleSignIn = useCallback(
    async (options?: { forceConsent?: boolean }): Promise<string | null> => {
      setIsLoggingIn(true);
      setLoginError('');
      try {
        const res = await googleSignIn({
          forceConsent: options?.forceConsent,
          loginHint: user?.email || null,
        });
        if (res) {
          setUser(res.user);
          setAccessToken(res.accessToken);
          setWorkspaceError(null);
          return res.accessToken;
        }
        return null;
      } catch (err: any) {
        setLoginError(
          err?.message || 'Google Sign-In was cancelled or could not complete.'
        );
        return null;
      } finally {
        setIsLoggingIn(false);
      }
    },
    [user?.email]
  );

  // Unified Workspace Token Manager:
  // Passively preload the GIS script (zero popups) when VITE_GOOGLE_OAUTH_CLIENT_ID is configured
  useEffect(() => {
    if (isSilentRefreshConfigured) {
      void preloadGisScript();
    }
  }, []);

  // Unified Workspace Token Manager (strictly click-synchronous before opening any popup):
  // 1) In-memory token (strictly non-persistent) ->
  // 2) If interactive: synchronous GIS prompt:'' refresh when ready (auto-closes without consent screen),
  //    or synchronous no-consent Firebase Auth popup pre-filled with login_hint.
  const ensureWorkspaceToken = useCallback(
    (options?: {
      interactive?: boolean;
      forceConsent?: boolean;
    }): Promise<string | null> => {
      const forceConsent = Boolean(options?.forceConsent);
      const interactive = options?.interactive ?? true;

      if (!forceConsent) {
        const memToken = getAccessToken();
        if (memToken) {
          setAccessToken((prev) => (prev === memToken ? prev : memToken));
          return Promise.resolve(memToken);
        }
      }

      if (!interactive) {
        return Promise.resolve(null);
      }

      if (!forceConsent && isGisReady()) {
        return requestGisTokenSync(user?.email || null).then((gisToken) => {
          if (gisToken) {
            setAccessToken(gisToken);
            setWorkspaceError(null);
          }
          return gisToken;
        });
      }

      return handleGoogleSignIn({ forceConsent });
    },
    [user?.email, handleGoogleSignIn]
  );

  // Complete User 1 Onboarding Wizard (atomic household + admin member + userProfile + initial invites + sharing)
  const handleCompleteOnboarding = async (
    payload: CompleteOnboardingPayload
  ): Promise<OnboardingCompletionResult> => {
    if (!user || !user.email) {
      throw new Error('You must be signed in with a verified Google account.');
    }

    const emailLower = user.email.trim().toLowerCase();
    const myDisplayName = (
      user.displayName?.trim() ||
      emailLower.split('@')[0] ||
      'Admin'
    ).slice(0, VALIDATION_LIMITS.MAX_DISPLAY_NAME_LENGTH);

    const hid = generateSafeId('hh');
    const inviteCode = generateInviteCode();
    const batch = writeBatch(db);

    const onboardingCalendarMode: HouseholdCalendarMode =
      payload.calendarMode === 'primary' ? 'primary' : 'shared';

    batch.set(doc(db, 'households', hid), {
      id: hid,
      name: payload.householdName.slice(
        0,
        VALIDATION_LIMITS.MAX_HOUSEHOLD_NAME_LENGTH
      ),
      createdByUid: user.uid,
      calendarMode: onboardingCalendarMode,
      sharedCalendarId: (payload.sharedCalendarId || 'primary').slice(
        0,
        VALIDATION_LIMITS.MAX_CONFIG_STRING
      ),
      sharedCalendarName: (
        payload.sharedCalendarName ||
        payload.sharedCalendarId ||
        'Primary Calendar'
      ).slice(0, VALIDATION_LIMITS.MAX_CONFIG_STRING),
      sharedDriveFolderId: (payload.sharedDriveFolderId || '').slice(
        0,
        VALIDATION_LIMITS.MAX_CONFIG_STRING
      ),
      sharedDriveFolderName: (
        payload.sharedDriveFolderName ||
        payload.sharedDriveFolderId ||
        ''
      ).slice(0, VALIDATION_LIMITS.MAX_CONFIG_STRING),
      inviteCode,
      autoDailyBackup: false,
      lastBackupAt: null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'households', hid, 'members', user.uid), {
      uid: user.uid,
      email: emailLower,
      displayName: myDisplayName,
      photoURL: user.photoURL || null,
      role: 'admin',
      inviteId: null,
      invitedByUid: null,
      joinedAt: serverTimestamp(),
    });

    batch.set(
      doc(db, 'userProfiles', user.uid),
      buildUserProfilePayload(user, emailLower, myDisplayName, hid)
    );

    const createdInvites: Array<{
      id: string;
      email: string;
      role: HouseholdRole;
    }> = [];

    for (const inv of payload.invites) {
      const invId = generateSafeId('inv');
      const cleanEmail = inv.email.trim().toLowerCase();
      batch.set(doc(db, 'householdInvites', invId), {
        id: invId,
        householdId: hid,
        householdName: payload.householdName.slice(
          0,
          VALIDATION_LIMITS.MAX_HOUSEHOLD_NAME_LENGTH
        ),
        inviteeEmail: cleanEmail,
        inviteeName: (inv.name.trim() || cleanEmail.split('@')[0]).slice(
          0,
          VALIDATION_LIMITS.MAX_DISPLAY_NAME_LENGTH
        ),
        role: inv.role,
        inviteToken: inviteCode,
        invitedByUid: user.uid,
        invitedByEmail: emailLower,
        invitedByName: myDisplayName,
        adminUids: [user.uid],
        calendarShared: onboardingCalendarMode === 'primary',
        driveShared: false,
        status: 'pending',
        acceptedByUid: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      createdInvites.push({ id: invId, email: cleanEmail, role: inv.role });
    }

    // Acquire Workspace token BEFORE awaiting Firestore commit so browser preserves the click gesture
    const needsWorkspaceShareToken =
      createdInvites.length > 0 &&
      (onboardingCalendarMode === 'shared' ||
        Boolean(payload.sharedDriveFolderId));
    const token = await ensureWorkspaceToken({
      interactive: needsWorkspaceShareToken,
      forceConsent: false,
    });

    // Hold onboarding Step 4 summary visible before flipping activeHouseholdId
    setHoldOnboardingSummary(true);
    await batch.commit();
    setActiveHouseholdId(hid);
    clearUrlInviteParams();

    const shareOutcomes: WorkspaceShareOutcome[] = [];
    for (const inv of createdInvites) {
      if (token) {
        try {
          const outcome = await shareHouseholdResourcesWithMember(
            token,
            payload.sharedCalendarId,
            payload.sharedDriveFolderId,
            inv.email,
            inv.role,
            onboardingCalendarMode
          );
          shareOutcomes.push(outcome);
          await updateDoc(doc(db, 'householdInvites', inv.id), {
            calendarShared: outcome.calendarShared,
            driveShared: outcome.driveShared,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          captureWorkspaceError(err);
          shareOutcomes.push(
            buildFallbackShareOutcome({
              email: inv.email,
              calendarMode: onboardingCalendarMode,
              sharedDriveFolderId: payload.sharedDriveFolderId,
              reason: 'error',
            })
          );
        }
      } else {
        shareOutcomes.push(
          buildFallbackShareOutcome({
            email: inv.email,
            calendarMode: onboardingCalendarMode,
            sharedDriveFolderId: payload.sharedDriveFolderId,
            reason: 'no_token',
          })
        );
      }
    }

    // Import tasks if user uploaded a .json backup during onboarding
    if (payload.importedBackup && payload.importedBackup.tasks.length > 0) {
      for (const item of payload.importedBackup.tasks) {
        const cleanId = sanitizeTaskId(item.id);
        const now = new Date();
        const createdAt = item.createdAt ? new Date(item.createdAt) : now;
        const updatedAt = item.updatedAt ? new Date(item.updatedAt) : now;
        try {
          await setDoc(
            doc(db, 'households', hid, 'tasks', cleanId),
            sanitizeBackupTaskRecord(item, {
              cleanId,
              fallbackCreatedBy: emailLower,
              incomingCreatedAt: createdAt,
              incomingUpdatedAt: updatedAt,
            })
          );
        } catch (err) {
          console.warn('Could not import task during onboarding:', cleanId, err);
        }
      }
    }

    // Import meal plans & grocery items if included in the onboarding .json backup
    if (
      payload.importedBackup?.mealPlans &&
      payload.importedBackup.mealPlans.length > 0
    ) {
      for (const m of payload.importedBackup.mealPlans) {
        if (
          !VALIDATION_LIMITS.DATE_KEY_PATTERN.test(m.dateKey) ||
          !isMealSlot(m.slot) ||
          !m.title.trim()
        ) {
          continue;
        }
        const mealId = buildMealDocId(m.dateKey, m.slot);
        const now = new Date();
        const createdAt = m.createdAt ? new Date(m.createdAt) : now;
        const updatedAt = m.updatedAt ? new Date(m.updatedAt) : now;
        try {
          await setDoc(doc(db, 'households', hid, 'mealPlans', mealId), {
            id: mealId,
            dateKey: m.dateKey,
            slot: m.slot,
            title: m.title.trim().slice(0, VALIDATION_LIMITS.MAX_MEAL_TITLE_LENGTH),
            ingredients: (m.ingredients || '').slice(
              0,
              VALIDATION_LIMITS.MAX_MEAL_INGREDIENTS_LENGTH
            ),
            recipeUrl:
              m.recipeUrl && isSafeHttpUrl(m.recipeUrl)
                ? m.recipeUrl.slice(0, VALIDATION_LIMITS.MAX_RECIPE_URL_LENGTH)
                : null,
            createdBy: (m.createdBy || emailLower).slice(
              0,
              VALIDATION_LIMITS.MAX_EMAIL_LENGTH
            ),
            createdAt: Timestamp.fromDate(
              isNaN(createdAt.getTime()) ? now : createdAt
            ),
            updatedAt: Timestamp.fromDate(
              isNaN(updatedAt.getTime()) ? now : updatedAt
            ),
          });
        } catch (err) {
          console.warn('Could not import meal plan during onboarding:', mealId, err);
        }
      }
    }

    if (
      payload.importedBackup?.groceryItems &&
      payload.importedBackup.groceryItems.length > 0
    ) {
      for (const g of payload.importedBackup.groceryItems) {
        const cleanName = g.name
          .trim()
          .slice(0, VALIDATION_LIMITS.MAX_GROCERY_NAME_LENGTH);
        if (!cleanName) continue;
        const itemId =
          g.id && VALIDATION_LIMITS.ID_PATTERN.test(g.id)
            ? g.id.slice(0, VALIDATION_LIMITS.MAX_ID_LENGTH)
            : generateSafeId('groc');
        const now = new Date();
        const createdAt = g.createdAt ? new Date(g.createdAt) : now;
        const updatedAt = g.updatedAt ? new Date(g.updatedAt) : now;
        try {
          await setDoc(doc(db, 'households', hid, 'groceryItems', itemId), {
            id: itemId,
            name: cleanName,
            aisle: isGroceryAisle(g.aisle)
              ? g.aisle
              : inferGroceryAisle(cleanName),
            isChecked: Boolean(g.isChecked),
            sourceMealTitle: g.sourceMealTitle
              ? g.sourceMealTitle.slice(
                  0,
                  VALIDATION_LIMITS.MAX_SOURCE_MEAL_TITLE_LENGTH
                )
              : null,
            addedBy: (g.addedBy || emailLower).slice(
              0,
              VALIDATION_LIMITS.MAX_EMAIL_LENGTH
            ),
            createdAt: Timestamp.fromDate(
              isNaN(createdAt.getTime()) ? now : createdAt
            ),
            updatedAt: Timestamp.fromDate(
              isNaN(updatedAt.getTime()) ? now : updatedAt
            ),
          });
        } catch (err) {
          console.warn(
            'Could not import grocery item during onboarding:',
            itemId,
            err
          );
        }
      }
    }

    return {
      householdId: hid,
      householdName: payload.householdName,
      inviteUrl: buildHouseholdInviteUrl(hid, inviteCode),
      shareOutcomes,
    };
  };

  // Accept Pending Household Invitation (atomic writeBatch)
  const handleAcceptInvite = async (invite: HouseholdInvite) => {
    if (!user || !user.email) return;
    const emailLower = user.email.trim().toLowerCase();
    const displayName = (
      user.displayName?.trim() ||
      invite.inviteeName ||
      emailLower.split('@')[0] ||
      'Member'
    ).slice(0, VALIDATION_LIMITS.MAX_DISPLAY_NAME_LENGTH);

    const batch = writeBatch(db);
    batch.update(doc(db, 'householdInvites', invite.id), {
      status: 'accepted',
      acceptedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'households', invite.householdId, 'members', user.uid), {
      uid: user.uid,
      email: emailLower,
      displayName,
      photoURL: user.photoURL || null,
      role: invite.role,
      inviteId: invite.id,
      invitedByUid: invite.invitedByUid,
      joinedAt: serverTimestamp(),
    });
    batch.set(
      doc(db, 'userProfiles', user.uid),
      buildUserProfilePayload(user, emailLower, displayName, invite.householdId)
    );

    await batch.commit();
    clearUrlInviteParams();
    setPendingUserInvites((prev) => prev.filter((i) => i.id !== invite.id));
    setActiveHouseholdId(invite.householdId);
    showToast(`Joined ${invite.householdName}!`);
  };

  // Admin: Invite new household member + auto-share Calendar & Drive
  const handleInviteMember = async (draft: {
    name: string;
    email: string;
    role: HouseholdRole;
  }): Promise<WorkspaceShareOutcome> => {
    const currentHousehold = householdRef.current;
    if (!user || !user.email || !currentHousehold) {
      throw new Error('Household context not loaded.');
    }

    const emailLower = user.email.trim().toLowerCase();
    const cleanInviteeEmail = draft.email.trim().toLowerCase();
    const cleanInviteeName = (
      draft.name.trim() ||
      cleanInviteeEmail.split('@')[0] ||
      'Member'
    ).slice(0, VALIDATION_LIMITS.MAX_DISPLAY_NAME_LENGTH);

    const adminUids = Array.from(
      new Set([
        user.uid,
        ...membersRef.current
          .filter((m) => m.role === 'admin')
          .map((m) => m.uid),
      ])
    ).slice(0, VALIDATION_LIMITS.MAX_ADMIN_UIDS);

    const invId = generateSafeId('inv');
    const invitePath = `householdInvites/${invId}`;

    const currentMode: HouseholdCalendarMode =
      currentHousehold.calendarMode === 'primary' ? 'primary' : 'shared';
    const needsToken =
      currentMode === 'shared' || Boolean(currentHousehold.sharedDriveFolderId);

    // Acquire Workspace token BEFORE awaiting Firestore write so browser preserves the click gesture
    const token = await ensureWorkspaceToken({
      interactive: needsToken,
      forceConsent: false,
    });

    try {
      await setDoc(doc(db, 'householdInvites', invId), {
        id: invId,
        householdId: currentHousehold.id,
        householdName: currentHousehold.name.slice(
          0,
          VALIDATION_LIMITS.MAX_HOUSEHOLD_NAME_LENGTH
        ),
        inviteeEmail: cleanInviteeEmail,
        inviteeName: cleanInviteeName,
        role: draft.role,
        inviteToken: currentHousehold.inviteCode || generateInviteCode(),
        invitedByUid: user.uid,
        invitedByEmail: emailLower,
        invitedByName: (
          currentMember?.displayName ||
          user.displayName?.trim() ||
          emailLower.split('@')[0] ||
          'Admin'
        ).slice(0, VALIDATION_LIMITS.MAX_DISPLAY_NAME_LENGTH),
        adminUids,
        calendarShared: currentMode === 'primary',
        driveShared: false,
        status: 'pending',
        acceptedByUid: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, invitePath);
    }

    let outcome: WorkspaceShareOutcome;
    if (token) {
      try {
        outcome = await shareHouseholdResourcesWithMember(
          token,
          currentHousehold.sharedCalendarId,
          currentHousehold.sharedDriveFolderId,
          cleanInviteeEmail,
          draft.role,
          currentMode
        );
        await updateDoc(doc(db, 'householdInvites', invId), {
          calendarShared: outcome.calendarShared,
          driveShared: outcome.driveShared,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        captureWorkspaceError(err);
        outcome = buildFallbackShareOutcome({
          email: cleanInviteeEmail,
          calendarMode: currentMode,
          sharedDriveFolderId: currentHousehold.sharedDriveFolderId,
          reason: 'error',
        });
      }
    } else {
      outcome = buildFallbackShareOutcome({
        email: cleanInviteeEmail,
        calendarMode: currentMode,
        sharedDriveFolderId: currentHousehold.sharedDriveFolderId,
        reason: 'no_token',
        sharedCalendarNoTokenNote:
          'Connect Google Workspace to auto-share Calendar.',
        driveNoTokenNote:
          'Connect Google Workspace to auto-share Drive folder.',
      });
    }

    showToast(`Invited ${cleanInviteeName} (${cleanInviteeEmail}).`);
    return outcome;
  };

  // Admin: Retry Google Calendar / Drive sharing for a pending invite
  const handleRetryShareInvite = async (
    invite: HouseholdInvite
  ): Promise<WorkspaceShareOutcome> => {
    const currentHousehold = householdRef.current;
    if (!currentHousehold) {
      throw new Error('Household context not loaded.');
    }
    const token = await ensureWorkspaceToken({
      interactive: true,
      forceConsent: false,
    });
    if (!token) {
      throw new Error('Please resume your Google session first.');
    }

    const currentMode: HouseholdCalendarMode =
      currentHousehold.calendarMode === 'primary' ? 'primary' : 'shared';

    const outcome = await shareHouseholdResourcesWithMember(
      token,
      currentHousehold.sharedCalendarId,
      currentHousehold.sharedDriveFolderId,
      invite.inviteeEmail,
      invite.role,
      currentMode
    );

    await updateDoc(doc(db, 'householdInvites', invite.id), {
      calendarShared: outcome.calendarShared,
      driveShared: outcome.driveShared,
      updatedAt: serverTimestamp(),
    });

    showToast(
      currentMode === 'primary'
        ? outcome.driveShared || !currentHousehold.sharedDriveFolderId
          ? `Shared Drive folder with ${invite.inviteeEmail}.`
          : `Updated sharing status for ${invite.inviteeEmail}.`
        : outcome.calendarShared &&
            (!currentHousehold.sharedDriveFolderId || outcome.driveShared)
          ? `Shared Calendar & Drive with ${invite.inviteeEmail}.`
          : `Updated sharing status for ${invite.inviteeEmail}.`
    );
    return outcome;
  };

  // Admin: Revoke pending invitation
  const handleRevokeInvite = async (invite: HouseholdInvite) => {
    const invitePath = `householdInvites/${invite.id}`;
    try {
      await updateDoc(doc(db, 'householdInvites', invite.id), {
        status: 'revoked',
        updatedAt: serverTimestamp(),
      });
      showToast(`Revoked invitation for ${invite.inviteeEmail}.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, invitePath);
    }
  };

  // Admin: Promote / Demote member role & sync adminUids on pending invites
  const handleUpdateMemberRole = async (
    member: HouseholdMember,
    nextRole: HouseholdRole
  ) => {
    const hid = activeHouseholdIdRef.current;
    if (!hid) return;

    const memberPath = `households/${hid}/members/${member.uid}`;
    try {
      await updateDoc(doc(db, 'households', hid, 'members', member.uid), {
        role: nextRole,
      });

      // Keep adminUids synchronized on pending invites so co-admins can view & manage them
      const nextAdminUids = Array.from(
        new Set(
          membersRef.current
            .map((m) =>
              m.uid === member.uid ? { ...m, role: nextRole } : m
            )
            .filter((m) => m.role === 'admin')
            .map((m) => m.uid)
        )
      ).slice(0, VALIDATION_LIMITS.MAX_ADMIN_UIDS);

      if (nextAdminUids.length > 0) {
        const pending = householdInvites.filter((i) => i.status === 'pending');
        for (const inv of pending) {
          try {
            await updateDoc(doc(db, 'householdInvites', inv.id), {
              adminUids: nextAdminUids,
              updatedAt: serverTimestamp(),
            });
          } catch {
            // Non-blocking sync
          }
        }
      }

      showToast(
        `Updated ${member.displayName} to ${
          nextRole === 'admin' ? 'Admin' : 'Member'
        }.`
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, memberPath);
    }
  };

  // Admin: Remove another member from household
  const handleRemoveMember = async (member: HouseholdMember) => {
    const hid = activeHouseholdIdRef.current;
    if (!hid) return;
    const memberPath = `households/${hid}/members/${member.uid}`;
    try {
      await deleteDoc(doc(db, 'households', hid, 'members', member.uid));
      showToast(`Removed ${member.displayName} from the household.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, memberPath);
    }
  };

  // Member / non-sole Admin: Leave household cleanly
  const handleLeaveHousehold = async () => {
    const hid = activeHouseholdIdRef.current;
    if (!hid || !user || !user.email) return;
    const emailLower = user.email.trim().toLowerCase();
    const displayName = (
      user.displayName?.trim() ||
      emailLower.split('@')[0] ||
      'Member'
    ).slice(0, VALIDATION_LIMITS.MAX_DISPLAY_NAME_LENGTH);

    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'households', hid, 'members', user.uid));
      batch.set(
        doc(db, 'userProfiles', user.uid),
        buildUserProfilePayload(user, emailLower, displayName, null)
      );
      await batch.commit();
      setActiveHouseholdId(null);
      setBypassInviteChoice(false);
      showToast('You have left the household.');
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.DELETE,
        `households/${hid}/members/${user.uid}`
      );
    }
  };

  // Admin: Save Household Configuration
  const handleSaveHouseholdConfig = async (updated: HouseholdConfigUpdate) => {
    const hid = activeHouseholdIdRef.current;
    if (!hid) return;
    const householdDocPath = `households/${hid}`;
    try {
      await updateDoc(doc(db, 'households', hid), {
        name: updated.name.slice(0, VALIDATION_LIMITS.MAX_HOUSEHOLD_NAME_LENGTH),
        calendarMode: updated.calendarMode === 'primary' ? 'primary' : 'shared',
        sharedCalendarId: updated.sharedCalendarId.slice(
          0,
          VALIDATION_LIMITS.MAX_CONFIG_STRING
        ),
        sharedCalendarName: updated.sharedCalendarName.slice(
          0,
          VALIDATION_LIMITS.MAX_CONFIG_STRING
        ),
        sharedDriveFolderId: updated.sharedDriveFolderId.slice(
          0,
          VALIDATION_LIMITS.MAX_CONFIG_STRING
        ),
        sharedDriveFolderName: updated.sharedDriveFolderName.slice(
          0,
          VALIDATION_LIMITS.MAX_CONFIG_STRING
        ),
        autoDailyBackup: Boolean(updated.autoDailyBackup),
        updatedAt: serverTimestamp(),
      });
      showToast('Household settings updated.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, householdDocPath);
    }
  };

  // Update Household Meal Planning Slots (Breakfast / Lunch / Dinner / Snacks)
  const handleUpdateMealSlots = async (slots: MealSlot[]) => {
    const hid = activeHouseholdIdRef.current;
    if (!hid) return;
    const normalized = normalizeMealSlots(slots);
    const householdDocPath = `households/${hid}`;
    try {
      await updateDoc(doc(db, 'households', hid), {
        mealSlots: normalized,
        updatedAt: serverTimestamp(),
      });
      showToast('Meal planning slots updated.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, householdDocPath);
    }
  };

  // Weekly Meal Planning CRUD
  const handleSaveMeal = async (draft: MealDraftInput) => {
    const hid = activeHouseholdIdRef.current;
    if (!hid) return;
    const mealId = buildMealDocId(draft.dateKey, draft.slot);
    const mealDocPath = `households/${hid}/mealPlans/${mealId}`;
    const existing = mealPlans.find((m) => m.id === mealId);
    const cleanTitle = draft.title
      .trim()
      .slice(0, VALIDATION_LIMITS.MAX_MEAL_TITLE_LENGTH);
    const cleanIngredients = draft.ingredients
      .trim()
      .slice(0, VALIDATION_LIMITS.MAX_MEAL_INGREDIENTS_LENGTH);
    const cleanRecipeUrl =
      draft.recipeUrl && isSafeHttpUrl(draft.recipeUrl)
        ? draft.recipeUrl.slice(0, VALIDATION_LIMITS.MAX_RECIPE_URL_LENGTH)
        : null;

    try {
      if (existing) {
        await updateDoc(doc(db, 'households', hid, 'mealPlans', mealId), {
          title: cleanTitle,
          ingredients: cleanIngredients,
          recipeUrl: cleanRecipeUrl,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(doc(db, 'households', hid, 'mealPlans', mealId), {
          id: mealId,
          dateKey: draft.dateKey,
          slot: draft.slot,
          title: cleanTitle,
          ingredients: cleanIngredients,
          recipeUrl: cleanRecipeUrl,
          createdBy: (
            user?.email?.toLowerCase() || BOOTSTRAPPED_LEGACY_OWNER_EMAIL
          ).slice(0, VALIDATION_LIMITS.MAX_EMAIL_LENGTH),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      showToast(`Saved "${cleanTitle}".`);
    } catch (err) {
      handleFirestoreError(
        err,
        existing ? OperationType.UPDATE : OperationType.CREATE,
        mealDocPath
      );
    }
  };

  const handleDeleteMeal = async (meal: MealPlanEntry) => {
    const hid = activeHouseholdIdRef.current;
    if (!hid) return;
    const mealDocPath = `households/${hid}/mealPlans/${meal.id}`;
    try {
      await deleteDoc(doc(db, 'households', hid, 'mealPlans', meal.id));
      showToast(`Removed "${meal.title}".`, {
        actionLabel: 'Undo',
        onAction: () => {
          void setDoc(doc(db, 'households', hid, 'mealPlans', meal.id), {
            id: meal.id,
            dateKey: meal.dateKey,
            slot: meal.slot,
            title: meal.title.slice(0, VALIDATION_LIMITS.MAX_MEAL_TITLE_LENGTH),
            ingredients: meal.ingredients.slice(
              0,
              VALIDATION_LIMITS.MAX_MEAL_INGREDIENTS_LENGTH
            ),
            recipeUrl:
              meal.recipeUrl && isSafeHttpUrl(meal.recipeUrl)
                ? meal.recipeUrl.slice(0, VALIDATION_LIMITS.MAX_RECIPE_URL_LENGTH)
                : null,
            createdBy: (
              meal.createdBy ||
              user?.email?.toLowerCase() ||
              BOOTSTRAPPED_LEGACY_OWNER_EMAIL
            ).slice(0, VALIDATION_LIMITS.MAX_EMAIL_LENGTH),
            createdAt: Timestamp.fromDate(meal.createdAt),
            updatedAt: serverTimestamp(),
          });
        },
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, mealDocPath);
    }
  };

  // Atomic Move, Swap, or Duplicate Meal across slots/days with 1-click Undo
  const handleRelocateMeal = async (
    sourceMeal: MealPlanEntry,
    targetDateKey: string,
    targetSlot: MealSlot,
    mode: 'move' | 'copy' = 'move'
  ) => {
    const hid = activeHouseholdIdRef.current;
    if (!hid) return;
    if (sourceMeal.dateKey === targetDateKey && sourceMeal.slot === targetSlot) {
      return;
    }

    const sourceId = buildMealDocId(sourceMeal.dateKey, sourceMeal.slot);
    const targetId = buildMealDocId(targetDateKey, targetSlot);
    const targetExisting =
      mealPlansRef.current.find(
        (m) =>
          m.id === targetId ||
          (m.dateKey === targetDateKey && m.slot === targetSlot)
      ) || null;

    const fallbackCreator = (
      user?.email?.toLowerCase() || BOOTSTRAPPED_LEGACY_OWNER_EMAIL
    ).slice(0, VALIDATION_LIMITS.MAX_EMAIL_LENGTH);

    const buildFirestoreMealPayload = (
      entry: MealPlanEntry,
      destDateKey: string,
      destSlot: MealSlot,
      existingDocAtDest?: MealPlanEntry | null
    ) => {
      const destId = buildMealDocId(destDateKey, destSlot);
      return {
        id: destId,
        dateKey: destDateKey,
        slot: destSlot,
        title: entry.title
          .trim()
          .slice(0, VALIDATION_LIMITS.MAX_MEAL_TITLE_LENGTH),
        ingredients: (entry.ingredients || '')
          .trim()
          .slice(0, VALIDATION_LIMITS.MAX_MEAL_INGREDIENTS_LENGTH),
        recipeUrl:
          entry.recipeUrl && isSafeHttpUrl(entry.recipeUrl)
            ? entry.recipeUrl.slice(0, VALIDATION_LIMITS.MAX_RECIPE_URL_LENGTH)
            : null,
        createdBy: (
          existingDocAtDest?.createdBy ||
          entry.createdBy ||
          fallbackCreator
        ).slice(0, VALIDATION_LIMITS.MAX_EMAIL_LENGTH),
        createdAt: existingDocAtDest?.createdAt
          ? Timestamp.fromDate(existingDocAtDest.createdAt)
          : serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
    };

    const targetDayLabel = parseLocalDateKey(targetDateKey).toLocaleDateString(
      undefined,
      { weekday: 'short', month: 'short', day: 'numeric' }
    );
    const targetSlotLabel = MEAL_SLOT_META[targetSlot].label;

    try {
      const batch = writeBatch(db);
      const sourceRef = doc(db, 'households', hid, 'mealPlans', sourceId);
      const targetRef = doc(db, 'households', hid, 'mealPlans', targetId);

      // Write source meal into target slot
      batch.set(
        targetRef,
        buildFirestoreMealPayload(
          sourceMeal,
          targetDateKey,
          targetSlot,
          targetExisting
        )
      );

      if (mode === 'move') {
        if (targetExisting) {
          // Swap: place targetExisting meal into source slot
          batch.set(
            sourceRef,
            buildFirestoreMealPayload(
              targetExisting,
              sourceMeal.dateKey,
              sourceMeal.slot,
              sourceMeal
            )
          );
        } else {
          // Move to empty slot: remove source slot document
          batch.delete(sourceRef);
        }
      }

      await batch.commit();

      const toastMessage =
        mode === 'copy'
          ? `Duplicated "${sourceMeal.title}" to ${targetDayLabel} ${targetSlotLabel}.`
          : targetExisting
          ? `Swapped "${sourceMeal.title}" ↔ "${targetExisting.title}".`
          : `Moved "${sourceMeal.title}" to ${targetDayLabel} ${targetSlotLabel}.`;

      showToast(toastMessage, {
        actionLabel: 'Undo',
        onAction: () => {
          const undoBatch = writeBatch(db);
          // Restore source slot
          undoBatch.set(
            sourceRef,
            buildFirestoreMealPayload(
              sourceMeal,
              sourceMeal.dateKey,
              sourceMeal.slot,
              sourceMeal
            )
          );
          // Restore target slot
          if (targetExisting) {
            undoBatch.set(
              targetRef,
              buildFirestoreMealPayload(
                targetExisting,
                targetExisting.dateKey,
                targetExisting.slot,
                targetExisting
              )
            );
          } else {
            undoBatch.delete(targetRef);
          }
          void undoBatch.commit();
        },
      });
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.WRITE,
        `households/${hid}/mealPlans/${targetId}`
      );
    }
  };

  // Grocery List CRUD & One-Click Meal Ingredient Transfer
  const handleAddGroceryItem = async (name: string, aisle: GroceryAisle) => {
    const hid = activeHouseholdIdRef.current;
    if (!hid) return;
    const cleanName = name
      .trim()
      .slice(0, VALIDATION_LIMITS.MAX_GROCERY_NAME_LENGTH);
    if (!cleanName) return;

    const itemId = generateSafeId('groc');
    const itemDocPath = `households/${hid}/groceryItems/${itemId}`;
    try {
      await setDoc(doc(db, 'households', hid, 'groceryItems', itemId), {
        id: itemId,
        name: cleanName,
        aisle: isGroceryAisle(aisle) ? aisle : inferGroceryAisle(cleanName),
        isChecked: false,
        sourceMealTitle: null,
        addedBy: (
          user?.email?.toLowerCase() || BOOTSTRAPPED_LEGACY_OWNER_EMAIL
        ).slice(0, VALIDATION_LIMITS.MAX_EMAIL_LENGTH),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, itemDocPath);
    }
  };

  const handleAddIngredientsToGroceries = async (
    ingredientsText: string,
    mealTitle: string
  ): Promise<{ added: number; skipped: number }> => {
    const hid = activeHouseholdIdRef.current;
    if (!hid) return { added: 0, skipped: 0 };

    const lines = parseIngredientsToGroceryLines(ingredientsText);
    if (lines.length === 0) return { added: 0, skipped: 0 };

    const existingActiveKeys = new Set(
      groceryItems
        .filter((i) => !i.isChecked)
        .map((i) => normalizeGroceryKey(i.name))
    );

    const toCreate: Array<{ id: string; name: string; aisle: GroceryAisle }> =
      [];
    let skipped = 0;
    for (const line of lines) {
      const key = normalizeGroceryKey(line);
      if (existingActiveKeys.has(key)) {
        skipped++;
        continue;
      }
      existingActiveKeys.add(key);
      toCreate.push({
        id: generateSafeId('groc'),
        name: line.slice(0, VALIDATION_LIMITS.MAX_GROCERY_NAME_LENGTH),
        aisle: inferGroceryAisle(line),
      });
    }

    if (toCreate.length === 0) {
      showToast('All ingredients are already on your Grocery List.');
      return { added: 0, skipped };
    }

    const cleanSource = mealTitle
      .trim()
      .slice(0, VALIDATION_LIMITS.MAX_SOURCE_MEAL_TITLE_LENGTH);
    const addedBy = (
      user?.email?.toLowerCase() || BOOTSTRAPPED_LEGACY_OWNER_EMAIL
    ).slice(0, VALIDATION_LIMITS.MAX_EMAIL_LENGTH);

    try {
      const batch = writeBatch(db);
      for (const item of toCreate) {
        batch.set(doc(db, 'households', hid, 'groceryItems', item.id), {
          id: item.id,
          name: item.name,
          aisle: item.aisle,
          isChecked: false,
          sourceMealTitle: cleanSource || null,
          addedBy,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();

      const createdIds = toCreate.map((i) => i.id);
      const summaryMsg =
        skipped > 0
          ? `Added ${toCreate.length} ${
              toCreate.length === 1 ? 'item' : 'items'
            } to Groceries (${skipped} already on list).`
          : `Added ${toCreate.length} ${
              toCreate.length === 1 ? 'item' : 'items'
            } to Groceries.`;

      showToast(summaryMsg, {
        actionLabel: 'Undo',
        onAction: () => {
          const undoBatch = writeBatch(db);
          for (const id of createdIds) {
            undoBatch.delete(doc(db, 'households', hid, 'groceryItems', id));
          }
          void undoBatch.commit();
        },
      });
      return { added: toCreate.length, skipped };
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.WRITE,
        `households/${hid}/groceryItems`
      );
    }
  };

  const handleToggleGroceryItem = async (item: GroceryItem) => {
    const hid = activeHouseholdIdRef.current;
    if (!hid) return;
    const itemDocPath = `households/${hid}/groceryItems/${item.id}`;
    try {
      await updateDoc(doc(db, 'households', hid, 'groceryItems', item.id), {
        isChecked: !item.isChecked,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, itemDocPath);
    }
  };

  const handleUpdateGroceryItem = async (
    item: GroceryItem,
    updates: { name: string; aisle: GroceryAisle }
  ) => {
    const hid = activeHouseholdIdRef.current;
    if (!hid) return;
    const cleanName = updates.name
      .trim()
      .slice(0, VALIDATION_LIMITS.MAX_GROCERY_NAME_LENGTH);
    if (!cleanName) return;
    const itemDocPath = `households/${hid}/groceryItems/${item.id}`;
    try {
      await updateDoc(doc(db, 'households', hid, 'groceryItems', item.id), {
        name: cleanName,
        aisle: isGroceryAisle(updates.aisle) ? updates.aisle : item.aisle,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, itemDocPath);
    }
  };

  const handleDeleteGroceryItem = async (item: GroceryItem) => {
    const hid = activeHouseholdIdRef.current;
    if (!hid) return;
    const itemDocPath = `households/${hid}/groceryItems/${item.id}`;
    try {
      await deleteDoc(doc(db, 'households', hid, 'groceryItems', item.id));
      showToast(`Removed "${item.name}".`, {
        actionLabel: 'Undo',
        onAction: () => {
          void setDoc(doc(db, 'households', hid, 'groceryItems', item.id), {
            id: item.id,
            name: item.name.slice(0, VALIDATION_LIMITS.MAX_GROCERY_NAME_LENGTH),
            aisle: item.aisle,
            isChecked: item.isChecked,
            sourceMealTitle: item.sourceMealTitle
              ? item.sourceMealTitle.slice(
                  0,
                  VALIDATION_LIMITS.MAX_SOURCE_MEAL_TITLE_LENGTH
                )
              : null,
            addedBy: (
              item.addedBy ||
              user?.email?.toLowerCase() ||
              BOOTSTRAPPED_LEGACY_OWNER_EMAIL
            ).slice(0, VALIDATION_LIMITS.MAX_EMAIL_LENGTH),
            createdAt: Timestamp.fromDate(item.createdAt),
            updatedAt: serverTimestamp(),
          });
        },
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, itemDocPath);
    }
  };

  const handleClearCheckedGroceries = async () => {
    const hid = activeHouseholdIdRef.current;
    if (!hid) return;
    const checked = groceryItems.filter((i) => i.isChecked);
    if (checked.length === 0) return;

    try {
      const batch = writeBatch(db);
      for (const item of checked) {
        batch.delete(doc(db, 'households', hid, 'groceryItems', item.id));
      }
      await batch.commit();
      showToast(
        `Cleared ${checked.length} checked ${
          checked.length === 1 ? 'item' : 'items'
        }.`,
        {
          actionLabel: 'Undo',
          onAction: () => {
            const restoreBatch = writeBatch(db);
            for (const item of checked) {
              restoreBatch.set(
                doc(db, 'households', hid, 'groceryItems', item.id),
                {
                  id: item.id,
                  name: item.name.slice(
                    0,
                    VALIDATION_LIMITS.MAX_GROCERY_NAME_LENGTH
                  ),
                  aisle: item.aisle,
                  isChecked: true,
                  sourceMealTitle: item.sourceMealTitle
                    ? item.sourceMealTitle.slice(
                        0,
                        VALIDATION_LIMITS.MAX_SOURCE_MEAL_TITLE_LENGTH
                      )
                    : null,
                  addedBy: (
                    item.addedBy ||
                    user?.email?.toLowerCase() ||
                    BOOTSTRAPPED_LEGACY_OWNER_EMAIL
                  ).slice(0, VALIDATION_LIMITS.MAX_EMAIL_LENGTH),
                  createdAt: Timestamp.fromDate(item.createdAt),
                  updatedAt: serverTimestamp(),
                }
              );
            }
            void restoreBatch.commit();
          },
        }
      );
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.DELETE,
        `households/${hid}/groceryItems`
      );
    }
  };

  // Owner-only Primary Calendar cache helpers (strictly isolated to userProfiles/{uid}/primaryCalendarCache)
  const writePrimaryCalendarCacheDoc = useCallback(
    async (
      uid: string,
      eventIdToCache: string,
      summary: string,
      description: string,
      dueDateVal: Date,
      isAllDay: boolean,
      updatedDate: Date
    ) => {
      const cacheDocId = sanitizeCalendarCacheDocId(eventIdToCache);
      try {
        await setDoc(
          doc(db, 'userProfiles', uid, 'primaryCalendarCache', cacheDocId),
          buildCalendarCacheDocPayload({
            docId: cacheDocId,
            ownerUid: uid,
            googleEventId: eventIdToCache,
            calendarId: 'primary',
            summary,
            description,
            start: dueDateVal,
            end: computeEventEndDate(dueDateVal, isAllDay),
            isAllDay,
            htmlLink: null,
            updated: updatedDate,
          })
        );
      } catch {
        // Non-blocking cache write; next Sync Now will reconcile
      }
    },
    []
  );

  const deletePrimaryCalendarCacheDoc = useCallback(
    async (uid: string, eventIdToRemove: string) => {
      try {
        await deleteDoc(
          doc(
            db,
            'userProfiles',
            uid,
            'primaryCalendarCache',
            sanitizeCalendarCacheDocId(eventIdToRemove)
          )
        );
      } catch {
        // Non-blocking cache cleanup
      }
    },
    []
  );

  // Batch sync pending household shared-task changes onto the signed-in member's Primary Google Calendar (after explicit user confirmation)
  const handleSyncPendingPrimaryTasks = useCallback(async () => {
    const hid = activeHouseholdIdRef.current;
    if (!hid || !user?.uid) return;
    if (pendingPrimarySync.totalCount === 0) return;

    const token = await ensureWorkspaceToken({
      interactive: true,
      forceConsent: false,
    });
    if (!token) return;

    setIsSyncingPrimaryPending(true);
    setWorkspaceError(null);

    const currentSettings = settingsRef.current;
    const currentMembers = membersRef.current;
    let added = 0;
    let updated = 0;
    let removed = 0;
    let failed = 0;
    let firstError: unknown = null;

    try {
      for (const task of pendingPrimarySync.toCreate) {
        if (!task.dueDate) continue;
        try {
          const eventId = await createCalendarEvent(
            token,
            'primary',
            task,
            currentSettings,
            currentMembers
          );
          if (eventId) {
            await setDoc(
              doc(db, 'userProfiles', user.uid, 'primaryCalendarLinks', task.id),
              {
                taskId: task.id,
                householdId: hid,
                ownerUid: user.uid,
                googleEventId: eventId.slice(0, 256),
                lastSyncedTaskUpdatedAt: Timestamp.fromDate(task.updatedAt),
                updatedAt: serverTimestamp(),
              }
            );
            await writePrimaryCalendarCacheDoc(
              user.uid,
              eventId,
              task.title,
              task.description || '',
              task.dueDate,
              task.isAllDay,
              new Date()
            );
            added++;
          }
        } catch (err) {
          failed++;
          if (!firstError) firstError = err;
        }
      }

      for (const { task, link } of pendingPrimarySync.toUpdate) {
        if (!task.dueDate) continue;
        try {
          const eventId = await updateCalendarEvent(
            token,
            'primary',
            link.googleEventId,
            task,
            currentSettings,
            currentMembers
          );
          if (eventId) {
            await setDoc(
              doc(db, 'userProfiles', user.uid, 'primaryCalendarLinks', task.id),
              {
                taskId: task.id,
                householdId: hid,
                ownerUid: user.uid,
                googleEventId: eventId.slice(0, 256),
                lastSyncedTaskUpdatedAt: Timestamp.fromDate(task.updatedAt),
                updatedAt: serverTimestamp(),
              }
            );
            await writePrimaryCalendarCacheDoc(
              user.uid,
              eventId,
              task.title,
              task.description || '',
              task.dueDate,
              task.isAllDay,
              new Date()
            );
            updated++;
          }
        } catch (err) {
          failed++;
          if (!firstError) firstError = err;
        }
      }

      for (const link of pendingPrimarySync.toDelete) {
        try {
          await deleteCalendarEvent(token, 'primary', link.googleEventId);
          await deleteDoc(
            doc(
              db,
              'userProfiles',
              user.uid,
              'primaryCalendarLinks',
              link.taskId
            )
          );
          await deletePrimaryCalendarCacheDoc(user.uid, link.googleEventId);
          removed++;
        } catch (err) {
          failed++;
          if (!firstError) firstError = err;
        }
      }

      if (firstError) {
        captureWorkspaceError(firstError, () => handleSyncPendingPrimaryTasks());
      }

      const parts: string[] = [];
      if (added > 0) parts.push(`${added} added`);
      if (updated > 0) parts.push(`${updated} updated`);
      if (removed > 0) parts.push(`${removed} removed`);

      if (parts.length > 0 && failed === 0) {
        showToast(`Primary Calendar synced (${parts.join(', ')}).`);
      } else if (parts.length > 0 && failed > 0) {
        showToast(
          `Partially synced Primary Calendar (${parts.join(', ')}; ${failed} failed).`,
          { durationMs: 5500 }
        );
      } else if (failed > 0) {
        showToast(
          'Could not sync changes to your Primary Calendar — see details above.',
          { durationMs: 5500 }
        );
      }
    } finally {
      setIsSyncingPrimaryPending(false);
    }
  }, [
    user?.uid,
    pendingPrimarySync,
    ensureWorkspaceToken,
    writePrimaryCalendarCacheDoc,
    deletePrimaryCalendarCacheDoc,
    captureWorkspaceError,
    showToast,
  ]);

  // Calendar -> App Two-Way Sync (Shared Calendar mode OR owner-isolated Primary Calendars mode)
  const performCalendarSync = useCallback(
    async (tokenOverride?: string) => {
      const hid = activeHouseholdIdRef.current;
      if (!hid) return;

      const token =
        tokenOverride ||
        (await ensureWorkspaceToken({
          interactive: true,
          forceConsent: false,
        }));
      if (!token) {
        return;
      }

      const mode: HouseholdCalendarMode =
        settingsRef.current.calendarMode === 'primary' ? 'primary' : 'shared';

      const syncPrimaryCalendar = async () => {
        if (!user?.uid) return;
        const uid = user.uid;
        const syncTokenStorageKey = `clay_st_primary_cal_sync_token_${uid}`;
        const existingPrimaryDocs = primaryCachedCalendarDocsRef.current;
        const storedSyncToken =
          existingPrimaryDocs.length > 0
            ? localStorage.getItem(syncTokenStorageKey)
            : null;

        setIsSyncingCalendar(true);
        setWorkspaceError(null);

        try {
          const result = await syncCalendarEvents(
            token,
            'primary',
            storedSyncToken
          );

          if (result.nextSyncToken) {
            localStorage.setItem(syncTokenStorageKey, result.nextSyncToken);
          }

          // Persist synced personal Primary Calendar events strictly to userProfiles/{uid}/primaryCalendarCache
          await commitCalendarCacheSyncBatch({
            events: result.events,
            deletedEventIds: result.deletedEventIds,
            existingDocs: existingPrimaryDocs,
            isFullWindowSync: !storedSyncToken || result.didFullWindowRecovery,
            calendarId: 'primary',
            ownerUid: uid,
            getDocRef: (docId) =>
              doc(db, 'userProfiles', uid, 'primaryCalendarCache', docId),
            errorPath: `userProfiles/${uid}/primaryCalendarCache`,
          });

          // Pre-index linked tasks & primary links for O(1) reconciliation lookups
          const tasksById = new Map<string, HouseholdTask>();
          for (const t of tasksRef.current) {
            if (!tasksById.has(t.id)) tasksById.set(t.id, t);
          }
          const privateTasksByEventId = new Map<string, HouseholdTask>();
          for (const t of privateTasksRef.current) {
            if (t.calendarEventId && !privateTasksByEventId.has(t.calendarEventId)) {
              privateTasksByEventId.set(t.calendarEventId, t);
            }
          }
          const linksByEventId = new Map<string, PrimaryCalendarLink>();
          for (const l of primaryCalendarLinksRef.current) {
            if (l.householdId === hid && !linksByEventId.has(l.googleEventId)) {
              linksByEventId.set(l.googleEventId, l);
            }
          }
          const currentSettings = settingsRef.current;
          const currentMembers = membersRef.current;

          for (const ev of result.events) {
            // 1) Check linked Private Task
            const linkedPriv = privateTasksByEventId.get(ev.id);
            if (
              linkedPriv &&
              ev.updated.getTime() > linkedPriv.updatedAt.getTime() + 5000
            ) {
              const parsedMeta = parseCalendarDescription(
                ev.description,
                currentSettings,
                currentMembers
              );
              const privDocPath = `userProfiles/${uid}/privateTasks/${linkedPriv.id}`;
              try {
                await updateDoc(
                  doc(db, 'userProfiles', uid, 'privateTasks', linkedPriv.id),
                  {
                    title: ev.summary.slice(
                      0,
                      VALIDATION_LIMITS.MAX_TITLE_LENGTH
                    ),
                    description: parsedMeta.cleanDescription.slice(
                      0,
                      VALIDATION_LIMITS.MAX_DESCRIPTION_LENGTH
                    ),
                    nextStep: (
                      parsedMeta.nextStep ||
                      linkedPriv.nextStep ||
                      ''
                    ).slice(0, VALIDATION_LIMITS.MAX_NEXT_STEP_LENGTH),
                    dueDate: Timestamp.fromDate(ev.start),
                    isAllDay: ev.isAllDay,
                    updatedAt: Timestamp.fromDate(ev.updated),
                  }
                );
              } catch (err) {
                handleFirestoreError(err, OperationType.UPDATE, privDocPath);
              }
              continue;
            }

            // 2) Check linked Shared Task via primaryCalendarLinks
            const link = linksByEventId.get(ev.id);
            if (!link) continue;
            const linkedSharedTask = tasksById.get(link.taskId);
            if (!linkedSharedTask) continue;

            if (
              ev.updated.getTime() >
              linkedSharedTask.updatedAt.getTime() + 5000
            ) {
              const parsedMeta = parseCalendarDescription(
                ev.description,
                currentSettings,
                currentMembers
              );
              const taskDocPath = `households/${hid}/tasks/${linkedSharedTask.id}`;
              try {
                await updateDoc(
                  doc(db, 'households', hid, 'tasks', linkedSharedTask.id),
                  {
                    title: ev.summary.slice(
                      0,
                      VALIDATION_LIMITS.MAX_TITLE_LENGTH
                    ),
                    description: parsedMeta.cleanDescription.slice(
                      0,
                      VALIDATION_LIMITS.MAX_DESCRIPTION_LENGTH
                    ),
                    nextStep: (
                      parsedMeta.nextStep ||
                      linkedSharedTask.nextStep ||
                      ''
                    ).slice(0, VALIDATION_LIMITS.MAX_NEXT_STEP_LENGTH),
                    assignee: parsedMeta.assignee || linkedSharedTask.assignee,
                    dueDate: Timestamp.fromDate(ev.start),
                    isAllDay: ev.isAllDay,
                    updatedAt: Timestamp.fromDate(ev.updated),
                  }
                );
                await setDoc(
                  doc(
                    db,
                    'userProfiles',
                    uid,
                    'primaryCalendarLinks',
                    linkedSharedTask.id
                  ),
                  {
                    taskId: linkedSharedTask.id,
                    householdId: hid,
                    ownerUid: uid,
                    googleEventId: ev.id.slice(0, 256),
                    lastSyncedTaskUpdatedAt: Timestamp.fromDate(ev.updated),
                    updatedAt: serverTimestamp(),
                  }
                );
              } catch (err) {
                handleFirestoreError(err, OperationType.UPDATE, taskDocPath);
              }
            }
          }

          // Handle remotely deleted Primary Calendar events
          for (const deletedId of result.deletedEventIds) {
            const linkedPriv = privateTasksByEventId.get(deletedId);
            if (linkedPriv) {
              const privDocPath = `userProfiles/${uid}/privateTasks/${linkedPriv.id}`;
              try {
                await updateDoc(
                  doc(db, 'userProfiles', uid, 'privateTasks', linkedPriv.id),
                  {
                    calendarEventId: null,
                    updatedAt: Timestamp.now(),
                  }
                );
              } catch (err) {
                handleFirestoreError(err, OperationType.UPDATE, privDocPath);
              }
            }

            const link = linksByEventId.get(deletedId);
            if (link) {
              try {
                await deleteDoc(
                  doc(
                    db,
                    'userProfiles',
                    uid,
                    'primaryCalendarLinks',
                    link.taskId
                  )
                );
              } catch {
                // Non-blocking link cleanup
              }
            }
          }

          setLastCalendarSyncAt(new Date());
        } catch (err) {
          captureWorkspaceError(err, () => performCalendarSync());
        } finally {
          setIsSyncingCalendar(false);
        }
      };

      const syncSharedCalendar = async () => {
        const calId = settingsRef.current.sharedCalendarId || 'primary';
        const syncTokenStorageKey = `clay_st_cal_sync_token_${hid}_${calId}`;
        const existingCacheDocsForCal = cachedCalendarDocsRef.current.filter(
          (d) => d.calendarId === calId
        );
        // Force an initial full-window sync if Firestore calendarCache has no docs yet for this calendar
        const storedSyncToken =
          existingCacheDocsForCal.length > 0
            ? localStorage.getItem(syncTokenStorageKey)
            : null;

        setIsSyncingCalendar(true);
        setWorkspaceError(null);

        try {
          const result = await syncCalendarEvents(token, calId, storedSyncToken);

          if (result.nextSyncToken) {
            localStorage.setItem(syncTokenStorageKey, result.nextSyncToken);
          }

          // Persist synced events & deletions to Firestore calendarCache for instant reload
          await commitCalendarCacheSyncBatch({
            events: result.events,
            deletedEventIds: result.deletedEventIds,
            existingDocs: existingCacheDocsForCal,
            isFullWindowSync: !storedSyncToken || result.didFullWindowRecovery,
            calendarId: calId,
            getDocRef: (docId) =>
              doc(db, 'households', hid, 'calendarCache', docId),
            errorPath: `households/${hid}/calendarCache`,
          });

          // Pre-index shared tasks by calendarEventId for O(1) reconciliation lookups
          const tasksByEventId = new Map<string, HouseholdTask>();
          for (const t of tasksRef.current) {
            if (t.calendarEventId && !tasksByEventId.has(t.calendarEventId)) {
              tasksByEventId.set(t.calendarEventId, t);
            }
          }
          const currentSettings = settingsRef.current;
          const currentMembers = membersRef.current;

          for (const ev of result.events) {
            const linkedTask = tasksByEventId.get(ev.id);
            if (!linkedTask) continue;

            if (ev.updated.getTime() > linkedTask.updatedAt.getTime() + 5000) {
              const parsedMeta = parseCalendarDescription(
                ev.description,
                currentSettings,
                currentMembers
              );
              const taskDocPath = `households/${hid}/tasks/${linkedTask.id}`;
              try {
                await updateDoc(doc(db, 'households', hid, 'tasks', linkedTask.id), {
                  title: ev.summary.slice(0, VALIDATION_LIMITS.MAX_TITLE_LENGTH),
                  description: parsedMeta.cleanDescription.slice(
                    0,
                    VALIDATION_LIMITS.MAX_DESCRIPTION_LENGTH
                  ),
                  nextStep: (parsedMeta.nextStep || linkedTask.nextStep || '').slice(
                    0,
                    VALIDATION_LIMITS.MAX_NEXT_STEP_LENGTH
                  ),
                  assignee: parsedMeta.assignee || linkedTask.assignee,
                  dueDate: Timestamp.fromDate(ev.start),
                  isAllDay: ev.isAllDay,
                  updatedAt: Timestamp.fromDate(ev.updated),
                });
              } catch (err) {
                handleFirestoreError(err, OperationType.UPDATE, taskDocPath);
              }
            }
          }

          // Unlink any tasks whose Calendar event was deleted remotely
          for (const deletedId of result.deletedEventIds) {
            const linkedTask = tasksByEventId.get(deletedId);
            if (linkedTask) {
              const taskDocPath = `households/${hid}/tasks/${linkedTask.id}`;
              try {
                await updateDoc(doc(db, 'households', hid, 'tasks', linkedTask.id), {
                  calendarEventId: null,
                  updatedAt: Timestamp.now(),
                });
              } catch (err) {
                handleFirestoreError(err, OperationType.UPDATE, taskDocPath);
              }
            }
          }

          // Targeted two-way sync for linked Private Tasks on user's Primary Calendar
          if (user?.uid) {
            const linkedPrivateTasks = privateTasksRef.current.filter((t) =>
              Boolean(t.calendarEventId)
            );
            for (const privTask of linkedPrivateTasks) {
              if (!privTask.calendarEventId) continue;
              const privDocPath = `userProfiles/${user.uid}/privateTasks/${privTask.id}`;
              try {
                const { event: primaryEv, deleted } = await getCalendarEventById(
                  token,
                  'primary',
                  privTask.calendarEventId
                );
                if (deleted) {
                  try {
                    await updateDoc(
                      doc(db, 'userProfiles', user.uid, 'privateTasks', privTask.id),
                      {
                        calendarEventId: null,
                        updatedAt: Timestamp.now(),
                      }
                    );
                  } catch (err) {
                    handleFirestoreError(err, OperationType.UPDATE, privDocPath);
                  }
                } else if (
                  primaryEv &&
                  primaryEv.updated.getTime() > privTask.updatedAt.getTime() + 5000
                ) {
                  const parsedMeta = parseCalendarDescription(
                    primaryEv.description,
                    currentSettings,
                    currentMembers
                  );
                  try {
                    await updateDoc(
                      doc(db, 'userProfiles', user.uid, 'privateTasks', privTask.id),
                      {
                        title: primaryEv.summary.slice(
                          0,
                          VALIDATION_LIMITS.MAX_TITLE_LENGTH
                        ),
                        description: parsedMeta.cleanDescription.slice(
                          0,
                          VALIDATION_LIMITS.MAX_DESCRIPTION_LENGTH
                        ),
                        nextStep: (
                          parsedMeta.nextStep ||
                          privTask.nextStep ||
                          ''
                        ).slice(0, VALIDATION_LIMITS.MAX_NEXT_STEP_LENGTH),
                        dueDate: Timestamp.fromDate(primaryEv.start),
                        isAllDay: primaryEv.isAllDay,
                        updatedAt: Timestamp.fromDate(primaryEv.updated),
                      }
                    );
                  } catch (err) {
                    handleFirestoreError(err, OperationType.UPDATE, privDocPath);
                  }
                }
              } catch (privCalErr) {
                if (
                  privCalErr instanceof WorkspaceApiError &&
                  (privCalErr.info.reason === 'auth_expired' ||
                    privCalErr.info.reason === 'insufficient_scopes')
                ) {
                  throw privCalErr;
                }
                console.warn(
                  'Skipped targeted Primary Calendar check for private task:',
                  privTask.id,
                  privCalErr
                );
              }
            }
          }

          const nowSynced = new Date();
          setLastCalendarSyncAt(nowSynced);
          try {
            await updateDoc(doc(db, 'households', hid), {
              lastCalendarSyncAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } catch (err) {
            handleFirestoreError(err, OperationType.UPDATE, `households/${hid}`);
          }
        } catch (err) {
          captureWorkspaceError(err, () => performCalendarSync());
        } finally {
          setIsSyncingCalendar(false);
        }
      };

      if (mode === 'primary') {
        await syncPrimaryCalendar();
      } else {
        await syncSharedCalendar();
      }
    },
    [ensureWorkspaceToken, captureWorkspaceError, user?.uid]
  );

  // Sync on launch (and on calendarMode switch) once household, tasks, and access token are available
  const didInitialCalendarSyncRef = useRef<string | null>(null);
  useEffect(() => {
    const syncKey = activeHouseholdId
      ? `${activeHouseholdId}:${activeCalendarMode}`
      : null;
    if (
      authReady &&
      activeHouseholdId &&
      syncKey &&
      householdLoaded &&
      tasksLoaded &&
      accessToken &&
      !holdOnboardingSummary &&
      didInitialCalendarSyncRef.current !== syncKey
    ) {
      didInitialCalendarSyncRef.current = syncKey;
      void performCalendarSync(accessToken);
    }
  }, [
    authReady,
    activeHouseholdId,
    activeCalendarMode,
    householdLoaded,
    tasksLoaded,
    accessToken,
    holdOnboardingSummary,
    performCalendarSync,
  ]);

  // Run Google Drive JSON Backup (manual & automatic daily check)
  const handleRunDriveBackup = useCallback(
    async (isSilentAuto = false) => {
      const hid = activeHouseholdIdRef.current;
      const currentHousehold = householdRef.current;
      if (!hid || !currentHousehold) return;

      const token = await ensureWorkspaceToken({
        interactive: !isSilentAuto,
        forceConsent: false,
      });
      if (!token) {
        return;
      }

      setIsBackingUp(true);
      if (!isSilentAuto) setWorkspaceError(null);

      try {
        const res = await runDriveBackup(
          token,
          currentHousehold.sharedDriveFolderId,
          tasksRef.current,
          user?.email || BOOTSTRAPPED_LEGACY_OWNER_EMAIL,
          currentHousehold,
          membersRef.current,
          mealPlansRef.current,
          groceryItemsRef.current
        );

        const householdDocPath = `households/${hid}`;
        try {
          await updateDoc(doc(db, 'households', hid), {
            lastBackupAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, householdDocPath);
        }

        showToast(
          `Backed up ${tasksRef.current.length} tasks, ${mealPlansRef.current.length} meals, and ${groceryItemsRef.current.length} grocery items to Drive.`
        );
      } catch (err) {
        if (!isSilentAuto) {
          captureWorkspaceError(err, () => handleRunDriveBackup(false));
        }
      } finally {
        setIsBackingUp(false);
      }
    },
    [ensureWorkspaceToken, user?.email, captureWorkspaceError, showToast]
  );

  // Instant Local .json Backup Download (for Vercel portability / offline archive)
  const handleDownloadLocalBackup = () => {
    const payload = buildBackupPayload(
      householdRef.current,
      membersRef.current,
      tasksRef.current,
      user?.email || BOOTSTRAPPED_LEGACY_OWNER_EMAIL,
      mealPlansRef.current,
      groceryItemsRef.current
    );
    const fileName = downloadBackupJsonFile(payload);
    showToast(
      `Downloaded ${fileName} (${payload.tasks.length} tasks, ${
        payload.mealPlans?.length || 0
      } meals, ${payload.groceryItems?.length || 0} groceries).`
    );
  };

  // Optional automatic daily backup check while the web app is open
  useEffect(() => {
    if (
      !authReady ||
      !activeHouseholdId ||
      !householdLoaded ||
      !tasksLoaded ||
      !accessToken ||
      !household?.autoDailyBackup
    ) {
      return;
    }

    const checkAndRunDailyBackup = () => {
      const last = householdRef.current?.lastBackupAt;
      const twentyFourHoursMs = 24 * 60 * 60 * 1000;
      if (!last || Date.now() - last.getTime() >= twentyFourHoursMs) {
        void handleRunDriveBackup(true);
      }
    };

    checkAndRunDailyBackup();
    const interval = setInterval(checkAndRunDailyBackup, 30 * 60 * 1000);
    return () => clearInterval(interval);
  }, [
    authReady,
    activeHouseholdId,
    householdLoaded,
    tasksLoaded,
    accessToken,
    household?.autoDailyBackup,
    handleRunDriveBackup,
  ]);

  // Create or Update Task (Shared or Private) + App -> Calendar Two-Way Sync (Shared & Primary modes)
  const handleSaveTask = async (
    taskData: Omit<HouseholdTask, 'createdAt' | 'updatedAt'>,
    syncWithCalendar: boolean
  ) => {
    const hid = activeHouseholdIdRef.current;
    if (!hid || !user?.uid) return;

    const cleanId = sanitizeTaskId(taskData.id);
    const existingShared = tasks.find((t) => t.id === cleanId);
    const existingPrivate = privateTasks.find((t) => t.id === cleanId);
    const existingTask = existingShared || existingPrivate;
    const wasPrivate = Boolean(existingPrivate);
    const isNowPrivate = Boolean(taskData.isPrivate);
    const privacyChanged = Boolean(existingTask && wasPrivate !== isNowPrivate);
    const isPrimaryMode = householdSettings.calendarMode === 'primary';

    const ownerEmail =
      user.email?.toLowerCase() || BOOTSTRAPPED_LEGACY_OWNER_EMAIL;
    const effectiveAssignee = isNowPrivate ? ownerEmail : taskData.assignee;

    const nowDate = new Date();
    const userPrimaryLink = primaryLinksByTaskId.get(cleanId) || null;
    const existingPrimaryEventId = wasPrivate
      ? existingPrivate?.calendarEventId || taskData.calendarEventId || null
      : userPrimaryLink?.googleEventId || null;

    const wantsCalendarSync = Boolean(syncWithCalendar && taskData.dueDate);
    const wantsCalendarUnlink = isPrimaryMode
      ? Boolean(existingPrimaryEventId && (!syncWithCalendar || !taskData.dueDate))
      : Boolean(
          taskData.calendarEventId && (!syncWithCalendar || !taskData.dueDate)
        );

    const token =
      wantsCalendarSync || wantsCalendarUnlink
        ? await ensureWorkspaceToken({
            interactive: true,
            forceConsent: false,
          })
        : null;

    const sharedCalId = householdSettings.sharedCalendarId || 'primary';
    const sourceCalId = wasPrivate ? 'primary' : sharedCalId;
    const destCalId = isNowPrivate ? 'primary' : sharedCalId;
    const isDistinctCal = sourceCalId !== destCalId;

    let nextSharedCalendarEventId: string | null = isPrimaryMode
      ? privacyChanged
        ? null
        : existingShared?.calendarEventId || null
      : taskData.calendarEventId;
    let nextPrivateCalendarEventId: string | null = isPrimaryMode
      ? existingPrimaryEventId
      : taskData.calendarEventId;
    let nextPrimaryLinkAction:
      | { type: 'none' }
      | { type: 'set'; googleEventId: string }
      | { type: 'delete' } = { type: 'none' };

    let calendarOutcome:
      | 'none'
      | 'synced'
      | 'moved_to_primary'
      | 'moved_to_shared'
      | 'removed'
      | 'skipped_no_token'
      | 'failed' = 'none';

    const fullTaskForCalendar: HouseholdTask = {
      ...taskData,
      id: cleanId,
      assignee: effectiveAssignee,
      isPrivate: isNowPrivate,
      ownerUid: isNowPrivate ? user.uid : null,
      householdId: hid,
      createdAt: existingTask?.createdAt || nowDate,
      updatedAt: nowDate,
    };

    const writeSharedCalendarCache = async (
      eventIdToCache: string,
      dueDateVal: Date
    ) => {
      const cacheDocId = sanitizeCalendarCacheDocId(eventIdToCache);
      try {
        await setDoc(
          doc(db, 'households', hid, 'calendarCache', cacheDocId),
          buildCalendarCacheDocPayload({
            docId: cacheDocId,
            googleEventId: eventIdToCache,
            calendarId: sharedCalId,
            summary: taskData.title,
            description: taskData.description || '',
            start: dueDateVal,
            end: computeEventEndDate(dueDateVal, taskData.isAllDay),
            isAllDay: taskData.isAllDay,
            htmlLink: null,
            updated: nowDate,
          })
        );
      } catch {
        // Non-blocking cache write; next Sync Now will reconcile
      }
    };

    const deleteSharedCalendarCache = async (eventIdToRemove: string) => {
      try {
        await deleteDoc(
          doc(
            db,
            'households',
            hid,
            'calendarCache',
            sanitizeCalendarCacheDocId(eventIdToRemove)
          )
        );
      } catch {
        // Non-blocking cache cleanup
      }
    };

    if (isPrimaryMode) {
      // In Primary Calendars mode, both private and shared tasks sync onto the user's own 'primary' calendar.
      // Shared tasks track the user's own event ID in userProfiles/{uid}/primaryCalendarLinks/{taskId}, NEVER on the shared task doc.
      if (wantsCalendarSync || wantsCalendarUnlink) {
        if (!token) {
          calendarOutcome = 'skipped_no_token';
        } else {
          try {
            if (wantsCalendarSync && taskData.dueDate) {
              const syncedEventId = existingPrimaryEventId
                ? await updateCalendarEvent(
                    token,
                    'primary',
                    existingPrimaryEventId,
                    fullTaskForCalendar,
                    householdSettings,
                    members
                  )
                : await createCalendarEvent(
                    token,
                    'primary',
                    fullTaskForCalendar,
                    householdSettings,
                    members
                  );
              calendarOutcome = 'synced';

              if (syncedEventId) {
                await writePrimaryCalendarCacheDoc(
                  user.uid,
                  syncedEventId,
                  taskData.title,
                  taskData.description || '',
                  taskData.dueDate,
                  taskData.isAllDay,
                  nowDate
                );
                if (isNowPrivate) {
                  nextPrivateCalendarEventId = syncedEventId;
                  if (userPrimaryLink) {
                    nextPrimaryLinkAction = { type: 'delete' };
                  }
                } else {
                  nextPrimaryLinkAction = {
                    type: 'set',
                    googleEventId: syncedEventId,
                  };
                }
              }
            } else if (wantsCalendarUnlink && existingPrimaryEventId) {
              await deleteCalendarEvent(token, 'primary', existingPrimaryEventId);
              await deletePrimaryCalendarCacheDoc(
                user.uid,
                existingPrimaryEventId
              );
              calendarOutcome = 'removed';
              nextPrivateCalendarEventId = null;
              if (userPrimaryLink) {
                nextPrimaryLinkAction = { type: 'delete' };
              }
            }
          } catch (calErr) {
            calendarOutcome = 'failed';
            captureWorkspaceError(calErr);
          }
        }
      } else if (privacyChanged) {
        if (!wasPrivate && isNowPrivate) {
          nextPrivateCalendarEventId = userPrimaryLink?.googleEventId || null;
          if (userPrimaryLink) {
            nextPrimaryLinkAction = { type: 'delete' };
          }
        } else if (wasPrivate && !isNowPrivate) {
          if (existingPrivate?.calendarEventId) {
            nextPrimaryLinkAction = {
              type: 'set',
              googleEventId: existingPrivate.calendarEventId,
            };
          }
          nextSharedCalendarEventId = null;
        }
      }
    } else if (wantsCalendarSync || wantsCalendarUnlink) {
      let nextCalendarEventId = taskData.calendarEventId;
      if (!token) {
        calendarOutcome = 'skipped_no_token';
      } else {
        try {
          if (wantsCalendarSync && taskData.dueDate) {
            if (privacyChanged && nextCalendarEventId && isDistinctCal) {
              // Move across calendars safely via create-then-delete
              const oldEventId = nextCalendarEventId;
              nextCalendarEventId = await createCalendarEvent(
                token,
                destCalId,
                fullTaskForCalendar,
                householdSettings,
                members
              );
              try {
                await deleteCalendarEvent(token, sourceCalId, oldEventId);
              } catch {
                // Old event may already have been deleted externally
              }
              if (!wasPrivate && isNowPrivate) {
                await deleteSharedCalendarCache(oldEventId);
                calendarOutcome = 'moved_to_primary';
              } else {
                if (nextCalendarEventId) {
                  await writeSharedCalendarCache(
                    nextCalendarEventId,
                    taskData.dueDate
                  );
                }
                calendarOutcome = 'moved_to_shared';
              }
            } else {
              if (nextCalendarEventId) {
                nextCalendarEventId = await updateCalendarEvent(
                  token,
                  destCalId,
                  nextCalendarEventId,
                  fullTaskForCalendar,
                  householdSettings,
                  members
                );
              } else {
                nextCalendarEventId = await createCalendarEvent(
                  token,
                  destCalId,
                  fullTaskForCalendar,
                  householdSettings,
                  members
                );
              }
              calendarOutcome = 'synced';

              // Only write shared household events into household calendarCache
              if (!isNowPrivate && nextCalendarEventId) {
                await writeSharedCalendarCache(
                  nextCalendarEventId,
                  taskData.dueDate
                );
              }
            }
          } else if (wantsCalendarUnlink && nextCalendarEventId) {
            const removedCalEventId = nextCalendarEventId;
            await deleteCalendarEvent(token, sourceCalId, removedCalEventId);
            nextCalendarEventId = null;
            calendarOutcome = 'removed';
            if (!wasPrivate) {
              await deleteSharedCalendarCache(removedCalEventId);
            }
          }
        } catch (calErr) {
          calendarOutcome = 'failed';
          captureWorkspaceError(calErr);
        }
      }
      nextSharedCalendarEventId = nextCalendarEventId;
      nextPrivateCalendarEventId = nextCalendarEventId;
    }

    const nowTs = Timestamp.fromDate(nowDate);
    const createdTs = existingTask
      ? Timestamp.fromDate(existingTask.createdAt)
      : nowTs;

    const sharedFirestorePayload = {
      id: cleanId,
      title: taskData.title.slice(0, VALIDATION_LIMITS.MAX_TITLE_LENGTH),
      description: (taskData.description || '').slice(
        0,
        VALIDATION_LIMITS.MAX_DESCRIPTION_LENGTH
      ),
      nextStep: (taskData.nextStep || '').slice(
        0,
        VALIDATION_LIMITS.MAX_NEXT_STEP_LENGTH
      ),
      assignee: effectiveAssignee,
      dueDate: taskData.dueDate ? Timestamp.fromDate(taskData.dueDate) : null,
      isAllDay: Boolean(taskData.isAllDay),
      subtasks: taskData.subtasks.slice(0, VALIDATION_LIMITS.MAX_SUBTASKS),
      attachments: taskData.attachments.slice(
        0,
        VALIDATION_LIMITS.MAX_ATTACHMENTS
      ),
      calendarEventId: nextSharedCalendarEventId || null,
      isCompleted: Boolean(taskData.isCompleted),
      createdBy: existingTask?.createdBy || ownerEmail,
      createdAt: createdTs,
      updatedAt: nowTs,
    };

    const privateFirestorePayload = {
      ...sharedFirestorePayload,
      calendarEventId: nextPrivateCalendarEventId || null,
      ownerUid: user.uid,
      householdId: hid,
      isPrivate: true,
    };

    const targetDocPath = isNowPrivate
      ? `userProfiles/${user.uid}/privateTasks/${cleanId}`
      : `households/${hid}/tasks/${cleanId}`;

    const primaryLinkRef = doc(
      db,
      'userProfiles',
      user.uid,
      'primaryCalendarLinks',
      cleanId
    );

    try {
      if (privacyChanged) {
        const batch = writeBatch(db);
        const sharedRef = doc(db, 'households', hid, 'tasks', cleanId);
        const privateRef = doc(
          db,
          'userProfiles',
          user.uid,
          'privateTasks',
          cleanId
        );
        if (isNowPrivate) {
          batch.set(privateRef, privateFirestorePayload);
          batch.delete(sharedRef);
        } else {
          batch.set(sharedRef, sharedFirestorePayload);
          batch.delete(privateRef);
        }
        if (nextPrimaryLinkAction.type === 'set') {
          batch.set(primaryLinkRef, {
            taskId: cleanId,
            householdId: hid,
            ownerUid: user.uid,
            googleEventId: nextPrimaryLinkAction.googleEventId.slice(0, 256),
            lastSyncedTaskUpdatedAt: nowTs,
            updatedAt: serverTimestamp(),
          });
        } else if (nextPrimaryLinkAction.type === 'delete') {
          batch.delete(primaryLinkRef);
        }
        await batch.commit();
      } else if (isNowPrivate) {
        const privateRef = doc(
          db,
          'userProfiles',
          user.uid,
          'privateTasks',
          cleanId
        );
        if (existingPrivate) {
          const {
            id: _id,
            ownerUid: _ou,
            householdId: _hh,
            isPrivate: _ip,
            createdBy: _cb,
            createdAt: _ca,
            ...updateFields
          } = privateFirestorePayload;
          await updateDoc(privateRef, updateFields);
        } else {
          await setDoc(privateRef, privateFirestorePayload);
        }
      } else {
        const sharedRef = doc(db, 'households', hid, 'tasks', cleanId);
        if (existingShared) {
          const { id: _id, createdBy: _cb, createdAt: _ca, ...updateFields } =
            sharedFirestorePayload;
          await updateDoc(sharedRef, updateFields);
        } else {
          await setDoc(sharedRef, sharedFirestorePayload);
        }

        if (nextPrimaryLinkAction.type === 'set') {
          await setDoc(primaryLinkRef, {
            taskId: cleanId,
            householdId: hid,
            ownerUid: user.uid,
            googleEventId: nextPrimaryLinkAction.googleEventId.slice(0, 256),
            lastSyncedTaskUpdatedAt: nowTs,
            updatedAt: serverTimestamp(),
          });
        } else if (nextPrimaryLinkAction.type === 'delete') {
          await deleteDoc(primaryLinkRef);
        }
      }

      if (calendarOutcome === 'moved_to_primary') {
        showToast('Task made private & event moved to your Primary Calendar.');
      } else if (calendarOutcome === 'moved_to_shared') {
        showToast('Task made shared & event moved to shared Google Calendar.');
      } else if (calendarOutcome === 'synced') {
        if (isNowPrivate) {
          showToast(
            existingTask
              ? 'Private task updated & synced to your Primary Calendar.'
              : 'Private task added & synced to your Primary Calendar.'
          );
        } else if (isPrimaryMode) {
          showToast(
            existingTask
              ? 'Task updated & synced to your Primary Calendar.'
              : 'Task added & synced to your Primary Calendar.'
          );
        } else {
          showToast(
            existingTask
              ? 'Task updated & synced to shared Google Calendar.'
              : 'Task added & synced to shared Google Calendar.'
          );
        }
      } else if (calendarOutcome === 'removed') {
        showToast(
          wasPrivate || isPrimaryMode
            ? 'Task updated & removed from your Primary Calendar.'
            : 'Task updated & removed from shared Google Calendar.'
        );
      } else if (calendarOutcome === 'skipped_no_token') {
        showToast(
          'Saved in Clay St only — Google session was not resumed for Calendar sync.',
          { durationMs: 5500 }
        );
      } else if (calendarOutcome === 'failed') {
        showToast(
          'Saved in Clay St, but Google Calendar sync failed — see details above.',
          { durationMs: 5500 }
        );
      } else if (privacyChanged) {
        showToast(
          isNowPrivate
            ? 'Task moved to your Private tasks.'
            : 'Task shared with your household.'
        );
      } else if (isNowPrivate) {
        showToast(existingTask ? 'Private task updated.' : 'Private task added.');
      } else {
        showToast(existingTask ? 'Task updated.' : 'New task added.');
      }
    } catch (err) {
      handleFirestoreError(
        err,
        existingTask ? OperationType.UPDATE : OperationType.CREATE,
        targetDocPath
      );
    }
  };

  // Toggle task completion inline (shared or private)
  const handleToggleTaskComplete = async (task: HouseholdTask) => {
    const hid = activeHouseholdIdRef.current;
    if (!hid) return;
    if (task.isPrivate && user?.uid) {
      const privDocPath = `userProfiles/${user.uid}/privateTasks/${task.id}`;
      try {
        await updateDoc(
          doc(db, 'userProfiles', user.uid, 'privateTasks', task.id),
          {
            isCompleted: !task.isCompleted,
            updatedAt: Timestamp.now(),
          }
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, privDocPath);
      }
      return;
    }

    const taskDocPath = `households/${hid}/tasks/${task.id}`;
    try {
      await updateDoc(doc(db, 'households', hid, 'tasks', task.id), {
        isCompleted: !task.isCompleted,
        updatedAt: Timestamp.now(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, taskDocPath);
    }
  };

  // Revert a claimed task back to Unclaimed (Undo action)
  const handleUndoClaim = async (task: HouseholdTask) => {
    const hid = activeHouseholdIdRef.current;
    if (!hid) return;
    const taskDocPath = `households/${hid}/tasks/${task.id}`;
    const nowDate = new Date();
    try {
      await updateDoc(doc(db, 'households', hid, 'tasks', task.id), {
        assignee: 'EITHER',
        updatedAt: Timestamp.fromDate(nowDate),
      });
      setSelectedTask((prev) =>
        prev && prev.id === task.id
          ? { ...prev, assignee: 'EITHER', updatedAt: nowDate }
          : prev
      );
      setPendingCalendarClaimTask((prev) =>
        prev && prev.id === task.id ? null : prev
      );
      showToast(`Returned "${task.title}" to Unclaimed.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, taskDocPath);
    }
  };

  // One-tap claim for an unclaimed task -> assigns directly to signed-in member's email
  const handleClaimTask = async (task: HouseholdTask) => {
    const hid = activeHouseholdIdRef.current;
    if (!hid || !user?.email) return;

    const targetAssignee = user.email.trim().toLowerCase();
    const myDisplayName = getAssigneeDisplayLabel(
      targetAssignee,
      householdSettings,
      members
    );
    const nowDate = new Date();
    const taskDocPath = `households/${hid}/tasks/${task.id}`;

    try {
      await updateDoc(doc(db, 'households', hid, 'tasks', task.id), {
        assignee: targetAssignee,
        updatedAt: Timestamp.fromDate(nowDate),
      });

      const updatedTask: HouseholdTask = {
        ...task,
        assignee: targetAssignee,
        updatedAt: nowDate,
      };

      setSelectedTask((prev) =>
        prev && prev.id === task.id ? updatedTask : prev
      );

      showToast(`Claimed "${task.title}" for ${myDisplayName}.`, {
        actionLabel: 'Undo',
        onAction: () => {
          void handleUndoClaim(updatedTask);
        },
        durationMs: 6000,
      });

      const hasLinkedCalendarEvent =
        activeCalendarMode === 'primary'
          ? primaryLinksByTaskId.has(task.id)
          : Boolean(task.calendarEventId);

      if (hasLinkedCalendarEvent) {
        setPendingCalendarClaimTask(updatedTask);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, taskDocPath);
    }
  };

  // Update linked Google Calendar event's [Assigned: ...] line after user confirms
  const handleConfirmCalendarClaimSync = async () => {
    const targetTask = pendingCalendarClaimTask;
    setPendingCalendarClaimTask(null);
    if (!targetTask || !targetTask.dueDate) return;

    const isPrimaryMode = activeCalendarMode === 'primary';
    const userLink = isPrimaryMode
      ? primaryLinksByTaskId.get(targetTask.id) || null
      : null;
    const targetEventId = isPrimaryMode
      ? userLink?.googleEventId || null
      : targetTask.calendarEventId;
    if (!targetEventId) return;

    const token = await ensureWorkspaceToken({
      interactive: true,
      forceConsent: false,
    });
    if (!token) return;

    try {
      const updatedEventId = await updateCalendarEvent(
        token,
        isPrimaryMode
          ? 'primary'
          : householdSettings.sharedCalendarId || 'primary',
        targetEventId,
        targetTask,
        householdSettings,
        members
      );
      if (isPrimaryMode && user?.uid && activeHouseholdIdRef.current) {
        const finalEventId = updatedEventId || targetEventId;
        await setDoc(
          doc(
            db,
            'userProfiles',
            user.uid,
            'primaryCalendarLinks',
            targetTask.id
          ),
          {
            taskId: targetTask.id,
            householdId: activeHouseholdIdRef.current,
            ownerUid: user.uid,
            googleEventId: finalEventId.slice(0, 256),
            lastSyncedTaskUpdatedAt: Timestamp.fromDate(targetTask.updatedAt),
            updatedAt: serverTimestamp(),
          }
        );
        await writePrimaryCalendarCacheDoc(
          user.uid,
          finalEventId,
          targetTask.title,
          targetTask.description || '',
          targetTask.dueDate,
          targetTask.isAllDay,
          new Date()
        );
        showToast('Updated assignee on your Primary Google Calendar.');
      } else {
        showToast('Updated assignee on shared Google Calendar.');
      }
    } catch (err) {
      captureWorkspaceError(err, () => handleConfirmCalendarClaimSync());
    }
  };

  // Delete Task (Shared or Private) + Linked Google Calendar Event
  const handleDeleteTask = async (
    task: HouseholdTask,
    removeCalendarEvent: boolean
  ) => {
    const hid = activeHouseholdIdRef.current;
    if (!hid) return;
    const isPrimaryMode = householdSettings.calendarMode === 'primary';
    const userLink =
      !task.isPrivate && isPrimaryMode
        ? primaryLinksByTaskId.get(task.id) || null
        : null;
    const targetEventId =
      task.isPrivate || !isPrimaryMode
        ? task.calendarEventId
        : userLink?.googleEventId || null;

    if (removeCalendarEvent && targetEventId) {
      const token = await ensureWorkspaceToken({
        interactive: true,
        forceConsent: false,
      });
      if (token) {
        const targetCalId =
          task.isPrivate || isPrimaryMode
            ? 'primary'
            : householdSettings.sharedCalendarId || 'primary';
        try {
          await deleteCalendarEvent(token, targetCalId, targetEventId);
          if (task.isPrivate || isPrimaryMode) {
            if (user?.uid) {
              await deletePrimaryCalendarCacheDoc(user.uid, targetEventId);
            }
          } else {
            try {
              await deleteDoc(
                doc(
                  db,
                  'households',
                  hid,
                  'calendarCache',
                  sanitizeCalendarCacheDocId(targetEventId)
                )
              );
            } catch {
              // Non-blocking cache cleanup
            }
          }
        } catch (calErr) {
          captureWorkspaceError(calErr);
        }
      }
    }

    if (task.isPrivate && user?.uid) {
      const privDocPath = `userProfiles/${user.uid}/privateTasks/${task.id}`;
      try {
        await deleteDoc(
          doc(db, 'userProfiles', user.uid, 'privateTasks', task.id)
        );
        showToast(`Deleted private task "${task.title}".`);
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, privDocPath);
      }
      return;
    }

    const taskDocPath = `households/${hid}/tasks/${task.id}`;
    try {
      await deleteDoc(doc(db, 'households', hid, 'tasks', task.id));
      if (userLink && user?.uid) {
        try {
          await deleteDoc(
            doc(db, 'userProfiles', user.uid, 'primaryCalendarLinks', task.id)
          );
        } catch {
          // Non-blocking link cleanup
        }
      }
      showToast(`Deleted "${task.title}".`);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, taskDocPath);
    }
  };

  // Track unlinked Google Calendar event into Firestore task (Private or Shared)
  const handleTrackCalendarEvent = async (
    ev: CalendarEventItem,
    targetPrivacy: 'private' | 'shared' = 'shared'
  ) => {
    const hid = activeHouseholdIdRef.current;
    if (!hid) return;

    const cleanId = sanitizeTaskId(
      `cal_${ev.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40)}_${Date.now()
        .toString(36)
        .slice(-4)}`
    );
    const parsed = parseCalendarDescription(
      ev.description,
      householdSettings,
      members
    );
    const nowTs = Timestamp.now();
    const ownerEmail =
      user?.email?.toLowerCase() || BOOTSTRAPPED_LEGACY_OWNER_EMAIL;

    if (targetPrivacy === 'private') {
      if (!user?.uid) return;
      const privDocPath = `userProfiles/${user.uid}/privateTasks/${cleanId}`;
      const privatePayload = {
        id: cleanId,
        ownerUid: user.uid,
        householdId: hid,
        isPrivate: true,
        title: (ev.summary || 'Calendar Event').slice(
          0,
          VALIDATION_LIMITS.MAX_TITLE_LENGTH
        ),
        description: (parsed.cleanDescription || '').slice(
          0,
          VALIDATION_LIMITS.MAX_DESCRIPTION_LENGTH
        ),
        nextStep: (parsed.nextStep || '').slice(
          0,
          VALIDATION_LIMITS.MAX_NEXT_STEP_LENGTH
        ),
        assignee: ownerEmail,
        dueDate: Timestamp.fromDate(ev.start),
        isAllDay: ev.isAllDay,
        subtasks: [],
        attachments: [],
        calendarEventId: ev.id,
        isCompleted: false,
        createdBy: ownerEmail,
        createdAt: nowTs,
        updatedAt: nowTs,
      };

      try {
        await setDoc(
          doc(db, 'userProfiles', user.uid, 'privateTasks', cleanId),
          privatePayload
        );
        showToast(`Now tracking "${ev.summary}" as a Private task.`);
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, privDocPath);
      }
      return;
    }

    const isPrimaryMode = householdSettings.calendarMode === 'primary';
    const taskDocPath = `households/${hid}/tasks/${cleanId}`;
    const payload = {
      id: cleanId,
      title: (ev.summary || 'Calendar Event').slice(
        0,
        VALIDATION_LIMITS.MAX_TITLE_LENGTH
      ),
      description: (parsed.cleanDescription || '').slice(
        0,
        VALIDATION_LIMITS.MAX_DESCRIPTION_LENGTH
      ),
      nextStep: (parsed.nextStep || '').slice(
        0,
        VALIDATION_LIMITS.MAX_NEXT_STEP_LENGTH
      ),
      assignee: parsed.assignee || 'EITHER',
      dueDate: Timestamp.fromDate(ev.start),
      isAllDay: ev.isAllDay,
      subtasks: [],
      attachments: [],
      // In Primary Calendars mode, never write personal primary event IDs into shared task documents
      calendarEventId: isPrimaryMode ? null : ev.id,
      isCompleted: false,
      createdBy: ownerEmail,
      createdAt: nowTs,
      updatedAt: nowTs,
    };

    try {
      if (isPrimaryMode && user?.uid) {
        const batch = writeBatch(db);
        batch.set(doc(db, 'households', hid, 'tasks', cleanId), payload);
        batch.set(
          doc(db, 'userProfiles', user.uid, 'primaryCalendarLinks', cleanId),
          {
            taskId: cleanId,
            householdId: hid,
            ownerUid: user.uid,
            googleEventId: ev.id.slice(0, 256),
            lastSyncedTaskUpdatedAt: nowTs,
            updatedAt: serverTimestamp(),
          }
        );
        await batch.commit();
        showToast(`Now tracking "${ev.summary}" as a Shared task.`);
      } else {
        await setDoc(doc(db, 'households', hid, 'tasks', cleanId), payload);
        showToast(`Now tracking "${ev.summary}" in Tasks.`);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, taskDocPath);
    }
  };

  // Upload file attachment to personal My Drive (when private) or sharedDriveFolderId (when shared)
  const handleUploadAttachment = async (
    file: File,
    isPrivate = false
  ): Promise<TaskAttachment> => {
    const token = await ensureWorkspaceToken({
      interactive: true,
      forceConsent: false,
    });
    if (!token) {
      throw new Error('Please resume your Google session first.');
    }

    try {
      const targetFolderId = isPrivate
        ? ''
        : householdSettings.sharedDriveFolderId;
      const uploaded = await uploadFileMultipartToDrive(
        token,
        targetFolderId,
        file,
        user?.email?.toLowerCase() || BOOTSTRAPPED_LEGACY_OWNER_EMAIL
      );
      showToast(
        isPrivate
          ? `Uploaded "${file.name}" to your personal Google Drive.`
          : `Uploaded "${file.name}" to shared Drive folder.`
      );
      return uploaded;
    } catch (err) {
      captureWorkspaceError(err);
      throw err;
    }
  };

  const handleDownloadAttachment = async (attachment: TaskAttachment) => {
    if (!attachment.driveFileId) return;
    const token = await ensureWorkspaceToken({
      interactive: true,
      forceConsent: false,
    });
    if (!token) return;

    try {
      await downloadDriveFile(token, attachment.driveFileId, attachment.name);
    } catch (err) {
      captureWorkspaceError(err);
    }
  };

  // Restore from Local or Google Drive JSON Backup (Smart Merge or Admin Full Household Restore)
  const handleRestoreBackupPayload = async (
    payload: BackupPayload,
    mode: 'merge' | 'full'
  ): Promise<RestoreResultSummary> => {
    const hid = activeHouseholdIdRef.current;
    const currentHousehold = householdRef.current;
    if (!hid || !currentHousehold) {
      throw new Error('Household context not loaded.');
    }

    let settingsUpdated = false;
    let invitesCreated = 0;

    // Optional Admin Full Household Restore (config + missing member invites)
    if (
      mode === 'full' &&
      currentMemberRole === 'admin' &&
      payload.household
    ) {
      await handleSaveHouseholdConfig({
        name: payload.household.name || currentHousehold.name,
        calendarMode:
          payload.household.calendarMode ||
          currentHousehold.calendarMode ||
          'shared',
        sharedCalendarId:
          payload.household.sharedCalendarId ||
          currentHousehold.sharedCalendarId,
        sharedCalendarName:
          payload.household.sharedCalendarName ||
          payload.household.sharedCalendarId ||
          currentHousehold.sharedCalendarName,
        sharedDriveFolderId:
          payload.household.sharedDriveFolderId ??
          currentHousehold.sharedDriveFolderId,
        sharedDriveFolderName:
          payload.household.sharedDriveFolderName ||
          payload.household.sharedDriveFolderId ||
          currentHousehold.sharedDriveFolderName,
        autoDailyBackup: Boolean(payload.household.autoDailyBackup),
      });
      if (Array.isArray(payload.household.mealSlots)) {
        await handleUpdateMealSlots(payload.household.mealSlots);
      }
      settingsUpdated = true;

      if (user && user.email && Array.isArray(payload.household.members)) {
        const existingEmails = new Set([
          ...membersRef.current.map((m) => m.email.toLowerCase()),
          ...householdInvites
            .filter((i) => i.status === 'pending')
            .map((i) => i.inviteeEmail.toLowerCase()),
        ]);
        const adminUids = Array.from(
          new Set([
            user.uid,
            ...membersRef.current
              .filter((m) => m.role === 'admin')
              .map((m) => m.uid),
          ])
        ).slice(0, VALIDATION_LIMITS.MAX_ADMIN_UIDS);

        for (const m of payload.household.members) {
          const cleanEmail = m.email.trim().toLowerCase();
          if (!cleanEmail || existingEmails.has(cleanEmail)) continue;
          existingEmails.add(cleanEmail);
          const invId = generateSafeId('inv');
          try {
            await setDoc(doc(db, 'householdInvites', invId), {
              id: invId,
              householdId: hid,
              householdName: (
                payload.household.name || currentHousehold.name
              ).slice(0, VALIDATION_LIMITS.MAX_HOUSEHOLD_NAME_LENGTH),
              inviteeEmail: cleanEmail,
              inviteeName: (
                m.displayName ||
                cleanEmail.split('@')[0] ||
                'Member'
              ).slice(0, VALIDATION_LIMITS.MAX_DISPLAY_NAME_LENGTH),
              role: m.role === 'admin' ? 'admin' : 'member',
              inviteToken: currentHousehold.inviteCode || generateInviteCode(),
              invitedByUid: user.uid,
              invitedByEmail: user.email.toLowerCase(),
              invitedByName: (
                currentMember?.displayName ||
                user.displayName ||
                'Admin'
              ).slice(0, VALIDATION_LIMITS.MAX_DISPLAY_NAME_LENGTH),
              adminUids,
              calendarShared: false,
              driveShared: false,
              status: 'pending',
              acceptedByUid: null,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            invitesCreated++;
          } catch (err) {
            console.warn('Could not restore invite for member:', cleanEmail, err);
          }
        }
      }
    }

    let added = 0;
    let updated = 0;
    let skipped = 0;
    const existingTasksById = new Map<string, HouseholdTask>();
    for (const t of tasks) {
      if (!existingTasksById.has(t.id)) {
        existingTasksById.set(t.id, t);
      }
    }
    const fallbackCreatedBy =
      user?.email?.toLowerCase() || BOOTSTRAPPED_LEGACY_OWNER_EMAIL;

    for (const item of payload.tasks) {
      const cleanId = sanitizeTaskId(item.id);
      const existing = existingTasksById.get(cleanId);
      const incomingUpdatedAt = item.updatedAt
        ? new Date(item.updatedAt)
        : new Date();
      const incomingCreatedAt = item.createdAt
        ? new Date(item.createdAt)
        : incomingUpdatedAt;

      if (
        existing &&
        existing.updatedAt.getTime() >= incomingUpdatedAt.getTime()
      ) {
        skipped++;
        continue;
      }

      const taskDocPath = `households/${hid}/tasks/${cleanId}`;
      const docPayload = sanitizeBackupTaskRecord(item, {
        cleanId,
        fallbackCreatedBy,
        existingTask: existing,
        incomingCreatedAt,
        incomingUpdatedAt,
      });

      try {
        if (existing) {
          const { id: _id, createdBy: _cb, createdAt: _ca, ...updateFields } =
            docPayload;
          await updateDoc(doc(db, 'households', hid, 'tasks', cleanId), updateFields);
          updated++;
        } else {
          await setDoc(doc(db, 'households', hid, 'tasks', cleanId), docPayload);
          added++;
        }
      } catch (err) {
        handleFirestoreError(
          err,
          existing ? OperationType.UPDATE : OperationType.CREATE,
          taskDocPath
        );
      }
    }

    let mealsRestored = 0;
    if (Array.isArray(payload.mealPlans) && payload.mealPlans.length > 0) {
      const existingMealsById = new Map<string, MealPlanEntry>();
      for (const m of mealPlans) {
        existingMealsById.set(m.id, m);
      }
      for (const item of payload.mealPlans) {
        if (
          !VALIDATION_LIMITS.DATE_KEY_PATTERN.test(item.dateKey) ||
          !isMealSlot(item.slot) ||
          !item.title?.trim()
        ) {
          continue;
        }
        const mealId = buildMealDocId(item.dateKey, item.slot);
        const existingMeal = existingMealsById.get(mealId);
        const incomingUpdatedAt = item.updatedAt
          ? new Date(item.updatedAt)
          : new Date();
        const incomingCreatedAt = item.createdAt
          ? new Date(item.createdAt)
          : incomingUpdatedAt;

        if (
          existingMeal &&
          existingMeal.updatedAt.getTime() >= incomingUpdatedAt.getTime()
        ) {
          continue;
        }

        const mealDocPath = `households/${hid}/mealPlans/${mealId}`;
        const cleanTitle = item.title
          .trim()
          .slice(0, VALIDATION_LIMITS.MAX_MEAL_TITLE_LENGTH);
        const cleanIngredients = (item.ingredients || '').slice(
          0,
          VALIDATION_LIMITS.MAX_MEAL_INGREDIENTS_LENGTH
        );
        const cleanRecipeUrl =
          item.recipeUrl && isSafeHttpUrl(item.recipeUrl)
            ? item.recipeUrl.slice(0, VALIDATION_LIMITS.MAX_RECIPE_URL_LENGTH)
            : null;
        try {
          if (existingMeal) {
            await updateDoc(doc(db, 'households', hid, 'mealPlans', mealId), {
              title: cleanTitle,
              ingredients: cleanIngredients,
              recipeUrl: cleanRecipeUrl,
              updatedAt: Timestamp.fromDate(
                isNaN(incomingUpdatedAt.getTime())
                  ? new Date()
                  : incomingUpdatedAt
              ),
            });
          } else {
            await setDoc(doc(db, 'households', hid, 'mealPlans', mealId), {
              id: mealId,
              dateKey: item.dateKey,
              slot: item.slot,
              title: cleanTitle,
              ingredients: cleanIngredients,
              recipeUrl: cleanRecipeUrl,
              createdBy: (item.createdBy || fallbackCreatedBy).slice(
                0,
                VALIDATION_LIMITS.MAX_EMAIL_LENGTH
              ),
              createdAt: Timestamp.fromDate(
                isNaN(incomingCreatedAt.getTime())
                  ? new Date()
                  : incomingCreatedAt
              ),
              updatedAt: Timestamp.fromDate(
                isNaN(incomingUpdatedAt.getTime())
                  ? new Date()
                  : incomingUpdatedAt
              ),
            });
          }
          mealsRestored++;
        } catch (err) {
          handleFirestoreError(
            err,
            existingMeal ? OperationType.UPDATE : OperationType.CREATE,
            mealDocPath
          );
        }
      }
    }

    let groceriesRestored = 0;
    if (Array.isArray(payload.groceryItems) && payload.groceryItems.length > 0) {
      const existingGroceriesById = new Map<string, GroceryItem>();
      const existingUncheckedKeys = new Set<string>();
      for (const g of groceryItems) {
        existingGroceriesById.set(g.id, g);
        if (!g.isChecked) {
          existingUncheckedKeys.add(normalizeGroceryKey(g.name));
        }
      }
      for (const item of payload.groceryItems) {
        const cleanName = (item.name || '')
          .trim()
          .slice(0, VALIDATION_LIMITS.MAX_GROCERY_NAME_LENGTH);
        if (!cleanName) continue;
        const cleanId =
          item.id && VALIDATION_LIMITS.ID_PATTERN.test(item.id)
            ? item.id.slice(0, VALIDATION_LIMITS.MAX_ID_LENGTH)
            : generateSafeId('groc');
        const existingItem = existingGroceriesById.get(cleanId);
        const incomingUpdatedAt = item.updatedAt
          ? new Date(item.updatedAt)
          : new Date();
        const incomingCreatedAt = item.createdAt
          ? new Date(item.createdAt)
          : incomingUpdatedAt;

        if (
          existingItem &&
          existingItem.updatedAt.getTime() >= incomingUpdatedAt.getTime()
        ) {
          continue;
        }
        if (
          !existingItem &&
          !item.isChecked &&
          existingUncheckedKeys.has(normalizeGroceryKey(cleanName))
        ) {
          continue;
        }

        const itemDocPath = `households/${hid}/groceryItems/${cleanId}`;
        const cleanAisle = isGroceryAisle(item.aisle)
          ? item.aisle
          : inferGroceryAisle(cleanName);
        const cleanSource = item.sourceMealTitle
          ? item.sourceMealTitle.slice(
              0,
              VALIDATION_LIMITS.MAX_SOURCE_MEAL_TITLE_LENGTH
            )
          : null;
        try {
          if (existingItem) {
            await updateDoc(doc(db, 'households', hid, 'groceryItems', cleanId), {
              name: cleanName,
              aisle: cleanAisle,
              isChecked: Boolean(item.isChecked),
              sourceMealTitle: cleanSource,
              updatedAt: Timestamp.fromDate(
                isNaN(incomingUpdatedAt.getTime())
                  ? new Date()
                  : incomingUpdatedAt
              ),
            });
          } else {
            await setDoc(doc(db, 'households', hid, 'groceryItems', cleanId), {
              id: cleanId,
              name: cleanName,
              aisle: cleanAisle,
              isChecked: Boolean(item.isChecked),
              sourceMealTitle: cleanSource,
              addedBy: (item.addedBy || fallbackCreatedBy).slice(
                0,
                VALIDATION_LIMITS.MAX_EMAIL_LENGTH
              ),
              createdAt: Timestamp.fromDate(
                isNaN(incomingCreatedAt.getTime())
                  ? new Date()
                  : incomingCreatedAt
              ),
              updatedAt: Timestamp.fromDate(
                isNaN(incomingUpdatedAt.getTime())
                  ? new Date()
                  : incomingUpdatedAt
              ),
            });
            if (!item.isChecked) {
              existingUncheckedKeys.add(normalizeGroceryKey(cleanName));
            }
          }
          groceriesRestored++;
        } catch (err) {
          handleFirestoreError(
            err,
            existingItem ? OperationType.UPDATE : OperationType.CREATE,
            itemDocPath
          );
        }
      }
    }

    showToast(
      `Restore complete: ${added} added, ${updated} updated, ${skipped} unchanged${
        mealsRestored > 0 ? `, ${mealsRestored} meals` : ''
      }${groceriesRestored > 0 ? `, ${groceriesRestored} groceries` : ''}.`
    );
    return {
      added,
      updated,
      skipped,
      mealsRestored,
      groceriesRestored,
      settingsUpdated,
      invitesCreated,
    };
  };

  // Open new task drawer
  const handleOpenNewTask = () => {
    const newId = sanitizeTaskId();
    const defaultDueDate = new Date(Date.now() + 8 * 60 * 60 * 1000);
    defaultDueDate.setSeconds(0, 0);

    setSelectedTask({
      id: newId,
      title: '',
      description: '',
      nextStep: '',
      assignee: 'EITHER',
      dueDate: defaultDueDate,
      isAllDay: false,
      subtasks: [],
      attachments: [],
      calendarEventId: null,
      isCompleted: false,
      isPrivate: false,
      ownerUid: null,
      householdId: activeHouseholdId || undefined,
      createdBy: user?.email?.toLowerCase() || BOOTSTRAPPED_LEGACY_OWNER_EMAIL,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    setIsNewTaskDrawer(true);
    setIsDrawerOpen(true);
  };

  // Open existing task drawer
  const handleSelectExistingTask = (task: HouseholdTask) => {
    setSelectedTask(task);
    setIsNewTaskDrawer(false);
    setIsDrawerOpen(true);
  };

  // ---------------------------------------------------------------------------
  // LOADING, SIGN-IN, INVITE JOIN & USER 1 ONBOARDING STATES
  // ---------------------------------------------------------------------------

  if (!authReady) {
    return <WorkspaceSplashScreen message="Warming up Clay St..." />;
  }

  // Sign-In Hero Card
  if (!user) {
    const hasInviteLink = Boolean(urlInviteParams.token || urlInviteParams.householdId);
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg-canvas)] p-4">
        <div className="max-w-md w-full rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-6 sm:p-7 text-center shadow-sm">
          <img
            src="/assets/aistudio/image_04dd6c6e.png"
            alt="Clay St kitten logo with checklist"
            referrerPolicy="no-referrer"
            className="w-28 h-28 rounded-2xl mx-auto mb-4 object-cover shadow-xs"
          />
          <h1 className="text-3xl font-display font-bold text-[var(--text-primary)]">
            {hasInviteLink ? 'You’re Invited to Clay St' : 'Clay St'}
          </h1>
          <p className="text-[15px] text-[var(--text-secondary)] mt-2 mb-5 leading-snug">
            {hasInviteLink
              ? 'Sign in with your invited Google account to join your shared household tasks, Google Calendar, and Drive folder.'
              : 'A calm shared household hub for spouses and families. Coordinate immediate next steps, shared Google Calendar dates, and Google Drive files together.'}
          </p>

          {loginError && (
            <div className="mb-3.5 rounded-xl bg-[#B93829]/10 border border-[#B93829]/30 p-3 text-sm font-semibold text-[#B93829] dark:text-[#F3A78C]">
              {loginError}
            </div>
          )}

          <button
            type="button"
            disabled={isLoggingIn}
            onClick={() => void handleGoogleSignIn()}
            className="gsi-material-button"
          >
            <div className="gsi-material-button-state"></div>
            <div className="gsi-material-button-content-wrapper">
              <div className="gsi-material-button-icon">
                <svg
                  version="1.1"
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 48 48"
                  style={{ display: 'block' }}
                >
                  <path
                    fill="#EA4335"
                    d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                  ></path>
                  <path
                    fill="#4285F4"
                    d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                  ></path>
                  <path
                    fill="#FBBC05"
                    d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                  ></path>
                  <path
                    fill="#34A853"
                    d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                  ></path>
                  <path fill="none" d="M0 0h48v48H0z"></path>
                </svg>
              </div>
              <span className="gsi-material-button-contents">
                {isLoggingIn ? 'Signing in...' : 'Sign in with Google'}
              </span>
            </div>
          </button>

          <p className="text-sm text-[var(--text-muted)] mt-4 leading-snug">
            {hasInviteLink
              ? 'Your invitation matches automatically by verified Google email.'
              : 'New users start as User 1 to set up a shared household or auto-join via invitation.'}
          </p>
        </div>
      </div>
    );
  }

  // Unverified Google Email Guard
  if (!user.email || !user.emailVerified) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg-canvas)] p-4">
        <div className="max-w-md w-full rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-6 text-center shadow-sm">
          <div className="w-11 h-11 rounded-xl bg-[var(--bg-container)] flex items-center justify-center text-[var(--accent-terracotta)] mx-auto mb-3">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-display font-semibold text-[var(--text-primary)]">
            Verified Google Email Required
          </h1>
          <p className="text-[15px] text-[var(--text-secondary)] mt-2 mb-5 leading-snug">
            Signed in as <span className="font-bold">{user.email}</span>. Please
            sign in with a verified Google email address to access or create a
            household.
          </p>
          <button
            type="button"
            onClick={() => void logout()}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-[15px] font-bold inline-flex items-center gap-2 hover:opacity-95 transition-opacity cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Sign Out &amp; Switch Account
          </button>
        </div>
      </div>
    );
  }

  // Waiting for Firestore profile & pending invite resolution
  if (!sessionResolved) {
    return (
      <WorkspaceSplashScreen message="Checking your household membership..." />
    );
  }

  // Post-Auth Routing: Pending Invites vs. Onboarding Wizard (including Step 4 summary)
  if (
    !holdOnboardingSummary &&
    !activeHouseholdId &&
    pendingUserInvites.length > 0 &&
    !bypassInviteChoice
  ) {
    return (
      <InviteJoinCard
        user={user}
        pendingInvites={pendingUserInvites}
        urlInviteToken={urlInviteParams.token}
        urlHouseholdId={urlInviteParams.householdId}
        onAcceptInvite={handleAcceptInvite}
        onStartOwnHousehold={() => setBypassInviteChoice(true)}
        onSignOut={logout}
      />
    );
  }

  if (holdOnboardingSummary || !activeHouseholdId) {
    return (
      <OnboardingWizard
        user={user}
        accessToken={accessToken}
        onConnectWorkspace={() =>
          ensureWorkspaceToken({ interactive: true, forceConsent: false })
        }
        onCompleteOnboarding={handleCompleteOnboarding}
        onEnterWorkspace={() => setHoldOnboardingSummary(false)}
        onSignOut={logout}
        onWorkspaceError={(err) => captureWorkspaceError(err)}
      />
    );
  }

  // Loading active household document
  if (!householdLoaded || !household) {
    return (
      <WorkspaceSplashScreen message="Loading your household workspace..." />
    );
  }

  const activeUnclaimedCount = tasks.filter(
    (t) => !t.isCompleted && t.assignee === 'EITHER'
  ).length;
  const uncheckedGroceryCount = groceryItems.filter((g) => !g.isChecked).length;
  const enabledMealSlots = normalizeMealSlots(household.mealSlots);

  const navItems: {
    id: NavTab;
    label: string;
    icon: any;
    badge?: number;
  }[] = [
    {
      id: 'tasks',
      label: 'Tasks',
      icon: CheckSquare,
      badge: activeUnclaimedCount > 0 ? activeUnclaimedCount : undefined,
    },
    {
      id: 'schedule',
      label: 'Schedule',
      icon: Calendar,
    },
    {
      id: 'meals',
      label: 'Meals',
      icon: UtensilsCrossed,
    },
    {
      id: 'groceries',
      label: 'Groceries',
      icon: ShoppingCart,
      badge: uncheckedGroceryCount > 0 ? uncheckedGroceryCount : undefined,
    },
    {
      id: 'settings',
      label: 'Settings',
      icon: SettingsIcon,
    },
  ];

  const mySidebarName =
    currentMember?.displayName ||
    user.displayName?.split(' ')[0] ||
    user.email.split('@')[0] ||
    'Member';

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col md:flex-row">
      {/* Desktop / Tablet Left Navigation Rail */}
      <aside className="hidden md:flex md:w-64 md:flex-col md:fixed md:inset-y-0 bg-[var(--bg-card)] border-r border-[var(--border-subtle)] p-4 justify-between z-20">
        <div className="space-y-4">
          {/* Brand Lockup */}
          <div className="flex items-center gap-2.5 px-1.5">
            <img
              src="/assets/aistudio/image_04dd6c6e.png"
              alt="Clay St logo"
              referrerPolicy="no-referrer"
              className="w-10 h-10 rounded-xl object-cover border border-[var(--border-subtle)] shrink-0"
            />
            <div className="min-w-0">
              <div className="text-xl font-display font-bold tracking-tight text-[var(--text-primary)] leading-tight whitespace-nowrap">
                Clay St
              </div>
              <div className="text-sm font-semibold text-[var(--text-muted)] truncate leading-tight">
                {household.name}
              </div>
            </div>
          </div>

          {/* Primary Navigation Links */}
          <nav className="space-y-1" aria-label="Main navigation">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full min-h-[42px] px-3.5 py-2 rounded-xl text-[15px] font-bold flex items-center justify-between transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[var(--accent-terracotta)] text-white dark:text-[#181412]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-container)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Icon className="w-4 h-4" />
                    {item.label}
                  </span>
                  {typeof item.badge === 'number' && (
                    <span
                      className={`px-2 py-0.5 rounded-lg text-sm leading-none font-bold tabular-nums ${
                        active
                          ? 'bg-white/20 text-white dark:text-[#181412]'
                          : 'bg-[var(--bg-container)] text-[var(--accent-terracotta)]'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Member Account Summary */}
        <div className="rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] p-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[var(--bg-card)] flex items-center justify-center font-display font-bold text-sm text-[var(--accent-terracotta)] shrink-0">
              {mySidebarName[0].toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-bold text-[var(--text-primary)] truncate leading-tight">
                {mySidebarName} ·{' '}
                {currentMemberRole === 'admin' ? 'Admin' : 'Member'}
              </div>
              <div className="text-sm text-[var(--text-muted)] truncate leading-tight mt-0.5">
                {accessToken ? 'Google sync live' : 'Synced · Cached'}
              </div>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 md:pl-64 flex flex-col min-h-screen">
        {/* Top App Header (3-Zone Top Bar Contract) */}
        <header className="sticky top-0 z-20 bg-[var(--bg-canvas)]/90 backdrop-blur-md border-b border-[var(--border-subtle)] px-4 sm:px-6 h-14 flex items-center justify-between gap-6">
          {/* Zone 1: Brand Title */}
          <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <img
              src="/assets/aistudio/image_04dd6c6e.png"
              alt="Clay St logo"
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-xl object-cover md:hidden"
            />
            <span className="text-lg font-display font-bold text-[var(--text-primary)]">
              {activeTab === 'tasks'
                ? 'Household Tasks'
                : activeTab === 'schedule'
                ? activeCalendarMode === 'primary'
                  ? 'Your Schedule'
                  : 'Shared Schedule'
                : activeTab === 'meals'
                ? 'Weekly Meals'
                : activeTab === 'groceries'
                ? 'Grocery List'
                : 'Household Settings'}
            </span>
          </div>

          {/* Zone 2: Concise Single-Line Links */}
          <nav className="hidden lg:flex items-center gap-6 text-sm font-bold text-[var(--text-secondary)]">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`hover:text-[var(--text-primary)] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === item.id
                    ? 'text-[var(--accent-terracotta)] underline underline-offset-4'
                    : ''
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: 1 Primary Contextual Action */}
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={isSyncingCalendar}
              onClick={() => void performCalendarSync()}
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] hover:border-[var(--accent-terracotta)] text-sm font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <RefreshCw
                className={`w-4 h-4 text-[var(--accent-terracotta)] ${
                  isSyncingCalendar ? 'animate-spin' : ''
                }`}
              />
              {isSyncingCalendar ? 'Syncing...' : 'Sync Now'}
            </button>
          </div>
        </header>

        {/* Main Viewport Container */}
        <main className="flex-1 max-w-5xl w-full mx-auto px-3.5 sm:px-6 py-4">
          {/* Subtle Offline Connectivity Banner */}
          <OfflineIndicator />

          {/* Dismissible Mobile PWA Install Banner */}
          <PWAInstallBanner
            pwa={pwaInstall}
            onInstalled={() =>
              showToast('Clay St installed to your home screen!')
            }
          />

          {/* HTTP 403 / 401 Google Workspace Diagnostic Error Banner */}
          <WorkspaceErrorBanner
            error={workspaceError}
            onRetry={() => {
              if (lastRetryAction) {
                void lastRetryAction();
              } else {
                void performCalendarSync();
              }
            }}
            onReconnectScopes={() =>
              void ensureWorkspaceToken({ interactive: true, forceConsent: true })
            }
            onDismiss={() => setWorkspaceError(null)}
          />

          {/* Compact Inline Primary Calendar Sync Bar when household shared tasks differ from user's Primary Calendar */}
          {(activeTab === 'tasks' || activeTab === 'schedule') &&
            activeCalendarMode === 'primary' &&
            pendingPrimarySync.totalCount > 0 && (
              <div className="mb-3.5 rounded-xl bg-[var(--bg-card)] border border-[var(--accent-terracotta)]/35 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                <div className="min-w-0 flex items-start sm:items-center gap-2.5">
                  <Calendar className="w-4 h-4 text-[var(--accent-terracotta)] shrink-0 mt-0.5 sm:mt-0" />
                  <div className="min-w-0">
                    <div className="text-[15px] font-bold text-[var(--text-primary)] leading-snug">
                      <span className="tabular-nums">
                        {pendingPrimarySync.totalCount}
                      </span>{' '}
                      household{' '}
                      {pendingPrimarySync.totalCount === 1
                        ? 'task change'
                        : 'task changes'}{' '}
                      ready for your Primary Calendar
                    </div>
                    <div className="text-sm text-[var(--text-muted)] leading-snug tabular-nums">
                      {[
                        pendingPrimarySync.toCreate.length > 0
                          ? `${pendingPrimarySync.toCreate.length} new`
                          : null,
                        pendingPrimarySync.toUpdate.length > 0
                          ? `${pendingPrimarySync.toUpdate.length} updated`
                          : null,
                        pendingPrimarySync.toDelete.length > 0
                          ? `${pendingPrimarySync.toDelete.length} removed`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isSyncingPrimaryPending}
                  onClick={() => setShowPendingPrimarySyncConfirm(true)}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-sm font-bold inline-flex items-center justify-center gap-1.5 hover:opacity-95 transition-opacity cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  <RefreshCw
                    className={`w-4 h-4 ${
                      isSyncingPrimaryPending ? 'animate-spin' : ''
                    }`}
                  />
                  {isSyncingPrimaryPending ? 'Syncing...' : 'Review & Sync'}
                </button>
              </div>
            )}

          {/* Active Tab Content */}
          {activeTab === 'tasks' && (
            <TasksTab
              tasks={allTasks}
              settings={householdSettings}
              members={members}
              currentUserEmail={user.email.toLowerCase()}
              onSelectTask={handleSelectExistingTask}
              onCreateNewTask={handleOpenNewTask}
              onToggleTaskComplete={handleToggleTaskComplete}
              onClaimTask={handleClaimTask}
            />
          )}

          {activeTab === 'schedule' && (
            <ScheduleTab
              tasks={allTasks}
              calendarEvents={calendarEvents}
              linkedEventIds={scheduleLinkedEventIds}
              primaryLinkTaskIds={primaryLinkTaskIds}
              settings={householdSettings}
              members={members}
              isSyncingCalendar={isSyncingCalendar}
              lastCalendarSyncAt={effectiveLastCalendarSyncAt}
              hasWorkspaceToken={Boolean(accessToken)}
              onSyncCalendar={() => performCalendarSync()}
              onSelectTask={handleSelectExistingTask}
              onToggleTaskComplete={handleToggleTaskComplete}
              onClaimTask={handleClaimTask}
              onTrackCalendarEvent={handleTrackCalendarEvent}
            />
          )}

          {activeTab === 'meals' && (
            <MealPlanTab
              mealPlans={mealPlans}
              enabledSlots={enabledMealSlots}
              onOpenMealSlot={(dateKey, slot, existingMeal) =>
                setEditingMealTarget({ dateKey, slot, existingMeal })
              }
              onRelocateMeal={handleRelocateMeal}
              onAddMealToGroceries={(meal) =>
                handleAddIngredientsToGroceries(meal.ingredients, meal.title)
              }
              onOpenMealSettings={() => setActiveTab('settings')}
            />
          )}

          {activeTab === 'groceries' && (
            <GroceryListTab
              items={groceryItems}
              onAddItem={handleAddGroceryItem}
              onToggleItem={handleToggleGroceryItem}
              onUpdateItem={handleUpdateGroceryItem}
              onDeleteItem={handleDeleteGroceryItem}
              onClearChecked={handleClearCheckedGroceries}
              onGoToMeals={() => setActiveTab('meals')}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsTab
              user={user}
              household={household}
              members={members}
              invites={householdInvites}
              currentMemberRole={currentMemberRole}
              tasksCount={tasks.length}
              mealPlansCount={mealPlans.length}
              groceryItemsCount={groceryItems.length}
              appearance={appearance}
              hasWorkspaceToken={Boolean(accessToken)}
              accessToken={accessToken}
              isBackingUp={isBackingUp}
              onChangeAppearance={setAppearance}
              onSaveHouseholdConfig={handleSaveHouseholdConfig}
              onUpdateMealSlots={handleUpdateMealSlots}
              onInviteMember={handleInviteMember}
              onRetryShareInvite={handleRetryShareInvite}
              onRevokeInvite={handleRevokeInvite}
              onUpdateMemberRole={handleUpdateMemberRole}
              onRemoveMember={handleRemoveMember}
              onLeaveHousehold={handleLeaveHousehold}
              onConnectWorkspace={() =>
                ensureWorkspaceToken({ interactive: true, forceConsent: false })
              }
              onReauthorizePermissions={() =>
                ensureWorkspaceToken({ interactive: true, forceConsent: true })
              }
              onRunBackupNow={() => handleRunDriveBackup(false)}
              onDownloadLocalBackup={handleDownloadLocalBackup}
              onRestoreBackupPayload={handleRestoreBackupPayload}
              onSignOut={logout}
              onWorkspaceError={(err) => captureWorkspaceError(err)}
              pwaInstall={pwaInstall}
              onAppInstalled={() =>
                showToast('Clay St installed to your home screen!')
              }
            />
          )}
        </main>
      </div>

      {/* Mobile Fixed Bottom Navigation Bar (< md) */}
      <nav
        aria-label="Mobile bottom navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 h-16 bg-[var(--bg-card)]/95 backdrop-blur-md border-t border-[var(--border-subtle)] grid grid-cols-5 items-center px-1"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`min-h-[48px] px-0.5 rounded-xl flex flex-col items-center justify-center relative transition-colors cursor-pointer ${
                active
                  ? 'text-[var(--accent-terracotta)] font-bold'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              <div className="relative">
                <Icon className="w-5 h-5" />
                {typeof item.badge === 'number' && (
                  <span className="absolute -top-1.5 -right-3 px-1.5 py-0.5 rounded-full bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-xs leading-none font-bold tabular-nums">
                    {item.badge}
                  </span>
                )}
              </div>
              <span className="text-[13px] sm:text-sm leading-tight mt-0.5 whitespace-nowrap tracking-tight">
                {item.label}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Slide-Over Meal Detail Drawer */}
      <MealDetailDrawer
        isOpen={Boolean(editingMealTarget)}
        dateKey={editingMealTarget?.dateKey || null}
        slot={editingMealTarget?.slot || null}
        existingMeal={editingMealTarget?.existingMeal || null}
        enabledSlots={enabledMealSlots}
        onClose={() => setEditingMealTarget(null)}
        onSaveMeal={handleSaveMeal}
        onDeleteMeal={handleDeleteMeal}
        onRelocateMeal={handleRelocateMeal}
        onAddIngredientsToGroceries={handleAddIngredientsToGroceries}
      />

      {/* Slide-Over Task Detail Drawer */}
      <TaskDetailDrawer
        task={selectedTask}
        isNew={isNewTaskDrawer}
        isOpen={isDrawerOpen}
        settings={householdSettings}
        members={members}
        currentUserEmail={user.email.toLowerCase()}
        hasWorkspaceToken={Boolean(accessToken)}
        hasPrimaryLink={Boolean(
          selectedTask &&
            !selectedTask.isPrivate &&
            primaryLinkTaskIds.has(selectedTask.id)
        )}
        onClose={() => setIsDrawerOpen(false)}
        onSaveTask={handleSaveTask}
        onDeleteTask={handleDeleteTask}
        onClaimTask={handleClaimTask}
        onUploadAttachment={handleUploadAttachment}
        onDownloadAttachment={handleDownloadAttachment}
      />

      {/* Confirmation Prompt to Sync Claimed Member to Google Calendar */}
      <ConfirmDialog
        isOpen={Boolean(pendingCalendarClaimTask)}
        title={
          activeCalendarMode === 'primary'
            ? 'Update Your Primary Calendar Event?'
            : 'Update Shared Calendar Event?'
        }
        description={
          pendingCalendarClaimTask
            ? `"${pendingCalendarClaimTask.title}" is linked to ${
                activeCalendarMode === 'primary'
                  ? 'your Primary Google Calendar'
                  : 'your shared Google Calendar'
              }. Would you like to update [Assigned: ${getAssigneeDisplayLabel(
                pendingCalendarClaimTask.assignee,
                householdSettings,
                members
              )}] in the Google Calendar event description too?`
            : ''
        }
        confirmLabel="Update Calendar Event"
        cancelLabel="Clay St Only"
        onCancel={() => setPendingCalendarClaimTask(null)}
        onConfirm={() => {
          void handleConfirmCalendarClaimSync();
        }}
      />

      {/* Confirmation Prompt to Sync Pending Shared Household Tasks to User's Primary Google Calendar */}
      <ConfirmDialog
        isOpen={showPendingPrimarySyncConfirm}
        title="Sync Household Tasks to Your Primary Calendar?"
        description={`This will ${[
          pendingPrimarySync.toCreate.length > 0
            ? `add ${pendingPrimarySync.toCreate.length} new ${
                pendingPrimarySync.toCreate.length === 1 ? 'event' : 'events'
              }`
            : null,
          pendingPrimarySync.toUpdate.length > 0
            ? `update ${pendingPrimarySync.toUpdate.length} ${
                pendingPrimarySync.toUpdate.length === 1 ? 'event' : 'events'
              }`
            : null,
          pendingPrimarySync.toDelete.length > 0
            ? `remove ${pendingPrimarySync.toDelete.length} removed/undated ${
                pendingPrimarySync.toDelete.length === 1 ? 'event' : 'events'
              }`
            : null,
        ]
          .filter(Boolean)
          .join(', ')} on your own Primary Google Calendar. Your personal events stay private and are never shared with other household members.`}
        confirmLabel="Sync to Primary Calendar"
        cancelLabel="Later"
        onCancel={() => setShowPendingPrimarySyncConfirm(false)}
        onConfirm={() => {
          setShowPendingPrimarySyncConfirm(false);
          void handleSyncPendingPrimaryTasks();
        }}
      />

      {/* Unobtrusive Toast Notification with Optional Undo Action */}
      {toast && (
        <div
          role="status"
          className="fixed left-1/2 -translate-x-1/2 bottom-20 md:bottom-6 z-50 max-w-[calc(100vw-2rem)] rounded-xl bg-[var(--text-primary)] text-[var(--bg-card)] px-4 py-2.5 text-sm font-bold shadow-lg flex items-center gap-3"
        >
          <CheckCircle2 className="w-4 h-4 text-[var(--accent-sage)] shrink-0" />
          <span className="truncate">{toast.message}</span>
          {toast.actionLabel && toast.onAction && (
            <button
              type="button"
              onClick={() => {
                const action = toast.onAction;
                setToast(null);
                if (toastTimerRef.current) {
                  window.clearTimeout(toastTimerRef.current);
                  toastTimerRef.current = null;
                }
                action?.();
              }}
              className="min-h-[34px] px-3 py-1 rounded-lg bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-sm font-bold hover:opacity-95 transition-opacity cursor-pointer whitespace-nowrap shrink-0"
            >
              {toast.actionLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ClayStWorkspace />
    </ErrorBoundary>
  );
}
