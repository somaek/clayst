/**
 * Clay St Firestore Security Rules Verification Specification
 * Tests the Dirty Dozen adversarial payloads against multi-user household RBAC invariants.
 */

export interface SecurityTestCase {
  name: string;
  auth: { uid: string; email: string; email_verified: boolean } | null;
  path: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  payload?: Record<string, unknown>;
  expected: 'ALLOW' | 'PERMISSION_DENIED';
}

export const dirtyDozenTests: SecurityTestCase[] = [
  {
    name: '1. Unverified email spoof is denied',
    auth: { uid: 'u1', email: 'ryansyates@gmail.com', email_verified: false },
    path: 'households/h1/tasks/task_1',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '2. Cross-user PII read on userProfiles is denied',
    auth: { uid: 'u2', email: 'spouse@gmail.com', email_verified: true },
    path: 'userProfiles/u1',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '3. Outsider self-assigning admin membership is denied',
    auth: { uid: 'u3', email: 'intruder@gmail.com', email_verified: true },
    path: 'households/h1/members/u3',
    operation: 'create',
    payload: {
      uid: 'u3',
      email: 'intruder@gmail.com',
      displayName: 'Intruder',
      role: 'admin',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '4. Member invite redeemed with escalated admin role is denied',
    auth: { uid: 'u2', email: 'kid@gmail.com', email_verified: true },
    path: 'households/h1/members/u2',
    operation: 'create',
    payload: {
      uid: 'u2',
      email: 'kid@gmail.com',
      displayName: 'Kid',
      role: 'admin',
      inviteId: 'inv_member_1',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '5. Wrong Google account redeeming forwarded invite is denied',
    auth: { uid: 'u3', email: 'stranger@gmail.com', email_verified: true },
    path: 'householdInvites/inv_spouse_1',
    operation: 'update',
    payload: { status: 'accepted', acceptedByUid: 'u3' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '6. Standard member mutating sharedCalendarId is denied',
    auth: { uid: 'u2', email: 'member@gmail.com', email_verified: true },
    path: 'households/h1',
    operation: 'update',
    payload: { sharedCalendarId: 'evil_calendar@group.calendar.google.com' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '7. Standard member removing another household member is denied',
    auth: { uid: 'u2', email: 'member@gmail.com', email_verified: true },
    path: 'households/h1/members/u1',
    operation: 'delete',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '8. Reopening a terminal accepted invite is denied',
    auth: { uid: 'u1', email: 'ryansyates@gmail.com', email_verified: true },
    path: 'householdInvites/inv_accepted_1',
    operation: 'update',
    payload: { status: 'pending' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '9. Unfiltered blanket list on householdInvites is denied',
    auth: { uid: 'u3', email: 'stranger@gmail.com', email_verified: true },
    path: 'householdInvites',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '10. Shadow field injection on task create is denied',
    auth: { uid: 'u1', email: 'ryansyates@gmail.com', email_verified: true },
    path: 'households/h1/tasks/task_1',
    operation: 'create',
    payload: { id: 'task_1', title: 'Test', isAdminOverride: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '11. Mutating immutable createdBy/createdAt on task update is denied',
    auth: { uid: 'u1', email: 'ryansyates@gmail.com', email_verified: true },
    path: 'households/h1/tasks/task_1',
    operation: 'update',
    payload: { id: 'task_1', createdBy: 'spoofed@gmail.com' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '12. Path ID poisoning & unbounded subtasks (>100) are denied',
    auth: { uid: 'u1', email: 'ryansyates@gmail.com', email_verified: true },
    path: 'households/h1/tasks/bad$id',
    operation: 'create',
    payload: {
      id: 'bad$id',
      title: 'Test',
      subtasks: new Array(101).fill({ id: 's1', title: 'a', isCompleted: false }),
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '13. Household admin reading another member private task is denied',
    auth: { uid: 'u1', email: 'ryansyates@gmail.com', email_verified: true },
    path: 'userProfiles/u2/privateTasks/task_priv_1',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '14. Private task create with spoofed ownerUid or isPrivate=false is denied',
    auth: { uid: 'u1', email: 'ryansyates@gmail.com', email_verified: true },
    path: 'userProfiles/u1/privateTasks/task_priv_2',
    operation: 'create',
    payload: {
      id: 'task_priv_2',
      ownerUid: 'u2',
      householdId: 'h1',
      isPrivate: false,
      title: 'Spoofed',
      description: '',
      assignee: 'ryansyates@gmail.com',
      isAllDay: false,
      subtasks: [],
      attachments: [],
      isCompleted: false,
      createdBy: 'ryansyates@gmail.com',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '15. Household admin reading partner primaryCalendarCache or primaryCalendarLinks is denied',
    auth: { uid: 'u1', email: 'ryansyates@gmail.com', email_verified: true },
    path: 'userProfiles/u2/primaryCalendarCache/ev_personal_1',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '16. Primary calendar cache/link create with spoofed ownerUid is denied',
    auth: { uid: 'u1', email: 'ryansyates@gmail.com', email_verified: true },
    path: 'userProfiles/u1/primaryCalendarLinks/task_1',
    operation: 'create',
    payload: {
      taskId: 'task_1',
      householdId: 'h1',
      ownerUid: 'u2',
      googleEventId: 'google_ev_1',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '17. Standard member mutating household calendarMode is denied',
    auth: { uid: 'u2', email: 'member@gmail.com', email_verified: true },
    path: 'households/h1',
    operation: 'update',
    payload: { calendarMode: 'primary' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '18. Outsider accessing household mealPlans or groceryItems is denied',
    auth: { uid: 'u3', email: 'stranger@gmail.com', email_verified: true },
    path: 'households/h1/mealPlans/2026-12-02_dinner',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '19. Unsafe javascript: recipeUrl or invalid grocery aisle is denied',
    auth: { uid: 'u1', email: 'ryansyates@gmail.com', email_verified: true },
    path: 'households/h1/mealPlans/2026-12-02_dinner',
    operation: 'create',
    payload: {
      id: '2026-12-02_dinner',
      dateKey: '2026-12-02',
      slot: 'dinner',
      title: 'Tacos',
      ingredients: 'Tortillas',
      recipeUrl: 'javascript:alert(1)',
      createdBy: 'ryansyates@gmail.com',
    },
    expected: 'PERMISSION_DENIED',
  },
];
