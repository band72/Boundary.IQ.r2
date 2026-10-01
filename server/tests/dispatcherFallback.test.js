import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { state } = vi.hoisted(() => ({
  state: { geminiError: null, ollamaResult: null },
}));

vi.mock('../services/ollamaVision.js', () => ({
  isVisionCapable: () => false,
  generate: vi.fn(async () => {
    if (state.ollamaResult) return state.ollamaResult;
    const e = new Error('connect ECONNREFUSED 127.0.0.1:11434');
    e.code = 'ECONNREFUSED';
    throw e;
  }),
}));

vi.mock('../services/llm/geminiProvider.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    extractViaGemini: vi.fn(async () => { throw state.geminiError; }),
  };
});

const { extractRaw, setProvider } = await import('../services/llm/dispatcher.js');
const { validateGeminiKey } = await vi.importActual('../services/llm/geminiProvider.js');

const TEXT = Buffer.from('Commencing at the NW corner, thence North 10 feet');

describe('Gemini -> Ollama fallback when Ollama is not running (e.g. Cloud Run)', () => {
  beforeEach(() => {
    setProvider('gemini', 'gemini-3.5-flash');
    state.geminiError = null;
    state.ollamaResult = null;
  });

  it('surfaces a Gemini 401 as a key error instead of ECONNREFUSED :11434', async () => {
    state.geminiError = new Error('Gemini API returned 401: {"error":{"code":401,"message":"Request had invalid authentication credentials."}}');
    const err = await extractRaw(TEXT, 'text/plain', 'prompt').catch(e => e);
    expect(err.message).toMatch(/Gemini rejected the API key \(HTTP 401\)/);
    expect(err.message).not.toMatch(/ECONNREFUSED/);
  });

  it('surfaces a Gemini 429 as a quota error instead of ECONNREFUSED :11434', async () => {
    state.geminiError = new Error('Gemini API returned 429: RESOURCE_EXHAUSTED');
    const err = await extractRaw(TEXT, 'text/plain', 'prompt').catch(e => e);
    expect(err.message).toMatch(/quota exceeded \(HTTP 429\)/);
  });

  it('still uses the Ollama fallback when Ollama is reachable (local dev)', async () => {
    state.geminiError = new Error('Gemini API returned 429: RESOURCE_EXHAUSTED');
    state.ollamaResult = { rawText: '{"Segments":[]}' };
    await expect(extractRaw(TEXT, 'text/plain', 'prompt')).resolves.toBe('{"Segments":[]}');
  });
});

describe('Gemini key cleanup', () => {
  let originalFetch;
  beforeEach(() => { originalFetch = global.fetch; });
  afterEach(() => { global.fetch = originalFetch; });

  it('sends a whitespace/newline-padded AIza key as ?key=, not as a Bearer token', async () => {
    let seen;
    global.fetch = async (url, opts) => { seen = { url, headers: opts.headers }; return { ok: true }; };
    await validateGeminiKey('  AIzaSyTESTKEY123\n');
    expect(seen.url).toContain('key=AIzaSyTESTKEY123');
    expect(seen.headers.Authorization).toBeUndefined();
  });
});
