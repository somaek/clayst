import {
  AssigneeType,
  BackupGroceryItemRecord,
  BackupMealPlanRecord,
  BackupPayload,
  CalendarEventItem,
  CalendarListEntry,
  DriveBackupFile,
  DriveFolderEntry,
  GroceryItem,
  Household,
  HouseholdCalendarMode,
  HouseholdMember,
  HouseholdRole,
  HouseholdSettings,
  HouseholdTask,
  MealPlanEntry,
  TaskAttachment,
  WorkspaceErrorInfo,
  WorkspaceShareOutcome,
} from '../types';
import {
  isGroceryAisle,
  isMealSlot,
  normalizeMealSlots,
} from '../utils/mealsAndGroceries';

export class WorkspaceApiError extends Error {
  public info: WorkspaceErrorInfo;

  constructor(info: WorkspaceErrorInfo) {
    super(info.message);
    this.name = 'WorkspaceApiError';
    this.info = info;
  }
}

async function parseGoogleApiError(
  service: 'calendar' | 'drive',
  res: Response
): Promise<WorkspaceApiError> {
  const serviceName = service === 'calendar' ? 'Google Calendar' : 'Google Drive';
  let rawText = '';
  let jsonBody: any = null;
  try {
    rawText = await res.text();
    jsonBody = JSON.parse(rawText);
  } catch {
    // non-json body
  }

  const errObj = jsonBody?.error;
  const errMsg: string =
    errObj?.message || rawText || `${serviceName} returned HTTP ${res.status}.`;
  const details: any[] = Array.isArray(errObj?.details) ? errObj.details : [];
  const errorsList: any[] = Array.isArray(errObj?.errors) ? errObj.errors : [];
  const firstReason: string = errorsList[0]?.reason || errObj?.status || '';

  if (res.status === 401) {
    return new WorkspaceApiError({
      service,
      status: 401,
      reason: 'auth_expired',
      title: `${serviceName} session token expired`,
      message: `Your Google Workspace access token has expired or needs to be refreshed. Click Reconnect below to continue syncing with ${serviceName}.`,
    });
  }

  if (res.status === 403) {
    const lowerMsg = errMsg.toLowerCase();
    const isApiDisabled =
      firstReason === 'accessNotConfigured' ||
      lowerMsg.includes('has not been used in project') ||
      lowerMsg.includes('it is disabled') ||
      lowerMsg.includes('api has not been enabled') ||
      details.some((d) => d?.reason === 'SERVICE_DISABLED');

    if (isApiDisabled) {
      let activationUrl: string | undefined;
      for (const d of details) {
        if (d?.metadata?.activationUrl) {
          activationUrl = d.metadata.activationUrl;
          break;
        }
      }
      if (!activationUrl) {
        const urlMatch = errMsg.match(
          /https:\/\/console\.developers\.google\.com[^\s"]+/
        );
        if (urlMatch) activationUrl = urlMatch[0];
      }

      return new WorkspaceApiError({
        service,
        status: 403,
        reason: 'api_disabled',
        title: `${serviceName} API is disabled in Google Cloud`,
        message: `HTTP 403 (API Disabled): The ${serviceName} API is not enabled on the Google Cloud project yet. Enable the API in Google Cloud Console, wait ~1 minute, and click Retry.`,
        activationUrl,
      });
    }

    const isScopeMissing =
      firstReason === 'insufficientPermissions' ||
      lowerMsg.includes('insufficient authentication scopes') ||
      lowerMsg.includes('insufficient permission') ||
      details.some((d) => d?.reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT');

    if (isScopeMissing) {
      return new WorkspaceApiError({
        service,
        status: 403,
        reason: 'insufficient_scopes',
        title: `Missing ${serviceName} OAuth Scope Consent`,
        message: `HTTP 403 (Missing Scope Consent): Clay St didn't receive permission for the ${serviceName} scope during sign-in. Click Reconnect & Grant Scopes and make sure the ${serviceName} checkbox is checked on the Google consent screen.`,
      });
    }

    return new WorkspaceApiError({
      service,
      status: 403,
      reason: 'other',
      title: `${serviceName} Access Denied (HTTP 403)`,
      message: `${errMsg} — Check that your account has write access to the configured shared ${
        service === 'calendar' ? 'Calendar' : 'Drive folder'
      }.`,
    });
  }

  return new WorkspaceApiError({
    service,
    status: res.status,
    reason: 'other',
    title: `${serviceName} Error (HTTP ${res.status})`,
    message: errMsg,
  });
}

// ============================================================================
// MULTI-MEMBER ASSIGNEE RESOLUTION HELPERS
// ============================================================================

export function isTaskAssignedToEmail(
  assignee: AssigneeType,
  email: string,
  settings: HouseholdSettings
): boolean {
  const norm = email.trim().toLowerCase();
  const a = (assignee || '').trim().toLowerCase();
  if (!a || a === 'either') return false;
  if (a === norm) return true;
  if (a === 'user_1' && settings.user1Email.toLowerCase() === norm) return true;
  if (a === 'user_2' && settings.user2Email.toLowerCase() === norm) return true;
  return false;
}

export function getAssigneeDisplayLabel(
  assignee: AssigneeType,
  settings: HouseholdSettings,
  members?: HouseholdMember[]
): string {
  const raw = (assignee || '').trim();
  if (!raw || raw.toUpperCase() === 'EITHER') {
    return 'Unclaimed';
  }
  if (raw === 'USER_1') {
    const email1 = settings.user1Email.toLowerCase();
    const m1 = members?.find((m) => m.email.toLowerCase() === email1);
    return (
      m1?.displayName ||
      settings.memberNames[settings.user1Email] ||
      settings.memberNames[email1] ||
      settings.user1Email.split('@')[0] ||
      'Partner 1'
    );
  }
  if (raw === 'USER_2') {
    const email2 = settings.user2Email.toLowerCase();
    const m2 = members?.find((m) => m.email.toLowerCase() === email2);
    return (
      m2?.displayName ||
      settings.memberNames[settings.user2Email] ||
      settings.memberNames[email2] ||
      settings.user2Email.split('@')[0] ||
      'Partner 2'
    );
  }

  const lower = raw.toLowerCase();
  const matchedMember = members?.find(
    (m) => m.email.toLowerCase() === lower || m.uid === raw
  );
  if (matchedMember) return matchedMember.displayName;
  if (settings.memberNames[raw]) return settings.memberNames[raw];
  if (settings.memberNames[lower]) return settings.memberNames[lower];
  return raw.includes('@') ? raw.split('@')[0] : raw;
}

export function formatCalendarDescription(
  task: Pick<HouseholdTask, 'nextStep' | 'assignee' | 'description'>,
  settings: HouseholdSettings,
  members?: HouseholdMember[]
): string {
  const lines: string[] = [];
  const nextStepVal = (task.nextStep || '').trim();
  if (nextStepVal) {
    lines.push(`[Next Step: ${nextStepVal}]`);
  }
  const assignedLabel = getAssigneeDisplayLabel(task.assignee, settings, members);
  lines.push(`[Assigned: ${assignedLabel}]`);

  const cleanDesc = (task.description || '').trim();
  if (cleanDesc) {
    lines.push('');
    lines.push(cleanDesc);
  }
  return lines.join('\n');
}

export function parseCalendarDescription(
  rawDescription: string | undefined,
  settings: HouseholdSettings,
  members?: HouseholdMember[]
): {
  nextStep: string;
  assignee: AssigneeType | null;
  cleanDescription: string;
} {
  if (!rawDescription) {
    return { nextStep: '', assignee: null, cleanDescription: '' };
  }

  let nextStep = '';
  let assignee: AssigneeType | null = null;

  const nextStepMatch = rawDescription.match(/\[Next Step:\s*([^\]]+)\]/i);
  if (nextStepMatch) {
    nextStep = nextStepMatch[1].trim();
  }

  const assignedMatch = rawDescription.match(/\[Assigned:\s*([^\]]+)\]/i);
  if (assignedMatch) {
    const rawAssigned = assignedMatch[1].trim().toLowerCase();

    if (rawAssigned === 'unclaimed' || rawAssigned === 'either') {
      assignee = 'EITHER';
    } else if (members && members.length > 0) {
      const matched = members.find(
        (m) =>
          m.displayName.toLowerCase() === rawAssigned ||
          m.email.toLowerCase() === rawAssigned ||
          m.email.split('@')[0].toLowerCase() === rawAssigned
      );
      if (matched) {
        assignee = matched.email.toLowerCase();
      }
    }

    if (!assignee) {
      const p1Name = (
        settings.memberNames[settings.user1Email] ||
        settings.user1Email.split('@')[0] ||
        'partner 1'
      ).toLowerCase();
      const p2Name = (
        settings.memberNames[settings.user2Email] ||
        settings.user2Email.split('@')[0] ||
        'partner 2'
      ).toLowerCase();

      if (
        rawAssigned === p1Name ||
        rawAssigned === settings.user1Email.toLowerCase() ||
        rawAssigned === 'user_1'
      ) {
        assignee = settings.user1Email.toLowerCase() || 'USER_1';
      } else if (
        rawAssigned === p2Name ||
        rawAssigned === settings.user2Email.toLowerCase() ||
        rawAssigned === 'user_2'
      ) {
        assignee = settings.user2Email.toLowerCase() || 'USER_2';
      }
    }
  }

  const cleanDescription = rawDescription
    .replace(/\[Next Step:\s*[^\]]+\]\r?\n?/gi, '')
    .replace(/\[Assigned:\s*[^\]]+\]\r?\n?/gi, '')
    .trim();

  return { nextStep, assignee, cleanDescription };
}

