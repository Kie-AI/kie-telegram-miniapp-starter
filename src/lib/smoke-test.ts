import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import {
  buildSignedInitDataForTest,
  signKieCallbackToken,
  verifyKieCallbackToken,
  verifyTelegramWebAppInitData,
  verifyTelegramWebhookSecret,
} from './telegram-webapp-auth.ts';
import { StarsCreditLedger } from './stars-credit-ledger.ts';
import { buildTelegramStarsInvoicePayload, extractResultUrls, KieMiniAppClient } from './kie-miniapp-client.ts';
import { createMiniAppServer } from '../cli/server.ts';

const TEST_BOT_TOKEN = '99887766:TEST_ONLY_SYNTHETIC_BOT_TOKEN';
const TEST_TG_SECRET = 'tg_secret_header_token_synthetic_32b';
const TEST_KIE_HMAC = 'kie_cb_hmac_secret_synthetic_32b';

test('Telegram WebApp initData HMAC-SHA256 verification & replay guards', () => {
  const now = 1_798_600_000;
  const valid = buildSignedInitDataForTest(
    {
      auth_date: String(now - 30),
      query_id: 'AAHdF6IQAAAAAN0XohDhrOrc',
      user: JSON.stringify({ id: 424242, first_name: 'Dmitry', language_code: 'ru' }),
    },
    TEST_BOT_TOKEN
  );

  const out = verifyTelegramWebAppInitData(valid, TEST_BOT_TOKEN, { nowSeconds: now });
  assert.equal(out.user.id, 424242);
  assert.equal(out.user.first_name, 'Dmitry');

  // Tampered user id must fail HMAC check
  const tampered = valid.replace('424242', '999999');
  assert.throws(() => verifyTelegramWebAppInitData(tampered, TEST_BOT_TOKEN, { nowSeconds: now }), /INVALID_INIT_DATA_SIGNATURE/);

  // Expired auth_date (> 3600s) must reject
  assert.throws(
    () => verifyTelegramWebAppInitData(valid, TEST_BOT_TOKEN, { nowSeconds: now + 4000, maxAgeSeconds: 3600 }),
    /EXPIRED_INIT_DATA/
  );

  // Future-skewed auth_date (> +60s) must reject
  assert.throws(
    () => verifyTelegramWebAppInitData(valid, TEST_BOT_TOKEN, { nowSeconds: now - 200 }),
    /FUTURE_AUTH_DATE_SKEW/
  );

  // Duplicate query parameter pollution must reject
  assert.throws(
    () => verifyTelegramWebAppInitData(`${valid}&auth_date=${now}`, TEST_BOT_TOKEN, { nowSeconds: now }),
    /DUPLICATE_INIT_DATA_KEY/
  );

  assert.equal(verifyTelegramWebhookSecret(TEST_TG_SECRET, TEST_TG_SECRET), true);
  assert.equal(verifyTelegramWebhookSecret('wrong', TEST_TG_SECRET), false);

  const sig = signKieCallbackToken(TEST_KIE_HMAC, '424242:req1', 424242);
  assert.equal(verifyKieCallbackToken(TEST_KIE_HMAC, '424242:req1', 424242, sig), true);
  assert.equal(verifyKieCallbackToken(TEST_KIE_HMAC, '424242:req1', 999999, sig), false);
});

