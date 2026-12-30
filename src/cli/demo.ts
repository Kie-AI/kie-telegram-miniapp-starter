import { buildSignedInitDataForTest, signKieCallbackToken, verifyTelegramWebAppInitData } from '../lib/telegram-webapp-auth.ts';
import { DEFAULT_STARS_PACKAGES, StarsCreditLedger } from '../lib/stars-credit-ledger.ts';
import { buildTelegramStarsInvoicePayload, KieMiniAppClient, MINIAPP_PRESETS } from '../lib/kie-miniapp-client.ts';

const demoBotToken = '123456789:DEMO_BOT_TOKEN_FOR_OFFLINE_DRY_RUN';
const demoHmacSecret = 'demo_kie_callback_hmac_secret_32b';
const nowSeconds = Math.floor(Date.now() / 1000);

const signedInitData = buildSignedInitDataForTest(
  {
    auth_date: String(nowSeconds),
    query_id: 'AAHdF6IQAAAAAN0XohDhrOrc',
    user: JSON.stringify({
      id: 77889900,
      first_name: 'Alexey',
      username: 'alexey_miniapp',
      language_code: 'ru',
    }),
  },
  demoBotToken
);

const verified = verifyTelegramWebAppInitData(signedInitData, demoBotToken, { nowSeconds });
const ledger = new StarsCreditLedger();
ledger.grantWelcomeCredits(verified.user.id, 10);

const pack = DEFAULT_STARS_PACKAGES[1];
const invoice = buildTelegramStarsInvoicePayload({
  chatId: verified.user.id,
  packId: pack.packId,
  title: pack.titleRu,
  description: `${pack.botCredits} credits for Video, Image, Music & Chat`,
  starsAmount: pack.starsAmount,
  botCredits: pack.botCredits,
});

ledger.applySuccessfulPayment({
  chargeId: 'st_xtr_demo_charge_001',
  userId: verified.user.id,
  rail: 'telegram_stars_xtr',
  grossAmount: pack.starsAmount,
  currency: 'XTR',
  creditsGranted: pack.botCredits,
});

const client = new KieMiniAppClient({ apiKey: 'demo_dry_run_key' });
const reservationId = `${verified.user.id}:demo_req_001`;
const cbSig = signKieCallbackToken(demoHmacSecret, reservationId, verified.user.id);
const cbUrl = `https://bot.example.com/webhook/kie-callback?reservationId=${encodeURIComponent(reservationId)}&userId=${verified.user.id}&sig=${cbSig}`;

const samplePayloads = {
  videoMuse8s: client.buildAsyncTaskPayload(
    'video-muse-8s',
    {
      prompt: 'Neon cyberpunk tram gliding through snowy Moscow street at night, 9:16 vertical smartphone footage',
      aspectRatio: '9:16',
    },
    cbUrl
  ),
  imageNanoBanana3: client.buildAsyncTaskPayload(
    'image-nb3-1k',
    {
      prompt: 'Studio portrait wearing frosted silver winter puffer jacket, soft rim lighting',
      imageUrl: 'https://cdn.example.com/reference-face.png',
      aspectRatio: '9:16',
    },
    cbUrl
  ),
  musicV6: client.buildAsyncTaskPayload(
    'music-v6-song',
    {
      prompt: 'Upbeat electronic synthwave pop song with warm vocals for New Year greeting',
    },
    cbUrl
  ),
};

console.log(
  JSON.stringify(
    {
      mode: 'dry-run',
      verifiedWebAppUser: verified.user,
      starsInvoiceSample: invoice,
      userBalanceAfterTopUp: ledger.getBalance(verified.user.id),
      unitEconomicsTable: Object.values(MINIAPP_PRESETS).map((p) => ({
        presetId: p.presetId,
        kieModel: p.kieModel,
        kieApiCostUsd: p.kieApiCostUsd,
        botCreditCost: p.botCreditCost,
      })),
      kieAsyncPayloads: samplePayloads,
    },
    null,
    2
  )
);