// ============================================================================
// GOOGLE CALENDAR REST API v3
// ============================================================================

export function toLocalYyyyMmDd(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function isFatalWorkspaceAuthError(err: unknown): boolean {
  return (
    err instanceof WorkspaceApiError &&
    (err.info.reason === 'auth_expired' ||
      err.info.reason === 'insufficient_scopes')
  );
}

function parseGoogleCalendarItem(item: any): CalendarEventItem | null {
  const rawStart = item?.start?.dateTime || item?.start?.date;
  if (!item?.id || !rawStart) {
    return null;
  }

  const isAllDay = Boolean(item.start?.date && !item.start?.dateTime);
  const start = isAllDay
    ? new Date(`${item.start.date}T09:00:00`)
    : new Date(item.start.dateTime);

  const rawEnd = item.end?.dateTime || item.end?.date;
  const end = rawEnd
    ? isAllDay
      ? new Date(`${item.end.date}T17:00:00`)
      : new Date(item.end.dateTime)
    : null;

  const updated = item.updated ? new Date(item.updated) : new Date();

  return {
    id: item.id,
    summary: item.summary || '(Untitled Event)',
    description: item.description || '',
    start,
    end,
    isAllDay,
    htmlLink: item.htmlLink,
    updated,
    status: item.status,
  };
}

export function buildCalendarEventBody(
  task: HouseholdTask,
  settings: HouseholdSettings,
  members?: HouseholdMember[]
) {
  if (!task.dueDate) {
    throw new Error('Task must have a dueDate to build a Calendar event.');
  }

  const description = formatCalendarDescription(task, settings, members);

  if (task.isAllDay) {
    const startDay = toLocalYyyyMmDd(task.dueDate);
    const nextDayDate = new Date(task.dueDate);
    nextDayDate.setDate(nextDayDate.getDate() + 1);
    const endDay = toLocalYyyyMmDd(nextDayDate);

    return {
      summary: task.title,
      description,
      start: { date: startDay },
      end: { date: endDay },
    };
  } else {
    const startIso = task.dueDate.toISOString();
    const endDate = new Date(task.dueDate.getTime() + 60 * 60 * 1000);
    const timeZone =
      typeof Intl !== 'undefined'
        ? Intl.DateTimeFormat().resolvedOptions().timeZone
        : undefined;
    return {
      summary: task.title,
      description,
      start: timeZone ? { dateTime: startIso, timeZone } : { dateTime: startIso },
      end: timeZone
        ? { dateTime: endDate.toISOString(), timeZone }
        : { dateTime: endDate.toISOString() },
    };
  }
}

export async function listUserCalendars(
  token: string
): Promise<CalendarListEntry[]> {
  const res = await fetch(
    'https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=writer',
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (!res.ok) {
    throw await parseGoogleApiError('calendar', res);
  }
  const data = await res.json();
  return (data.items || []).map((item: any) => ({
    id: item.id,
    summary: item.summaryOverride || item.summary || item.id,
    primary: Boolean(item.primary),
    accessRole: item.accessRole,
  }));
}

export async function createGoogleCalendar(
  token: string,
  summary: string,
  description?: string,
  timeZone?: string
): Promise<CalendarListEntry> {
  const resolvedTz =
    timeZone ||
    (typeof Intl !== 'undefined'
      ? Intl.DateTimeFormat().resolvedOptions().timeZone
      : 'UTC');

  const res = await fetch('https://www.googleapis.com/calendar/v3/calendars', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      summary: summary.trim() || 'Clay St Shared Household',
      description:
        (description || '').trim() ||
        'Shared household schedule synced with Clay St.',
      timeZone: resolvedTz,
    }),
  });

  if (!res.ok) {
    throw await parseGoogleApiError('calendar', res);
  }

  const created = await res.json();
  return {
    id: created.id,
    summary: created.summary || summary.trim(),
    primary: false,
    accessRole: 'owner',
  };
}

