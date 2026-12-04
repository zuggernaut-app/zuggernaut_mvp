'use strict';

const { completeJson, isGpt5FamilyModel } = require('../services/ai/llmClient');

describe('llmClient', () => {
  const priorEnabled = process.env.LLM_ENABLED;
  const priorKey = process.env.OPENAI_API_KEY;
  const priorModel = process.env.OPENAI_MODEL;

  beforeEach(() => {
    process.env.LLM_ENABLED = 'true';
    process.env.OPENAI_API_KEY = 'test-key';
    global.fetch = jest.fn();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    if (priorEnabled === undefined) delete process.env.LLM_ENABLED;
    else process.env.LLM_ENABLED = priorEnabled;
    if (priorKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = priorKey;
    if (priorModel === undefined) delete process.env.OPENAI_MODEL;
    else process.env.OPENAI_MODEL = priorModel;
  });

  it('isGpt5FamilyModel matches gpt-5 variants', () => {
    expect(isGpt5FamilyModel('gpt-5-nano')).toBe(true);
    expect(isGpt5FamilyModel('gpt-5')).toBe(true);
    expect(isGpt5FamilyModel('gpt-4o-mini')).toBe(false);
  });

  it('completeJson omits temperature for gpt-5 family', async () => {
    process.env.OPENAI_MODEL = 'gpt-5-nano';
    global.fetch.mockResolvedValue({
      ok: true,
      text: async () =>
        JSON.stringify({
          choices: [{ message: { content: '{"ok":true}' } }],
        }),
    });

    await completeJson({ system: 's', user: 'u' });

    const body = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(body.model).toBe('gpt-5-nano');
    expect(body).not.toHaveProperty('temperature');
    expect(body).not.toHaveProperty('max_tokens');
  });

  it('completeJson sends temperature for gpt-4o-mini', async () => {
    process.env.OPENAI_MODEL = 'gpt-4o-mini';
    global.fetch.mockResolvedValue({
      ok: true,
      text: async () =>
        JSON.stringify({
          choices: [{ message: { content: '{"ok":true}' } }],
        }),
    });

    await completeJson({ system: 's', user: 'u' });

    const body = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(body.temperature).toBe(0.2);
  });
});