export type HouseholdRole = 'admin' | 'member';

export type HouseholdCalendarMode = 'shared' | 'primary';

// Supports 'EITHER' (unclaimed), legacy 'USER_1' / 'USER_2', or any member's lowercase email
export type AssigneeType = string;

export type AppearanceMode = 'light' | 'system' | 'dark';

export interface Subtask {
  id: string;
  title: string;
  isCompleted: boolean;
}

export interface TaskAttachment {
  id: string;
  name: string;
  mimeType: string;
  driveFileId: string | null;
  webViewLink: string;
  uploadedBy: string;
}

export interface HouseholdTask {
  id: string;
  title: string;
  description: string;
  nextStep: string;
  assignee: AssigneeType;
  dueDate: Date | null;
  isAllDay: boolean;
  subtasks: Subtask[];
  attachments: TaskAttachment[];
  calendarEventId: string | null;
  isCompleted: boolean;
  isPrivate?: boolean;
  ownerUid?: string | null;
  householdId?: string;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  activeHouseholdId: string | null;
  updatedAt: Date;
}

export interface Household {
  id: string;
  name: string;
  createdByUid: string;
  calendarMode: HouseholdCalendarMode;
  sharedCalendarId: string;
  sharedCalendarName: string;
  sharedDriveFolderId: string;
  sharedDriveFolderName: string;
  inviteCode: string;
  autoDailyBackup: boolean;
  lastBackupAt: Date | null;
  lastCalendarSyncAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface HouseholdMember {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  role: HouseholdRole;
  inviteId?: string | null;
  invitedByUid?: string | null;
  joinedAt: Date;
}

export type InviteStatus = 'pending' | 'accepted' | 'revoked';

export interface HouseholdInvite {
  id: string;
  householdId: string;
  householdName: string;
  inviteeEmail: string;
  inviteeName: string;
  role: HouseholdRole;
  inviteToken: string;
  invitedByUid: string;
  invitedByEmail: string;
  invitedByName: string;
  adminUids: string[];
  calendarShared: boolean;
  driveShared: boolean;
  status: InviteStatus;
  acceptedByUid?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface HouseholdSettings {
  householdId: string;
  householdName: string;
  calendarMode: HouseholdCalendarMode;
  sharedCalendarId: string;
  sharedCalendarName: string;
  sharedDriveFolderId: string;
  sharedDriveFolderName: string;
  inviteCode: string;
  memberNames: Record<string, string>;
  user1Email: string;
  user2Email: string;
  autoDailyBackup: boolean;
  lastBackupAt: Date | null;
  lastCalendarSyncAt?: Date | null;
  updatedAt: Date;
}

export interface PrimaryCalendarLink {
  taskId: string;
  householdId: string;
  ownerUid: string;
  googleEventId: string;
  lastSyncedTaskUpdatedAt: Date;
  updatedAt: Date;
}

export interface PendingPrimarySyncSummary {
  toCreate: HouseholdTask[];
  toUpdate: Array<{ task: HouseholdTask; link: PrimaryCalendarLink }>;
  toDelete: PrimaryCalendarLink[];
  totalCount: number;
}

export interface CalendarEventItem {
  id: string;
  summary: string;
  description: string;
  start: Date;
  end: Date | null;
  isAllDay: boolean;
  htmlLink?: string;
  updated: Date;
  status?: string;
}

export interface CalendarListEntry {
  id: string;
  summary: string;
  primary?: boolean;
  accessRole?: string;
}

export interface DriveFolderEntry {
  id: string;
  name: string;
}

export interface DriveBackupFile {
  id: string;
  name: string;
  modifiedTime: string;
  size?: string;
  webViewLink?: string;
}

export interface WorkspaceShareOutcome {
  email: string;
  calendarShared: boolean;
  calendarNote?: string;
  calendarManualUrl?: string;
  driveShared: boolean;
  driveNote?: string;
  driveManualUrl?: string;
}

export interface BackupHouseholdSnapshot {
  name: string;
  calendarMode?: HouseholdCalendarMode;
  sharedCalendarId: string;
  sharedCalendarName?: string;
  sharedDriveFolderId: string;
  sharedDriveFolderName?: string;
  autoDailyBackup?: boolean;
  members: Array<{
    email: string;
    displayName: string;
    role: HouseholdRole;
  }>;
}

export interface BackupPayload {
  version: number;
  householdId: string;
  exportedAt: string;
  exportedBy: string;
  household?: BackupHouseholdSnapshot;
  tasks: Array<{
    id: string;
    title: string;
    description: string;
    nextStep: string;
    assignee: AssigneeType;
    dueDate: string | null;
    isAllDay: boolean;
    subtasks: Subtask[];
    attachments: TaskAttachment[];
    calendarEventId: string | null;
    isCompleted: boolean;
    createdBy: string;
    createdAt: string;
    updatedAt: string;
  }>;
}

export interface WorkspaceErrorInfo {
  service: 'calendar' | 'drive';
  status: number;
  reason: 'api_disabled' | 'insufficient_scopes' | 'auth_expired' | 'other';
  title: string;
  message: string;
  activationUrl?: string;
}
