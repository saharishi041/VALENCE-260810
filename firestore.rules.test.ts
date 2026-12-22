/**
 * Security Rules Verification Suite (Dirty Dozen Specification)
 * Validates static structural constraints and documents adversarial cases
 * enforced by firestore.rules.
 */
import fs from 'node:fs';
import path from 'node:path';

export interface SecurityAuditPayload {
  name: string;
  collection: string;
  expected: 'PERMISSION_DENIED';
  payload: Record<string, unknown>;
}

export const DIRTY_DOZEN_PAYLOADS: SecurityAuditPayload[] = [
  {
    name: '1. Unauthenticated Write',
    collection: 'users/attacker',
    expected: 'PERMISSION_DENIED',
    payload: { uid: 'attacker', username: 'Rogue' },
  },
  {
    name: '2. Unverified Email Write',
    collection: 'users/u1',
    expected: 'PERMISSION_DENIED',
    payload: { uid: 'u1', email_verified: false },
  },
  {
    name: '3. UID Spoofing on Create',
    collection: 'users/u1',
    expected: 'PERMISSION_DENIED',
    payload: { uid: 'u2', username: 'Spoofer' },
  },
  {
    name: '4. Shadow/Ghost Field Injection',
    collection: 'users/u1',
    expected: 'PERMISSION_DENIED',
    payload: { uid: 'u1', username: 'Ghost', isAdmin: true },
  },
  {
    name: '5. ID Path Poisoning',
    collection: 'matches/bad$id!!',
    expected: 'PERMISSION_DENIED',
    payload: { matchId: 'bad$id!!', ownerUid: 'u1' },
  },
  {
    name: '6. Denial-of-Wallet Oversized String',
    collection: 'users/u1',
    expected: 'PERMISSION_DENIED',
    payload: { uid: 'u1', username: 'A'.repeat(500) },
  },
  {
    name: '7. Unbounded Array Abuse',
    collection: 'users/u1',
    expected: 'PERMISSION_DENIED',
    payload: { unlockedSkins: Array.from({ length: 35 }, (_, i) => `skin_${i}`) },
  },
  {
    name: '8. Type Poisoning in Array',
    collection: 'users/u1',
    expected: 'PERMISSION_DENIED',
    payload: { unlockedSkins: [12345] },
  },
  {
    name: '9. Immutable Timestamp Tampering',
    collection: 'users/u1',
    expected: 'PERMISSION_DENIED',
    payload: { createdAt: '2020-01-01T00:00:00Z' },
  },
  {
    name: '10. Cross-User PII Read',
    collection: 'users/u1/private/account',
    expected: 'PERMISSION_DENIED',
    payload: { actor: 'u2' },
  },
  {
    name: '11. Blanket Match Scraping',
    collection: 'matches',
    expected: 'PERMISSION_DENIED',
    payload: { query: 'unfiltered' },
  },
  {
    name: '12. Terminal Match Record Mutation',
    collection: 'matches/m1',
    expected: 'PERMISSION_DENIED',
    payload: { result: 'WIN' },
  },
];

export function verifyRulesFileInvariants(): boolean {
  const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const requiredGates = [
    'allow read, write: if false;',
    'request.auth.token.email_verified == true',
    'isValidId(',
    'affectedKeys().hasOnly(',
    'keys().hasOnly(',
    'resource.data.ownerUid == request.auth.uid',
  ];
  return requiredGates.every((gate) => rules.includes(gate));
}