export async function shareGoogleCalendarWithMember(
  token: string,
  calendarId: string,
  email: string,
  memberRole: HouseholdRole
): Promise<{ shared: boolean; note?: string; manualUrl: string }> {
  const manualUrl = `https://calendar.google.com/calendar/u/0/r/settings`;
  const cleanCalId = (calendarId || '').trim();
  if (!cleanCalId) {
    return {
      shared: false,
      note: 'No shared calendar configured yet.',
      manualUrl,
    };
  }

  // Prefer 'owner' for Co-Admin on secondary calendars, and 'writer' on primary or for Members
  const preferredAclRole =
    memberRole === 'admin' && cleanCalId !== 'primary' ? 'owner' : 'writer';

  const attemptAcl = async (aclRole: 'owner' | 'writer') => {
    return fetch(
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
        cleanCalId
      )}/acl?sendNotifications=true`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          role: aclRole,
          scope: {
            type: 'user',
            value: email.trim().toLowerCase(),
          },
        }),
      }
    );
  };

  try {
    let res = await attemptAcl(preferredAclRole);
    if (!res.ok && preferredAclRole === 'owner' && (res.status === 400 || res.status === 403)) {
      res = await attemptAcl('writer');
    }

    if (res.ok) {
      return { shared: true, manualUrl };
    }

    const err = await parseGoogleApiError('calendar', res);
    if (isFatalWorkspaceAuthError(err)) {
      throw err;
    }

    return {
      shared: false,
      note: err.info.message,
      manualUrl,
    };
  } catch (err) {
    if (isFatalWorkspaceAuthError(err)) {
      throw err;
    }
    if (err instanceof WorkspaceApiError) {
      return { shared: false, note: err.info.message, manualUrl };
    }
    return {
      shared: false,
      note: err instanceof Error ? err.message : 'Calendar sharing failed.',
      manualUrl,
    };
  }
}

export async function shareDriveFolderWithMember(
  token: string,
  folderId: string,
  email: string
): Promise<{ shared: boolean; note?: string; manualUrl: string }> {
  const cleanFolderId = (folderId || '').trim();
  const manualUrl =
    cleanFolderId && cleanFolderId !== 'root'
      ? `https://drive.google.com/drive/folders/${encodeURIComponent(cleanFolderId)}`
      : 'https://drive.google.com/drive/my-drive';

  if (!cleanFolderId || cleanFolderId === 'root') {
    return {
      shared: false,
      note: 'No dedicated Drive folder selected (currently using Drive root).',
      manualUrl,
    };
  }

  try {
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        cleanFolderId
      )}/permissions?sendNotificationEmail=true`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          role: 'writer',
          type: 'user',
          emailAddress: email.trim().toLowerCase(),
        }),
      }
    );

    if (res.ok) {
      return { shared: true, manualUrl };
    }

    const err = await parseGoogleApiError('drive', res);
    if (isFatalWorkspaceAuthError(err)) {
      throw err;
    }

    return {
      shared: false,
      note: err.info.message,
      manualUrl,
    };
  } catch (err) {
    if (isFatalWorkspaceAuthError(err)) {
      throw err;
    }
    if (err instanceof WorkspaceApiError) {
      return { shared: false, note: err.info.message, manualUrl };
    }
    return {
      shared: false,
      note: err instanceof Error ? err.message : 'Drive sharing failed.',
      manualUrl,
    };
  }
}

export async function shareHouseholdResourcesWithMember(
  token: string,
  calendarId: string,
  driveFolderId: string,
  email: string,
  role: HouseholdRole,
  calendarMode: HouseholdCalendarMode = 'shared'
): Promise<WorkspaceShareOutcome> {
  if (calendarMode === 'primary') {
    const driveRes = await shareDriveFolderWithMember(token, driveFolderId, email);
    return {
      email: email.trim().toLowerCase(),
      calendarShared: true,
      calendarNote: "Uses each member's own Primary Calendar (no shared calendar ACL needed).",
      driveShared: driveRes.shared,
      driveNote: driveRes.note,
      driveManualUrl: driveRes.manualUrl,
    };
  }

  const [calRes, driveRes] = await Promise.all([
    shareGoogleCalendarWithMember(token, calendarId, email, role),
    shareDriveFolderWithMember(token, driveFolderId, email),
  ]);

  return {
    email: email.trim().toLowerCase(),
    calendarShared: calRes.shared,
    calendarNote: calRes.note,
    calendarManualUrl: calRes.manualUrl,
    driveShared: driveRes.shared,
    driveNote: driveRes.note,
    driveManualUrl: driveRes.manualUrl,
  };
}

export async function createCalendarEvent(
  token: string,
  calendarId: string,
  task: HouseholdTask,
  settings: HouseholdSettings,
  members?: HouseholdMember[]
): Promise<string> {
  const encodedCalId = encodeURIComponent(calendarId || 'primary');
  const body = buildCalendarEventBody(task, settings, members);

  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodedCalId}/events`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }
  );

  if (!res.ok) {
    throw await parseGoogleApiError('calendar', res);
  }
  const created = await res.json();
  return created.id as string;
}

