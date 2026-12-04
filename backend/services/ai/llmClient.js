'use strict';

class LlmClientError extends Error {
  /** @param {string} message */
  constructor(message, code = 'LLM_CLIENT_ERROR') {
    super(message);
    this.name = 'LlmClientError';
    this.code = code;
  }
}

function isLlmEnabled() {
  const flag = String(process.env.LLM_ENABLED ?? '').trim().toLowerCase();
  const key = String(process.env.OPENAI_API_KEY ?? '').trim();
  return flag === 'true' && key.length > 0;
}

/** @param {string} modelId */
function isGpt5FamilyModel(modelId) {
  return /^gpt-5/i.test(String(modelId ?? '').trim());
}

/**
 * @param {object} params
 * @param {string} params.system
 * @param {string} params.user
 * @param {string} [params.model]
 * @returns {Promise<unknown>}
 */
async function completeJson({ system, user, model }) {
  if (!isLlmEnabled()) {
    throw new LlmClientError('LLM is disabled or OPENAI_API_KEY is missing', 'llm_disabled');
  }

  const apiKey = process.env.OPENAI_API_KEY;
  const modelId = model?.trim() || process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini';

  /** @type {Record<string, unknown>} */
  const body = {
    model: modelId,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
  };
  if (!isGpt5FamilyModel(modelId)) {
    body.temperature = 0.2;
  }

  let res;
  try {
    res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new LlmClientError(`OpenAI request failed: ${message}`, 'LLM_NETWORK_ERROR');
  }

  const text = await res.text();
  if (!res.ok) {
    let detail = text;
    try {
      const parsed = JSON.parse(text);
      detail = parsed?.error?.message ?? text;
    } catch {
      // use raw text
    }
    throw new LlmClientError(detail || `OpenAI HTTP ${res.status}`, 'LLM_PROVIDER_ERROR');
  }

  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new LlmClientError('OpenAI returned non-JSON response', 'LLM_PROVIDER_ERROR');
  }

  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new LlmClientError('OpenAI returned empty completion', 'LLM_PROVIDER_ERROR');
  }

  try {
    return JSON.parse(content);
  } catch {
    throw new LlmClientError('OpenAI returned invalid JSON in completion', 'LLM_PROVIDER_ERROR');
  }
}

module.exports = {
  LlmClientError,
  isLlmEnabled,
  isGpt5FamilyModel,
  completeJson,
};