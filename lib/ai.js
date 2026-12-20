import 'dotenv/config';
import { appendFileSync } from 'fs';

// Opt-in call log for the eval harness (scripts/ai-eval): with AI_CALL_LOG=<file> every
// provider call is appended as a JSON line (provider, model, kind, token usage, ms, ok).
// Off by default; never throws.
function callLog(entry) {
  const file = process.env.AI_CALL_LOG;
  if (!file) return;
  try { appendFileSync(file, JSON.stringify({ ts: Date.now(), ...entry }) + '\n'); } catch {}
}
const usageOf = data => ({ in: data?.usage?.prompt_tokens ?? data?.usage?.input_tokens ?? data?.usageMetadata?.promptTokenCount ?? null, out: data?.usage?.completion_tokens ?? data?.usage?.output_tokens ?? data?.usageMetadata?.candidatesTokenCount ?? null });

const listEnv = v => String(v || '').split(',').map(s => s.trim()).filter(Boolean);

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_MODEL   = process.env.GEMINI_MODEL   || 'gemini-2.5-flash-lite';
// GEMINI_MODELS / OPENAI_MODELS (comma lists) replace the whole fallback chain when set — the
// eval harness uses them to pin one model; unset keeps the usual chain.
const GEMINI_FALLBACK_MODELS = listEnv(process.env.GEMINI_MODELS).length ? listEnv(process.env.GEMINI_MODELS) : [GEMINI_MODEL, 'gemini-2.5-flash'];

const OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';
const OPENAI_MODEL   = process.env.OPENAI_MODEL   || 'gpt-4o-mini';
const OPENAI_FALLBACK_MODELS = listEnv(process.env.OPENAI_MODELS).length ? listEnv(process.env.OPENAI_MODELS) : [OPENAI_MODEL, 'gpt-4.1-mini', 'gpt-4o-mini'];

