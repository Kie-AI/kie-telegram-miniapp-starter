import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export interface TelegramWebAppUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  language_code?: string;
  is_premium?: boolean;
}

export interface VerifiedInitData {
  user: TelegramWebAppUser;
  authDate: number;
  queryId?: string;
  startParam?: string;
}

export interface VerifyInitDataOptions {
  nowSeconds?: number;
  maxAgeSeconds?: number;
}

function constantTimeStringEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const digestA = createHash('sha256').update(a, 'utf8').digest();
  const digestB = createHash('sha256').update(b, 'utf8').digest();
  return a.length === b.length && timingSafeEqual(digestA, digestB);
}

/**
 * Verifies Telegram Mini App `window.Telegram.WebApp.initData` per official WebApp HMAC-SHA256 spec:
 *   secret_key = HMAC_SHA256("WebAppData", bot_token)
 *   hash       = HEX(HMAC_SHA256(secret_key, sorted_key_value_lines))
 */
export function verifyTelegramWebAppInitData(
  initDataRaw: string,
  botToken: string,
  options: VerifyInitDataOptions = {}
): VerifiedInitData {
  if (!initDataRaw || typeof initDataRaw !== 'string') {
    throw new Error('MISSING_INIT_DATA');
  }
  if (!botToken || typeof botToken !== 'string') {
    throw new Error('MISSING_BOT_TOKEN');
  }

  const params = new URLSearchParams(initDataRaw);
  const seenKeys = new Set<string>();
  const pairs: Array<[string, string]> = [];
  let providedHash = '';

  for (const [key, value] of params.entries()) {
    if (seenKeys.has(key)) {
      throw new Error(`DUPLICATE_INIT_DATA_KEY:${key}`);
    }
    seenKeys.add(key);
    if (key === 'hash') {
      providedHash = value;
    } else {
      pairs.push([key, value]);
    }
  }

  if (!/^[0-9a-f]{64}$/i.test(providedHash)) {
    throw new Error('INVALID_INIT_DATA_HASH_FORMAT');
  }

  pairs.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const dataCheckString = pairs.map(([k, v]) => `${k}=${v}`).join('\n');

  const secretKey = createHmac('sha256', 'WebAppData').update(botToken, 'utf8').digest();
  const expectedBuf = createHmac('sha256', secretKey).update(dataCheckString, 'utf8').digest();
  const providedBuf = Buffer.from(providedHash, 'hex');

  if (expectedBuf.length !== providedBuf.length || !timingSafeEqual(expectedBuf, providedBuf)) {
    throw new Error('INVALID_INIT_DATA_SIGNATURE');
  }

  const authDateRaw = params.get('auth_date') || '';
  if (!/^\d+$/.test(authDateRaw)) {
    throw new Error('INVALID_AUTH_DATE');
  }
  const authDate = Number(authDateRaw);
  const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const maxAgeSeconds = options.maxAgeSeconds ?? 3600;
  const ageSeconds = nowSeconds - authDate;

  if (ageSeconds < -60) {
    throw new Error('FUTURE_AUTH_DATE_SKEW');
  }
  if (ageSeconds > maxAgeSeconds) {
    throw new Error('EXPIRED_INIT_DATA');
  }

  const userRaw = params.get('user');
  if (!userRaw) {
    throw new Error('MISSING_INIT_DATA_USER');
  }

  let parsedUser: unknown;
  try {
    parsedUser = JSON.parse(userRaw);
  } catch {
    throw new Error('MALFORMED_INIT_DATA_USER_JSON');
  }

  const u = parsedUser as Partial<TelegramWebAppUser>;
  if (!u || typeof u.id !== 'number' || !Number.isSafeInteger(u.id) || u.id <= 0) {
    throw new Error('INVALID_TELEGRAM_USER_ID');
  }

  return {
    user: {
      id: u.id,
      first_name: typeof u.first_name === 'string' ? u.first_name : 'TelegramUser',
      last_name: typeof u.last_name === 'string' ? u.last_name : undefined,
      username: typeof u.username === 'string' ? u.username : undefined,
      language_code: typeof u.language_code === 'string' ? u.language_code : undefined,
      is_premium: Boolean(u.is_premium),
    },
    authDate,
    queryId: params.get('query_id') ?? undefined,
    startParam: params.get('start_param') ?? undefined,
  };
}

/**
 * Helper used in tests and dry-run demos to construct valid signed initData strings.
 */
export function buildSignedInitDataForTest(
  fields: Record<string, string>,
  botToken: string
): string {
  const entries = Object.entries(fields).filter(([k]) => k !== 'hash');
  entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const dataCheckString = entries.map(([k, v]) => `${k}=${v}`).join('\n');
  const secretKey = createHmac('sha256', 'WebAppData').update(botToken, 'utf8').digest();
  const hash = createHmac('sha256', secretKey).update(dataCheckString, 'utf8').digest('hex');
  const sp = new URLSearchParams();
  for (const [k, v] of entries) sp.set(k, v);
  sp.set('hash', hash);
  return sp.toString();
}

/**
 * Constant-time check for Telegram `X-Telegram-Bot-Api-Secret-Token` webhook header.
 */
export function verifyTelegramWebhookSecret(
  headerValue: string | undefined,
  expectedSecret: string
): boolean {
  if (!headerValue || !expectedSecret) return false;
  return constantTimeStringEqual(headerValue, expectedSecret);
}

/**
 * Signs and verifies Kie.ai async `callBackUrl` tokens so external callers cannot forge task completions.
 */
export function signKieCallbackToken(
  hmacSecret: string,
  reservationId: string,
  userId: number
): string {
  if (!hmacSecret || !reservationId || !Number.isSafeInteger(userId) || userId <= 0) {
    throw new Error('INVALID_CALLBACK_SIGN_INPUT');
  }
  return createHmac('sha256', hmacSecret)
    .update(`kie-cb:v1:${userId}:${reservationId}`, 'utf8')
    .digest('hex');
}

export function verifyKieCallbackToken(
  hmacSecret: string,
  reservationId: string,
  userId: number,
  providedToken: string | undefined
): boolean {
  if (!providedToken || !/^[0-9a-f]{64}$/i.test(providedToken)) return false;
  const expected = signKieCallbackToken(hmacSecret, reservationId, userId);
  return constantTimeStringEqual(providedToken.toLowerCase(), expected.toLowerCase());
}
