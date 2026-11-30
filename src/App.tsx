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
} from 'lucide-react';
import {
  buildHouseholdInviteUrl,
  db,
  generateInviteCode,
  generateSafeId,
  getAccessToken,
  getTokenExpiresAtMs,
  googleSignIn,
  handleFirestoreError,
  initAuth,
  isSilentRefreshConfigured,
  logout,
  OperationType,
  sanitizeCalendarCacheDocId,
  sanitizeTaskId,
  trySilentWorkspaceTokenRefresh,
  VALIDATION_LIMITS,
} from './firebase';
import {
  AppearanceMode,
  BackupPayload,
  CalendarEventItem,
  Household,
  HouseholdInvite,
  HouseholdMember,
  HouseholdRole,
  HouseholdSettings,
  HouseholdTask,
  TaskAttachment,
  WorkspaceErrorInfo,
  WorkspaceShareOutcome,
} from './types';
import {
  buildBackupPayload,
  createCalendarEvent,
  deleteCalendarEvent,
  downloadBackupJsonFile,
  downloadDriveFile,
  getAssigneeDisplayLabel,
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

type NavTab = 'tasks' | 'schedule' | 'settings';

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

  // Navigation tab
  const [activeTab, setActiveTab] = useState<NavTab>('tasks');

  // Task Detail Drawer state
  const [selectedTask, setSelectedTask] = useState<HouseholdTask | null>(null);
  const [isNewTaskDrawer, setIsNewTaskDrawer] = useState(false);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);

  // Google Calendar & Drive state (persisted in Firestore calendarCache for instant reload)
  const [cachedCalendarDocs, setCachedCalendarDocs] = useState<
    CachedCalendarDoc[]
  >([]);
  const [isSyncingCalendar, setIsSyncingCalendar] = useState(false);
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

  const calendarEvents = useMemo(
    () =>
      cachedCalendarDocs
        .filter((docItem) => docItem.calendarId === activeCalendarId)
        .map((docItem) => docItem.event),
    [cachedCalendarDocs, activeCalendarId]
  );

  const effectiveLastCalendarSyncAt = useMemo(() => {
    if (lastCalendarSyncAt) return lastCalendarSyncAt;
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
    household?.lastCalendarSyncAt,
    cachedCalendarDocs,
    activeCalendarId,
  ]);

  const tasksRef = useRef<HouseholdTask[]>([]);
  tasksRef.current = tasks;
  const cachedCalendarDocsRef = useRef<CachedCalendarDoc[]>([]);
  cachedCalendarDocsRef.current = cachedCalendarDocs;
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
        setCachedCalendarDocs([]);
        setLastCalendarSyncAt(null);
        setHouseholdInvites([]);
        setPendingUserInvites([]);
        setSessionResolved(false);
        setBypassInviteChoice(false);
        setHoldOnboardingSummary(false);
        didInitialCalendarSyncRef.current = null;
        didSilentRefreshAttemptRef.current = null;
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
            if (!memberSnap.exists()) {
              resolvedHid = null;
              await setDoc(profileRef, {
                uid: user.uid,
                email: emailLower,
                displayName,
                photoURL: user.photoURL || null,
                activeHouseholdId: null,
                updatedAt: serverTimestamp(),
              });
            }
          } catch {
            // Permission denied means user was removed from that household
            resolvedHid = null;
            await setDoc(profileRef, {
              uid: user.uid,
              email: emailLower,
              displayName,
              photoURL: user.photoURL || null,
              activeHouseholdId: null,
              updatedAt: serverTimestamp(),
            });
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
              batch.set(profileRef, {
                uid: user.uid,
                email: emailLower,
                displayName,
                photoURL: user.photoURL || null,
                activeHouseholdId: LEGACY_HOUSEHOLD_ID,
                updatedAt: serverTimestamp(),
              });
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
                batch.set(profileRef, {
                  uid: user.uid,
                  email: emailLower,
                  displayName,
                  photoURL: user.photoURL || null,
                  activeHouseholdId: LEGACY_HOUSEHOLD_ID,
                  updatedAt: serverTimestamp(),
                });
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
          const inviteQuery = query(
            collection(db, 'householdInvites'),
            where('inviteeEmail', '==', emailLower),
            where('status', '==', 'pending')
          );
          const invSnap = await getDocs(inviteQuery);
          matchedInvites = invSnap.docs.map((d) => mapInviteDoc(d.id, d.data()));
        }

        if (!cancelled) {
          setActiveHouseholdId(resolvedHid);
          setPendingUserInvites(matchedInvites);
          setSessionResolved(true);
        }
      } catch (err) {
        if (!cancelled) {
          console.error('Failed to resolve household session:', err);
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
      setCachedCalendarDocs([]);
      setLastCalendarSyncAt(null);
      setHouseholdInvites([]);
      return;
    }

    const hid = activeHouseholdId;
    const householdDocPath = `households/${hid}`;
    const membersColPath = `households/${hid}/members`;
    const tasksColPath = `households/${hid}/tasks`;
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

    const unsubCalendarCache = onSnapshot(
      collection(db, 'households', hid, 'calendarCache'),
      (snap) => {
        const loaded: CachedCalendarDoc[] = [];
        for (const d of snap.docs) {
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
        setCachedCalendarDocs(loaded);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, calendarCacheColPath);
      }
    );

    return () => {
      unsubHousehold();
      unsubMembers();
      unsubTasks();
      unsubCalendarCache();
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
  // 1) In-memory token (strictly non-persistent) ->
  // 2) Silent GIS background refresh (if VITE_GOOGLE_OAUTH_CLIENT_ID is configured) ->
  // 3) No-consent Firebase popup with login_hint (only forcing consent when explicitly requested)
  const ensureWorkspaceToken = useCallback(
    async (options?: {
      interactive?: boolean;
      forceConsent?: boolean;
    }): Promise<string | null> => {
      const forceConsent = Boolean(options?.forceConsent);
      const interactive = options?.interactive ?? true;

      if (!forceConsent) {
        const memToken = getAccessToken();
        if (memToken) {
          setAccessToken((prev) => (prev === memToken ? prev : memToken));
          return memToken;
        }

        if (isSilentRefreshConfigured) {
          const silentToken = await trySilentWorkspaceTokenRefresh(
            user?.email || null
          );
          if (silentToken) {
            setAccessToken(silentToken);
            setWorkspaceError(null);
            return silentToken;
          }
        }
      }

      if (interactive) {
        return await handleGoogleSignIn({ forceConsent });
      }

      return null;
    },
    [user?.email, handleGoogleSignIn]
  );

  // Silent background refresh on page reload when VITE_GOOGLE_OAUTH_CLIENT_ID is configured
  const didSilentRefreshAttemptRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      !authReady ||
      !user ||
      !activeHouseholdId ||
      accessToken ||
      !isSilentRefreshConfigured ||
      holdOnboardingSummary
    ) {
      return;
    }

    if (didSilentRefreshAttemptRef.current === activeHouseholdId) {
      return;
    }
    didSilentRefreshAttemptRef.current = activeHouseholdId;

    let cancelled = false;
    void trySilentWorkspaceTokenRefresh(user.email || null).then((token) => {
      if (!cancelled && token) {
        setAccessToken(token);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [authReady, user, activeHouseholdId, accessToken, holdOnboardingSummary]);

  // Proactive pre-expiry silent renewal so long-running tabs stay live without popups
  useEffect(() => {
    if (!accessToken || !isSilentRefreshConfigured || !user) {
      return;
    }

    const expiresAt = getTokenExpiresAtMs();
    const delayMs =
      expiresAt !== null && expiresAt > 0
        ? Math.max(30_000, expiresAt - Date.now() - 3 * 60 * 1000)
        : 50 * 60 * 1000;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      void trySilentWorkspaceTokenRefresh(user.email || null).then(
        (nextToken) => {
          if (!cancelled && nextToken) {
            setAccessToken(nextToken);
          }
        }
      );
    }, delayMs);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [accessToken, user]);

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

    batch.set(doc(db, 'households', hid), {
      id: hid,
      name: payload.householdName.slice(
        0,
        VALIDATION_LIMITS.MAX_HOUSEHOLD_NAME_LENGTH
      ),
      createdByUid: user.uid,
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

    batch.set(doc(db, 'userProfiles', user.uid), {
      uid: user.uid,
      email: emailLower,
      displayName: myDisplayName,
      photoURL: user.photoURL || null,
      activeHouseholdId: hid,
      updatedAt: serverTimestamp(),
    });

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
        calendarShared: false,
        driveShared: false,
        status: 'pending',
        acceptedByUid: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      createdInvites.push({ id: invId, email: cleanEmail, role: inv.role });
    }

    // Hold onboarding Step 4 summary visible before flipping activeHouseholdId
    setHoldOnboardingSummary(true);
    await batch.commit();
    setActiveHouseholdId(hid);
    clearUrlInviteParams();

    // Auto-share Google Calendar & Drive folder for each invited member if token is present
    const token = await ensureWorkspaceToken({
      interactive: createdInvites.length > 0,
      forceConsent: false,
    });

    const shareOutcomes: WorkspaceShareOutcome[] = [];
    for (const inv of createdInvites) {
      if (token) {
        try {
          const outcome = await shareHouseholdResourcesWithMember(
            token,
            payload.sharedCalendarId,
            payload.sharedDriveFolderId,
            inv.email,
            inv.role
          );
          shareOutcomes.push(outcome);
          await updateDoc(doc(db, 'householdInvites', inv.id), {
            calendarShared: outcome.calendarShared,
            driveShared: outcome.driveShared,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          captureWorkspaceError(err);
          shareOutcomes.push({
            email: inv.email,
            calendarShared: false,
            calendarNote: 'Reconnect Google Workspace to retry sharing.',
            calendarManualUrl:
              'https://calendar.google.com/calendar/u/0/r/settings',
            driveShared: false,
            driveNote: 'Reconnect Google Workspace to retry sharing.',
            driveManualUrl: payload.sharedDriveFolderId
              ? `https://drive.google.com/drive/folders/${encodeURIComponent(
                  payload.sharedDriveFolderId
                )}`
              : 'https://drive.google.com/drive/my-drive',
          });
        }
      } else {
        shareOutcomes.push({
          email: inv.email,
          calendarShared: false,
          calendarNote: 'Google Workspace token not connected yet.',
          calendarManualUrl:
            'https://calendar.google.com/calendar/u/0/r/settings',
          driveShared: false,
          driveNote: 'Google Workspace token not connected yet.',
          driveManualUrl: payload.sharedDriveFolderId
            ? `https://drive.google.com/drive/folders/${encodeURIComponent(
                payload.sharedDriveFolderId
              )}`
            : 'https://drive.google.com/drive/my-drive',
        });
      }
    }

    // Import tasks if user uploaded a .json backup during onboarding
    if (payload.importedBackup && payload.importedBackup.tasks.length > 0) {
      for (const item of payload.importedBackup.tasks) {
        const cleanId = sanitizeTaskId(item.id);
        const now = new Date();
        const createdAt = item.createdAt ? new Date(item.createdAt) : now;
        const updatedAt = item.updatedAt ? new Date(item.updatedAt) : now;
        const dueDate = item.dueDate ? new Date(item.dueDate) : null;
        try {
          await setDoc(doc(db, 'households', hid, 'tasks', cleanId), {
            id: cleanId,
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
            dueDate: dueDate ? Timestamp.fromDate(dueDate) : null,
            isAllDay: Boolean(item.isAllDay),
            subtasks: Array.isArray(item.subtasks)
              ? item.subtasks.slice(0, VALIDATION_LIMITS.MAX_SUBTASKS)
              : [],
            attachments: Array.isArray(item.attachments)
              ? item.attachments.slice(0, VALIDATION_LIMITS.MAX_ATTACHMENTS)
              : [],
            calendarEventId: item.calendarEventId || null,
            isCompleted: Boolean(item.isCompleted),
            createdBy: item.createdBy || emailLower,
            createdAt: Timestamp.fromDate(createdAt),
            updatedAt: Timestamp.fromDate(updatedAt),
          });
        } catch (err) {
          console.warn('Could not import task during onboarding:', cleanId, err);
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
    batch.set(doc(db, 'userProfiles', user.uid), {
      uid: user.uid,
      email: emailLower,
      displayName,
      photoURL: user.photoURL || null,
      activeHouseholdId: invite.householdId,
      updatedAt: serverTimestamp(),
    });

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
        calendarShared: false,
        driveShared: false,
        status: 'pending',
        acceptedByUid: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, invitePath);
    }

    const token = await ensureWorkspaceToken({
      interactive: true,
      forceConsent: false,
    });

    let outcome: WorkspaceShareOutcome;
    if (token) {
      try {
        outcome = await shareHouseholdResourcesWithMember(
          token,
          currentHousehold.sharedCalendarId,
          currentHousehold.sharedDriveFolderId,
          cleanInviteeEmail,
          draft.role
        );
        await updateDoc(doc(db, 'householdInvites', invId), {
          calendarShared: outcome.calendarShared,
          driveShared: outcome.driveShared,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        captureWorkspaceError(err);
        outcome = {
          email: cleanInviteeEmail,
          calendarShared: false,
          calendarNote: 'Reconnect Google Workspace to retry sharing.',
          calendarManualUrl:
            'https://calendar.google.com/calendar/u/0/r/settings',
          driveShared: false,
          driveNote: 'Reconnect Google Workspace to retry sharing.',
          driveManualUrl: currentHousehold.sharedDriveFolderId
            ? `https://drive.google.com/drive/folders/${encodeURIComponent(
                currentHousehold.sharedDriveFolderId
              )}`
            : 'https://drive.google.com/drive/my-drive',
        };
      }
    } else {
      outcome = {
        email: cleanInviteeEmail,
        calendarShared: false,
        calendarNote: 'Connect Google Workspace to auto-share Calendar.',
        calendarManualUrl:
          'https://calendar.google.com/calendar/u/0/r/settings',
        driveShared: false,
        driveNote: 'Connect Google Workspace to auto-share Drive folder.',
        driveManualUrl: currentHousehold.sharedDriveFolderId
          ? `https://drive.google.com/drive/folders/${encodeURIComponent(
              currentHousehold.sharedDriveFolderId
            )}`
          : 'https://drive.google.com/drive/my-drive',
      };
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

    const outcome = await shareHouseholdResourcesWithMember(
      token,
      currentHousehold.sharedCalendarId,
      currentHousehold.sharedDriveFolderId,
      invite.inviteeEmail,
      invite.role
    );

    await updateDoc(doc(db, 'householdInvites', invite.id), {
      calendarShared: outcome.calendarShared,
      driveShared: outcome.driveShared,
      updatedAt: serverTimestamp(),
    });

    showToast(
      outcome.calendarShared &&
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
      batch.set(doc(db, 'userProfiles', user.uid), {
        uid: user.uid,
        email: emailLower,
        displayName,
        photoURL: user.photoURL || null,
        activeHouseholdId: null,
        updatedAt: serverTimestamp(),
      });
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

  // Calendar -> App Two-Way Sync (with syncToken, HTTP 410 full-window recovery, and Firestore calendarCache persistence)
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
        const isFullWindowSync =
          !storedSyncToken || result.didFullWindowRecovery;
        const seenDocIds = new Set<string>();
        const batchOps: Array<
          | { type: 'set'; docId: string; data: Record<string, any> }
          | { type: 'delete'; docId: string }
        > = [];

        for (const ev of result.events) {
          if (!ev.id) continue;
          const docId = sanitizeCalendarCacheDocId(ev.id);
          seenDocIds.add(docId);
          batchOps.push({
            type: 'set',
            docId,
            data: {
              id: docId,
              googleEventId: ev.id.slice(0, 256),
              calendarId: calId.slice(0, 256),
              summary: (ev.summary || '(Untitled Event)').slice(
                0,
                VALIDATION_LIMITS.MAX_CALENDAR_SUMMARY_LENGTH
              ),
              description: (ev.description || '').slice(
                0,
                VALIDATION_LIMITS.MAX_DESCRIPTION_LENGTH
              ),
              start: Timestamp.fromDate(ev.start),
              end: ev.end ? Timestamp.fromDate(ev.end) : null,
              isAllDay: Boolean(ev.isAllDay),
              htmlLink: ev.htmlLink
                ? ev.htmlLink.slice(0, VALIDATION_LIMITS.MAX_HTML_LINK_LENGTH)
                : null,
              updated: Timestamp.fromDate(ev.updated),
              syncedAt: serverTimestamp(),
            },
          });
        }

        for (const delId of result.deletedEventIds) {
          if (!delId) continue;
          const docId = sanitizeCalendarCacheDocId(delId);
          if (!seenDocIds.has(docId)) {
            batchOps.push({ type: 'delete', docId });
          }
        }

        if (isFullWindowSync) {
          for (const existingDoc of existingCacheDocsForCal) {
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
            const ref = doc(db, 'households', hid, 'calendarCache', op.docId);
            if (op.type === 'set') {
              batch.set(ref, op.data);
            } else {
              batch.delete(ref);
            }
          }
          try {
            await batch.commit();
          } catch (cacheErr) {
            handleFirestoreError(
              cacheErr,
              OperationType.WRITE,
              `households/${hid}/calendarCache`
            );
          }
        }

        // Reconcile linked Firestore tasks using last-write-wins via updatedAt
        const currentTasks = tasksRef.current;
        const currentSettings = settingsRef.current;
        const currentMembers = membersRef.current;

        for (const ev of result.events) {
          const linkedTask = currentTasks.find(
            (t) => t.calendarEventId === ev.id
          );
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
          const linkedTask = currentTasks.find(
            (t) => t.calendarEventId === deletedId
          );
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
    },
    [ensureWorkspaceToken, captureWorkspaceError]
  );

  // Sync on launch once household, tasks, and access token are available
  const didInitialCalendarSyncRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      authReady &&
      activeHouseholdId &&
      householdLoaded &&
      tasksLoaded &&
      accessToken &&
      !holdOnboardingSummary &&
      didInitialCalendarSyncRef.current !== activeHouseholdId
    ) {
      didInitialCalendarSyncRef.current = activeHouseholdId;
      void performCalendarSync(accessToken);
    }
  }, [
    authReady,
    activeHouseholdId,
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
          membersRef.current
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
          `Backed up ${tasksRef.current.length} tasks to Drive (${res.latestFileName} & ${res.weeklyFileName}).`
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
      user?.email || BOOTSTRAPPED_LEGACY_OWNER_EMAIL
    );
    const fileName = downloadBackupJsonFile(payload);
    showToast(`Downloaded ${fileName} (${payload.tasks.length} tasks).`);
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

  // Create or Update Task + App -> Calendar Two-Way Sync
  const handleSaveTask = async (
    taskData: Omit<HouseholdTask, 'createdAt' | 'updatedAt'>,
    syncWithCalendar: boolean
  ) => {
    const hid = activeHouseholdIdRef.current;
    if (!hid) return;

    const cleanId = sanitizeTaskId(taskData.id);
    const existingTask = tasks.find((t) => t.id === cleanId);
    const nowDate = new Date();
    const wantsCalendarSync = Boolean(syncWithCalendar && taskData.dueDate);
    const wantsCalendarUnlink = Boolean(
      taskData.calendarEventId && (!syncWithCalendar || !taskData.dueDate)
    );
    const token =
      wantsCalendarSync || wantsCalendarUnlink
        ? await ensureWorkspaceToken({
            interactive: true,
            forceConsent: false,
          })
        : null;
    let nextCalendarEventId = taskData.calendarEventId;
    let calendarOutcome:
      | 'none'
      | 'synced'
      | 'removed'
      | 'skipped_no_token'
      | 'failed' = 'none';

    const fullTaskForCalendar: HouseholdTask = {
      ...taskData,
      id: cleanId,
      createdAt: existingTask?.createdAt || nowDate,
      updatedAt: nowDate,
    };

    if (wantsCalendarSync || wantsCalendarUnlink) {
      if (!token) {
        calendarOutcome = 'skipped_no_token';
      } else {
        try {
          const calId = householdSettings.sharedCalendarId || 'primary';
          if (wantsCalendarSync && taskData.dueDate) {
            if (nextCalendarEventId) {
              nextCalendarEventId = await updateCalendarEvent(
                token,
                calId,
                nextCalendarEventId,
                fullTaskForCalendar,
                householdSettings,
                members
              );
            } else {
              nextCalendarEventId = await createCalendarEvent(
                token,
                calId,
                fullTaskForCalendar,
                householdSettings,
                members
              );
            }
            calendarOutcome = 'synced';

            // Keep Firestore calendarCache immediately aligned with the newly synced event
            if (nextCalendarEventId) {
              const cacheDocId = sanitizeCalendarCacheDocId(nextCalendarEventId);
              const eventEndDate = taskData.isAllDay
                ? new Date(
                    taskData.dueDate.getFullYear(),
                    taskData.dueDate.getMonth(),
                    taskData.dueDate.getDate() + 1,
                    17,
                    0,
                    0
                  )
                : new Date(taskData.dueDate.getTime() + 60 * 60 * 1000);
              try {
                await setDoc(
                  doc(db, 'households', hid, 'calendarCache', cacheDocId),
                  {
                    id: cacheDocId,
                    googleEventId: nextCalendarEventId.slice(0, 256),
                    calendarId: calId.slice(0, 256),
                    summary: (
                      taskData.title || '(Untitled Event)'
                    ).slice(0, VALIDATION_LIMITS.MAX_CALENDAR_SUMMARY_LENGTH),
                    description: (taskData.description || '').slice(
                      0,
                      VALIDATION_LIMITS.MAX_DESCRIPTION_LENGTH
                    ),
                    start: Timestamp.fromDate(taskData.dueDate),
                    end: Timestamp.fromDate(eventEndDate),
                    isAllDay: Boolean(taskData.isAllDay),
                    htmlLink: null,
                    updated: Timestamp.fromDate(nowDate),
                    syncedAt: serverTimestamp(),
                  }
                );
              } catch {
                // Non-blocking cache write; next Sync Now will reconcile
              }
            }
          } else if (wantsCalendarUnlink && nextCalendarEventId) {
            const removedCalEventId = nextCalendarEventId;
            await deleteCalendarEvent(token, calId, removedCalEventId);
            nextCalendarEventId = null;
            calendarOutcome = 'removed';
            try {
              await deleteDoc(
                doc(
                  db,
                  'households',
                  hid,
                  'calendarCache',
                  sanitizeCalendarCacheDocId(removedCalEventId)
                )
              );
            } catch {
              // Non-blocking cache cleanup
            }
          }
        } catch (calErr) {
          calendarOutcome = 'failed';
          captureWorkspaceError(calErr);
        }
      }
    }

    const taskDocPath = `households/${hid}/tasks/${cleanId}`;
    const nowTs = Timestamp.fromDate(nowDate);
    const createdTs = existingTask
      ? Timestamp.fromDate(existingTask.createdAt)
      : nowTs;

    const firestorePayload = {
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
      assignee: taskData.assignee,
      dueDate: taskData.dueDate ? Timestamp.fromDate(taskData.dueDate) : null,
      isAllDay: Boolean(taskData.isAllDay),
      subtasks: taskData.subtasks.slice(0, VALIDATION_LIMITS.MAX_SUBTASKS),
      attachments: taskData.attachments.slice(
        0,
        VALIDATION_LIMITS.MAX_ATTACHMENTS
      ),
      calendarEventId: nextCalendarEventId || null,
      isCompleted: Boolean(taskData.isCompleted),
      createdBy:
        existingTask?.createdBy ||
        user?.email?.toLowerCase() ||
        BOOTSTRAPPED_LEGACY_OWNER_EMAIL,
      createdAt: createdTs,
      updatedAt: nowTs,
    };

    try {
      if (existingTask) {
        const { id: _id, createdBy: _cb, createdAt: _ca, ...updateFields } =
          firestorePayload;
        await updateDoc(doc(db, 'households', hid, 'tasks', cleanId), updateFields);
      } else {
        await setDoc(doc(db, 'households', hid, 'tasks', cleanId), firestorePayload);
      }

      if (calendarOutcome === 'synced') {
        showToast(
          existingTask
            ? 'Task updated & synced to shared Google Calendar.'
            : 'Task added & synced to shared Google Calendar.'
        );
      } else if (calendarOutcome === 'removed') {
        showToast('Task updated & removed from shared Google Calendar.');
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
      } else {
        showToast(existingTask ? 'Task updated.' : 'New task added.');
      }
    } catch (err) {
      handleFirestoreError(
        err,
        existingTask ? OperationType.UPDATE : OperationType.CREATE,
        taskDocPath
      );
    }
  };

  // Toggle task completion inline
  const handleToggleTaskComplete = async (task: HouseholdTask) => {
    const hid = activeHouseholdIdRef.current;
    if (!hid) return;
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

      if (task.calendarEventId) {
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
    if (!targetTask || !targetTask.calendarEventId || !targetTask.dueDate) return;

    const token = await ensureWorkspaceToken({
      interactive: true,
      forceConsent: false,
    });
    if (!token) return;

    try {
      await updateCalendarEvent(
        token,
        householdSettings.sharedCalendarId || 'primary',
        targetTask.calendarEventId,
        targetTask,
        householdSettings,
        members
      );
      showToast('Updated assignee on shared Google Calendar.');
    } catch (err) {
      captureWorkspaceError(err, () => handleConfirmCalendarClaimSync());
    }
  };

  // Delete Task + Linked Google Calendar Event
  const handleDeleteTask = async (
    task: HouseholdTask,
    removeCalendarEvent: boolean
  ) => {
    const hid = activeHouseholdIdRef.current;
    if (!hid) return;

    if (removeCalendarEvent && task.calendarEventId) {
      const token = await ensureWorkspaceToken({
        interactive: true,
        forceConsent: false,
      });
      if (token) {
        try {
          await deleteCalendarEvent(
            token,
            householdSettings.sharedCalendarId || 'primary',
            task.calendarEventId
          );
          try {
            await deleteDoc(
              doc(
                db,
                'households',
                hid,
                'calendarCache',
                sanitizeCalendarCacheDocId(task.calendarEventId)
              )
            );
          } catch {
            // Non-blocking cache cleanup
          }
        } catch (calErr) {
          captureWorkspaceError(calErr);
        }
      }
    }

    const taskDocPath = `households/${hid}/tasks/${task.id}`;
    try {
      await deleteDoc(doc(db, 'households', hid, 'tasks', task.id));
      showToast(`Deleted "${task.title}".`);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, taskDocPath);
    }
  };

  // One-click "Track" unlinked Google Calendar event into Firestore task
  const handleTrackCalendarEvent = async (ev: CalendarEventItem) => {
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
      calendarEventId: ev.id,
      isCompleted: false,
      createdBy: user?.email?.toLowerCase() || BOOTSTRAPPED_LEGACY_OWNER_EMAIL,
      createdAt: nowTs,
      updatedAt: nowTs,
    };

    try {
      await setDoc(doc(db, 'households', hid, 'tasks', cleanId), payload);
      showToast(`Now tracking "${ev.summary}" in Tasks.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, taskDocPath);
    }
  };

  // Upload file attachment directly to sharedDriveFolderId via multipart/related
  const handleUploadAttachment = async (
    file: File
  ): Promise<TaskAttachment> => {
    const token = await ensureWorkspaceToken({
      interactive: true,
      forceConsent: false,
    });
    if (!token) {
      throw new Error('Please resume your Google session first.');
    }

    try {
      const uploaded = await uploadFileMultipartToDrive(
        token,
        householdSettings.sharedDriveFolderId,
        file,
        user?.email?.toLowerCase() || BOOTSTRAPPED_LEGACY_OWNER_EMAIL
      );
      showToast(`Uploaded "${file.name}" to shared Drive folder.`);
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

    for (const item of payload.tasks) {
      const cleanId = sanitizeTaskId(item.id);
      const existing = tasks.find((t) => t.id === cleanId);
      const incomingUpdatedAt = item.updatedAt
        ? new Date(item.updatedAt)
        : new Date();
      const incomingCreatedAt = item.createdAt
        ? new Date(item.createdAt)
        : incomingUpdatedAt;
      const incomingDueDate = item.dueDate ? new Date(item.dueDate) : null;

      if (
        existing &&
        existing.updatedAt.getTime() >= incomingUpdatedAt.getTime()
      ) {
        skipped++;
        continue;
      }

      const taskDocPath = `households/${hid}/tasks/${cleanId}`;
      const docPayload = {
        id: cleanId,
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
          existing?.createdBy ||
          item.createdBy ||
          user?.email?.toLowerCase() ||
          BOOTSTRAPPED_LEGACY_OWNER_EMAIL,
        createdAt: existing
          ? Timestamp.fromDate(existing.createdAt)
          : Timestamp.fromDate(incomingCreatedAt),
        updatedAt: Timestamp.fromDate(incomingUpdatedAt),
      };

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

    showToast(
      `Restore complete: ${added} added, ${updated} updated, ${skipped} unchanged.`
    );
    return { added, updated, skipped, settingsUpdated, invitesCreated };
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
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg-canvas)] p-6">
        <div className="text-center space-y-3">
          <img
            src="/assets/aistudio/image_04dd6c6e.png"
            alt="Clay St logo"
            referrerPolicy="no-referrer"
            className="w-20 h-20 rounded-3xl mx-auto object-cover shadow-xs"
          />
          <div className="font-display font-semibold text-base text-[var(--text-secondary)]">
            Warming up Clay St...
          </div>
        </div>
      </div>
    );
  }

  // Sign-In Hero Card
  if (!user) {
    const hasInviteLink = Boolean(urlInviteParams.token || urlInviteParams.householdId);
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg-canvas)] p-6">
        <div className="max-w-md w-full rounded-3xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-8 sm:p-10 text-center shadow-sm">
          <img
            src="/assets/aistudio/image_04dd6c6e.png"
            alt="Clay St kitten logo with checklist"
            referrerPolicy="no-referrer"
            className="w-32 h-32 rounded-3xl mx-auto mb-5 object-cover shadow-xs"
          />
          <h1 className="text-3xl font-display font-bold text-[var(--text-primary)]">
            {hasInviteLink ? 'You’re Invited to Clay St' : 'Clay St'}
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-2 mb-7 leading-relaxed">
            {hasInviteLink
              ? 'Sign in with your invited Google account to join your shared household tasks, Google Calendar, and Drive folder.'
              : 'A calm shared household hub for spouses and families. Coordinate immediate next steps, shared Google Calendar dates, and Google Drive files together.'}
          </p>

          {loginError && (
            <div className="mb-4 rounded-2xl bg-[#B93829]/10 border border-[#B93829]/30 p-3 text-xs font-semibold text-[#B93829] dark:text-[#F3A78C]">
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

          <p className="text-xs text-[var(--text-muted)] mt-5">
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
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg-canvas)] p-6">
        <div className="max-w-md w-full rounded-3xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-8 text-center shadow-sm">
          <div className="w-12 h-12 rounded-2xl bg-[var(--bg-container)] flex items-center justify-center text-[var(--accent-terracotta)] mx-auto mb-4">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-display font-semibold text-[var(--text-primary)]">
            Verified Google Email Required
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-2 mb-6 leading-relaxed">
            Signed in as <span className="font-bold">{user.email}</span>. Please
            sign in with a verified Google email address to access or create a
            household.
          </p>
          <button
            type="button"
            onClick={() => void logout()}
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-sm font-bold inline-flex items-center gap-2 hover:opacity-95 transition-opacity cursor-pointer"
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
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg-canvas)] p-6">
        <div className="text-center space-y-3">
          <img
            src="/assets/aistudio/image_04dd6c6e.png"
            alt="Clay St logo"
            referrerPolicy="no-referrer"
            className="w-20 h-20 rounded-3xl mx-auto object-cover shadow-xs"
          />
          <div className="font-display font-semibold text-base text-[var(--text-secondary)]">
            Checking your household membership...
          </div>
        </div>
      </div>
    );
  }

  // Keep OnboardingWizard visible during Step 4 completion summary or when user has no household yet
  if (holdOnboardingSummary) {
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

  // Post-Auth Routing when user is not yet in an active household
  if (!activeHouseholdId) {
    if (pendingUserInvites.length > 0 && !bypassInviteChoice) {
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
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg-canvas)] p-6">
        <div className="text-center space-y-3">
          <img
            src="/assets/aistudio/image_04dd6c6e.png"
            alt="Clay St logo"
            referrerPolicy="no-referrer"
            className="w-20 h-20 rounded-3xl mx-auto object-cover shadow-xs"
          />
          <div className="font-display font-semibold text-base text-[var(--text-secondary)]">
            Loading your household workspace...
          </div>
        </div>
      </div>
    );
  }

  const activeUnclaimedCount = tasks.filter(
    (t) => !t.isCompleted && t.assignee === 'EITHER'
  ).length;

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
      <aside className="hidden md:flex md:w-64 md:flex-col md:fixed md:inset-y-0 bg-[var(--bg-card)] border-r border-[var(--border-subtle)] p-5 justify-between z-20">
        <div className="space-y-6">
          {/* Brand Lockup */}
          <div className="flex items-center gap-3 px-2">
            <img
              src="/assets/aistudio/image_04dd6c6e.png"
              alt="Clay St logo"
              referrerPolicy="no-referrer"
              className="w-11 h-11 rounded-2xl object-cover border border-[var(--border-subtle)] shrink-0"
            />
            <div className="min-w-0">
              <div className="text-xl font-display font-bold tracking-tight text-[var(--text-primary)] leading-tight whitespace-nowrap">
                Clay St
              </div>
              <div className="text-[11px] font-semibold text-[var(--text-muted)] truncate">
                {household.name}
              </div>
            </div>
          </div>

          {/* Primary Navigation Links */}
          <nav className="space-y-1.5" aria-label="Main navigation">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full min-h-[46px] px-4 py-2.5 rounded-2xl text-sm font-bold flex items-center justify-between transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[var(--accent-terracotta)] text-white dark:text-[#181412]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-container)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span className="inline-flex items-center gap-3">
                    <Icon className="w-4 h-4" />
                    {item.label}
                  </span>
                  {typeof item.badge === 'number' && (
                    <span
                      className={`px-2 py-0.5 rounded-lg text-xs font-bold tabular-nums ${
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
        <div className="rounded-2xl bg-[var(--bg-container)] border border-[var(--border-subtle)] p-3.5">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[var(--bg-card)] flex items-center justify-center font-display font-bold text-xs text-[var(--accent-terracotta)] shrink-0">
              {mySidebarName[0].toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-bold text-[var(--text-primary)] truncate">
                {mySidebarName} ·{' '}
                {currentMemberRole === 'admin' ? 'Admin' : 'Member'}
              </div>
              <div className="text-[11px] text-[var(--text-muted)] truncate">
                {accessToken ? 'Google sync live' : 'Synced · Cached'}
              </div>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 md:pl-64 flex flex-col min-h-screen">
        {/* Top App Header (3-Zone Top Bar Contract) */}
        <header className="sticky top-0 z-20 bg-[var(--bg-canvas)]/90 backdrop-blur-md border-b border-[var(--border-subtle)] px-5 sm:px-8 h-14 flex items-center justify-between gap-8">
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
                ? 'Shared Schedule'
                : 'Household Settings'}
            </span>
          </div>

          {/* Zone 2: Concise Single-Line Links */}
          <nav className="hidden lg:flex items-center gap-6 text-xs font-bold text-[var(--text-secondary)]">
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
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              disabled={isSyncingCalendar}
              onClick={() => void performCalendarSync()}
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] hover:border-[var(--accent-terracotta)] text-xs font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-[var(--accent-terracotta)] ${
                  isSyncingCalendar ? 'animate-spin' : ''
                }`}
              />
              {isSyncingCalendar ? 'Syncing...' : 'Sync Now'}
            </button>
          </div>
        </header>

        {/* Main Viewport Container */}
        <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-8 py-6">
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

          {/* Active Tab Content */}
          {activeTab === 'tasks' && (
            <TasksTab
              tasks={tasks}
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
              tasks={tasks}
              calendarEvents={calendarEvents}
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

          {activeTab === 'settings' && (
            <SettingsTab
              user={user}
              household={household}
              members={members}
              invites={householdInvites}
              currentMemberRole={currentMemberRole}
              tasksCount={tasks.length}
              appearance={appearance}
              hasWorkspaceToken={Boolean(accessToken)}
              accessToken={accessToken}
              isBackingUp={isBackingUp}
              onChangeAppearance={setAppearance}
              onSaveHouseholdConfig={handleSaveHouseholdConfig}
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
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 h-16 bg-[var(--bg-card)]/95 backdrop-blur-md border-t border-[var(--border-subtle)] grid grid-cols-3 items-center px-2"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`min-h-[48px] rounded-xl flex flex-col items-center justify-center relative transition-colors cursor-pointer ${
                active
                  ? 'text-[var(--accent-terracotta)] font-bold'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              <div className="relative">
                <Icon className="w-5 h-5" />
                {typeof item.badge === 'number' && (
                  <span className="absolute -top-1.5 -right-3 px-1.5 py-0.2 rounded-full bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-[10px] font-bold tabular-nums">
                    {item.badge}
                  </span>
                )}
              </div>
              <span className="text-[11px] mt-0.5 whitespace-nowrap">
                {item.label}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Slide-Over Task Detail Drawer */}
      <TaskDetailDrawer
        task={selectedTask}
        isNew={isNewTaskDrawer}
        isOpen={isDrawerOpen}
        settings={householdSettings}
        members={members}
        currentUserEmail={user.email.toLowerCase()}
        hasWorkspaceToken={Boolean(accessToken)}
        onClose={() => setIsDrawerOpen(false)}
        onSaveTask={handleSaveTask}
        onDeleteTask={handleDeleteTask}
        onClaimTask={handleClaimTask}
        onUploadAttachment={handleUploadAttachment}
        onDownloadAttachment={handleDownloadAttachment}
      />

      {/* Confirmation Prompt to Sync Claimed Member to Shared Google Calendar */}
      <ConfirmDialog
        isOpen={Boolean(pendingCalendarClaimTask)}
        title="Update Shared Calendar Event?"
        description={
          pendingCalendarClaimTask
            ? `"${pendingCalendarClaimTask.title}" is linked to your shared Google Calendar. Would you like to update [Assigned: ${getAssigneeDisplayLabel(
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

      {/* Unobtrusive Toast Notification with Optional Undo Action */}
      {toast && (
        <div
          role="status"
          className="fixed left-1/2 -translate-x-1/2 bottom-20 md:bottom-6 z-50 max-w-[calc(100vw-2rem)] rounded-2xl bg-[var(--text-primary)] text-[var(--bg-card)] px-4 py-2.5 text-xs font-bold shadow-lg flex items-center gap-3"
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
              className="min-h-[32px] px-3 py-1 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-xs font-bold hover:opacity-95 transition-opacity cursor-pointer whitespace-nowrap shrink-0"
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
