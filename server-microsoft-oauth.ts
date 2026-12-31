import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const STATE_COOKIE_NAME = 'oauth_state_nonce';
export const SESSION_COOKIE_NAME = 'oauth_session';

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_SESSIONS = 5000;
const DEVICE_CODE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const MAX_DEVICE_CODES = 500;

const MSA_AUTHORIZE_URL = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize';
const MSA_TOKEN_URL = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token';
const MSA_DEVICECODE_URL = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode';
const XBL_AUTH_URL = 'https://user.auth.xboxlive.com/user/authenticate';
const XSTS_AUTH_URL = 'https://xsts.auth.xboxlive.com/xsts/authorize';
const MC_LOGIN_URL = 'https://api.minecraftservices.com/authentication/login_with_xbox';
const MC_ENTITLEMENTS_URL = 'https://api.minecraftservices.com/entitlements/mcstore';
const MC_PROFILE_URL = 'https://api.minecraftservices.com/minecraft/profile';

const MSA_SCOPE = 'XboxLive.signin offline_access';

interface PendingStateEntry {
  nonceHash: string;
  codeVerifier: string;
  expiresAt: number;
}

interface SessionEntry {
  accountUuid: string;
  expiresAt: number;
}

interface PendingDeviceCodeEntry {
  deviceCode: string;
  clientId: string;
  intervalSec: number;
  expiresAt: number;
}

export interface StoredTokenBundle {
  msaAccessToken: string;
  msaRefreshToken: string | null;
  mcAccessToken: string;
  expiresAt: string; // ISO-8601 expiration timestamp for Minecraft session token
  obtainedAt: string;
}

export interface VerifiedMinecraftIdentity {
  uuid: string; // hyphenated RFC 4122 UUID
  username: string;
  hasOfficialEntitlement: boolean;
  tokens: StoredTokenBundle;
}

const globalStore = globalThis as typeof globalThis & {
  __nexoraMsaPendingStates?: Map<string, PendingStateEntry>;
  __nexoraMsaSessions?: Map<string, SessionEntry>;
  __nexoraMsaDeviceCodes?: Map<string, PendingDeviceCodeEntry>;
  __nexoraVaultKey?: Buffer;
};

const pendingStates = (globalStore.__nexoraMsaPendingStates ??= new Map());
const sessions = (globalStore.__nexoraMsaSessions ??= new Map());
const deviceCodes = (globalStore.__nexoraMsaDeviceCodes ??= new Map());