// A 429 that says how long to wait is waited out (up to 3 waits per model, AI_RETRY_WAIT_MAX_MS
// in total, default 20s) before the next model is tried. Without this a free-tier burst (Groq's 8k
// tokens/minute, Gemini's requests/minute) pushed every attempt of one write-up onto a
// different, weaker model. A daily quota ("retry in 9h") is skipped at once.
const RETRY_WAIT_MAX_MS = Number(process.env.AI_RETRY_WAIT_MAX_MS || 20000);
function retryAfterMs(r, body) {
  const h = Number(r.headers.get('retry-after'));
  if (h > 0) return h * 1000;
  // Gemini: "Please retry in 9h18m9.69s" / retryDelay "5s"; Groq: "try again in 2.5s".
  const m = String(body || '').match(/(?:retry in|try again in|"retryDelay":\s*")\s*(?:(\d+)h)?(?:(\d+)m)?(?:([\d.]+)s)?/i);
  if (!m) return r.status === 429 ? 3000 : 0;
  return ((Number(m[1]) || 0) * 3600 + (Number(m[2]) || 0) * 60 + (Number(m[3]) || 0)) * 1000;
}
const sleep = ms => new Promise(res => setTimeout(res, ms));

// Groq: free tier, OpenAI-compatible chat completions API. Both models reason by default
// and, like Gemini 2.5, spend max_tokens on it — gpt-oss-120b at default effort stopped
// mid-word at our 220-token writeup budget. Keep reasoning minimal (see groqExtraBody).
const GROQ_API_KEY = process.env.GROQ_API_KEY || '';
const GROQ_MODEL   = process.env.GROQ_MODEL   || 'openai/gpt-oss-120b';
// Each Groq model has its own free-tier 8k tokens/minute bucket, so a third model buys headroom.
const GROQ_FALLBACK_MODELS = listEnv(process.env.GROQ_MODELS).length ? listEnv(process.env.GROQ_MODELS) : [GROQ_MODEL, 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'];
function groqExtraBody(model) {
  if (/^openai\/gpt-oss/.test(model)) return { reasoning_effort: 'low' }; // gpt-oss has no "none"
  if (/^qwen\/qwen3/.test(model))     return { reasoning_effort: 'none' };
  return {};
}

// Anthropic (Claude): Messages API. JSON comes back through a forced tool call whose input
// schema is ours. Temperature tops out at 1.0 there, and Claude 5 models take none.
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || '';
// A key not scoped to a workspace needs the workspace id on every request.
const ANTHROPIC_WORKSPACE_ID = process.env.ANTHROPIC_WORKSPACE_ID || '';
const ANTHROPIC_MODEL   = process.env.ANTHROPIC_MODEL   || 'claude-haiku-5-5';
const ANTHROPIC_MODELS  = listEnv(process.env.ANTHROPIC_MODELS).length ? listEnv(process.env.ANTHROPIC_MODELS) : [ANTHROPIC_MODEL];

// Providers are tried in this order; one without a key is skipped. Free first, then paid
// cheapest first. AI_PRIMARY_PROVIDER is the older single-provider setting, still honored
// when AI_PROVIDER_ORDER isn't set.
const ALL_PROVIDERS = ['groq', 'gemini', 'openai', 'anthropic'];
const AI_PROVIDER_ORDER = (() => {
  const raw = String(process.env.AI_PROVIDER_ORDER || '').toLowerCase().split(',').map(s => s.trim()).filter(p => ALL_PROVIDERS.includes(p));
  if (raw.length) return Array.from(new Set(raw));
  const legacy = String(process.env.AI_PRIMARY_PROVIDER || '').trim().toLowerCase();
  return ALL_PROVIDERS.includes(legacy) ? [legacy, ...ALL_PROVIDERS.filter(p => p !== legacy)] : ALL_PROVIDERS;
})();

export const aiAvailable = () => !!(GROQ_API_KEY || OPENAI_API_KEY || GEMINI_API_KEY || ANTHROPIC_API_KEY);

// ── Tiers (2026-10-20, Paolo) ──
// Callers say how big a piece is (opts.tier) and the tier picks the provider order:
//   short  — 1-2 sentence blocks, headlines, notes: free first (Groq → Gemini), then paid
//   medium — a paragraph (POTG, race writeups, previews): OpenAI → Claude
//   long   — recaps, award articles, posts: Claude → OpenAI (the voice shows most here)
//   check  — fact checks: Groq gpt-oss (reasons, free) → OpenAI; never the writer judging itself
// AI_ORDER_SHORT / _MEDIUM / _LONG / _CHECK override one tier. Until ANTHROPIC_CREDIT_UNTIL
// (YYYY-MM-DD, the promo credit's expiry) Claude goes first for every writing tier; after it
// the orders above apply with nothing to change. ANTHROPIC_CREDIT_UNTIL=ongoing keeps Claude
// first for good (Paolo's $100 credit comes back with every Max plan renewal); if a month's
// credit runs out early, the call fails and the chain falls through to the next provider.
// No tier → AI_PROVIDER_ORDER as before.
const TIER_ORDERS = {
  short:  ['groq', 'gemini', 'openai', 'anthropic'],
  medium: ['openai', 'anthropic', 'groq', 'gemini'],
  long:   ['anthropic', 'openai', 'groq', 'gemini'],
  check:  ['groq', 'openai', 'anthropic', 'gemini'],
};
const parseOrder = v => Array.from(new Set(String(v || '').toLowerCase().split(',').map(s => s.trim()).filter(p => ALL_PROVIDERS.includes(p))));
function anthropicCreditActive() {
  const until = String(process.env.ANTHROPIC_CREDIT_UNTIL || '').trim().toLowerCase();
  if (!ANTHROPIC_API_KEY) return false;
  if (until === 'ongoing') return true;
  return !!(/^\d{4}-\d{2}-\d{2}$/.test(until) && new Date().toISOString().slice(0, 10) <= until);
}
export function tierOrder(tier) {
  if (!TIER_ORDERS[tier]) return null;
  const env = parseOrder(process.env[`AI_ORDER_${tier.toUpperCase()}`]);
  const order = env.length ? env : TIER_ORDERS[tier];
  return tier !== 'check' && anthropicCreditActive() ? ['anthropic', ...order.filter(p => p !== 'anthropic')] : order;
}

// Gemini 2.5 models "think" by default and those hidden tokens count against
// maxOutputTokens — at our small budgets 2.5-flash burns the whole limit thinking and
// returns a few words cut off mid-sentence. None of our prompts need reasoning, so turn it off.
function geminiGenConfig(model, base) {
  // Gemini 3.x accepts thinkingBudget: 0 as well (checked 2026-10-20); 2.0 and older don't.
  return /^gemini-(2\.5|[3-9])/.test(model) ? { ...base, thinkingConfig: { thinkingBudget: 0 } } : base;
}

// primaryOverride lets a specific feature move one provider to the front (e.g. player
// analysis runs Gemini-first) while the rest of the configured order stays as fallback.
// tier: see TIER_ORDERS; without one the configured AI_PROVIDER_ORDER applies.
function getProviderOrder(primaryOverride, tier) {
  const base = tierOrder(tier) || AI_PROVIDER_ORDER;
  const primary = String(primaryOverride || '').trim().toLowerCase();
  return ALL_PROVIDERS.includes(primary)
    ? [primary, ...base.filter(p => p !== primary)]
    : base;
}

const CHAT_COMPLETION_PROVIDERS = {
  openai: { label: 'OpenAI', url: 'https://api.openai.com/v1/chat/completions',      key: OPENAI_API_KEY, models: OPENAI_FALLBACK_MODELS },
  groq:   { label: 'Groq',   url: 'https://api.groq.com/openai/v1/chat/completions', key: GROQ_API_KEY,   models: GROQ_FALLBACK_MODELS, extraBody: groqExtraBody },
};

// OpenAI and Groq share the chat-completions request/response shape.
async function generateWithChatCompletions(cfg, prompt, { temperature = 0.7, maxTokens = 512 } = {}) {
  if (!cfg.key) return { text: '', attemptedModels: [], lastErrorStatus: 0, lastErrorText: `No ${cfg.label} key.` };
  const models = Array.from(new Set(cfg.models.filter(Boolean)));
  const attemptedModels = [];
  let lastErrorStatus = 0, lastErrorText = '';
  for (const model of models) {
    attemptedModels.push(model);
    try {
      for (let retry = 0, waited = 0; retry < 4; retry++) {
        const t0 = Date.now();
        const r = await fetch(cfg.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.key}` },
          body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }], temperature, max_tokens: maxTokens, ...(cfg.extraBody?.(model) || {}) }),
          signal: AbortSignal.timeout(30000),
        });
        if (r.ok) {
          const data = await r.json();
          callLog({ provider: cfg.label.toLowerCase(), model, kind: 'text', ok: true, ms: Date.now() - t0, ...usageOf(data) });
          const text = String(data?.choices?.[0]?.message?.content || '').trim();
          // A response cut off by max_tokens is unusable prose — try the next model.
          if (data?.choices?.[0]?.finish_reason === 'length') { lastErrorText = 'Truncated (max_tokens).'; break; }
          if (text) return { text, model, attemptedModels, lastErrorStatus: 0, lastErrorText: '' };
          lastErrorText = 'Empty response.';
          break;
        }
        lastErrorStatus = r.status;
        lastErrorText = await r.text();
        callLog({ provider: cfg.label.toLowerCase(), model, kind: 'text', ok: false, status: r.status, ms: Date.now() - t0 });
        const wait = r.status === 429 ? retryAfterMs(r, lastErrorText) : 0;
        if (wait && waited + wait <= RETRY_WAIT_MAX_MS) { waited += wait; await sleep(wait); continue; }
        if (r.status === 404 || r.status === 429 || r.status >= 500) break;
        return { text: '', attemptedModels, lastErrorStatus, lastErrorText };
      }
    } catch (e) {
      lastErrorText = String(e?.message || e);
      break;
    }
  }
  return { text: '', attemptedModels, lastErrorStatus, lastErrorText };
}

export async function generateWithGemini(prompt, { temperature = 0.7, maxTokens = 512 } = {}) {
  if (!GEMINI_API_KEY) return { text: '', attemptedModels: [], lastErrorStatus: 0, lastErrorText: 'No Gemini key.' };
  const models = Array.from(new Set(GEMINI_FALLBACK_MODELS.filter(Boolean)));
  const attemptedModels = [];
  let lastErrorStatus = 0, lastErrorText = '';
  for (const model of models) {
    attemptedModels.push(model);
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
      for (let retry = 0, waited = 0; retry < 4; retry++) {
        const t0 = Date.now();
        const r = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: geminiGenConfig(model, { temperature, maxOutputTokens: maxTokens }) }),
          signal: AbortSignal.timeout(30000),
        });
        if (r.ok) {
          const data = await r.json();
          callLog({ provider: 'gemini', model, kind: 'text', ok: true, ms: Date.now() - t0, ...usageOf(data) });
          const text = (data?.candidates || []).flatMap(c => c?.content?.parts || []).map(p => String(p?.text || '')).join('\n').trim();
          if (data?.candidates?.[0]?.finishReason === 'MAX_TOKENS') { lastErrorText = 'Truncated (MAX_TOKENS).'; break; }
          if (text) return { text, model, attemptedModels, lastErrorStatus: 0, lastErrorText: '' };
          lastErrorText = 'Empty response.';
          break;
        }
        lastErrorStatus = r.status;
        lastErrorText = await r.text();
        callLog({ provider: 'gemini', model, kind: 'text', ok: false, status: r.status, ms: Date.now() - t0 });
        const wait = r.status === 429 ? retryAfterMs(r, lastErrorText) : 0;
        if (wait && waited + wait <= RETRY_WAIT_MAX_MS) { waited += wait; await sleep(wait); continue; }
        if (r.status === 404 || r.status === 429 || r.status >= 500) break;
        return { text: '', model: null, attemptedModels, lastErrorStatus, lastErrorText };
      }
    } catch (e) {
      lastErrorText = String(e?.message || e);
      break;
    }
  }
  return { text: '', model: null, attemptedModels, lastErrorStatus, lastErrorText };
}

// Claude via the Messages API. With `schema`, the answer comes back as a forced tool call
// whose input_schema is ours (→ { data }); without, as text (→ { text }).
const bigClaude = model => /^claude-(sonnet|opus|fable)-5/.test(model);
// anthropicModel: a writer that needs a stronger model than the default (the key plays read a
// whole game's plays) tries that one first, then the usual list.
async function generateWithAnthropic(prompt, { temperature = 0.7, maxTokens = 512, schema = null, anthropicModel = '' } = {}) {
  const empty = { text: '', data: null, model: null };
  if (!ANTHROPIC_API_KEY) return { ...empty, attemptedModels: [], lastErrorStatus: 0, lastErrorText: 'No Anthropic key.' };
  const kind = schema ? 'json' : 'text';
  const attemptedModels = [];
  let lastErrorStatus = 0, lastErrorText = '';
  for (const model of anthropicModel ? [anthropicModel, ...ANTHROPIC_MODELS.filter(m => m !== anthropicModel)] : ANTHROPIC_MODELS) {
    attemptedModels.push(model);
    try {
      for (let retry = 0, waited = 0; retry < 4; retry++) {
        const t0 = Date.now();
        const r = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', ...(ANTHROPIC_WORKSPACE_ID ? { 'anthropic-workspace-id': ANTHROPIC_WORKSPACE_ID } : {}) },
          body: JSON.stringify({
            // Claude 5 models reject temperature (400 "deprecated for this model"); older ones take 0-1.
            // ...and think by default, which spent a recap's whole 1200-token budget before any text.
            // Sonnet/Opus 5 (2026-11-11): thinking goes off with "between_tools", and a forced
            // tool call is refused, so the prompt asks for the respond tool and tool_choice is auto.
            model, max_tokens: maxTokens, ...(/^claude-[a-z]+-5/.test(model) ? { thinking: { type: bigClaude(model) ? 'between_tools' : 'disabled' } } : { temperature: Math.min(1, temperature) }),
            messages: [{ role: 'user', content: schema && bigClaude(model) ? `${prompt}\n\nAnswer by calling the respond tool.` : prompt }],
            ...(schema ? { tools: [{ name: 'respond', description: 'Give the answer.', input_schema: schema }], tool_choice: bigClaude(model) ? { type: 'auto' } : { type: 'tool', name: 'respond' } } : {}),
          }),
          signal: AbortSignal.timeout(60000),
        });
        if (r.ok) {
          const data = await r.json();
          callLog({ provider: 'anthropic', model, kind, ok: true, ms: Date.now() - t0, ...usageOf(data) });
          if (data?.stop_reason === 'max_tokens') { lastErrorText = 'Truncated (max_tokens).'; break; }
          if (schema) {
            const input = (data?.content || []).find(c => c.type === 'tool_use')?.input;
            if (input && typeof input === 'object') return { ...empty, data: input, model, attemptedModels, lastErrorStatus: 0, lastErrorText: '' };
          } else {
            const text = (data?.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n').trim();
            if (text) return { ...empty, text, model, attemptedModels, lastErrorStatus: 0, lastErrorText: '' };
          }
          lastErrorText = 'Empty response.';
          break;
        }
        lastErrorStatus = r.status;
        lastErrorText = await r.text();
        callLog({ provider: 'anthropic', model, kind, ok: false, status: r.status, ms: Date.now() - t0 });
        // 529 = overloaded: worth a short wait like a 429.
        const wait = r.status === 429 || r.status === 529 ? retryAfterMs(r, lastErrorText) || 3000 : 0;
        if (wait && waited + wait <= RETRY_WAIT_MAX_MS) { waited += wait; await sleep(wait); continue; }
        // A bad key or no credit (400 "credit balance is too low") won't work on another model.
        if (r.status === 401 || r.status === 403 || /credit balance/i.test(lastErrorText)) return { ...empty, attemptedModels, lastErrorStatus, lastErrorText };
        break;
      }
    } catch (e) {
      lastErrorText = String(e?.message || e);
      break;
    }
  }
  return { ...empty, attemptedModels, lastErrorStatus, lastErrorText };
}

const PROVIDER_LABELS = { gemini: 'Gemini', anthropic: 'Claude' };
const labelOf = p => PROVIDER_LABELS[p] || CHAT_COMPLETION_PROVIDERS[p].label;

// ── Provider health (2026-11-16) ──
// A failed provider falls through to the next one without a word, so a dead Claude key or an
// empty credit only showed as a flatter voice. Every attempt is handed to a recorder (server.js
// stores it, lib/ai-health.js) and the admin can test each provider (Admin → AI writing).
let callRecorder = null;
export function setAiCallRecorder(fn) { callRecorder = typeof fn === 'function' ? fn : null; }
function recordCall(entry) { if (callRecorder) try { callRecorder(entry); } catch {} }
const PROVIDER_KEYS = { groq: GROQ_API_KEY, gemini: GEMINI_API_KEY, openai: OPENAI_API_KEY, anthropic: ANTHROPIC_API_KEY };
const PROVIDER_MODELS = { groq: GROQ_FALLBACK_MODELS, gemini: GEMINI_FALLBACK_MODELS, openai: OPENAI_FALLBACK_MODELS, anthropic: ANTHROPIC_MODELS };
// What went wrong, in plain words, from the last HTTP status and body.
export function aiErrorReason(status, text) {
  const t = String(text || '');
  if (/credit balance|insufficient_quota|billing|exceeded your current quota/i.test(t)) return 'No credit left';
  if (status === 401 || status === 403 || /invalid.{0,20}(api.?key|x-api-key)|authentication/i.test(t)) return 'Key not accepted (expired, deleted or wrong)';
  if (status === 429) return 'Rate limited';
  if (status === 529 || /overloaded/i.test(t)) return 'Overloaded';
  if (status >= 500) return 'Provider is down';
  if (status === 404) return 'Model not found';
  if (/Truncated/i.test(t)) return 'Answer was cut off';
  if (/Empty response/i.test(t)) return 'Empty answer';
  if (!status) return t ? `Could not reach it (${t.slice(0, 80)})` : 'Could not reach it';
  return `Error ${status}`;
}
function noteAttempt(provider, opts, result, ok) {
  if (!ok && !result.attemptedModels?.length) return; // no key: never tried
  recordCall({ provider, tier: opts.tier || '', kind: opts.healthKind || 'call', ok, model: result.model || result.attemptedModels?.at(-1) || '',
    error: ok ? '' : aiErrorReason(result.lastErrorStatus, result.lastErrorText), status: ok ? 0 : (result.lastErrorStatus || 0) });
}
// Providers in their usual order with whether a key is set, and who goes first per tier.
export function aiProviderInfo() {
  const keyed = p => !!PROVIDER_KEYS[p];
  return {
    providers: ALL_PROVIDERS.map(id => ({ id, label: labelOf(id), hasKey: keyed(id), model: PROVIDER_MODELS[id][0] || '' })),
    tiers: Object.fromEntries(Object.keys(TIER_ORDERS).map(t => [t, tierOrder(t).filter(keyed)])),
    claudeFirst: anthropicCreditActive(),
  };
}
// One tiny request to one provider: { provider, ok, model, ms, error }. Costs a fraction of a cent.
export async function pingAiProvider(provider) {
  const t0 = Date.now();
  if (!PROVIDER_KEYS[provider]) return { provider, ok: false, model: '', ms: 0, error: 'No key set' };
  const opts = { temperature: 0, maxTokens: 200, healthKind: 'ping' };
  const prompt = 'Reply with the single word OK.';
  const result = provider === 'gemini' ? await generateWithGemini(prompt, opts)
    : provider === 'anthropic' ? await generateWithAnthropic(prompt, opts)
    : await generateWithChatCompletions(CHAT_COMPLETION_PROVIDERS[provider], prompt, opts);
  const ok = !!result.text;
  noteAttempt(provider, opts, result, ok);
  return { provider, ok, model: result.model || result.attemptedModels?.at(-1) || '', ms: Date.now() - t0, error: ok ? '' : aiErrorReason(result.lastErrorStatus, result.lastErrorText) };
}

export async function generateText(prompt, opts = {}) {
  const errors = [];
  for (const provider of getProviderOrder(opts.primaryProvider, opts.tier)) {
    const result = provider === 'gemini' ? await generateWithGemini(prompt, opts)
      : provider === 'anthropic' ? await generateWithAnthropic(prompt, opts)
      : await generateWithChatCompletions(CHAT_COMPLETION_PROVIDERS[provider], prompt, opts);
    noteAttempt(provider, opts, result, !!result.text);
    if (result.text) return { text: result.text, provider, model: result.model };
    const label = labelOf(provider);
    errors.push(result.attemptedModels.length
      ? `${label} (${result.attemptedModels.join(',')}): ${String(result.lastErrorText).slice(0, 120)}`
      : `${label}: ${result.lastErrorText}`);
  }
  throw new Error(errors.join(' '));
}

// ── Structured (JSON schema) generation ──────────────────────────────────────
// Schema is authored once in standard JSON Schema (lowercase types, e.g. for the
// player-analysis focus_tag enum) and adapted per-provider below — OpenAI takes it
// as-is, Gemini needs uppercase type names and doesn't understand additionalProperties.

const GEMINI_UNSUPPORTED_SCHEMA_KEYS = new Set(['additionalProperties']);

function toGeminiSchema(schema) {
  if (Array.isArray(schema)) return schema.map(toGeminiSchema);
  if (schema && typeof schema === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(schema)) {
      if (GEMINI_UNSUPPORTED_SCHEMA_KEYS.has(k)) continue;
      out[k] = (k === 'type' && typeof v === 'string') ? v.toUpperCase() : toGeminiSchema(v);
    }
    return out;
  }
  return schema;
}

// Strict json_schema mode (OpenAI and Groq) rejects any object schema that doesn't set
// additionalProperties:false and list every property as required. Callers write plain
// schemas (Gemini doesn't care), so tighten them here rather than at every call site.
function toStrictSchema(schema) {
  if (Array.isArray(schema)) return schema.map(toStrictSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const out = Object.fromEntries(Object.entries(schema).map(([k, v]) => [k, toStrictSchema(v)]));
  if (out.type === 'object' && out.properties) {
    out.additionalProperties = false;
    out.required = Object.keys(out.properties);
  }
  return out;
}

// OpenAI and Groq both take OpenAI-style json_schema structured output.
// openaiModel: one OpenAI model to try first for this call (the fact checks use a stronger
// one than the writers: gpt-4o-mini judging its own drafts flagged correct statements).
async function generateJsonWithChatCompletions(cfg, prompt, schema, { temperature = 0.7, maxTokens = 512, openaiModel = '' } = {}) {
  if (!cfg.key) return { data: null, attemptedModels: [], lastErrorStatus: 0, lastErrorText: `No ${cfg.label} key.` };
  const models = Array.from(new Set([cfg.label === 'OpenAI' ? openaiModel : '', ...cfg.models].filter(Boolean)));
  const attemptedModels = [];
  let lastErrorStatus = 0, lastErrorText = '';
  for (const model of models) {
    attemptedModels.push(model);
    try {
      for (let retry = 0, waited = 0; retry < 4; retry++) {
        const t0 = Date.now();
        const r = await fetch(cfg.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.key}` },
          body: JSON.stringify({
            model, messages: [{ role: 'user', content: prompt }], temperature, max_tokens: maxTokens,
            response_format: { type: 'json_schema', json_schema: { name: 'response', strict: true, schema: toStrictSchema(schema) } },
            ...(cfg.extraBody?.(model) || {}),
          }),
          signal: AbortSignal.timeout(30000),
        });
        if (r.ok) {
          const data = await r.json();
          callLog({ provider: cfg.label.toLowerCase(), model, kind: 'json', ok: true, ms: Date.now() - t0, ...usageOf(data) });
          const text = String(data?.choices?.[0]?.message?.content || '').trim();
          if (data?.choices?.[0]?.finish_reason === 'length') { lastErrorText = 'Truncated (max_tokens).'; break; }
          if (text) {
            try { return { data: JSON.parse(text), model, attemptedModels, lastErrorStatus: 0, lastErrorText: '' }; }
            catch { lastErrorText = 'Malformed JSON from model.'; break; }
          }
          lastErrorText = 'Empty response.';
          break;
        }
        lastErrorStatus = r.status;
        lastErrorText = await r.text();
        callLog({ provider: cfg.label.toLowerCase(), model, kind: 'json', ok: false, status: r.status, ms: Date.now() - t0 });
        const wait = r.status === 429 ? retryAfterMs(r, lastErrorText) : 0;
        if (wait && waited + wait <= RETRY_WAIT_MAX_MS) { waited += wait; await sleep(wait); continue; }
        // A bad key won't work on the next model either; anything else (incl. a model
        // that doesn't support json_schema → 400) is worth trying the next model.
        if (r.status === 401 || r.status === 403) return { data: null, model: null, attemptedModels, lastErrorStatus, lastErrorText };
        break;
      }
    } catch (e) {
      lastErrorText = String(e?.message || e);
      break;
    }
  }
  return { data: null, model: null, attemptedModels, lastErrorStatus, lastErrorText };
}