test('StarsCreditLedger idempotent XTR payments, reservation & automatic failed-task refund', () => {
  const ledger = new StarsCreditLedger();
  const w1 = ledger.grantWelcomeCredits(1001, 10);
  const w2 = ledger.grantWelcomeCredits(1001, 10);
  assert.equal(w1.granted, true);
  assert.equal(w2.granted, false);
  assert.equal(ledger.getBalance(1001), 10);

  // Idempotent Telegram Stars charge deduplication
  const p1 = ledger.applySuccessfulPayment({
    chargeId: 'tg_charge_xtr_001',
    userId: 1001,
    rail: 'telegram_stars_xtr',
    grossAmount: 50,
    currency: 'XTR',
    creditsGranted: 50,
  });
  const p2 = ledger.applySuccessfulPayment({
    chargeId: 'tg_charge_xtr_001',
    userId: 1001,
    rail: 'telegram_stars_xtr',
    grossAmount: 50,
    currency: 'XTR',
    creditsGranted: 50,
  });
  assert.equal(p1.duplicate, false);
  assert.equal(p2.duplicate, true);
  assert.equal(ledger.getBalance(1001), 60);

  // Reserve 25 credits for Muse Video 2.0
  const r1 = ledger.reserveCredits({
    reservationId: '1001:jobA',
    userId: 1001,
    presetId: 'video-muse-8s',
    kieModel: 'muse/video-2-0',
    credits: 25,
  });
  assert.equal(r1.balance, 35);

  // Failed task automatically refunds all 25 credits
  const settledFail = ledger.settleTask({
    reservationId: '1001:jobA',
    kieTaskId: 'task_fail_1',
    outcome: 'fail',
    failReason: 'upstream timeout',
  });
  assert.equal(settledFail.balance, 60);
  assert.equal(settledFail.reservation.state, 'refunded');

  // Repeat fail webhook is idempotent (no double refund!)
  const settledFailAgain = ledger.settleTask({
    reservationId: '1001:jobA',
    kieTaskId: 'task_fail_1',
    outcome: 'fail',
  });
  assert.equal(settledFailAgain.alreadySettled, true);
  assert.equal(settledFailAgain.balance, 60);

  // Conflicting transition (refunded -> captured) is rejected
  assert.throws(
    () => ledger.settleTask({ reservationId: '1001:jobA', outcome: 'success' }),
    /INVALID_SETTLEMENT_TRANSITION/
  );
});