export function getAppUrl(): string {
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

export function isAllowedRequestOrigin(originHeader: string | undefined): boolean {
  if (!originHeader) return false;
  try {
    return originHeader === getExpectedOrigin();
  } catch {
    return false;
  }
}

export function getRedirectUri(callbackPath = '/auth/callback'): string {
  return `${getAppUrl()}${callbackPath}`;
}

export function getMsaClientId(): string {
  return (process.env['NEXORA_MSA_CLIENT_ID'] || '').trim();
}

export function getMsaClientSecret(): string {
  return (process.env['NEXORA_MSA_CLIENT_SECRET'] || '').trim();
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function toBase64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function redactSensitiveText(input: string): string {
  if (!input) return '';
  return input
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '<REDACTED_JWT>')
    .replace(/(access_token|refresh_token|client_secret|id_token|Token|RpsTicket)([=:"'\s]+)([^\s&"',}]+)/gi, '$1$2<REDACTED>')
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer <REDACTED>');
}

function hyphenateUuid(raw: string): string {
  const hex = raw.replace(/-/g, '').toLowerCase();
  if (hex.length !== 32) return raw;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

// =========================================================================
// AES-256-GCM Encrypted Server-Side Credential Vault (no plaintext tokens)
// =========================================================================

function getVaultKey(): { key: Buffer; persistent: boolean } {
  const envKey = (process.env['NEXORA_TOKEN_VAULT_KEY'] || '').trim();
  if (envKey) {
    return {
      key: crypto.createHash('sha256').update(envKey, 'utf8').digest(),
      persistent: true,
    };
  }
  if (!globalStore.__nexoraVaultKey) {
    globalStore.__nexoraVaultKey = crypto.randomBytes(32);
  }
  return { key: globalStore.__nexoraVaultKey, persistent: false };
}

interface EncryptedVaultFile {
  version: 1;
  iv: string;
  tag: string;
  ciphertext: string;
}

export class EncryptedTokenVault {
  private readonly filePath: string;
  private readonly memory = new Map<string, StoredTokenBundle>();

  constructor(baseDir: string) {
    this.filePath = path.join(baseDir, 'microsoft_token_vault.enc');
    const { key, persistent } = getVaultKey();
    if (persistent && fs.existsSync(this.filePath)) {
      this.loadFromDisk(key);
    }
  }

  private loadFromDisk(key: Buffer): void {
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as EncryptedVaultFile;
      if (raw?.version !== 1 || !raw.iv || !raw.tag || !raw.ciphertext) return;
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(raw.iv, 'base64'));
      decipher.setAuthTag(Buffer.from(raw.tag, 'base64'));
      const plain = Buffer.concat([
        decipher.update(Buffer.from(raw.ciphertext, 'base64')),
        decipher.final(),
      ]).toString('utf8');
      const parsed = JSON.parse(plain) as Record<string, StoredTokenBundle>;
      for (const [k, v] of Object.entries(parsed)) {
        if (v && typeof v.mcAccessToken === 'string' && typeof v.expiresAt === 'string') {
          this.memory.set(k, v);
        }
      }
    } catch {
      // Never leak decryption details; treat unreadable vault as empty so user re-authenticates cleanly.
      this.memory.clear();
    }
  }

  private saveToDisk(): void {
    const { key, persistent } = getVaultKey();
    if (!persistent) return;
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const payload = JSON.stringify(Object.fromEntries(this.memory.entries()));
    const ciphertext = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    const out: EncryptedVaultFile = {
      version: 1,
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      ciphertext: ciphertext.toString('base64'),
    };
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(out, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, this.filePath);
  }

  public put(uuid: string, bundle: StoredTokenBundle): string {
    this.memory.set(uuid, bundle);
    this.saveToDisk();
    return `vault://msa/${uuid}`;
  }

  public get(uuid: string): StoredTokenBundle | null {
    return this.memory.get(uuid) || null;
  }

  public has(uuid: string): boolean {
    return this.memory.has(uuid);
  }

  public delete(uuid: string): void {
    if (this.memory.delete(uuid)) {
      this.saveToDisk();
    }
  }
}

// =========================================================================
// Browser-Bound OAuth State (PKCE + Login CSRF defense) & Sessions
// =========================================================================

export function createOAuthState(): { state: string; nonce: string; codeChallenge: string } {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  const codeVerifier = toBase64Url(crypto.randomBytes(32));
  const codeChallenge = toBase64Url(crypto.createHash('sha256').update(codeVerifier, 'ascii').digest());
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    codeVerifier,
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce, codeChallenge };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): { valid: true; codeVerifier: string } | { valid: false } {
  if (!incomingState || !cookieNonce) return { valid: false };
  const entry = pendingStates.get(incomingState);
  if (!entry) return { valid: false };
  pendingStates.delete(incomingState); // Single-use
  if (entry.expiresAt <= Date.now()) return { valid: false };

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  const match =
    expectedBuf.length === actualBuf.length &&
    crypto.timingSafeEqual(expectedBuf, actualBuf);
  if (!match) return { valid: false };
  return { valid: true, codeVerifier: entry.codeVerifier };
}

export function buildMicrosoftAuthorizeUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string {
  const query = new URLSearchParams({
    client_id: params.clientId,
    response_type: 'code',
    redirect_uri: params.redirectUri,
    response_mode: 'query',
    scope: MSA_SCOPE,
    state: params.state,
    code_challenge: params.codeChallenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });
  return `${MSA_AUTHORIZE_URL}?${query.toString()}`;
}

export function saveOAuthSession(sessionId: string, accountUuid: string): void {
  const now = Date.now();
  for (const [key, entry] of sessions.entries()) {
    if (entry.expiresAt <= now) sessions.delete(key);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (!oldestKey) break;
    sessions.delete(oldestKey);
  }
  sessions.set(sessionId, { accountUuid, expiresAt: now + SESSION_TTL_MS });
}

export function getOAuthSessionUuid(sessionId: string | undefined): string | null {
  if (!sessionId) return null;
  const entry = sessions.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return null;
  }
  return entry.accountUuid;
}

export function deleteOAuthSession(sessionId: string | undefined): void {
  if (sessionId) sessions.delete(sessionId);
}

export function deleteSessionsForAccount(accountUuid: string): void {
  for (const [sid, entry] of sessions.entries()) {
    if (entry.accountUuid === accountUuid) sessions.delete(sid);
  }
}

export function savePendingDeviceCode(
  handle: string,
  entry: Omit<PendingDeviceCodeEntry, 'expiresAt'>,
  expiresInSec: number
): void {
  const now = Date.now();
  for (const [key, val] of deviceCodes.entries()) {
    if (val.expiresAt <= now) deviceCodes.delete(key);
  }
  while (deviceCodes.size >= MAX_DEVICE_CODES) {
    const oldestKey = deviceCodes.keys().next().value;
    if (!oldestKey) break;
    deviceCodes.delete(oldestKey);
  }
  const ttlMs = Math.min(Math.max(expiresInSec, 60), 900) * 1000;
  deviceCodes.set(handle, {
    ...entry,
    expiresAt: Math.min(now + ttlMs, now + DEVICE_CODE_TTL_MS),
  });
}

export function getPendingDeviceCode(handle: string): PendingDeviceCodeEntry | null {
  const entry = deviceCodes.get(handle);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    deviceCodes.delete(handle);
    return null;
  }
  return entry;
}