async function generateJsonWithGemini(prompt, schema, { temperature = 0.7, maxTokens = 512 } = {}) {
  if (!GEMINI_API_KEY) return { data: null, attemptedModels: [], lastErrorStatus: 0, lastErrorText: 'No Gemini key.' };
  const models = Array.from(new Set(GEMINI_FALLBACK_MODELS.filter(Boolean)));
  const geminiSchema = toGeminiSchema(schema);
  const attemptedModels = [];
  let lastErrorStatus = 0, lastErrorText = '';
  for (const model of models) {
    attemptedModels.push(model);
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
      for (let retry = 0, waited = 0; retry < 4; retry++) {
        const t0 = Date.now();
        const r = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: geminiGenConfig(model, { temperature, maxOutputTokens: maxTokens, responseMimeType: 'application/json', responseSchema: geminiSchema }),
          }),
          signal: AbortSignal.timeout(30000),
        });
        if (r.ok) {
          const data = await r.json();
          callLog({ provider: 'gemini', model, kind: 'json', ok: true, ms: Date.now() - t0, ...usageOf(data) });
          const text = (data?.candidates || []).flatMap(c => c?.content?.parts || []).map(p => String(p?.text || '')).join('').trim();
          if (text) {
            try { return { data: JSON.parse(text), model, attemptedModels, lastErrorStatus: 0, lastErrorText: '' }; }
            catch { lastErrorText = 'Malformed JSON from model.'; break; }
          }
          lastErrorText = 'Empty response.';
          break;
        }
        lastErrorStatus = r.status;
        lastErrorText = await r.text();
        callLog({ provider: 'gemini', model, kind: 'json', ok: false, status: r.status, ms: Date.now() - t0 });
        const wait = r.status === 429 ? retryAfterMs(r, lastErrorText) : 0;
        if (wait && waited + wait <= RETRY_WAIT_MAX_MS) { waited += wait; await sleep(wait); continue; }
        if (r.status === 404 || r.status === 429 || r.status >= 500) break;
        return { data: null, model: null, attemptedModels, lastErrorStatus, lastErrorText };
      }
    } catch (e) {
      lastErrorText = String(e?.message || e);
      break;
    }
  }
  return { data: null, model: null, attemptedModels, lastErrorStatus, lastErrorText };
}

