# Clay St — Phase 0: Payload-First Security TDD Specification (Multi-User Household RBAC)

## 1. Data Invariants

1. **Verified Identity Gate**: Every read and write operation requires an authenticated user with `request.auth.token.email_verified == true`.
2. **PII Isolation (`userProfiles/{uid}`)**: Only the owning user (`request.auth.uid == uid`) can read, create, or update their profile document. Listing `userProfiles` is strictly forbidden.
3. **Master Gate Membership (`households/{householdId}`)**:
   - Reading a household or reading/writing its tasks requires an active membership record at `households/{householdId}/members/{request.auth.uid}`.
   - Modifying household configuration (name, sharedCalendarId, sharedDriveFolderId, inviteCode, autoDailyBackup) is strictly restricted to household **Admins** (`role == 'admin'`), except standard Members may update `lastBackupAt` and `updatedAt` when running a backup.
4. **Anti-Privilege-Escalation Membership Creation (`members/{memberUid}`)**:
   - A user may only self-create `members/{uid}` as `'admin'` if they are atomically creating that brand-new household (`getAfter(.../households/$(householdId)).data.createdByUid == request.auth.uid`), OR migrating the legacy `shared_home` household as the bootstrapped owner (`ryansyates@gmail.com`).
   - An invited user may only self-create `members/{uid}` by atomically redeeming a `pending` `householdInvites/{inviteId}` whose `inviteeEmail` matches `request.auth.token.email.lower()`, whose `householdId` matches, whose `role` matches `incoming().role`, and whose status transitions to `'accepted'` in the same batch (`getAfter`).
   - Standard Members cannot change roles or remove other members; only Admins can promote/demote or remove others. Any member may remove their own membership doc to leave.
5. **Email-Matched Invitations & Terminal State Locking (`householdInvites/{inviteId}`)**:
   - Creating an invite requires being a verified Admin of `incoming().householdId`, with `status == 'pending'`, `invitedByUid == request.auth.uid`, and a bounded `adminUids` array (`size() <= 10`).
   - Listing invites strictly checks `resource.data.inviteeEmail == request.auth.token.email.lower()` OR `request.auth.uid in resource.data.adminUids` (zero `get()` calls in `allow list`).
   - Once an invite reaches terminal status `'accepted'` or `'revoked'`, no further updates are permitted (except Admins syncing `adminUids` or deleting revoked/accepted records if needed; status itself is locked once terminal).
6. **Strict Schema, Volumetric Bounds & Immutability**:
   - Every string field enforces `.size()`, every list enforces `.size() <= MAX` and element type checks, every single-document path variable enforces `isValidId()`, and immutable fields (`id`, `createdBy`, `createdByUid`, `createdAt`, `joinedAt`) cannot change on update.
7. **Household Calendar Cache Isolation (`households/{householdId}/calendarCache/{eventId}`)**:
   - Cached Google Calendar events are strictly gated behind `isHouseholdMember(householdId)` for all reads and writes, enforce strict key/type/size validation via `isValidCalendarCacheEvent`, and forbid non-member reads or shadow field injection.
8. **Private Task Zero-Trust Isolation (`userProfiles/{uid}/privateTasks/{taskId}`)**:
   - Private tasks are stored in a split owner-only subcollection under `userProfiles/{uid}/privateTasks/{taskId}` so other household members (including household Admins) can never read, list, create, update, or delete them.
   - `allow list` explicitly enforces `request.auth.uid == uid && existing().ownerUid == request.auth.uid` with zero `get()`/`exists()` calls, forcing client queries to filter by `ownerUid == request.auth.uid`.
   - `isValidPrivateTask` enforces strict keys (`hasAll`/`hasOnly`), `ownerUid == request.auth.uid`, `isPrivate == true`, bounded sizes on all strings/lists, and immutable `id`, `ownerUid`, `householdId`, `isPrivate`, `createdBy`, and `createdAt` on updates.
9. **Personal Primary Calendar Zero-Trust Isolation (`userProfiles/{uid}/primaryCalendarCache/{eventId}` & `userProfiles/{uid}/primaryCalendarLinks/{taskId}`)**:
   - Personal Primary Google Calendar events and per-member shared-task calendar event links live strictly under `userProfiles/{uid}` so partners (even household Admins) can never read, list, or mutate another member's primary calendar events or event IDs.
   - Both subcollections enforce `request.auth.uid == uid && existing().ownerUid == request.auth.uid` on `get`/`list`/`update`/`delete` with zero `get()`/`exists()` calls in `allow list`.
   - `primaryCalendarLinks` additionally verifies `isHouseholdMember(incoming().householdId)` on `create` and locks `taskId`, `ownerUid`, and `householdId` as immutable on `update`.
10. **Admin-Only Calendar Mode Governance (`households/{householdId}.calendarMode`)**:
    - `calendarMode` accepts only `'shared'` or `'primary'` (optional for backward compatibility, defaulting to `'shared'` in client code) and can only be updated by household Admins (Tier 1), never by standard Members (Tier 2).
