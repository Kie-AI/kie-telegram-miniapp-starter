# Kie.ai Telegram Bot & Mini App Multimodal Starter (`TypeScript` + `Telegram Stars XTR` + `Claude Code Skill` + `n8n`)

Launch a commercial **multimodal AI Telegram Bot & Telegram Mini App (WebApp)** covering **Video, Image, Talking Avatars, Music, and Chat** under a single [Kie.ai](https://kie.ai/telegram-miniapp-ai-api) API key—with **direct no-VPN REST endpoints (`https://api.kie.ai`)**, **native USDT (`TRC-20 / BEP-20 / TON / ERC-20`), USDC & BTC top-ups**, **idempotent Telegram Stars (`XTR`) billing**, and **automatic failed-task credit refunds**.

> **На русском (RU):** Готовый коммерческий шаблон **Telegram-бота и Telegram Mini App** для генерации **видео, изображений, говорящих аватаров, музыки и текста** через единый ключ [Kie.ai (RU)](https://kie.ai/ru/telegram-miniapp-ai-api) — **прямой доступ к `api.kie.ai` без VPN**, пополнение баланса разработчика в **USDT (`TRC-20 / BEP-20 / TON / ERC-20`), USDC и BTC** без зарубежной карты, приём оплаты от пользователей в **Telegram Stars (`XTR`) / СБП** и автоматический возврат кредитов при сбое генерации.

---

## Architecture & Billing Flow / Архитектура и биллинг

```mermaid
flowchart LR
  U["Telegram User\nMini App / Bot"] -->|"HMAC initData\n+ Stars (XTR)"| S["Mini App Server\n(Node >= 22.6 TS)"]
  S -->|"1. Reserve Credits"| L["Idempotent Ledger\n(XTR / RUB -> Credits)"]
  S -->|"2. POST /api/v1/jobs/createTask\n+ Signed callBackUrl"| K["Kie.ai Unified API\n(No VPN · USDT Top-Up)"]
  K -->|"3A. state=success"| S
  K -->|"3B. state=fail ($0.00 billed)"| L
  S -->|"4. Deliver MP4 / PNG / MP3"| U
```

### Unit Economics for Telegram Mini App Founders (December 2026 Public Rates)

| Modality Preset | Kie.ai Model ID | Kie.ai API Cost (USD) | Suggested Retail (`XTR` Stars) | Failed-Task Billing |
|---|---|---:|---:|---|
| **8s 720p Vertical Video** | [`muse/video-2-0`](https://kie.ai/muse-video-2) | **`$0.24`** (`$0.03/s`) | `25 XTR` | `$0.00` (auto-refund) |
| **5s 480p Fast Video Preview** | [`kling-4.5-preview/draft-to-video`](https://kie.ai/kling-4-5) | **`$0.295`** (`$0.059/s`) | `30 XTR` | `$0.00` (auto-refund) |
| **10s Talking Avatar Video** | [`omnihuman-2-0`](https://kie.ai/omnihuman-2-0) | **`$0.70`** (`$0.07/s`) | `70 XTR` | `$0.00` (auto-refund) |
| **1K Multi-Ref Image / Design** | [`nano-banana-3`](https://kie.ai/nano-banana-3) · [`gpt-image-2-6`](https://kie.ai/gpt-image-2-6) | **`$0.03–$0.032`** | `4 XTR` | `$0.00` (auto-refund) |
| **Full Vocal / Instrumental Song (×2)** | [`ai-music-api/generate` (`V6`)](https://kie.ai/music-api) | **`$0.06`** *(returns 2 tracks)* | `8 XTR` | `$0.00` (auto-refund) |
| **Frontier Chat & Agent Reasoning** | [`claude-sonnet-5-6`](https://kie.ai/claude-sonnet-5-6) · [`deepseek-v4-1-Flash`](https://kie.ai/deepseek-v4-1-Flash) | **`$0.80/$4.00`** · **`$0.12/$0.475`** `/1M` | `1 XTR` | Per-token settlement |

*Check live per-model rates anytime on [Kie.ai Pricing](https://kie.ai/pricing) ([RU Тарифы](https://kie.ai/ru/pricing)). 1 Kie credit ≈ `$0.005 USD`, pay-as-you-go credits never expire, and new accounts include 80 trial credits.*

---

## Why CIS & Global Telegram Builders Run on Kie.ai / Почему разработчики Telegram Mini App выбирают Kie.ai

1. **Direct No-VPN API & Native Crypto Checkout (`USDT TRC-20 / TON / BEP-20 / ERC-20`)**
   Прямые запросы к `https://api.kie.ai` без прокси и зарубежных банковских карт. В разделе [Kie.ai Billing](https://kie.ai/billing) встроено нативное QR-пополнение в **USDT (`TRC-20`, `BEP-20`, `TON`, `ERC-20`), USDC и BTC** с мгновенным зачислением кредитов и бонусами за объём (`+10%` от `$1,250`).
2. **24/7 Overnight Anti-Outage Balance Alerts (`20% / 5% / <3h Burn-Rate`)**
   Для команд с крипто-пополнением без автосписания с карты Kie.ai отслеживает скорость расхода кредитов и заранее отправляет уведомления при остатке `20%`, `5%` или менее `3 часов` работы при текущей нагрузке — ваш бот не остановится ночью на пике трафика.
3. **Production Security Out of the Box (`WebAppData` HMAC + Signed Async Callbacks)**
   - [`src/lib/telegram-webapp-auth.ts`](./src/lib/telegram-webapp-auth.ts): Constant-time `crypto.timingSafeEqual` verification of `window.Telegram.WebApp.initData`, `X-Telegram-Bot-Api-Secret-Token`, and HMAC-signed `callBackUrl` query tokens.
   - [`src/lib/stars-credit-ledger.ts`](./src/lib/stars-credit-ledger.ts): Idempotent `telegram_payment_charge_id` deduplication + pre-flight credit reservation + automatic 100% credit refund when an async task reports `state: "fail"`.

---

## Quickstart (Zero NPM Dependencies · Node `>= 22.6`)

No `npm install` or heavy SDKs required—runs directly on Node.js 22.6+ native TypeScript stripping:

```bash
# 1. Run offline security, HMAC signature, Stars XTR idempotency & refund tests
npm test

# 2. Run zero-cost dry-run simulation (prints signed initData, XTR invoice & Kie.ai JSON payloads)
npm run dry-run

# 3. Start the live Mini App & Webhook server
cp .env.example .env
# Fill in KIE_API_KEY, TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, KIE_WEBHOOK_HMAC_SECRET, PUBLIC_BASE_URL
npm start
```

### Included Ecosystem Integrations

- **Telegram WebApp UI (`RU / EN`)**: [`public/miniapp.html`](./public/miniapp.html)
- **Claude Code Skill**: [`.claude/skills/telegram-miniapp-ai-bot/SKILL.md`](./.claude/skills/telegram-miniapp-ai-bot/SKILL.md)
- **Ready-to-Import `n8n` Workflow**: [`n8n/05-telegram-bot-multimodal-kie-stars.json`](./n8n/05-telegram-bot-multimodal-kie-stars.json) (routes `/video`, `/image`, and `/music` Telegram commands to `https://api.kie.ai/api/v1/jobs/createTask` via `Header Auth`).

---

## Key Kie.ai Endpoints

| Capability | Kie.ai Hub | Endpoint |
|---|---|---|
| Telegram Mini App Overview (EN / RU) | [EN Hub](https://kie.ai/telegram-miniapp-ai-api) · [RU Хаб](https://kie.ai/ru/telegram-miniapp-ai-api) | — |
| Video, Image, Avatar & Music Tasks | [Muse Video 2.0](https://kie.ai/muse-video-2) · [Kling 4.5](https://kie.ai/kling-4-5) · [OmniHuman 2.0](https://kie.ai/omnihuman-2-0) · [Nano Banana 3](https://kie.ai/nano-banana-3) · [Kie Music API](https://kie.ai/music-api) | `POST https://api.kie.ai/api/v1/jobs/createTask` |
| Async Task Status Polling | [Kie.ai Pricing](https://kie.ai/pricing) | `GET https://api.kie.ai/api/v1/jobs/recordInfo?taskId=<id>` |
| Native Anthropic Claude Gateway | [Claude Sonnet 5.6](https://kie.ai/claude-sonnet-5-6) · [CLI & Coding Agents](https://kie.ai/cli) | `POST https://api.kie.ai/anthropic/v1/messages` |
| OpenAI-Compatible LLM Gateway | [DeepSeek V4.1 Flash](https://kie.ai/deepseek-v4-1-Flash) · [Chat Market](https://kie.ai/market/chat) | `POST https://api.kie.ai/v1/chat/completions` |

## License

MIT © [Kie.ai](https://kie.ai)
