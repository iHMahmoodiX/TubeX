// Gemini model lifecycle for the Gemini preset (OpenAI-compatible endpoint). Pure rules, no browser APIs.
// Source: Google's Gemini API deprecations notice as reported 2026-11 (secondary source checked 2026-11-18,
// the official page was not reachable from the build environment): on 2026-12-01 calls to gemini-2.5-flash route
// to gemini-3.5-flash-lite and gemini-2.5-pro to gemini-3.8-flash; gemini-2.5-flash-lite stays available.
// Status: Inferred. The owner's own /models list (connection test) is the authority for what his key can use.

export const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';
/** Google's native API (same host): its model list says which models generate text and includes "-latest" aliases. */
export const GEMINI_NATIVE_URL = 'https://generativelanguage.googleapis.com/v1beta';

/**
 * Aliases Google hot-swaps to the newest release of a model line (2 weeks' email notice before a change).
 * gemini-flash-latest is documented on ai.google.dev/gemini-api/docs/models (checked 2026-12-03); the others are
 * offered only when the owner's own model list contains them.
 */
export const GEMINI_LATEST_DOCUMENTED = 'gemini-flash-latest';

/** Default for new Gemini setups: low cost, JSON and image input (Inferred). */
export const GEMINI_DEFAULT_MODEL = 'gemini-3.5-flash-lite';

/** Preference order when choosing a replacement from the owner's /models list. */
export const GEMINI_PREFERRED = ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-3.1-flash-lite', 'gemini-2.5-flash-lite'] as const;

export interface ModelRetirement {
  /** YYYY-MM-DD when Google reroutes or shuts the model down. */
  date: string;
  /** What calls route to (or the suggested replacement). */
  to: string;
  kind: 'reroute' | 'shutdown';
}

export const GEMINI_RETIREMENTS: Record<string, ModelRetirement> = {
  'gemini-2.5-flash': { date: '2026-12-01', to: 'gemini-3.5-flash-lite', kind: 'reroute' },
  'gemini-2.5-pro': { date: '2026-12-01', to: 'gemini-3.8-flash', kind: 'reroute' },
  'gemini-1.5-flash': { date: '2025-09-24', to: 'gemini-3.5-flash-lite', kind: 'shutdown' },
  'gemini-1.5-pro': { date: '2025-09-24', to: 'gemini-3.8-flash', kind: 'shutdown' },
};

export const isGeminiUrl = (baseUrl: string) => baseUrl.replace(/\/+$/, '') === GEMINI_BASE_URL;

/** Strips "models/" and version suffixes like "-001" or "-preview-05-20" to find the family id. */
export function geminiFamily(model: string): string {
  return model
    .trim()
    .replace(/^models\//, '')
    .replace(/-(?:\d{3}|latest|preview(?:-[\w-]+)?|exp(?:-[\w-]+)?)$/, '');
}

export interface ModelNotice {
  model: string;
  retirement: ModelRetirement;
  /** true once the date has passed. */
  past: boolean;
  /** Days until the date (negative when past). */
  days: number;
}

/** A notice when the saved Gemini model is scheduled to be rerouted or shut down; null otherwise. */
export function geminiModelNotice(baseUrl: string, model: string, now = new Date()): ModelNotice | null {
  if (!isGeminiUrl(baseUrl)) return null;
  const r = GEMINI_RETIREMENTS[geminiFamily(model)];
  if (!r) return null;
  const days = Math.ceil((Date.parse(`${r.date}T00:00:00Z`) - now.getTime()) / 86_400_000);
  return { model, retirement: r, past: days <= 0, days };
}

/**
 * Picks the model to suggest from the ids the owner's key can use: the retirement target when available, then the
 * preference list, skipping preview/experimental ids. Without a list, falls back to the retirement target/default.
 */
export function suggestGeminiModel(current: string, available: readonly string[] = []): string {
  const target = GEMINI_RETIREMENTS[geminiFamily(current)]?.to;
  const ids = available.map((m) => m.replace(/^models\//, ''));
  const stable = ids.filter((m) => !/preview|exp|tts|image|embedding|live|audio/i.test(m));
  if (!ids.length) return target ?? GEMINI_DEFAULT_MODEL;
  for (const want of [target, ...GEMINI_PREFERRED]) if (want && stable.includes(want)) return want;
  const flash = stable.find((m) => /^gemini-\d+(?:\.\d+)?-flash(?:-lite)?$/.test(m) && !GEMINI_RETIREMENTS[m]);
  return flash ?? target ?? GEMINI_DEFAULT_MODEL;
}

const isAlias = (m: string) => /-latest$/.test(m);
const isPreview = (m: string) => /preview|exp/i.test(m);
/** Special-purpose models that cannot write titles/descriptions (speech, images, embeddings, live audio...). */
const isSpecial = (m: string) => /tts|image|embedding|live|audio|transcribe|robotics|deep-research|antigravity|aqa|imagen|veo|lyria|computer-use|nano-banana/i.test(m);

/** Version number in an id like gemini-3.5-flash-lite (3.5), gemma-3-27b (3); 0 when there is none. */
export function modelVersion(m: string): number {
  const v = m.match(/^[a-z]+-(\d+(?:\.\d+)?)/i);
  return v ? Number(v[1]) : 0;
}

const TIER: Record<string, number> = { pro: 0, flash: 1, 'flash-lite': 2 };
function tier(m: string): number {
  const t = m.match(/-(pro|flash-lite|flash)(?:-|$)/)?.[1];
  return t ? (TIER[t] ?? 3) : 3;
}

export interface ModelGroups {
  /** "-latest" aliases: always the newest release of a line. */
  aliases: string[];
  /** Stable text models, newest version first. */
  stable: string[];
  /** Preview/experimental text models, newest first. */
  preview: string[];
  /** Everything else (speech, images, embeddings...), kept so nothing is hidden. */
  other: string[];
}

/** Groups and orders a model list, newest first. Works for any provider; Gemini gets the documented alias added. */
export function groupModels(ids: readonly string[], gemini = false): ModelGroups {
  const uniq = [...new Set(ids.map((m) => m.replace(/^models\//, '')).filter(Boolean))];
  const byNewest = (a: string, b: string) => modelVersion(b) - modelVersion(a) || tier(a) - tier(b) || a.localeCompare(b);
  const aliases = uniq.filter(isAlias);
  if (gemini && uniq.length && !aliases.includes(GEMINI_LATEST_DOCUMENTED)) aliases.unshift(GEMINI_LATEST_DOCUMENTED);
  const rest = uniq.filter((m) => !isAlias(m));
  return {
    aliases: aliases.sort((a, b) => tier(a) - tier(b) || a.localeCompare(b)),
    stable: rest.filter((m) => !isPreview(m) && !isSpecial(m)).sort(byNewest),
    preview: rest.filter((m) => isPreview(m) && !isSpecial(m)).sort(byNewest),
    other: rest.filter(isSpecial).sort(byNewest),
  };
}

/** The newest stable text model in a list (Flash before Pro within a version: cheaper, faster, generous free tier). */
export function newestModel(ids: readonly string[]): string | null {
  const g = groupModels(ids);
  const flash = g.stable.find((m) => /-flash(?:-lite)?(?:-\d{3})?$/.test(m) && !GEMINI_RETIREMENTS[geminiFamily(m)]);
  return flash ?? g.stable[0] ?? g.preview[0] ?? null;
}