export async function updateCalendarEvent(
  token: string,
  calendarId: string,
  eventId: string,
  task: HouseholdTask,
  settings: HouseholdSettings,
  members?: HouseholdMember[]
): Promise<string> {
  const encodedCalId = encodeURIComponent(calendarId || 'primary');
  const encodedEvtId = encodeURIComponent(eventId);
  const body = buildCalendarEventBody(task, settings, members);

  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodedCalId}/events/${encodedEvtId}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }
  );

  if (res.status === 404 || res.status === 410) {
    return createCalendarEvent(token, calendarId, task, settings, members);
  }

  if (!res.ok) {
    throw await parseGoogleApiError('calendar', res);
  }
  const updated = await res.json();
  return updated.id as string;
}

export async function deleteCalendarEvent(
  token: string,
  calendarId: string,
  eventId: string
): Promise<void> {
  const encodedCalId = encodeURIComponent(calendarId || 'primary');
  const encodedEvtId = encodeURIComponent(eventId);

  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodedCalId}/events/${encodedEvtId}`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    }
  );

  if (res.status === 404 || res.status === 410) {
    return;
  }

  if (!res.ok) {
    throw await parseGoogleApiError('calendar', res);
  }
}

export async function getCalendarEventById(
  token: string,
  calendarId: string,
  eventId: string
): Promise<{ event: CalendarEventItem | null; deleted: boolean }> {
  const encodedCalId = encodeURIComponent(calendarId || 'primary');
  const encodedEvtId = encodeURIComponent(eventId);

  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodedCalId}/events/${encodedEvtId}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    }
  );

  if (res.status === 404 || res.status === 410) {
    return { event: null, deleted: true };
  }

  if (!res.ok) {
    throw await parseGoogleApiError('calendar', res);
  }

  const item = await res.json();
  if (!item || !item.id || item.status === 'cancelled') {
    return { event: null, deleted: true };
  }

  return {
    deleted: false,
    event: parseGoogleCalendarItem(item),
  };
}

export interface CalendarSyncResult {
  events: CalendarEventItem[];
  deletedEventIds: string[];
  nextSyncToken: string | null;
  didFullWindowRecovery: boolean;
}

export async function syncCalendarEvents(
  token: string,
  calendarId: string,
  existingSyncToken?: string | null
): Promise<CalendarSyncResult> {
  const encodedCalId = encodeURIComponent(calendarId || 'primary');

  const fetchWindowOrToken = async (
    syncTokenToUse: string | null,
    isRecovery = false
  ): Promise<CalendarSyncResult> => {
    const allItems: any[] = [];
    let pageToken: string | null = null;
    let nextSyncToken: string | null = null;

    do {
      const params = new URLSearchParams();
      params.set('maxResults', '250');
      if (syncTokenToUse) {
        params.set('syncToken', syncTokenToUse);
      } else {
        const minDate = new Date();
        minDate.setDate(minDate.getDate() - 30);
        const maxDate = new Date();
        maxDate.setDate(maxDate.getDate() + 180);
        params.set('timeMin', minDate.toISOString());
        params.set('timeMax', maxDate.toISOString());
        params.set('singleEvents', 'true');
      }
      if (pageToken) {
        params.set('pageToken', pageToken);
      }

      const res = await fetch(
        `https://www.googleapis.com/calendar/v3/calendars/${encodedCalId}/events?${params.toString()}`,
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );

      if (res.status === 410 && syncTokenToUse) {
        return fetchWindowOrToken(null, true);
      }

      if (!res.ok) {
        throw await parseGoogleApiError('calendar', res);
      }

      const data = await res.json();
      if (Array.isArray(data.items)) {
        allItems.push(...data.items);
      }
      pageToken = data.nextPageToken || null;
      if (data.nextSyncToken) {
        nextSyncToken = data.nextSyncToken;
      }
    } while (pageToken);

    const events: CalendarEventItem[] = [];
    const deletedEventIds: string[] = [];

    for (const item of allItems) {
      if (!item || !item.id) continue;
      if (item.status === 'cancelled') {
        deletedEventIds.push(item.id);
        continue;
      }

      const parsed = parseGoogleCalendarItem(item);
      if (parsed) {
        events.push(parsed);
      }
    }

    return {
      events,
      deletedEventIds,
      nextSyncToken,
      didFullWindowRecovery: isRecovery,
    };
  };

  return fetchWindowOrToken(existingSyncToken || null, false);
}

