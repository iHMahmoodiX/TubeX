import { describe, expect, it, vi } from 'vitest';
import { asciiToken, chat, cleanAi, errorText, listModels, probeModel } from '../../src/integrations/ai/provider';
import { GEMINI_BASE_URL, groupModels, newestModel } from '../../src/domain/aiModels';
import { DEFAULT_INTEGRATIONS } from '../../src/storage/integrations';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const gemini = { ...DEFAULT_INTEGRATIONS.ai, enabled: true, baseUrl: GEMINI_BASE_URL, model: 'gemini-3.5-flash-lite', apiKey: 'AIzaTEST' };
const googleErr = (code: number, status: string, message: string, reason?: string) =>
  json({ error: { code, status, message, ...(reason ? { details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason }] } : {}) } }, code);
const fail = (res: Response) => chat(gemini, { system: '', user: '' }, (async () => res) as typeof fetch);

describe('AI key and model cleanup', () => {
  it('turns Persian/Arabic digits and pasted invisible marks into a plain ASCII token', () => {
    expect(asciiToken(' AIza۱۲۳٤‌‏Xyz\n')).toBe('AIza1234Xyz');
    expect(cleanAi({ baseUrl: `${GEMINI_BASE_URL}/`, model: 'models/gemini-۳.۵-flash-lite', apiKey: 'k ' })).toEqual({
      baseUrl: GEMINI_BASE_URL,
      model: 'gemini-3.5-flash-lite',
      apiKey: 'k',
    });
  });

  it('sends the cleaned key and model', async () => {
    const fetcher = vi.fn(async () => json({ choices: [{ message: { content: 'OK' } }] }));
    await chat({ ...gemini, model: 'gemini-۳.۵-flash-lite', apiKey: ' AIza۱ ' }, { system: '', user: '' }, fetcher as unknown as typeof fetch);
    const [, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer AIza1');
    expect(JSON.parse(init.body as string).model).toBe('gemini-3.5-flash-lite');
  });
});

describe('AI error details', () => {
  it('keeps HTTP status, Google status, reason and message, also from array-wrapped bodies', () => {
    expect(errorText(403, [{ error: { status: 'PERMISSION_DENIED', message: 'Nope', details: [{ reason: 'API_KEY_SERVICE_BLOCKED' }] } }])).toBe(
      'HTTP 403 · PERMISSION_DENIED · API_KEY_SERVICE_BLOCKED · Nope',
    );
    expect(errorText(500, null, 'Internal')).toBe('HTTP 500 · Internal');
  });

  it('maps Google’s refusals to specific causes', async () => {
    await expect(fail(googleErr(400, 'INVALID_ARGUMENT', 'API key not valid. Please pass a valid API key.', 'API_KEY_INVALID'))).rejects.toMatchObject({ code: 'key-invalid' });
    await expect(fail(googleErr(403, 'PERMISSION_DENIED', 'Requests to this API generativelanguage.googleapis.com are blocked.', 'API_KEY_SERVICE_BLOCKED'))).rejects.toMatchObject({
      code: 'key-restricted',
    });
    await expect(fail(googleErr(403, 'PERMISSION_DENIED', 'Generative Language API has not been used in project 1 before or it is disabled.', 'SERVICE_DISABLED'))).rejects.toMatchObject({
      code: 'api-disabled',
    });
    await expect(fail(googleErr(403, 'PERMISSION_DENIED', 'Your project has been denied access. Please contact support.'))).rejects.toMatchObject({ code: 'project-denied' });
    await expect(fail(googleErr(400, 'FAILED_PRECONDITION', 'User location is not supported for the API use.'))).rejects.toMatchObject({ code: 'region' });
    const e = await fail(googleErr(403, 'PERMISSION_DENIED', 'Something else')).catch((x) => x);
    expect(e).toMatchObject({ code: 'unauthorized', detail: 'HTTP 403 · PERMISSION_DENIED · Something else' });
  });

  it('only blames OLLAMA_ORIGINS for a local server', async () => {
    const local = { ...gemini, baseUrl: 'http://localhost:11434/v1' };
    await expect(chat(local, { system: '', user: '' }, (async () => json({ error: 'forbidden' }, 403)) as typeof fetch)).rejects.toMatchObject({ code: 'origin-blocked' });
  });

  it('model list errors carry the service message too', async () => {
    const e = await listModels(gemini, (async () => googleErr(401, 'UNAUTHENTICATED', 'Bad creds')) as typeof fetch).catch((x) => x);
    expect(e).toMatchObject({ code: 'unauthorized', detail: 'HTTP 401 · UNAUTHENTICATED · Bad creds' });
  });
});

describe('model list', () => {
  it('uses Google’s native list with x-goog-api-key and keeps only text-generating models', async () => {
    const fetcher = vi.fn(async () =>
      json({
        models: [
          { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-flash-latest', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-embedding-001', supportedGenerationMethods: ['embedContent'] },
        ],
      }),
    );
    expect(await listModels(gemini, fetcher as unknown as typeof fetch)).toEqual(['gemini-3.5-flash-lite', 'gemini-flash-latest']);
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000');
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('AIzaTEST');
  });

  it('groups newest first, offers the latest alias, and picks the newest stable Flash', () => {
    const ids = ['gemini-2.5-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.1-pro-preview', 'gemini-3.8-flash-tts', 'gemini-2.5-pro'];
    const g = groupModels(ids, true);
    expect(g.aliases).toEqual(['gemini-flash-latest']);
    expect(g.stable).toEqual(['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-pro', 'gemini-2.5-flash']);
    expect(g.preview).toEqual(['gemini-3.1-pro-preview']);
    expect(g.other).toEqual(['gemini-3.8-flash-tts']);
    expect(newestModel(ids)).toBe('gemini-3.8-flash');
    expect(groupModels(['qwen3:8b', 'llama3.2:3b']).stable).toEqual(['llama3.2:3b', 'qwen3:8b']);
  });

  it('a test request that returns no text still proves the key and model work', async () => {
    await expect(probeModel(gemini, (async () => json({ choices: [{ message: { content: null } }] })) as typeof fetch)).resolves.toBeUndefined();
  });
});