test('End-to-end HTTP server flow: Mini App session, XTR payment webhook, async task & signed callback refund', async () => {
  const tgCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const kieCalls: Array<{ url: string; body: Record<string, unknown> }> = [];

  const mockKieFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    kieCalls.push({ url, body });
    if (url.endsWith('/anthropic/v1/messages')) {
      return new Response(
        JSON.stringify({ content: [{ type: 'text', text: `Synthetic chat reply #${kieCalls.length}` }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ code: 200, data: { taskId: `kie_task_${kieCalls.length}` } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const mockTgFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    tgCalls.push({ url, body });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  const kieClient = new KieMiniAppClient({ apiKey: 'synthetic_kie_key', fetchImpl: mockKieFetch });
  const { server, ledger } = createMiniAppServer({
    kieApiKey: 'synthetic_kie_key',
    telegramBotToken: TEST_BOT_TOKEN,
    telegramWebhookSecret: TEST_TG_SECRET,
    kieWebhookHmacSecret: TEST_KIE_HMAC,
    publicBaseUrl: 'https://miniapp.example.test',
    kieClient,
    telegramApiFetch: mockTgFetch,
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;

  try {
    const initData = buildSignedInitDataForTest(
      {
        auth_date: String(Math.floor(Date.now() / 1000)),
        user: JSON.stringify({ id: 556677, first_name: 'Elena', language_code: 'ru' }),
      },
      TEST_BOT_TOKEN
    );

    // 1. Session init grants 10 welcome credits
    const ses = await fetch(`${base}/api/miniapp/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData }),
    }).then((r) => r.json());
    assert.equal(ses.ok, true);
    assert.equal(ses.balance, 10);

    // 2. Telegram Stars XTR successful_payment adds 50 credits (balance -> 60)
    const unauthTg = await fetch(`${base}/webhook/telegram`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(unauthTg.status, 401);

    const payRes = await fetch(`${base}/webhook/telegram`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Telegram-Bot-Api-Secret-Token': TEST_TG_SECRET,
      },
      body: JSON.stringify({
        message: {
          from: { id: 556677 },
          successful_payment: {
            currency: 'XTR',
            total_amount: 50,
            telegram_payment_charge_id: 'xtr_charge_live_99',
            invoice_payload: JSON.stringify({ packId: 'starter_50_xtr', botCredits: 50 }),
          },
        },
      }),
    }).then((r) => r.json());
    assert.equal(payRes.ok, true);
    assert.equal(payRes.balance, 60);

    // 3. Generate Muse Video 2.0 (25 credits -> balance 35)
    const gen1 = await fetch(`${base}/api/miniapp/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        initData,
        presetId: 'video-muse-8s',
        prompt: 'Snowy Saint Petersburg canal at dusk, 9:16 vertical video',
        clientRequestId: 'client_req_0001',
      }),
    }).then((r) => r.json());
    assert.equal(gen1.ok, true);
    assert.equal(gen1.balance, 35);
    assert.equal(gen1.kieTaskId, 'kie_task_1');

    // Forged callback without valid HMAC sig must return 401
    const forgedCb = await fetch(
      `${base}/webhook/kie-callback?reservationId=${encodeURIComponent(gen1.reservationId)}&userId=556677&sig=0000`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: { state: 'fail' } }),
      }
    );
    assert.equal(forgedCb.status, 401);

    // Signed fail callback refunds all 25 credits (balance -> 60)
    const validCbUrl = new URL(String(kieCalls[0].body.callBackUrl));
    const realCb = await fetch(`${base}${validCbUrl.pathname}${validCbUrl.search}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        data: {
          taskId: 'kie_task_1',
          state: 'fail',
          failMsg: 'upstream busy',
        },
      }),
    }).then((r) => r.json());
    assert.equal(realCb.ok, true);
    assert.equal(realCb.state, 'refunded');
    assert.equal(ledger.getBalance(556677), 60);

    // Regression F2a: Replaying clientRequestId after a refunded task MUST return 409 without calling upstream
    const callsBeforeRefundReplay = kieCalls.length;
    const replayRefunded = await fetch(`${base}/api/miniapp/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        initData,
        presetId: 'video-muse-8s',
        prompt: 'Snowy Saint Petersburg canal at dusk, 9:16 vertical video',
        clientRequestId: 'client_req_0001',
      }),
    });
    assert.equal(replayRefunded.status, 409);
    assert.equal(kieCalls.length, callsBeforeRefundReplay);

    // Regression F2b: Replaying clientRequestId on sync_chat MUST return cached answer without calling upstream again
    const chat1 = await fetch(`${base}/api/miniapp/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        initData,
        presetId: 'chat-sonnet-5-6',
        prompt: 'Draft a short welcome message',
        clientRequestId: 'client_chat_0001',
      }),
    }).then((r) => r.json());
    assert.equal(chat1.ok, true);
    assert.equal(chat1.mode, 'sync_chat');
    const callsAfterChat1 = kieCalls.length;
    const balAfterChat1 = ledger.getBalance(556677);

    const chat2 = await fetch(`${base}/api/miniapp/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        initData,
        presetId: 'chat-sonnet-5-6',
        prompt: 'Draft a short welcome message',
        clientRequestId: 'client_chat_0001',
      }),
    }).then((r) => r.json());
    assert.equal(chat2.ok, true);
    assert.equal(chat2.duplicate, true);
    assert.equal(chat2.answer, chat1.answer);
    assert.equal(kieCalls.length, callsAfterChat1);
    assert.equal(ledger.getBalance(556677), balAfterChat1);

    // Verify result extraction (including nested music track arrays) & Stars invoice helper
    const urls = extractResultUrls(JSON.stringify({ resultUrls: ['https://cdn.example.com/out.mp4'] }));
    assert.deepEqual(urls, ['https://cdn.example.com/out.mp4']);
    const nestedMusicUrls = extractResultUrls(
      JSON.stringify({
        data: {
          tracksData: [
            { audio_url: 'https://cdn.example.com/track-a.mp3' },
            { audio_url: 'https://cdn.example.com/track-b.mp3' },
          ],
        },
      })
    );
    assert.deepEqual(nestedMusicUrls, ['https://cdn.example.com/track-a.mp3', 'https://cdn.example.com/track-b.mp3']);
    const inv = buildTelegramStarsInvoicePayload({
      chatId: 556677,
      packId: 'starter_50_xtr',
      title: '50 Credits',
      description: 'Test',
      starsAmount: 50,
      botCredits: 50,
    });
    assert.equal(inv.currency, 'XTR');
    assert.equal(inv.provider_token, '');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
