// OpenAI-compatible chat client (Ollama, Gemini's OpenAI endpoint, or any compatible server).
// AI is optional and always user-triggered; model output is untrusted text, never instructions.
import { GEMINI_BASE_URL, GEMINI_DEFAULT_MODEL, GEMINI_NATIVE_URL, isGeminiUrl } from '../../domain/aiModels';
import type { AiSettings } from '../../storage/integrations';

export const AI_PRESETS = {
  ollama: { baseUrl: 'http://localhost:11434/v1', model: 'qwen3:8b', needsKey: false },
  gemini: { baseUrl: GEMINI_BASE_URL, model: GEMINI_DEFAULT_MODEL, needsKey: true },
} as const;
export type AiPreset = keyof typeof AI_PRESETS | 'custom';

export function presetOf(s: Pick<AiSettings, 'baseUrl'>): AiPreset {
  for (const [name, p] of Object.entries(AI_PRESETS)) if (p.baseUrl === s.baseUrl) return name as AiPreset;
  return 'custom';
}

export type AiErrorCode =
  | 'disabled'
  | 'budget'
  | 'permission'
  | 'unreachable'
  | 'timeout'
  | 'unauthorized'
  | 'key-invalid'
  | 'key-restricted'
  | 'api-disabled'
  | 'project-denied'
  | 'region'
  | 'origin-blocked'
  | 'not-found'
  | 'rate-limited'
  | 'server'
  | 'bad-output'
  | 'canceled';

export class AiError extends Error {
  constructor(
    public code: AiErrorCode,
    public detail?: string,
  ) {
    super(code);
  }
}

export interface ChatRequest {
  system: string;
  user: string;
  json?: boolean;
  maxTokens?: number;
  temperature?: number;
  /** data: URL of an image for vision-capable models. */
  imageDataUrl?: string;
  signal?: AbortSignal;
}

export interface ChatResult {
  text: string;
  model: string;
  usage: { input: number; output: number; reported: boolean };
}

/**
 * Keys and model ids are ASCII. Persian/Arabic digits (typed with a Persian keyboard), zero-width marks and spaces
 * from copy/paste would make Google reject an otherwise valid key, so they are normalized before use and on save.
 */
export function asciiToken(v: string): string {
  return v
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\s\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '');
}

