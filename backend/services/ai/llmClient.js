'use strict';

class LlmClientError extends Error {
  constructor(message, code = 'LLM_CLIENT_ERROR') {
    super(message);
    this.name = 'LlmClientError';
    this.code = code;
  }
}

/** @type {boolean | null} — null until gpt-5-nano temperature probe completes */
let gpt5NanoOmitsTemperature = null;
let gpt5NanoTemperatureProbePromise = null;

/**
 * @returns {boolean}
 */
function isLlmEnabled() {
  return process.env.LLM_ENABLED === 'true' && Boolean(process.env.OPENAI_API_KEY?.trim());
}

/**
 * @param {string} model
 */
function isGpt5FamilyModel(model) {
  return /^gpt-5/i.test(String(model ?? '').trim());
}

/**
 * One live gpt-5-nano call to learn whether `temperature` is accepted for the GPT-5 family.
 */
async function ensureGpt5NanoTemperatureProbe() {
  if (gpt5NanoOmitsTemperature !== null) {
    return;
  }
  if (gpt5NanoTemperatureProbePromise) {
    await gpt5NanoTemperatureProbePromise;
    return;
  }

  gpt5NanoTemperatureProbePromise = (async () => {
    gpt5NanoOmitsTemperature = false;
    if (!isLlmEnabled()) {
      return;
    }
    const apiKey = process.env.OPENAI_API_KEY.trim();
    try {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'gpt-5-nano',
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: 'Reply with JSON: {"ok":true}' },
            { role: 'user', content: '{"ping":1}' },
          ],
          temperature: 0.2,
          max_tokens: 16,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = typeof body?.error?.message === 'string' ? body.error.message : '';
        if (/temperature/i.test(msg)) {
          gpt5NanoOmitsTemperature = true;
        }
      }
    } catch {
      // Keep default (send temperature) when probe cannot complete.
    }
  })();

  await gpt5NanoTemperatureProbePromise;
}

/**
 * Structured JSON completion via OpenAI chat completions API.
 *
 * @param {{ system: string, user: string, schemaName?: string }} input
 * @returns {Promise<object>}
 */
async function completeJson(input) {
  if (!isLlmEnabled()) {
    throw new LlmClientError('LLM is disabled or OPENAI_API_KEY is missing.', 'LLM_DISABLED');
  }

  await ensureGpt5NanoTemperatureProbe();

  const model = process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini';
  const apiKey = process.env.OPENAI_API_KEY.trim();
  const bodyPayload = {
    model,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: input.system },
      { role: 'user', content: input.user },
    ],
  };
  if (!(isGpt5FamilyModel(model) && gpt5NanoOmitsTemperature === true)) {
    bodyPayload.temperature = 0.2;
  }

  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(bodyPayload),
  });

  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      typeof body?.error?.message === 'string' ? body.error.message : `OpenAI HTTP ${res.status}`;
    throw new LlmClientError(msg, 'LLM_PROVIDER_ERROR');
  }

  const content = body?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new LlmClientError('OpenAI returned empty content.', 'LLM_EMPTY_RESPONSE');
  }

  try {
    return JSON.parse(content);
  } catch {
    throw new LlmClientError('OpenAI returned non-JSON content.', 'LLM_INVALID_JSON');
  }
}

module.exports = {
  LlmClientError,
  isLlmEnabled,
  completeJson,
  ensureGpt5NanoTemperatureProbe,
  isGpt5FamilyModel,
};