// ============================================================================
// GOOGLE DRIVE REST API v3 & PORTABLE JSON BACKUPS
// ============================================================================

export async function listDriveFolders(
  token: string
): Promise<DriveFolderEntry[]> {
  const q = encodeURIComponent(
    "mimeType = 'application/vnd.google-apps.folder' and trashed = false"
  );
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&pageSize=50&fields=files(id,name)&orderBy=modifiedTime desc`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (!res.ok) {
    throw await parseGoogleApiError('drive', res);
  }
  const data = await res.json();
  return (data.files || []).map((f: any) => ({
    id: f.id,
    name: f.name,
  }));
}

export async function createDriveFolder(
  token: string,
  folderName: string
): Promise<DriveFolderEntry> {
  const res = await fetch(
    'https://www.googleapis.com/drive/v3/files?fields=id,name',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: folderName.trim() || 'Clay St Shared Household',
        mimeType: 'application/vnd.google-apps.folder',
      }),
    }
  );
  if (!res.ok) {
    throw await parseGoogleApiError('drive', res);
  }
  const data = await res.json();
  return { id: data.id, name: data.name };
}

export async function uploadFileMultipartToDrive(
  token: string,
  folderId: string,
  file: File,
  uploadedByEmail: string
): Promise<TaskAttachment> {
  const boundary = `clay_st_multipart_${Date.now()}_${Math.random()
    .toString(36)
    .slice(2)}`;
  const mimeType = file.type || 'application/octet-stream';

  const metadata: Record<string, unknown> = {
    name: file.name,
    mimeType,
  };
  if (folderId && folderId.trim() && folderId.trim() !== 'root') {
    metadata.parents = [folderId.trim()];
  }

  const preamble =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${mimeType}\r\n\r\n`;
  const epilogue = `\r\n--${boundary}--`;

  const fileBuffer = await file.arrayBuffer();
  const multipartBody = new Blob([preamble, fileBuffer, epilogue], {
    type: `multipart/related; boundary=${boundary}`,
  });

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }
  );

  if (!res.ok) {
    throw await parseGoogleApiError('drive', res);
  }

  const created = await res.json();
  return {
    id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: created.name || file.name,
    mimeType: created.mimeType || mimeType,
    driveFileId: created.id,
    webViewLink:
      created.webViewLink ||
      `https://drive.google.com/file/d/${created.id}/view`,
    uploadedBy: uploadedByEmail,
  };
}