/** Settings with key/model cleaned and no trailing slash on the base URL. */
export function cleanAi<T extends Pick<AiSettings, 'baseUrl' | 'model' | 'apiKey'>>(s: T): T {
  return { ...s, baseUrl: s.baseUrl.trim().replace(/\/+$/, ''), model: asciiToken(s.model).replace(/^models\//, ''), apiKey: asciiToken(s.apiKey) };
}

/** Reads the error body of OpenAI-style, Google-style and array-wrapped ([{error}]) responses. */
export function errorText(status: number, data: unknown, statusText = ''): string {
  const body = Array.isArray(data) ? data[0] : data;
  const err = (body as Record<string, unknown> | null)?.error;
  const e = typeof err === 'object' && err ? (err as Record<string, unknown>) : {};
  const msg = typeof err === 'string' ? err : String(e.message ?? '');
  const reasons = Array.isArray(e.details)
    ? (e.details as Record<string, unknown>[]).map((d) => d?.reason).filter((r): r is string => typeof r === 'string')
    : [];
  return [`HTTP ${status}`, typeof e.status === 'string' ? e.status : '', ...reasons, msg || statusText].filter(Boolean).join(' · ').slice(0, 400);
}

const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/;

/** Maps a failed HTTP response to a specific error, so the owner sees what to fix instead of a generic refusal. */
export function httpError(status: number, detail: string, baseUrl: string): AiError {
  const d = detail.toLowerCase();
  if (/api_key_invalid|api key not valid|valid api key|api key expired|invalid api key|incorrect api key/.test(d)) return new AiError('key-invalid', detail);
  if (/reported as leaked/.test(d)) return new AiError('key-invalid', detail);
  if (/location is not supported|user location|unsupported_country|not available in your (country|region)/.test(d)) return new AiError('region', detail);
  if (/service_disabled|has not been used in project|is disabled|accessnotconfigured/.test(d)) return new AiError('api-disabled', detail);
  if (/api_key_service_blocked|api_key_http_referrer_blocked|api_key_ip_address_blocked|api_key_android_app_blocked|requests to this api|are blocked/.test(d))
    return new AiError('key-restricted', detail);
  if (/denied access|consumer_suspended|has been suspended/.test(d)) return new AiError('project-denied', detail);
  if (status === 403 && LOCAL.test(baseUrl)) return new AiError('origin-blocked', detail);
  if (status === 401 || status === 403) return new AiError('unauthorized', detail);
  if (status === 404) return new AiError('not-found', detail);
  if (status === 429) return new AiError('rate-limited', detail);
  return new AiError('server', detail);
}

const TIMEOUT_MS = 120_000; // local models can be slow on CPU

export async function chat(raw: AiSettings, req: ChatRequest, fetcher: typeof fetch = fetch): Promise<ChatResult> {
  const settings = cleanAi(raw);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(new AiError('timeout')), TIMEOUT_MS);
  const onAbort = () => ctl.abort(new AiError('canceled'));
  req.signal?.addEventListener('abort', onAbort);
  const userContent = req.imageDataUrl
    ? [
        { type: 'text', text: req.user },
        { type: 'image_url', image_url: { url: req.imageDataUrl } },
      ]
    : req.user;
  const body = {
    model: settings.model,
    messages: [
      { role: 'system', content: req.system },
      { role: 'user', content: userContent },
    ],
    temperature: req.temperature ?? 0.7,
    max_tokens: req.maxTokens ?? 1200,
    ...(req.json ? { response_format: { type: 'json_object' } } : {}),
    stream: false,
  };
  let res: Response;
  try {
    res = await fetcher(`${settings.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(settings.apiKey ? { Authorization: `Bearer ${settings.apiKey}` } : {}) },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
  } catch (e) {
    const reason = ctl.signal.reason;
    if (reason instanceof AiError) throw reason;
    throw new AiError('unreachable', e instanceof Error ? e.message : String(e));
  } finally {
    clearTimeout(timer);
    req.signal?.removeEventListener('abort', onAbort);
  }
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) throw httpError(res.status, errorText(res.status, data, res.statusText), settings.baseUrl);
  const choice = (data?.choices as Record<string, unknown>[] | undefined)?.[0];
  const text = (choice?.message as Record<string, unknown> | undefined)?.content;
  if (typeof text !== 'string') throw new AiError('bad-output', 'no message content');
  const usage = data?.usage as Record<string, unknown> | undefined;
  return {
    text,
    model: typeof data?.model === 'string' ? data.model : settings.model,
    usage: {
      input: Number(usage?.prompt_tokens ?? 0),
      output: Number(usage?.completion_tokens ?? 0),
      reported: typeof usage?.prompt_tokens === 'number',
    },
  };
}

/**
 * Lists model ids the server offers. Gemini uses Google's native list (it says which models can generate text and
 * includes the "-latest" aliases); everything else uses the OpenAI-style GET /models.
 */
export async function listModels(raw: AiSettings, fetcher: typeof fetch = fetch): Promise<string[]> {
  const settings = cleanAi(raw);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15_000);
  const gemini = isGeminiUrl(settings.baseUrl);
  const url = gemini ? `${GEMINI_NATIVE_URL}/models?pageSize=1000` : `${settings.baseUrl}/models`;
  const headers: Record<string, string> = !settings.apiKey ? {} : gemini ? { 'x-goog-api-key': settings.apiKey } : { Authorization: `Bearer ${settings.apiKey}` };
  let res: Response;
  try {
    res = await fetcher(url, { headers, signal: ctl.signal });
  } catch (e) {
    throw new AiError(ctl.signal.aborted ? 'timeout' : 'unreachable', e instanceof Error ? e.message : String(e));
  } finally {
    clearTimeout(timer);
  }
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) throw httpError(res.status, errorText(res.status, data, res.statusText), settings.baseUrl);
  if (gemini && Array.isArray(data?.models)) {
    return (data.models as { name?: unknown; supportedGenerationMethods?: unknown }[])
      .filter((m) => !Array.isArray(m.supportedGenerationMethods) || m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => (typeof m.name === 'string' ? m.name.replace(/^models\//, '') : ''))
      .filter(Boolean);
  }
  const list = (data?.data ?? data?.models ?? []) as { id?: unknown; name?: unknown }[];
  return list.map((m) => String(m.id ?? m.name ?? '').replace(/^models\//, '')).filter(Boolean);
}

/** One tiny request with the chosen model, so the test proves generation works, not only the model list. */
export async function probeModel(raw: AiSettings, fetcher: typeof fetch = fetch): Promise<void> {
  try {
    await chat(raw, { system: 'Reply with OK.', user: 'ping', maxTokens: 16, temperature: 0 }, fetcher);
  } catch (e) {
    // An empty answer (thinking models can spend 16 tokens thinking) still proves the key and model work.
    if (e instanceof AiError && e.code === 'bad-output') return;
    throw e;
  }
}

/** Extracts the first JSON object from model text (models sometimes wrap JSON in prose or code fences). */
export function parseJsonObject(text: string): Record<string, unknown> {
  const cleaned = text.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced?.[1] ?? cleaned;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) throw new AiError('bad-output', 'no JSON object');
  try {
    const v = JSON.parse(candidate.slice(start, end + 1));
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error('not an object');
    return v as Record<string, unknown>;
  } catch (e) {
    throw new AiError('bad-output', e instanceof Error ? e.message : 'invalid JSON');
  }
}
