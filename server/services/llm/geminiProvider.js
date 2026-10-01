// ─── Gemini Provider ─────────────────────────────────────────────────────────
// Extracted from geminiVision.js.

import { GEMINI_API_KEY, ALLOW_API_FALLBACK, OLLAMA_FALLBACK_MODEL } from '../../config.js';
import { createChildLogger } from '../../logger.js';

const log = createChildLogger('geminiProvider');

const MAX_RETRIES   = 5;
const BASE_DELAY_MS = 3000;
const FETCH_TIMEOUT_MS = 90_000;

import { getGeminiApiKey } from '../db/context.js';

let _geminiApiKey = GEMINI_API_KEY || null;

/** Override at runtime (called from dispatcher.init) */
export function setGeminiKey(key) { _geminiApiKey = key; }
export function getGeminiKey()    { return getGeminiApiKey(_geminiApiKey); }

// A stray newline/space/quote around a pasted key or Secret Manager value
// makes it fail the AIzaSy/AQ. prefix check below, so it gets sent as an
// OAuth Bearer token and Google answers 401 "invalid authentication credentials".
function cleanKey(key) {
  return String(key || '').trim().replace(/^["']|["']$/g, '').trim();
}

function authFor(apiKey) {
  const isAccessToken = !apiKey.startsWith('AIza') && !apiKey.startsWith('AQ.');
  return isAccessToken
    ? { query: '', headers: { Authorization: `Bearer ${apiKey}` } }
    : { query: `key=${encodeURIComponent(apiKey)}`, headers: {} };
}

// ── Retry-aware POST ──────────────────────────────────────────────────────────
async function postWithRetry(url, payload, customHeaders = {}) {
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...customHeaders },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    const body = await res.text();
    if (res.ok) return { status: res.status, body };
    if (res.status === 429) {
      const lowerBody = body.toLowerCase();
      if (lowerBody.includes('quota') || lowerBody.includes('billing') || lowerBody.includes('exceeded')) {
        log.warn({ status: res.status, body: body.slice(0, 200) }, 'Gemini quota/billing exceeded, fast-failing');
        return { status: res.status, body };
      }
    }
    if ((res.status === 429 || res.status === 503) && attempt < MAX_RETRIES) {
      const delay = BASE_DELAY_MS * Math.pow(2, attempt) + Math.random() * 1000;
      log.warn({ attempt: attempt + 1, max: MAX_RETRIES, delaySec: (delay / 1000).toFixed(1), status: res.status }, 'Gemini rate-limited, retrying');
      await new Promise(r => setTimeout(r, delay));
      continue;
    }
    return { status: res.status, body };
  }
  throw new Error('Exceeded maximum retry attempts.');
}

// ── Core Gemini extraction ────────────────────────────────────────────────────
export async function extractViaGemini(buffer, mimeType, prompt, model) {
  const apiKey = cleanKey(getGeminiApiKey(_geminiApiKey));
  if (!apiKey) throw new Error('Gemini API key not configured.');

  const parts = [{ text: prompt }];
  if (mimeType !== 'text/plain' && buffer && buffer.length > 0) {
    parts.push({ inlineData: { mimeType, data: buffer.toString('base64') } });
  }

  const payload = {
    contents: [{ parts }],
    generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
  };

  const auth = authFor(apiKey);
  let url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  if (auth.query) url += `?${auth.query}`;

  const { status, body } = await postWithRetry(url, payload, auth.headers);

  if (status < 200 || status >= 300) {
    log.error({ status, body: body.slice(0, 200) }, 'Gemini API error');
    throw new Error(`Gemini API returned ${status}: ${body}`);
  }

  const doc = JSON.parse(body);
  const rawText = doc?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) throw new Error('Unexpected Gemini response structure.');

  // Log token usage to database
  try {
    const inputTokens = doc?.usageMetadata?.promptTokenCount || 0;
    const outputTokens = doc?.usageMetadata?.candidatesTokenCount || 0;
    const totalTokens = doc?.usageMetadata?.totalTokenCount || 0;

    import('../db/tokenUsage.js').then(({ logTokenUsage }) => {
      import('../db/context.js').then(({ getStore }) => {
        const store = getStore();
        logTokenUsage({
          userId: store?.userId,
          provider: 'gemini',
          model,
          inputTokens,
          outputTokens,
          totalTokens,
          type: store?.aiRequestType || 'extraction',
        });
      }).catch(() => {});
    }).catch(() => {});
  } catch (err) {
    log.warn({ err: err.message }, 'Failed to log token usage to DB');
  }

  return rawText;
}

// ── Key validation ────────────────────────────────────────────────────────────
// Cheap, quota-free call used to confirm a BYO key is real before it's trusted
// to bypass the platform credit gate / file-size ceiling.
export async function validateGeminiKey(rawKey) {
  const apiKey = cleanKey(rawKey);
  if (!apiKey) return false;
  try {
    const auth = authFor(apiKey);
    let url = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1';
    if (auth.query) url += `&${auth.query}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: auth.headers,
      signal: AbortSignal.timeout(8_000),
    });
    return res.ok;
  } catch (err) {
    log.warn({ err: err.message }, 'Gemini key validation request failed');
    return false;
  }
}

// ── Quota / error classifier ──────────────────────────────────────────────────
export function isGeminiQuotaError(err) {
  return err.message.includes('429') || err.message.includes('403') || err.message.includes('401') ||
         err.message.includes('RESOURCE_EXHAUSTED') || err.message.includes('PERMISSION_DENIED') ||
         err.message.includes('UNAUTHENTICATED') || err.message.includes('API_KEY_SERVICE_BLOCKED') ||
         err.message.includes('ACCESS_TOKEN_TYPE_UNSUPPORTED');
}

export function isNetworkOrTimeoutError(err) {
  const msg = (err?.message || '').toLowerCase();
  return msg.includes('timeout') ||
         msg.includes('abort') ||
         msg.includes('fetch') ||
         msg.includes('network') ||
         msg.includes('eai_again') ||
         msg.includes('econnrefused') ||
         msg.includes('enotfound');
}

