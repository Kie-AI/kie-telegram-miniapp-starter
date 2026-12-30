---
name: telegram-miniapp-ai-bot
description: Build and deploy commercial Telegram Bots & Telegram Mini Apps (Video, Image, Talking Avatar, Music, and Chat) with HMAC WebApp initData auth, Telegram Stars (XTR) credit ledger, automatic failed-task refunds, and unified Kie.ai async webhooks.
---

# Telegram Bot & Mini App Multimodal AI Builder (`Kie.ai`)

Use this skill whenever the user wants to build, extend, or monetize a **Telegram Bot** or **Telegram Mini App (WebApp)** that generates AI videos, images, talking avatars, songs, or LLM replies using a single `KIE_API_KEY`.

## Required Architecture Invariants

1. **Authenticate Every Mini App Request via HMAC-SHA256 (`WebAppData`)**:
   - Never trust `user.id` sent in plain JSON from client JavaScript.
   - Verify `window.Telegram.WebApp.initData` using `HMAC_SHA256(HMAC_SHA256("WebAppData", TELEGRAM_BOT_TOKEN), sortedDataCheckString)` with `crypto.timingSafeEqual` and a bounded `auth_date` window (`<= 3600s`).
2. **Idempotent Telegram Stars (`XTR`) + Pre-Reservation Credit Ledger**:
   - For Telegram Stars digital goods (`sendInvoice`), pass `currency: "XTR"` and `provider_token: ""`.
   - Answer `pre_checkout_query` within 10 seconds and deduplicate `successful_payment` by `telegram_payment_charge_id`.
   - Reserve user credits *before* calling `POST https://api.kie.ai/api/v1/jobs/createTask`. If the task settles with `state === "fail"`, refund 100% of reserved user credits automatically (matching Kie.ai's `$0.00` failed-task billing).
3. **Sign Async `callBackUrl` Webhooks**:
   - Attach an HMAC-SHA256 `sig` binding `userId` and `reservationId` to every `callBackUrl` passed to `POST https://api.kie.ai/api/v1/jobs/createTask` so external callers cannot forge task completions.
4. **Unified Kie.ai Endpoints (`https://api.kie.ai`)**:
   - Video / Image / Avatar / Music async tasks: `POST https://api.kie.ai/api/v1/jobs/createTask` (`muse/video-2-0`, `kling-4.5-preview/draft-to-video`, `kling-4.5-preview/image-to-video`, `happywan/video`, `omnihuman-2-0`, `nano-banana-3`, `gpt-image-2-6`, `ai-music-api/generate`).
   - Status fallback polling: `GET https://api.kie.ai/api/v1/jobs/recordInfo?taskId=<taskId>`.
   - Anthropic Claude (`claude-sonnet-5-6`, `claude-haiku-5-5`): `POST https://api.kie.ai/anthropic/v1/messages`.
   - OpenAI-compatible LLMs (`deepseek-v4-1-Flash`, `gpt-6-3-astra`): `POST https://api.kie.ai/v1/chat/completions`.

## Quick Verification Commands

```bash
# Offline contract, HMAC signature, Stars idempotency & auto-refund test suite
npm test

# Zero-cost dry run showing signed initData, XTR invoice JSON, and Kie.ai createTask payloads
npm run dry-run
```