// Like generateText, but constrains the response to `schema` (standard JSON Schema)
// and returns the parsed object. opts.primaryProvider moves that provider to the front
// for this call only.
export async function generateJson(prompt, schema, opts = {}) {
  const errors = [];
  for (const provider of getProviderOrder(opts.primaryProvider, opts.tier)) {
    const result = provider === 'gemini' ? await generateJsonWithGemini(prompt, schema, opts)
      : provider === 'anthropic' ? await generateWithAnthropic(prompt, { ...opts, schema })
      : await generateJsonWithChatCompletions(CHAT_COMPLETION_PROVIDERS[provider], prompt, schema, opts);
    noteAttempt(provider, opts, result, !!result.data);
    if (result.data) return { data: result.data, provider, model: result.model };
    const label = labelOf(provider);
    errors.push(result.attemptedModels.length
      ? `${label} (${result.attemptedModels.join(',')}): ${String(result.lastErrorText).slice(0, 120)}`
      : `${label}: ${result.lastErrorText}`);
  }
  throw new Error(errors.join(' '));
}

// ── PBP filter for AI recap input ────────────────────────────────────────────

const BLACKLIST_META = new Set([
  'periodCheckpoint', 'clockAdjust', 'adminFocusSet', 'rolePresence', 'manualPause',
]);

