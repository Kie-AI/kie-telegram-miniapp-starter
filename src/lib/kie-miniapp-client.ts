export type ModalityCategory = 'video' | 'avatar' | 'image' | 'music' | 'chat';

export interface MiniAppPreset {
  presetId: string;
  category: ModalityCategory;
  titleEn: string;
  titleRu: string;
  kieModel: string;
  endpoint: '/api/v1/jobs/createTask' | '/anthropic/v1/messages' | '/v1/chat/completions';
  kieApiCostUsd: number;
  botCreditCost: number;
  buildInput: (params: { prompt: string; imageUrl?: string; audioUrl?: string; aspectRatio?: string }) => Record<string, unknown>;
}

/**
 * Curated multimodal preset catalog for commercial Telegram Bots & Mini Apps.
 * Costs reflect live December 2026 Kie.ai public rates (https://kie.ai/pricing, 1 Kie credit ≈ $0.005 USD).
 */
export const MINIAPP_PRESETS: Record<string, MiniAppPreset> = {
  'video-muse-8s': {
    presetId: 'video-muse-8s',
    category: 'video',
    titleEn: 'Muse Video 2.0 (8s 720p Video)',
    titleRu: 'Muse Video 2.0 (Видео 8 сек · 720p)',
    kieModel: 'muse/video-2-0',
    endpoint: '/api/v1/jobs/createTask',
    kieApiCostUsd: 0.24, // $0.03/s × 8s
    botCreditCost: 25,
    buildInput: ({ prompt, imageUrl, aspectRatio }) => ({
      prompt,
      aspect_ratio: aspectRatio || '9:16',
      duration: 8,
      resolution: '720p',
      ...(imageUrl ? { reference_images: [imageUrl] } : {}),
    }),
  },
  'video-kling45-draft': {
    presetId: 'video-kling45-draft',
    category: 'video',
    titleEn: 'Kling 4.5 Draft-to-Video (5s 480p Fast Preview)',
    titleRu: 'Kling 4.5 Draft (Быстрое превью 5 сек · 480p)',
    kieModel: 'kling-4.5-preview/draft-to-video',
    endpoint: '/api/v1/jobs/createTask',
    kieApiCostUsd: 0.295, // $0.059/s × 5s
    botCreditCost: 30,
    buildInput: ({ prompt, imageUrl, aspectRatio }) => ({
      prompt,
      aspect_ratio: aspectRatio || '9:16',
      duration: '5',
      ...(imageUrl ? { image_url: imageUrl } : {}),
    }),
  },
  'avatar-omnihuman-10s': {
    presetId: 'avatar-omnihuman-10s',
    category: 'avatar',
    titleEn: 'OmniHuman 2.0 Talking Portrait (10s 720p)',
    titleRu: 'OmniHuman 2.0 Говорящий аватар (10 сек · 720p)',
    kieModel: 'omnihuman-2-0',
    endpoint: '/api/v1/jobs/createTask',
    kieApiCostUsd: 0.70, // $0.07/s × 10s
    botCreditCost: 70,
    buildInput: ({ imageUrl, audioUrl }) => {
      if (!imageUrl || !audioUrl) {
        throw new Error('AVATAR_REQUIRES_IMAGE_AND_AUDIO_URL');
      }
      return {
        image_urls: [imageUrl],
        audio_url: audioUrl,
      };
    },
  },
  'image-nb3-1k': {
    presetId: 'image-nb3-1k',
    category: 'image',
    titleEn: 'Nano Banana 3 (1K Multi-Reference Image)',
    titleRu: 'Nano Banana 3 (Фото и дизайн 1K)',
    kieModel: 'nano-banana-3',
    endpoint: '/api/v1/jobs/createTask',
    kieApiCostUsd: 0.032,
    botCreditCost: 4,
    buildInput: ({ prompt, imageUrl, aspectRatio }) => ({
      prompt,
      aspect_ratio: aspectRatio || '9:16',
      output_format: 'png',
      ...(imageUrl ? { image_input: [imageUrl] } : {}),
    }),
  },
  'image-gpt26-1k': {
    presetId: 'image-gpt26-1k',
    category: 'image',
    titleEn: 'GPT Image 2.6 (1K Poster & Typography)',
    titleRu: 'GPT Image 2.6 (Постеры и типографика 1K)',
    kieModel: 'gpt-image-2-6',
    endpoint: '/api/v1/jobs/createTask',
    kieApiCostUsd: 0.03,
    botCreditCost: 4,
    buildInput: ({ prompt, aspectRatio }) => ({
      prompt,
      aspect_ratio: aspectRatio || '1:1',
    }),
  },
  'music-v6-song': {
    presetId: 'music-v6-song',
    category: 'music',
    titleEn: 'Kie Music API V6 (2 Full Vocal or Instrumental Tracks)',
    titleRu: 'Kie Music API V6 (2 полных трека с вокалом или бит)',
    kieModel: 'ai-music-api/generate',
    endpoint: '/api/v1/jobs/createTask',
    kieApiCostUsd: 0.06,
    botCreditCost: 8,
    buildInput: ({ prompt }) => ({
      model: 'V6',
      custom_mode: false,
      instrumental: false,
      prompt,
    }),
  },
  'chat-sonnet-5-6': {
    presetId: 'chat-sonnet-5-6',
    category: 'chat',
    titleEn: 'Claude Sonnet 5.6 Assistant (40% Official Rate)',
    titleRu: 'Claude Sonnet 5.6 Ассистент (-60% от прайса)',
    kieModel: 'claude-sonnet-5-6',
    endpoint: '/anthropic/v1/messages',
    kieApiCostUsd: 0.005,
    botCreditCost: 1,
    buildInput: ({ prompt }) => ({
      model: 'claude-sonnet-5-6',
      max_tokens: 1024,
      messages: [{ role: 'user', content: prompt }],
    }),
  },
};

