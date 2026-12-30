import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  signKieCallbackToken,
  verifyKieCallbackToken,
  verifyTelegramWebAppInitData,
  verifyTelegramWebhookSecret,
} from '../lib/telegram-webapp-auth.ts';
import { DEFAULT_STARS_PACKAGES, StarsCreditLedger } from '../lib/stars-credit-ledger.ts';
import {
  buildTelegramStarsInvoicePayload,
  extractResultUrls,
  KieMiniAppClient,
  MINIAPP_PRESETS,
} from '../lib/kie-miniapp-client.ts';

const MAX_BODY_BYTES = 256 * 1024;
const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export interface MiniAppServerConfig {
  kieApiKey: string;
  telegramBotToken: string;
  telegramWebhookSecret: string;
  kieWebhookHmacSecret: string;
  publicBaseUrl: string;
  kieClient?: KieMiniAppClient;
  ledger?: StarsCreditLedger;
  telegramApiFetch?: typeof fetch;
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      throw new Error('PAYLOAD_TOO_LARGE');
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('INVALID_JSON_OBJECT');
  }
  return parsed as Record<string, unknown>;
}

function sendJson(res: http.ServerResponse, status: number, body: Record<string, unknown>): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

export function createMiniAppServer(cfg: MiniAppServerConfig): {
  server: http.Server;
  ledger: StarsCreditLedger;
} {
  const ledger = cfg.ledger ?? new StarsCreditLedger();
  const kieClient = cfg.kieClient ?? new KieMiniAppClient({ apiKey: cfg.kieApiKey });
  const tgFetch = cfg.telegramApiFetch ?? fetch;
  const publicBase = cfg.publicBaseUrl.replace(/\/+$/, '');

  async function callTelegramApi(method: string, payload: Record<string, unknown>): Promise<void> {
    await tgFetch(`https://api.telegram.org/bot${cfg.telegramBotToken}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    });
  }

  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', 'http://localhost');

      // 1. Serve Mini App HTML UI & catalog
      if (req.method === 'GET' && (reqUrl.pathname === '/' || reqUrl.pathname === '/miniapp.html')) {
        const htmlPath = path.join(ROOT_DIR, 'public/miniapp.html');
        const html = fs.readFileSync(htmlPath, 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }

      if (req.method === 'GET' && reqUrl.pathname === '/api/miniapp/catalog') {
        sendJson(res, 200, {
          ok: true,
          presets: Object.values(MINIAPP_PRESETS).map((p) => ({
            presetId: p.presetId,
            category: p.category,
            titleEn: p.titleEn,
            titleRu: p.titleRu,
            kieModel: p.kieModel,
            botCreditCost: p.botCreditCost,
          })),
          packages: DEFAULT_STARS_PACKAGES,
        });
        return;
      }

      // 2. Authenticated Mini App Balance & Task Status
      if (req.method === 'POST' && reqUrl.pathname === '/api/miniapp/session') {
        const body = await readJsonBody(req);
        const verified = verifyTelegramWebAppInitData(String(body.initData || ''), cfg.telegramBotToken);
        const welcome = ledger.grantWelcomeCredits(verified.user.id, 10);
        sendJson(res, 200, {
          ok: true,
          user: verified.user,
          balance: welcome.balance,
          welcomeGranted: welcome.granted,
        });
        return;
      }

      // 3. Authenticated Mini App Task Submission (Reserve -> Create Kie Task -> Refund on Sync Error)
      if (req.method === 'POST' && reqUrl.pathname === '/api/miniapp/generate') {
        const body = await readJsonBody(req);
        const verified = verifyTelegramWebAppInitData(String(body.initData || ''), cfg.telegramBotToken);
        const presetId = String(body.presetId || '');
        const preset = MINIAPP_PRESETS[presetId];
        if (!preset) {
          sendJson(res, 400, { ok: false, error: 'UNKNOWN_PRESET' });
          return;
        }
        const prompt = String(body.prompt || '').trim();
        if (!prompt && preset.category !== 'avatar') {
          sendJson(res, 400, { ok: false, error: 'EMPTY_PROMPT' });
          return;
        }

        const reservationId =
          typeof body.clientRequestId === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(body.clientRequestId)
            ? `${verified.user.id}:${body.clientRequestId}`
            : `${verified.user.id}:${randomUUID()}`;

        const reserved = ledger.reserveCredits({
          reservationId,
          userId: verified.user.id,
          presetId: preset.presetId,
          kieModel: preset.kieModel,
          credits: preset.botCreditCost,
        });

        if (reserved.duplicate) {
          if (reserved.reservation.state === 'refunded') {
            sendJson(res, 409, {
              ok: false,
              duplicate: true,
              error: 'CLIENT_REQUEST_ALREADY_FAILED_AND_REFUNDED',
              reservationId,
              state: reserved.reservation.state,
              balance: reserved.balance,
            });
            return;
          }
          if (reserved.reservation.chatAnswer !== undefined) {
            sendJson(res, 200, {
              ok: true,
              duplicate: true,
              mode: 'sync_chat',
              reservationId,
              answer: reserved.reservation.chatAnswer,
              balance: reserved.balance,
            });
            return;
          }
          if (reserved.reservation.kieTaskId) {
            sendJson(res, 200, {
              ok: true,
              duplicate: true,
              mode: 'async_task',
              reservationId,
              kieTaskId: reserved.reservation.kieTaskId,
              state: reserved.reservation.state,
              balance: reserved.balance,
            });
            return;
          }
          sendJson(res, 409, {
            ok: false,
            duplicate: true,
            error: 'CLIENT_REQUEST_IN_FLIGHT',
            reservationId,
            state: reserved.reservation.state,
            balance: reserved.balance,
          });
          return;
        }

        if (preset.endpoint === '/anthropic/v1/messages') {
          try {
            const answer = await kieClient.runClaudeChat(prompt);
            const settled = ledger.settleTask({ reservationId, outcome: 'success', chatAnswer: answer });
            sendJson(res, 200, {
              ok: true,
              mode: 'sync_chat',
              reservationId,
              answer,
              balance: settled.balance,
            });
            return;
          } catch (err) {
            const refunded = ledger.settleTask({
              reservationId,
              outcome: 'fail',
              failReason: err instanceof Error ? err.message : 'CHAT_ERROR',
            });
            sendJson(res, 502, {
              ok: false,
              error: 'UPSTREAM_CHAT_FAILED_CREDITS_REFUNDED',
              balance: refunded.balance,
            });
            return;
          }
        }

        const sig = signKieCallbackToken(cfg.kieWebhookHmacSecret, reservationId, verified.user.id);
        const callBackUrl = `${publicBase}/webhook/kie-callback?reservationId=${encodeURIComponent(reservationId)}&userId=${verified.user.id}&sig=${sig}`;

        try {
          const payload = kieClient.buildAsyncTaskPayload(
            presetId,
            {
              prompt,
              imageUrl: typeof body.imageUrl === 'string' ? body.imageUrl : undefined,
              audioUrl: typeof body.audioUrl === 'string' ? body.audioUrl : undefined,
              aspectRatio: typeof body.aspectRatio === 'string' ? body.aspectRatio : undefined,
            },
            callBackUrl
          );
          const created = await kieClient.createAsyncTask(payload);
          ledger.attachKieTaskId(reservationId, created.taskId);
          sendJson(res, 200, {
            ok: true,
            mode: 'async_task',
            reservationId,
            kieTaskId: created.taskId,
            balance: ledger.getBalance(verified.user.id),
          });
          return;
        } catch (err) {
          const refunded = ledger.settleTask({
            reservationId,
            outcome: 'fail',
            failReason: err instanceof Error ? err.message : 'CREATE_TASK_ERROR',
          });
          sendJson(res, 502, {
            ok: false,
            error: 'CREATE_TASK_FAILED_CREDITS_REFUNDED',
            balance: refunded.balance,
          });
          return;
        }
      }

      // 4. Signed Kie.ai Async Completion Webhook (Captures on Success, Refunds on Fail)
      if (req.method === 'POST' && reqUrl.pathname === '/webhook/kie-callback') {
        const reservationId = reqUrl.searchParams.get('reservationId') || '';
        const userId = Number(reqUrl.searchParams.get('userId') || '0');
        const sig = reqUrl.searchParams.get('sig') || undefined;

        if (
          !reservationId ||
          !Number.isSafeInteger(userId) ||
          userId <= 0 ||
          !verifyKieCallbackToken(cfg.kieWebhookHmacSecret, reservationId, userId, sig)
        ) {
          sendJson(res, 401, { ok: false, error: 'INVALID_CALLBACK_SIGNATURE' });
          return;
        }

        const body = await readJsonBody(req);
        const data = (body.data && typeof body.data === 'object' ? body.data : body) as Record<string, unknown>;
        const state = String(data.state || '');
        const taskId = typeof data.taskId === 'string' ? data.taskId : undefined;

        if (state !== 'success' && state !== 'fail') {
          // Progressive callback stage (e.g., music `text` or `first` stream stage) — acknowledge without settling
          sendJson(res, 200, { ok: true, settled: false, stage: state });
          return;
        }

        const resultUrls = extractResultUrls(typeof data.resultJson === 'string' ? data.resultJson : undefined);
        const failReason = typeof data.failMsg === 'string' ? data.failMsg : undefined;
        const settled = ledger.settleTask({
          reservationId,
          kieTaskId: taskId,
          outcome: state === 'success' ? 'success' : 'fail',
          resultUrls,
          failReason,
        });

        if (!settled.alreadySettled) {
          const msgText =
            state === 'success'
              ? `Ready! Output URL(s):\n${resultUrls.join('\n') || '(check Mini App)'}`
              : `Generation failed (${failReason || 'upstream error'}). Your ${settled.reservation.credits} credits were automatically refunded. Balance: ${settled.balance}`;
          await callTelegramApi('sendMessage', { chat_id: userId, text: msgText }).catch(() => {});
        }

        sendJson(res, 200, {
          ok: true,
          settled: true,
          state: settled.reservation.state,
          balance: settled.balance,
        });
        return;
      }

      // 5. Telegram Bot Webhook (`pre_checkout_query`, `successful_payment` XTR Stars, `/buy`)
      if (req.method === 'POST' && reqUrl.pathname === '/webhook/telegram') {
        const secretHeader = req.headers['x-telegram-bot-api-secret-token'];
        const headerVal = Array.isArray(secretHeader) ? secretHeader[0] : secretHeader;
        if (!verifyTelegramWebhookSecret(headerVal, cfg.telegramWebhookSecret)) {
          sendJson(res, 401, { ok: false, error: 'INVALID_TELEGRAM_SECRET_HEADER' });
          return;
        }

        const update = await readJsonBody(req);

        // 5a. Approve Telegram Stars pre_checkout_query within 10s
        if (update.pre_checkout_query && typeof update.pre_checkout_query === 'object') {
          const pcq = update.pre_checkout_query as Record<string, unknown>;
          let validPack = false;
          try {
            const p = JSON.parse(String(pcq.invoice_payload || '{}')) as { packId?: string; botCredits?: number };
            const found = DEFAULT_STARS_PACKAGES.find(
              (x) => x.packId === p.packId && x.botCredits === p.botCredits && x.starsAmount === Number(pcq.total_amount)
            );
            validPack = Boolean(found && pcq.currency === 'XTR');
          } catch {
            validPack = false;
          }
          await callTelegramApi('answerPreCheckoutQuery', {
            pre_checkout_query_id: String(pcq.id || ''),
            ok: validPack,
            ...(validPack ? {} : { error_message: 'Invalid or expired Stars package.' }),
          });
          sendJson(res, 200, { ok: true, preCheckoutApproved: validPack });
          return;
        }

        // 5b. Credit user balance idempotently on successful_payment
        const message = (update.message && typeof update.message === 'object' ? update.message : null) as
          | Record<string, unknown>
          | null;
        if (message?.successful_payment && typeof message.successful_payment === 'object') {
          const sp = message.successful_payment as Record<string, unknown>;
          const from = (message.from && typeof message.from === 'object' ? message.from : {}) as Record<string, unknown>;
          const userId = Number(from.id || 0);
          const chargeId = String(sp.telegram_payment_charge_id || '');
          const parsedPayload = JSON.parse(String(sp.invoice_payload || '{}')) as { packId?: string };
          const pack = DEFAULT_STARS_PACKAGES.find((x) => x.packId === parsedPayload.packId);
          if (pack && userId > 0 && chargeId && sp.currency === 'XTR' && Number(sp.total_amount) === pack.starsAmount) {
            const applied = ledger.applySuccessfulPayment({
              chargeId,
              userId,
              rail: 'telegram_stars_xtr',
              grossAmount: pack.starsAmount,
              currency: 'XTR',
              creditsGranted: pack.botCredits,
            });
            sendJson(res, 200, { ok: true, duplicate: applied.duplicate, balance: applied.balance });
            return;
          }
          sendJson(res, 400, { ok: false, error: 'INVALID_STARS_PAYMENT_PAYLOAD' });
          return;
        }

        // 5c. Send Stars invoice on `/buy` command
        if (message && typeof message.text === 'string' && message.text.startsWith('/buy')) {
          const chat = (message.chat && typeof message.chat === 'object' ? message.chat : {}) as Record<string, unknown>;
          const chatId = Number(chat.id || 0);
          const pack = DEFAULT_STARS_PACKAGES[0];
          if (chatId > 0) {
            await callTelegramApi(
              'sendInvoice',
              buildTelegramStarsInvoicePayload({
                chatId,
                packId: pack.packId,
                title: pack.titleRu,
                description: `${pack.botCredits} мультимодальных кредитов (Видео, Фото, Музыка, Чат)`,
                starsAmount: pack.starsAmount,
                botCredits: pack.botCredits,
              })
            );
          }
          sendJson(res, 200, { ok: true, invoiceSent: true });
          return;
        }

        sendJson(res, 200, { ok: true, ignored: true });
        return;
      }

      sendJson(res, 404, { ok: false, error: 'NOT_FOUND' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'INTERNAL_ERROR';
      if (msg === 'PAYLOAD_TOO_LARGE') {
        sendJson(res, 413, { ok: false, error: msg });
        return;
      }
      if (msg.startsWith('INSUFFICIENT_CREDITS')) {
        sendJson(res, 402, { ok: false, error: msg });
        return;
      }
      if (msg.includes('INIT_DATA') || msg.includes('AUTH_DATE')) {
        sendJson(res, 401, { ok: false, error: msg });
        return;
      }
      sendJson(res, 500, { ok: false, error: msg });
    }
  });

  return { server, ledger };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const kieApiKey = process.env.KIE_API_KEY || '';
  const telegramBotToken = process.env.TELEGRAM_BOT_TOKEN || '';
  const telegramWebhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET || '';
  const kieWebhookHmacSecret = process.env.KIE_WEBHOOK_HMAC_SECRET || '';
  const publicBaseUrl = process.env.PUBLIC_BASE_URL || 'http://localhost:8787';
  const port = Number(process.env.PORT || '8787');

  if (!kieApiKey || !telegramBotToken || !telegramWebhookSecret || !kieWebhookHmacSecret) {
    console.error(
      'Missing required env vars: KIE_API_KEY, TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, KIE_WEBHOOK_HMAC_SECRET. Run `npm run dry-run` for offline simulation.'
    );
    process.exit(1);
  }

  const { server } = createMiniAppServer({
    kieApiKey,
    telegramBotToken,
    telegramWebhookSecret,
    kieWebhookHmacSecret,
    publicBaseUrl,
  });
  server.listen(port, () => {
    console.log(`[kie-telegram-miniapp-starter] Listening on http://0.0.0.0:${port}`);
  });
}