export function consumePendingDeviceCode(handle: string): void {
  deviceCodes.delete(handle);
}

export function renderOAuthCallbackHtml(success: boolean, errorMessage?: string): string {
  const safeErr = errorMessage ? redactSensitiveText(errorMessage).slice(0, 240) : undefined;
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: safeErr || 'Microsoft authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Autentikasi Microsoft berhasil. Jendela ini akan tertutup otomatis.'
    : 'Autentikasi Microsoft gagal. Anda dapat menutup jendela ini dan mencoba lagi.';

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>Microsoft OAuth Callback</title></head>
  <body>
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}

// =========================================================================
// Official Microsoft -> Xbox Live -> XSTS -> Minecraft Auth Chain
// =========================================================================

function mapXstsError(xErr: number | undefined): string {
  switch (xErr) {
    case 2148916233:
      return 'Akun Microsoft ini belum memiliki profil Xbox Live. Buat profil Xbox terlebih dahulu.';
    case 2148916235:
      return 'Xbox Live tidak tersedia di negara/wilayah akun Microsoft ini.';
    case 2148916236:
    case 2148916237:
      return 'Akun Microsoft memerlukan verifikasi usia dewasa di halaman Xbox.';
    case 2148916238:
      return 'Akun Microsoft anak-anak memerlukan persetujuan keluarga di Xbox Family.';
    default:
      return xErr
        ? `Otorisasi XSTS Xbox ditolak (kode ${xErr}).`
        : 'Otorisasi XSTS Xbox ditolak oleh server Microsoft.';
  }
}

async function fetchJsonSafe(url: string, init: RequestInit): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const resp = await fetch(url, { ...init, signal: controller.signal });
    let data: Record<string, unknown> = {};
    try {
      data = (await resp.json()) as Record<string, unknown>;
    } catch {
      data = {};
    }
    return { ok: resp.ok, status: resp.status, data };
  } finally {
    clearTimeout(timeout);
  }
}

export async function startMicrosoftDeviceCodeFlow(clientId: string): Promise<
  | { ok: true; handle: string; user_code: string; verification_uri: string; message: string; interval: number; expires_in: number }
  | { ok: false; status: number; error: string }
> {
  const res = await fetchJsonSafe(MSA_DEVICECODE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      scope: MSA_SCOPE,
    }),
  });
  if (!res.ok || typeof res.data['device_code'] !== 'string' || typeof res.data['user_code'] !== 'string') {
    return {
      ok: false,
      status: res.status || 400,
      error: redactSensitiveText(
        String(res.data['error_description'] || res.data['error'] || 'Microsoft OAuth device code request failed.')
      ),
    };
  }
  const expiresIn = Number(res.data['expires_in'] || 900);
  const intervalSec = Number(res.data['interval'] || 5);
  const handle = crypto.randomBytes(24).toString('hex');
  savePendingDeviceCode(
    handle,
    {
      deviceCode: String(res.data['device_code']),
      clientId,
      intervalSec,
    },
    expiresIn
  );
  return {
    ok: true,
    handle,
    user_code: String(res.data['user_code']),
    verification_uri: String(res.data['verification_uri'] || 'https://www.microsoft.com/link'),
    message: String(res.data['message'] || ''),
    interval: intervalSec,
    expires_in: expiresIn,
  };
}

