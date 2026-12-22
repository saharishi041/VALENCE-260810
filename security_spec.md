# Security Specification — VALENCE Firestore Rules

## 1. Data Invariants
1. **Identity Integrity**: Every user document (`/users/{userId}`), private PII document (`/users/{userId}/private/account`), friend entry, notification, leaderboard entry, match record, and lobby invite MUST have its `uid` / `ownerUid` / `fromUid` / `reporterUid` strictly equal to `request.auth.uid`.
2. **PII Isolation**: Email addresses and personal settings live exclusively in `/users/{userId}/private/{docId}` and are readable/writable only by the verified owner (`request.auth.uid == userId && request.auth.token.email_verified == true`). Public leaderboard and `playerDirectory` documents contain zero PII.
3. **Immutable Ownership & Creation Timestamps**: `uid`, `ownerUid`, `fromUid`, `targetUid`, and `createdAt` cannot be modified after creation. `createdAt` on create and `updatedAt` on update must equal `request.time`.
4. **Strict Schema & Size Bounds**: Every string has explicit `.size()` limits, every ID matches `^[a-zA-Z0-9_\-]+$`, bounded arrays (`unlockedSkins`, `unlockedAgents`, `unlockedWeapons`, `achievements`) enforce `.size() <= 32`, and `keys().hasOnly(...)` / `affectedKeys().hasOnly(...)` reject all unknown/shadow fields.
5. **No Client-Delegated Queries**: `allow list` on `/matches` explicitly enforces `resource.data.ownerUid == request.auth.uid`. `allow list` on `/lobbyInvites` explicitly enforces `resource.data.targetUid == request.auth.uid || resource.data.fromUid == request.auth.uid`.
6. **Zero-Enumeration Player Code Directory & Live Presence**: `/playerDirectory/{playerCode}` enforces `allow list: if false` and `allow get: if isValidPlayerCode(playerCode) && isSignedIn()`, preventing player scraping while allowing friends with an exact `VAL-XXXXXX` code to view public non-PII operative cards and live presence/room status. Only the owning verified player may update their own `playerDirectory` card and presence fields.
7. **Terminal Invite Locking**: `/lobbyInvites/{inviteId}` can only be created with `status == 'pending'`, updated once from `'pending'` to `'accepted'` or `'declined'` by the recipient/sender, and never altered once terminal.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated Write**: Creating `/users/attacker` with `request.auth == null`.
2. **Unverified Email Write**: Creating `/users/u1` with `request.auth.token.email_verified == false`.
3. **UID Spoofing on Create**: User `u1` attempting to create `/users/u2` or `/users/u1` with `uid: "u2"`.
4. **Shadow/Ghost Field Injection**: Creating `/users/u1` with extra field `isAdmin: true`.
5. **ID Path Poisoning**: Writing to `/matches/bad$id!!` failing `isValidId()`.
6. **Denial-of-Wallet Oversized String**: Setting `username` to a 500-character string.
7. **Unbounded Array Abuse**: Setting `unlockedSkins` to 35 items (`> 32`).
8. **Type Poisoning in Array**: Setting `unlockedSkins: [12345]` (non-string first element).
9. **Immutable Timestamp Tampering**: Updating `/users/u1` and modifying `createdAt` or passing a forged `updatedAt != request.time`.
10. **Cross-User PII Read**: User `u2` attempting `get` on `/users/u1/private/account`.
11. **Blanket Match/Invite Scraping**: User `u2` attempting `list` on `/matches` or `/lobbyInvites` without filtering by `request.auth.uid`.
12. **Terminal Match Record / Invite Mutation**: User `u1` attempting `update` on `/matches/m1` after creation or mutating a non-pending `/lobbyInvites/{inviteId}`.