export function filterPbpForRecap(log) {
  if (!Array.isArray(log)) return [];
  // Reverse to chronological order (Q1→Q4) for AI consumption
  const chrono = [...log].reverse();
  const result = [];
  let prevMetaType = '';
  for (const e of chrono) {
    if (!e) continue;
    if (e.hiddenFromLog) continue;
    if (e.isUndoCompensation) continue;
    if (e.undoOfId) continue;
    const mt = e.metaType || '';
    if (BLACKLIST_META.has(mt)) { prevMetaType = mt; continue; }
    if (mt === 'playResume' && prevMetaType === 'manualPause') { prevMetaType = mt; continue; }
    prevMetaType = mt;
    result.push(e);
  }
  return result;
}

// One long analysis by Claude that may search the web and answers through a tool of ours (the
// monthly SEO review, lib/seo-strategy.js). Not part of the provider chain: this job needs
// One image read by Claude (2026-12-21, payment screenshots, lib/receipt-read.js): one attempt,
// a short timeout, the answer as a forced tool call on the small model (the big ones refuse a
// forced call). Interactive, so no retries or waits: a failure is "not read", never a guess.
// image: { mediaType: 'image/jpeg', base64 } · tool: { name, description, input_schema }
// → { data, model } or { data: null, error, status }.
export const anthropicImageReady = () => !!ANTHROPIC_API_KEY;
export async function claudeReadImage({ system = '', prompt, image, tool, tier = 'receipt', maxTokens = 600, timeoutMs = 12000, model = ANTHROPIC_MODELS[0] }) {
  if (!ANTHROPIC_API_KEY) return { data: null, error: 'No Anthropic key.', status: 0 };
  const t0 = Date.now();
  const fail = (status, error) => {
    recordCall({ provider: 'anthropic', tier, kind: 'call', ok: false, model, status, error: aiErrorReason(status, error) });
    return { data: null, error: aiErrorReason(status, error), status };
  };
  let r;
  try {
    r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', ...(ANTHROPIC_WORKSPACE_ID ? { 'anthropic-workspace-id': ANTHROPIC_WORKSPACE_ID } : {}) },
      body: JSON.stringify({
        model, max_tokens: maxTokens,
        ...(/^claude-[a-z]+-5/.test(model) ? { thinking: { type: 'disabled' } } : {}),
        ...(system ? { system } : {}),
        tools: [tool], tool_choice: { type: 'tool', name: tool.name },
        messages: [{ role: 'user', content: [
          { type: 'image', source: { type: 'base64', media_type: image.mediaType || 'image/jpeg', data: image.base64 } },
          { type: 'text', text: prompt },
        ] }],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    return fail(0, String(e?.message || e));
  }
  if (!r.ok) {
    const text = await r.text();
    callLog({ provider: 'anthropic', model, kind: 'image', ok: false, status: r.status, ms: Date.now() - t0 });
    return fail(r.status, text);
  }
  const data = await r.json();
  callLog({ provider: 'anthropic', model, kind: 'image', ok: true, ms: Date.now() - t0, ...usageOf(data) });
  const input = (data?.content || []).find(c => c.type === 'tool_use')?.input;
  if (!input || typeof input !== 'object') return fail(200, data?.stop_reason === 'max_tokens' ? 'Truncated (max_tokens).' : 'Empty response.');
  recordCall({ provider: 'anthropic', tier, kind: 'call', ok: true, model: data.model || model });
  return { data: input, model: data.model || model };
}

// Claude (web search, a strict tool), so there is nobody to fall through to.
//   tool: { name, description, input_schema } (strict: the input always fits the schema);
//   webSearches: how many searches it may run (0 = no search tool).
// Thinking stays on (Opus 5.5 can't turn it off); effort sets its depth. A turn the server
// pauses mid-search is sent back as it is until Claude calls the tool. A request the safety
// filters decline is retried by Anthropic on its default fallback model (the fallbacks beta).
// → { data, model, searches, in, out } or { data: null, error }.
export const CLAUDE_ANALYST_MODEL = process.env.ANTHROPIC_ANALYST_MODEL || 'claude-opus-5-5';
export async function claudeAnalysis({ system = '', prompt, tool, webSearches = 0, maxTokens = 16000, effort = 'high', model = CLAUDE_ANALYST_MODEL }) {
  if (!ANTHROPIC_API_KEY) return { data: null, error: 'No Anthropic key.' };
  // The two extras a request can do without. If the API turns one down (a 400 that names it),
  // the request goes again without it, so the review still comes back.
  const extras = { fallbacks: true, search: webSearches > 0 };
  const toolList = () => [{ ...tool, strict: true }, ...(extras.search ? [{ type: 'web_search_20260318', name: 'web_search', max_uses: webSearches }] : [])];
  const messages = [{ role: 'user', content: prompt }];
  const total = { searches: 0, in: 0, out: 0 };
  let nudged = false, waited = 0;
  for (let turn = 0; turn < 8; turn++) {
    const t0 = Date.now();
    let r;
    try {
      r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', ...(extras.fallbacks ? { 'anthropic-beta': 'server-side-fallback-2026-07-01' } : {}),
          ...(ANTHROPIC_WORKSPACE_ID ? { 'anthropic-workspace-id': ANTHROPIC_WORKSPACE_ID } : {}) },
        body: JSON.stringify({ model, max_tokens: maxTokens, ...(system ? { system } : {}), output_config: { effort }, ...(extras.fallbacks ? { fallbacks: 'default' } : {}), tools: toolList(), messages }),
        signal: AbortSignal.timeout(600000),
      });
    } catch (e) {
      recordCall({ provider: 'anthropic', tier: 'analysis', kind: 'json', ok: false, model, error: String(e?.message || e) });
      return { data: null, error: String(e?.message || e), ...total };
    }
    if (!r.ok) {
      const text = await r.text();
      callLog({ provider: 'anthropic', model, kind: 'analysis', ok: false, status: r.status, ms: Date.now() - t0 });
      const wait = r.status === 429 || r.status === 529 ? retryAfterMs(r, text) || 5000 : 0;
      if (wait && waited + wait <= 60000) { waited += wait; await sleep(wait); continue; }
      if (r.status === 400 && extras.fallbacks && /fallback|beta/i.test(text)) { extras.fallbacks = false; continue; }
      if (r.status === 400 && extras.search && messages.length === 1 && /web_search/i.test(text)) { extras.search = false; continue; }
      recordCall({ provider: 'anthropic', tier: 'analysis', kind: 'json', ok: false, model, status: r.status, error: aiErrorReason(r.status, text) });
      return { data: null, error: `${aiErrorReason(r.status, text)} (${r.status}): ${text.slice(0, 300)}`, ...total };
    }
    const data = await r.json();
    callLog({ provider: 'anthropic', model: data?.model || model, kind: 'analysis', ok: true, ms: Date.now() - t0, ...usageOf(data) });
    total.in += data?.usage?.input_tokens || 0;
    total.out += data?.usage?.output_tokens || 0;
    total.searches += data?.usage?.server_tool_use?.web_search_requests || 0;
    const content = Array.isArray(data?.content) ? data.content : [];
    const answer = content.find(c => c.type === 'tool_use' && c.name === tool.name);
    if (answer && answer.input && typeof answer.input === 'object') {
      recordCall({ provider: 'anthropic', tier: 'analysis', kind: 'json', ok: true, model: data.model || model });
      return { data: answer.input, model: data.model || model, ...total };
    }
    const fail = error => { recordCall({ provider: 'anthropic', tier: 'analysis', kind: 'json', ok: false, model, error }); return { data: null, error, ...total }; };
    if (data?.stop_reason === 'refusal') return fail(`Claude declined the request${data?.stop_details?.category ? ` (${data.stop_details.category})` : ''}.`);
    if (data?.stop_reason === 'max_tokens') return fail('Answer was cut off (max_tokens).');
    // Paused mid-search: send the turn back unchanged and the server carries on.
    if (data?.stop_reason === 'pause_turn') { messages.push({ role: 'assistant', content }); continue; }
    // Finished without calling the tool: ask for it once.
    if (nudged || !content.length) return fail('Claude answered without calling the tool.');
    nudged = true;
    messages.push({ role: 'assistant', content }, { role: 'user', content: `Hand in your answer now by calling the ${tool.name} tool.` });
  }
  recordCall({ provider: 'anthropic', tier: 'analysis', kind: 'json', ok: false, model, error: 'Too many turns.' });
  return { data: null, error: 'Too many turns.', ...total };
}