export async function exchangeMicrosoftAuthCode(params: {
  clientId: string;
  clientSecret?: string;
  code: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<
  | { ok: true; accessToken: string; refreshToken: string | null; expiresInSec: number }
  | { ok: false; error: string }
> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: params.clientId,
    code: params.code,
    redirect_uri: params.redirectUri,
    code_verifier: params.codeVerifier,
    scope: MSA_SCOPE,
  });
  if (params.clientSecret) {
    body.set('client_secret', params.clientSecret);
  }
  const res = await fetchJsonSafe(MSA_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body,
  });
  const accessToken = typeof res.data['access_token'] === 'string' ? res.data['access_token'] : '';
  if (!res.ok || !accessToken) {
    return {
      ok: false,
      error: redactSensitiveText(
        String(res.data['error_description'] || res.data['error'] || 'Microsoft token exchange failed.')
      ),
    };
  }
  return {
    ok: true,
    accessToken,
    refreshToken: typeof res.data['refresh_token'] === 'string' ? res.data['refresh_token'] : null,
    expiresInSec: Number(res.data['expires_in'] || 3600),
  };
}

export async function pollMicrosoftDeviceCodeToken(handle: string): Promise<
  | { state: 'authorized'; accessToken: string; refreshToken: string | null; expiresInSec: number }
  | { state: 'pending'; message: string }
  | { state: 'error'; error: string }
> {
  const entry = getPendingDeviceCode(handle);
  if (!entry) {
    return { state: 'error', error: 'Sesi kode perangkat tidak ditemukan atau sudah kedaluwarsa.' };
  }
  const res = await fetchJsonSafe(MSA_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      client_id: entry.clientId,
      device_code: entry.deviceCode,
    }),
  });
  const errCode = typeof res.data['error'] === 'string' ? res.data['error'] : '';
  if (errCode === 'authorization_pending' || errCode === 'slow_down') {
    return { state: 'pending', message: 'Menunggu persetujuan login di perangkat Microsoft...' };
  }
  if (!res.ok || typeof res.data['access_token'] !== 'string') {
    consumePendingDeviceCode(handle);
    return {
      state: 'error',
      error: redactSensitiveText(
        String(res.data['error_description'] || errCode || 'Verifikasi device code Microsoft gagal.')
      ),
    };
  }
  consumePendingDeviceCode(handle);
  return {
    state: 'authorized',
    accessToken: String(res.data['access_token']),
    refreshToken: typeof res.data['refresh_token'] === 'string' ? String(res.data['refresh_token']) : null,
    expiresInSec: Number(res.data['expires_in'] || 3600),
  };
}

export async function refreshMicrosoftOAuthToken(params: {
  clientId: string;
  clientSecret?: string;
  refreshToken: string;
}): Promise<
  | { ok: true; accessToken: string; refreshToken: string | null; expiresInSec: number }
  | { ok: false; error: string }
> {
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: params.clientId,
    refresh_token: params.refreshToken,
    scope: MSA_SCOPE,
  });
  if (params.clientSecret) {
    body.set('client_secret', params.clientSecret);
  }
  const res = await fetchJsonSafe(MSA_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body,
  });
  const accessToken = typeof res.data['access_token'] === 'string' ? res.data['access_token'] : '';
  if (!res.ok || !accessToken) {
    return {
      ok: false,
      error: redactSensitiveText(
        String(res.data['error_description'] || res.data['error'] || 'Token refresh Microsoft gagal; silakan login ulang.')
      ),
    };
  }
  return {
    ok: true,
    accessToken,
    refreshToken: typeof res.data['refresh_token'] === 'string' ? res.data['refresh_token'] : params.refreshToken,
    expiresInSec: Number(res.data['expires_in'] || 3600),
  };
}

/**
 * Completes the official Microsoft -> Xbox Live -> XSTS -> Minecraft Services
 * authentication and entitlement verification chain.
 * Never fabricates tokens or assumes Minecraft ownership.
 */