11. **Shared Household Meal Plans & Grocery List (`households/{householdId}/mealPlans/{mealId}`, `households/{householdId}/groceryItems/{itemId}`, `households/{householdId}.mealSlots`)**:
    - Both subcollections are strictly gated by `isHouseholdMember(householdId)` and `isValidId()`.
    - `mealSlots` on `households/{householdId}` must be a bounded list (1–4 items) containing only `['breakfast', 'lunch', 'dinner', 'snacks']`.
    - `mealPlans` validates `dateKey` (`YYYY-MM-DD`), `slot` enum, `title` (1–200 chars), `ingredients` (0–4000 chars), optional `recipeUrl` (`^https?://.*`, max 1000 chars), and locks `id`, `dateKey`, `slot`, `createdBy`, and `createdAt` on updates.
    - `groceryItems` validates `name` (1–200 chars), `aisle` enum (`produce|dairy|meat|bakery|pantry|frozen|beverages|household`), `isChecked` boolean, optional `sourceMealTitle` (max 200 chars), and locks `id`, `addedBy`, and `createdAt` on updates.

## 2. The "Dirty Dozen" Payloads

1. **Unverified Email Spoof**: `{ auth: { uid: 'u1', email: 'ryansyates@gmail.com', email_verified: false } }` accessing `households/h1` -> `PERMISSION_DENIED`
2. **PII Cross-User Read**: User `u2` attempting `get` on `userProfiles/u1` -> `PERMISSION_DENIED`
3. **Self-Assigned Admin Escalation**: Outsider `u3` attempting `create` on `households/h1/members/u3` with `role: 'admin'` without creating the household or holding a matching admin invite -> `PERMISSION_DENIED`
4. **Invite Role Tampering**: Invited `member` `u2` attempting to redeem a `'member'` invite while writing `role: 'admin'` to `households/h1/members/u2` -> `PERMISSION_DENIED`
5. **Forwarded Invite Hijacking**: Uninvited user `u3` attempting to redeem invite addressed to `spouse@gmail.com` -> `PERMISSION_DENIED`
6. **Non-Admin Household Settings Tampering**: Standard `member` `u2` attempting to update `sharedCalendarId` on `households/h1` -> `PERMISSION_DENIED`
7. **Non-Admin Member Removal**: Standard `member` `u2` attempting to delete `households/h1/members/u1` -> `PERMISSION_DENIED`
8. **Terminal Invite Replay**: Attempting to update an `'accepted'` or `'revoked'` invite back to `'pending'` -> `PERMISSION_DENIED`
9. **Blanket Invite Scraping**: Authenticated outsider attempting unfiltered `list` on `householdInvites` -> `PERMISSION_DENIED`
10. **Shadow Field Injection on Task Create**: Member creating task with `"isAdmin": true` -> `PERMISSION_DENIED`
11. **Immutable Field Tampering on Task Update**: Member modifying `createdBy` or `createdAt` on an existing task -> `PERMISSION_DENIED`
12. **Path ID Poisoning / Array Overflow / Outsider Calendar Cache Read**: Creating a task with `id: "bad$id"`, 101 items in `subtasks`, or outsider `u3` reading `households/h1/calendarCache/ev1` -> `PERMISSION_DENIED`
13. **Cross-Member Private Task Read/List**: Household Admin `u1` attempting `get` or `list` on household member `u2`'s `userProfiles/u2/privateTasks/task_priv_1` -> `PERMISSION_DENIED`
14. **Private Task OwnerUid Spoofing / Shadow Field**: User `u1` attempting to create a doc under `userProfiles/u1/privateTasks/task_priv_2` with `ownerUid: 'u2'`, `isPrivate: false`, or an undeclared shadow field -> `PERMISSION_DENIED`
15. **Cross-Member Primary Calendar Cache / Link Read**: Household Admin `u1` attempting `get` or `list` on partner `u2`'s `userProfiles/u2/primaryCalendarCache/ev_1` or `userProfiles/u2/primaryCalendarLinks/task_1` -> `PERMISSION_DENIED`
16. **Primary Calendar OwnerUid Spoofing**: User `u1` attempting to create a doc in `userProfiles/u1/primaryCalendarCache/ev_1` or `primaryCalendarLinks/task_1` with `ownerUid: 'u2'` -> `PERMISSION_DENIED`
17. **Non-Admin Calendar Mode Tampering**: Standard `member` `u2` attempting to update `calendarMode: 'primary'` on `households/h1` -> `PERMISSION_DENIED`
18. **Outsider Meal Plan / Grocery Read & Write**: Non-member `u3` attempting `get`, `list`, or `create` on `households/h1/mealPlans/2026-12-02_dinner` or `households/h1/groceryItems/item_1` -> `PERMISSION_DENIED`
19. **Unsafe Recipe URL / Invalid Aisle / Empty MealSlots**: Member attempting to create a meal plan with `recipeUrl: 'javascript:alert(1)'`, a grocery item with `aisle: 'unknown'`, or `mealSlots: []` -> `PERMISSION_DENIED`