function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function buildDriveParentFilter(folderId: string): string {
  const cleanFolder = folderId.trim();
  return cleanFolder && cleanFolder !== 'root'
    ? ` and '${cleanFolder.replace(/'/g, "\\'")}' in parents`
    : '';
}

export async function downloadDriveFile(
  token: string,
  driveFileId: string,
  fileName: string
): Promise<void> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      driveFileId
    )}?alt=media`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );

  if (!res.ok) {
    throw await parseGoogleApiError('drive', res);
  }

  const blob = await res.blob();
  triggerBlobDownload(blob, fileName || 'download');
}

export function getIsoWeekString(date: Date = new Date()): string {
  const d = new Date(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())
  );
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(
    ((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7
  );
  return `${d.getUTCFullYear()}_${String(weekNo).padStart(2, '0')}`;
}

export function buildBackupPayload(
  household: Household | null,
  members: HouseholdMember[],
  tasks: HouseholdTask[],
  exportedByEmail: string,
  mealPlans: MealPlanEntry[] = [],
  groceryItems: GroceryItem[] = []
): BackupPayload {
  return {
    version: 3,
    householdId: household?.id || 'shared_home',
    exportedAt: new Date().toISOString(),
    exportedBy: exportedByEmail,
    household: household
      ? {
          name: household.name,
          calendarMode: household.calendarMode || 'shared',
          mealSlots: normalizeMealSlots(household.mealSlots),
          sharedCalendarId: household.sharedCalendarId,
          sharedCalendarName: household.sharedCalendarName,
          sharedDriveFolderId: household.sharedDriveFolderId,
          sharedDriveFolderName: household.sharedDriveFolderName,
          autoDailyBackup: household.autoDailyBackup,
          members: members.map((m) => ({
            email: m.email.toLowerCase(),
            displayName: m.displayName,
            role: m.role,
          })),
        }
      : undefined,
    tasks: tasks.map((t) => ({
      id: t.id,
      title: t.title,
      description: t.description,
      nextStep: t.nextStep || '',
      assignee: t.assignee,
      dueDate: t.dueDate ? t.dueDate.toISOString() : null,
      isAllDay: t.isAllDay,
      subtasks: t.subtasks,
      attachments: t.attachments,
      calendarEventId: t.calendarEventId,
      isCompleted: t.isCompleted,
      createdBy: t.createdBy,
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
    })),
    mealPlans: mealPlans.map((m) => ({
      id: m.id,
      dateKey: m.dateKey,
      slot: m.slot,
      title: m.title,
      ingredients: m.ingredients,
      recipeUrl: m.recipeUrl,
      createdBy: m.createdBy,
      createdAt: m.createdAt.toISOString(),
      updatedAt: m.updatedAt.toISOString(),
    })),
    groceryItems: groceryItems.map((g) => ({
      id: g.id,
      name: g.name,
      aisle: g.aisle,
      isChecked: g.isChecked,
      sourceMealTitle: g.sourceMealTitle,
      addedBy: g.addedBy,
      createdAt: g.createdAt.toISOString(),
      updatedAt: g.updatedAt.toISOString(),
    })),
  };
}

export function downloadBackupJsonFile(payload: BackupPayload): string {
  const datePart = new Date().toISOString().slice(0, 10);
  const safeSlug = (payload.household?.name || 'clay-st')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);
  const fileName = `${safeSlug || 'clay-st'}-backup-${datePart}.json`;
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json',
  });
  triggerBlobDownload(blob, fileName);
  return fileName;
}

export async function parseBackupJsonFile(file: File): Promise<BackupPayload> {
  const text = await file.text();
  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Could not parse JSON file. Make sure you selected a valid Clay St backup.');
  }

  if (!parsed || !Array.isArray(parsed.tasks)) {
    throw new Error('This JSON file is missing a valid Clay St tasks array.');
  }

  const parsedMealPlans: BackupMealPlanRecord[] | undefined = Array.isArray(
    parsed.mealPlans
  )
    ? parsed.mealPlans
        .filter(
          (m: any) =>
            m &&
            typeof m.dateKey === 'string' &&
            isMealSlot(m.slot) &&
            typeof m.title === 'string' &&
            m.title.trim().length > 0
        )
        .map((m: any) => ({
          id: String(m.id || `${m.dateKey}_${m.slot}`),
          dateKey: String(m.dateKey),
          slot: m.slot,
          title: String(m.title),
          ingredients: typeof m.ingredients === 'string' ? m.ingredients : '',
          recipeUrl:
            typeof m.recipeUrl === 'string' && m.recipeUrl.trim()
              ? m.recipeUrl.trim()
              : null,
          createdBy: typeof m.createdBy === 'string' ? m.createdBy : '',
          createdAt:
            typeof m.createdAt === 'string'
              ? m.createdAt
              : new Date().toISOString(),
          updatedAt:
            typeof m.updatedAt === 'string'
              ? m.updatedAt
              : new Date().toISOString(),
        }))
    : undefined;

  const parsedGroceryItems: BackupGroceryItemRecord[] | undefined = Array.isArray(
    parsed.groceryItems
  )
    ? parsed.groceryItems
        .filter(
          (g: any) => g && typeof g.name === 'string' && g.name.trim().length > 0
        )
        .map((g: any) => ({
          id: String(g.id || ''),
          name: String(g.name),
          aisle: isGroceryAisle(g.aisle) ? g.aisle : 'household',
          isChecked: Boolean(g.isChecked),
          sourceMealTitle:
            typeof g.sourceMealTitle === 'string' && g.sourceMealTitle.trim()
              ? g.sourceMealTitle.trim()
              : null,
          addedBy: typeof g.addedBy === 'string' ? g.addedBy : '',
          createdAt:
            typeof g.createdAt === 'string'
              ? g.createdAt
              : new Date().toISOString(),
          updatedAt:
            typeof g.updatedAt === 'string'
              ? g.updatedAt
              : new Date().toISOString(),
        }))
    : undefined;

  return {
    version: typeof parsed.version === 'number' ? parsed.version : 1,
    householdId: String(parsed.householdId || 'imported_household'),
    exportedAt:
      typeof parsed.exportedAt === 'string'
        ? parsed.exportedAt
        : new Date().toISOString(),
    exportedBy:
      typeof parsed.exportedBy === 'string' ? parsed.exportedBy : 'Unknown',
    household: parsed.household
      ? {
          name: String(parsed.household.name || 'Clay St Home'),
          calendarMode:
            parsed.household.calendarMode === 'primary' ? 'primary' : 'shared',
          mealSlots: Array.isArray(parsed.household.mealSlots)
            ? normalizeMealSlots(parsed.household.mealSlots)
            : undefined,
          sharedCalendarId: String(parsed.household.sharedCalendarId || 'primary'),
          sharedCalendarName: String(parsed.household.sharedCalendarName || ''),
          sharedDriveFolderId: String(parsed.household.sharedDriveFolderId || ''),
          sharedDriveFolderName: String(
            parsed.household.sharedDriveFolderName || ''
          ),
          autoDailyBackup: Boolean(parsed.household.autoDailyBackup),
          members: Array.isArray(parsed.household.members)
            ? parsed.household.members
                .filter((m: any) => m && typeof m.email === 'string')
                .map((m: any) => ({
                  email: String(m.email).trim().toLowerCase(),
                  displayName: String(
                    m.displayName || String(m.email).split('@')[0]
                  ),
                  role: (m.role === 'admin' ? 'admin' : 'member') as HouseholdRole,
                }))
            : [],
        }
      : undefined,
    tasks: parsed.tasks,
    ...(parsedMealPlans ? { mealPlans: parsedMealPlans } : {}),
    ...(parsedGroceryItems ? { groceryItems: parsedGroceryItems } : {}),
  };
}

async function upsertJsonFileInDrive(
  token: string,
  folderId: string,
  fileName: string,
  jsonContent: string
): Promise<string> {
  const cleanFolder = folderId.trim();
  const parentFilter = buildDriveParentFilter(cleanFolder);
  const q = encodeURIComponent(
    `name = '${fileName.replace(/'/g, "\\'")}' and trashed = false${parentFilter}`
  );

  const searchRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&pageSize=1&fields=files(id,name)`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );

  if (!searchRes.ok) {
    throw await parseGoogleApiError('drive', searchRes);
  }

  const searchData = await searchRes.json();
  const existingFileId: string | undefined = searchData.files?.[0]?.id;

  const boundary = `clay_st_backup_${Date.now()}_${Math.random()
    .toString(36)
    .slice(2)}`;

  const metadata: Record<string, unknown> = {
    name: fileName,
    mimeType: 'application/json',
  };
  if (!existingFileId && cleanFolder && cleanFolder !== 'root') {
    metadata.parents = [cleanFolder];
  }

  const multipartBody =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${jsonContent}\r\n` +
    `--${boundary}--`;

  const endpoint = existingFileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
        existingFileId
      )}?uploadType=multipart&fields=id,name`
    : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name';

  const uploadRes = await fetch(endpoint, {
    method: existingFileId ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body: multipartBody,
  });

  if (!uploadRes.ok) {
    throw await parseGoogleApiError('drive', uploadRes);
  }

  const saved = await uploadRes.json();
  return saved.id as string;
}

export async function runDriveBackup(
  token: string,
  folderId: string,
  tasks: HouseholdTask[],
  exportedByEmail: string,
  household?: Household | null,
  members?: HouseholdMember[],
  mealPlans?: MealPlanEntry[],
  groceryItems?: GroceryItem[]
): Promise<{ latestFileName: string; weeklyFileName: string }> {
  const payload = buildBackupPayload(
    household || null,
    members || [],
    tasks,
    exportedByEmail,
    mealPlans || [],
    groceryItems || []
  );

  const jsonString = JSON.stringify(payload, null, 2);
  const latestFileName = 'tasks_backup_latest.json';
  const weeklyFileName = `tasks_backup_week_${getIsoWeekString(new Date())}.json`;

  await upsertJsonFileInDrive(token, folderId, latestFileName, jsonString);
  await upsertJsonFileInDrive(token, folderId, weeklyFileName, jsonString);

  return { latestFileName, weeklyFileName };
}

export async function listDriveBackups(
  token: string,
  folderId: string
): Promise<DriveBackupFile[]> {
  const parentFilter = buildDriveParentFilter(folderId);
  const q = encodeURIComponent(
    `name contains 'tasks_backup_' and trashed = false${parentFilter}`
  );

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&pageSize=30&orderBy=modifiedTime desc&fields=files(id,name,modifiedTime,size,webViewLink)`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );

  if (!res.ok) {
    throw await parseGoogleApiError('drive', res);
  }

  const data = await res.json();
  return (data.files || []).map((f: any) => ({
    id: f.id,
    name: f.name,
    modifiedTime: f.modifiedTime,
    size: f.size,
    webViewLink: f.webViewLink,
  }));
}

export async function fetchDriveBackupPayload(
  token: string,
  fileId: string
): Promise<BackupPayload> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      fileId
    )}?alt=media`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );

  if (!res.ok) {
    throw await parseGoogleApiError('drive', res);
  }

  const data = await res.json();
  if (!data || !Array.isArray(data.tasks)) {
    throw new Error('Selected file is not a valid Clay St JSON backup.');
  }
  return data as BackupPayload;
}