export interface CreateTaskPayload {
  model: string;
  callBackUrl?: string;
  input: Record<string, unknown>;
}

export interface KieCreateTaskResponse {
  code: number;
  msg?: string;
  data?: {
    taskId: string;
  };
}

export interface KieRecordInfoResponse {
  code: number;
  msg?: string;
  data?: {
    taskId: string;
    model?: string;
    state: 'waiting' | 'queuing' | 'generating' | 'success' | 'fail';
    resultJson?: string;
    failCode?: string;
    failMsg?: string;
  };
}

export interface KieMiniAppClientOptions {
  apiKey: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class KieMiniAppClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: KieMiniAppClientOptions) {
    if (!options.apiKey) throw new Error('MISSING_KIE_API_KEY');
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl || 'https://api.kie.ai').replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? 25000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  buildAsyncTaskPayload(
    presetId: string,
    params: { prompt: string; imageUrl?: string; audioUrl?: string; aspectRatio?: string },
    callBackUrl?: string
  ): CreateTaskPayload {
    const preset = MINIAPP_PRESETS[presetId];
    if (!preset) throw new Error(`UNKNOWN_PRESET:${presetId}`);
    if (preset.endpoint !== '/api/v1/jobs/createTask') {
      throw new Error(`PRESET_NOT_ASYNC_JOB:${presetId}`);
    }
    return {
      model: preset.kieModel,
      ...(callBackUrl ? { callBackUrl } : {}),
      input: preset.buildInput(params),
    };
  }

  async createAsyncTask(payload: CreateTaskPayload): Promise<{ taskId: string }> {
    const res = await this.fetchImpl(`${this.baseUrl}/api/v1/jobs/createTask`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    const json = (await res.json()) as KieCreateTaskResponse;
    if (!res.ok || json.code !== 200 || !json.data?.taskId) {
      throw new Error(`KIE_CREATE_TASK_FAILED:http=${res.status},code=${json.code},msg=${json.msg || 'unknown'}`);
    }
    return { taskId: json.data.taskId };
  }

  async getTaskRecord(taskId: string): Promise<NonNullable<KieRecordInfoResponse['data']>> {
    const url = `${this.baseUrl}/api/v1/jobs/recordInfo?taskId=${encodeURIComponent(taskId)}`;
    const res = await this.fetchImpl(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
      },
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    const json = (await res.json()) as KieRecordInfoResponse;
    if (!res.ok || json.code !== 200 || !json.data) {
      throw new Error(`KIE_RECORD_INFO_FAILED:http=${res.status},code=${json.code},msg=${json.msg || 'unknown'}`);
    }
    return json.data;
  }

  async runClaudeChat(prompt: string, maxTokens = 1024): Promise<string> {
    const res = await this.fetchImpl(`${this.baseUrl}/anthropic/v1/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'anthropic-version': '2023-06-01',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-5-6',
        max_tokens: maxTokens,
        messages: [{ role: 'user', content: prompt }],
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`KIE_CHAT_FAILED:http=${res.status}`);
    }
    const json = (await res.json()) as { content?: Array<{ type?: string; text?: string }> };
    const text = (json.content || [])
      .filter((c) => c.type === 'text' && typeof c.text === 'string')
      .map((c) => c.text)
      .join('\n')
      .trim();
    return text;
  }
}

/**
 * Extracts media output URLs cleanly from Kie.ai `resultJson` string across Video, Image, and Music models.
 */
export function extractResultUrls(resultJsonRaw: string | undefined): string[] {
  if (!resultJsonRaw) return [];
  try {
    const parsed = JSON.parse(resultJsonRaw) as Record<string, unknown>;
    if (Array.isArray(parsed.resultUrls)) {
      const direct = parsed.resultUrls.filter((u): u is string => typeof u === 'string' && u.startsWith('http'));
      if (direct.length > 0) return direct;
    }
    const urls: string[] = [];
    const seen = new Set<string>();
    const pushUrl = (val: unknown): void => {
      if (typeof val === 'string' && val.startsWith('http') && !seen.has(val)) {
        seen.add(val);
        urls.push(val);
      }
    };
    const inspectContainer = (obj: Record<string, unknown>): void => {
      for (const val of Object.values(obj)) {
        if (Array.isArray(val)) {
          for (const item of val) {
            if (item && typeof item === 'object') {
              const rec = item as Record<string, unknown>;
              pushUrl(
                rec.audio_url ??
                  rec.audioUrl ??
                  rec.video_url ??
                  rec.videoUrl ??
                  rec.image_url ??
                  rec.imageUrl ??
                  rec.stream_audio_url ??
                  rec.streamAudioUrl
              );
            } else {
              pushUrl(item);
            }
          }
        } else if (val && typeof val === 'object') {
          for (const nested of Object.values(val as Record<string, unknown>)) {
            if (Array.isArray(nested)) {
              for (const item of nested) {
                if (item && typeof item === 'object') {
                  const rec = item as Record<string, unknown>;
                  pushUrl(
                    rec.audio_url ??
                      rec.audioUrl ??
                      rec.video_url ??
                      rec.videoUrl ??
                      rec.image_url ??
                      rec.imageUrl ??
                      rec.stream_audio_url ??
                      rec.streamAudioUrl
                  );
                }
              }
            }
          }
        }
      }
    };
    inspectContainer(parsed);
    return urls;
  } catch {
    return [];
  }
}

/**
 * Builds a Telegram Bot API `sendInvoice` payload for Telegram Stars (`currency: "XTR"`, empty `provider_token`).
 */
export function buildTelegramStarsInvoicePayload(params: {
  chatId: number;
  packId: string;
  title: string;
  description: string;
  starsAmount: number;
  botCredits: number;
}): Record<string, unknown> {
  return {
    chat_id: params.chatId,
    title: params.title,
    description: params.description,
    payload: JSON.stringify({
      packId: params.packId,
      botCredits: params.botCredits,
      v: 1,
    }),
    provider_token: '', // Required empty string for Telegram Stars (XTR) digital goods
    currency: 'XTR',
    prices: [{ label: params.title, amount: params.starsAmount }],
  };
}
