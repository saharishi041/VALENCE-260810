import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const EPHEMERAL_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

let cachedFirebaseProjectId: string | null = null;
export function getFirebaseProjectId(): string {
  if (cachedFirebaseProjectId) return cachedFirebaseProjectId;
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
      if (parsed.projectId) {
        cachedFirebaseProjectId = parsed.projectId;
        return cachedFirebaseProjectId;
      }
    }
  } catch {
    // Fallback to env below
  }
  cachedFirebaseProjectId = process.env.FIREBASE_PROJECT_ID || 'electric-rampart-14cnq';
  return cachedFirebaseProjectId;
}

let certCache: { certs: Record<string, string>; expiresAt: number } | null = null;
async function fetchFirebaseCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (certCache && now < certCache.expiresAt) return certCache.certs;
  const res = await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com');
  if (!res.ok) throw new Error(`Cert fetch failed: ${res.status}`);
  const cc = res.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/.exec(cc);
  const ttlMs = (maxAgeMatch ? Number(maxAgeMatch[1]) : 3600) * 1000;
  const certs = (await res.json()) as Record<string, string>;
  certCache = { certs, expiresAt: now + Math.min(ttlMs, 6 * 3600_000) };
  return certs;
}

export interface VerifiedFirebaseToken {
  uid: string;
  email?: string;
  emailVerified: boolean;
}

export async function verifyFirebaseIdToken(
  token: string,
  expectedProjectId = getFirebaseProjectId()
): Promise<VerifiedFirebaseToken | null> {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, sigB64] = parts;
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    if (header.alg !== 'RS256' || !header.kid) return null;

    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      auth_time?: number;
      email?: string;
      email_verified?: boolean;
    };

    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.aud !== expectedProjectId) return null;
    if (payload.iss !== `https://securetoken.google.com/${expectedProjectId}`) return null;
    if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) return null;
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec - 30) return null;
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;

    const certs = await fetchFirebaseCerts();
    const certPem = certs[header.kid];
    if (!certPem) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const valid = verifier.verify(certPem, Buffer.from(sigB64, 'base64url'));
    if (!valid) return null;

    return {
      uid: payload.sub,
      email: payload.email,
      emailVerified: Boolean(payload.email_verified),
    };
  } catch {
    return null;
  }
}

export function sanitizeUsername(raw: unknown, fallback = 'Player'): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[^a-zA-Z0-9_\- ]/g, '').trim().slice(0, 20);
  return cleaned.length >= 2 ? cleaned : fallback;
}

export function sanitizeRoomName(raw: unknown): string {
  if (typeof raw !== 'string') return 'Tactical Lobby';
  const cleaned = raw.replace(/[^a-zA-Z0-9_\- #]/g, '').trim().slice(0, 32);
  return cleaned.length >= 2 ? cleaned : 'Tactical Lobby';
}

export function sanitizeChatText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let text = raw.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 180);
  if (!text) return null;
  const blocked = /\b(nigg|fagg|kys|retard)\w*/gi;
  text = text.replace(blocked, '****');
  return text;
}

export function isFiniteNumber(v: unknown, min = -10000, max = 10000): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
}

export function isValidIdString(v: unknown, maxLen = 64): v is string {
  return typeof v === 'string' && v.length >= 1 && v.length <= maxLen && /^[a-zA-Z0-9_-]+$/.test(v);
}

export function createInviteCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars[crypto.randomInt(0, chars.length)];
  }
  return out;
}

export function signSessionToken(payload: { uid: string; name: string }): string {
  const data = Buffer.from(JSON.stringify({ ...payload, iat: Date.now() })).toString('base64url');
  const sig = crypto.createHmac('sha256', EPHEMERAL_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export class SlidingWindowLimiter {
  private hits = new Map<string, number[]>();

  allow(key: string, maxRequests: number, windowMs: number): boolean {
    const now = Date.now();
    const list = this.hits.get(key) ?? [];
    const recent = list.filter((t) => now - t < windowMs);
    if (recent.length >= maxRequests) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }

  cleanup(maxAgeMs = 60_000): void {
    const now = Date.now();
    for (const [key, list] of this.hits.entries()) {
      const recent = list.filter((t) => now - t < maxAgeMs);
      if (recent.length === 0) this.hits.delete(key);
      else this.hits.set(key, recent);
    }
  }
}