export async function completeMinecraftAuthChain(params: {
  msaAccessToken: string;
  msaRefreshToken: string | null;
  msaExpiresInSec: number;
}): Promise<{ ok: true; identity: VerifiedMinecraftIdentity } | { ok: false; status: number; code: string; error: string }> {
  // 1. Xbox Live User Authentication
  const xbl = await fetchJsonSafe(XBL_AUTH_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      Properties: {
        AuthMethod: 'RPS',
        SiteName: 'user.auth.xboxlive.com',
        RpsTicket: `d=${params.msaAccessToken}`,
      },
      RelyingParty: 'http://auth.xboxlive.com',
      TokenType: 'JWT',
    }),
  });
  const xblToken = typeof xbl.data['Token'] === 'string' ? xbl.data['Token'] : '';
  const xblClaims = xbl.data['DisplayClaims'] as { xui?: Array<{ uhs?: string }> } | undefined;
  const userHash = xblClaims?.xui?.[0]?.uhs || '';
  if (!xbl.ok || !xblToken || !userHash) {
    return {
      ok: false,
      status: 401,
      code: 'XBL_AUTH_FAILED',
      error: 'Autentikasi Xbox Live gagal untuk akun Microsoft ini.',
    };
  }

  // 2. XSTS Token Authorization for Minecraft Services
  const xsts = await fetchJsonSafe(XSTS_AUTH_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      Properties: {
        SandboxId: 'RETAIL',
        UserTokens: [xblToken],
      },
      RelyingParty: 'rp://api.minecraftservices.com/',
      TokenType: 'JWT',
    }),
  });
  if (!xsts.ok || typeof xsts.data['Token'] !== 'string') {
    const xErr = typeof xsts.data['XErr'] === 'number' ? xsts.data['XErr'] : undefined;
    return {
      ok: false,
      status: 403,
      code: 'XSTS_AUTH_FAILED',
      error: mapXstsError(xErr),
    };
  }
  const xstsToken = String(xsts.data['Token']);

  // 3. Minecraft Services Login with Xbox
  const mcLogin = await fetchJsonSafe(MC_LOGIN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      identityToken: `XBL3.0 x=${userHash};${xstsToken}`,
    }),
  });
  const mcAccessToken = typeof mcLogin.data['access_token'] === 'string' ? mcLogin.data['access_token'] : '';
  if (!mcLogin.ok || !mcAccessToken) {
    return {
      ok: false,
      status: 401,
      code: 'MC_LOGIN_FAILED',
      error: 'Login Minecraft Services gagal dari token Xbox Live.',
    };
  }
  const mcExpiresInSec = Math.max(60, Number(mcLogin.data['expires_in'] || params.msaExpiresInSec || 3600));

  // 4. Verify Minecraft Java Edition Entitlements
  const ent = await fetchJsonSafe(MC_ENTITLEMENTS_URL, {
    method: 'GET',
    headers: { Authorization: `Bearer ${mcAccessToken}`, Accept: 'application/json' },
  });
  const items = Array.isArray(ent.data['items']) ? (ent.data['items'] as Array<{ name?: string }>) : [];
  const ownsJava = ent.ok && items.some((item) => item?.name === 'product_minecraft' || item?.name === 'game_minecraft');
  if (!ownsJava) {
    return {
      ok: false,
      status: 403,
      code: 'ENTITLEMENT_MISSING',
      error: 'Akun Microsoft ini tidak memiliki lisensi resmi Minecraft Java Edition.',
    };
  }

  // 5. Fetch Minecraft Java Profile (UUID + Username)
  const prof = await fetchJsonSafe(MC_PROFILE_URL, {
    method: 'GET',
    headers: { Authorization: `Bearer ${mcAccessToken}`, Accept: 'application/json' },
  });
  const rawId = typeof prof.data['id'] === 'string' ? prof.data['id'] : '';
  const username = typeof prof.data['name'] === 'string' ? prof.data['name'] : '';
  if (!prof.ok || !rawId || !username) {
    return {
      ok: false,
      status: 403,
      code: 'PROFILE_MISSING',
      error: 'Profil Minecraft Java belum dibuat untuk akun Microsoft ini.',
    };
  }

  const nowMs = Date.now();
  return {
    ok: true,
    identity: {
      uuid: hyphenateUuid(rawId),
      username,
      hasOfficialEntitlement: true,
      tokens: {
        msaAccessToken: params.msaAccessToken,
        msaRefreshToken: params.msaRefreshToken,
        mcAccessToken,
        obtainedAt: new Date(nowMs).toISOString(),
        expiresAt: new Date(nowMs + mcExpiresInSec * 1000).toISOString(),
      },
    },
  };
}
