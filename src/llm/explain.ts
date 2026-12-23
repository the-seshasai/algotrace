// The one Claude API call behind "Explain". Official SDK, streamed so the answer appears
// as it's written. Server-side fallbacks are on: if the model declines, the API retries
// on a fallback model inside the same request.
import Anthropic from '@anthropic-ai/sdk';
import { EXPLAIN_SYSTEM } from '../analysis/explainPrompt';
import type { ExplainSettings } from './settings';

export type ExplainResult =
  | { ok: true; text: string; model: string }
  | { ok: false; error: string };

export async function explain(
  settings: ExplainSettings,
  prompt: string,
  onText: (soFar: string) => void,
  opts: { signal?: AbortSignal; fetch?: typeof fetch } = {},
): Promise<ExplainResult> {
  if (!settings.apiKey) return { ok: false, error: 'Add your Claude API key on the options page first.' };
  const client = new Anthropic({
    apiKey: settings.apiKey,
    // Use exactly the user's key against the official endpoint; never pick up ambient
    // credentials or a base URL from the environment.
    authToken: null,
    baseURL: 'https://api.anthropic.com',
    // The key belongs to the user and is only sent to api.anthropic.com from their own browser.
    dangerouslyAllowBrowser: true,
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
  });
  let text = '';
  try {
    const stream = client.beta.messages.stream(
      {
        model: settings.model,
        max_tokens: 16000,
        thinking: { type: 'adaptive' },
        output_config: { effort: settings.effort },
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: EXPLAIN_SYSTEM,
        messages: [{ role: 'user', content: prompt }],
      },
      { signal: opts.signal },
    );
    stream.on('text', (delta) => {
      text += delta;
      onText(text);
    });
    const msg = await stream.finalMessage();
    if (msg.stop_reason === 'refusal') {
      // With fallbacks on, a refusal here means every model in the chain declined.
      const d = msg.stop_details?.type === 'refusal' ? msg.stop_details : null;
      return { ok: false, error: `Claude declined to answer${d?.explanation ? `: ${d.explanation}` : '.'}` };
    }
    if (msg.stop_reason === 'max_tokens' && !text) return { ok: false, error: 'The answer was cut off (max_tokens). Try a lower effort.' };
    const final = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
    return { ok: true, text: final || text, model: msg.model };
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return { ok: false, error: 'The API key was rejected. Check it on the options page.' };
    if (e instanceof Anthropic.PermissionDeniedError) return { ok: false, error: "This API key can't use that model." };
    if (e instanceof Anthropic.NotFoundError) return { ok: false, error: `Model "${settings.model}" wasn't found. Check the model name on the options page.` };
    if (e instanceof Anthropic.RateLimitError) return { ok: false, error: 'Rate limited by the Claude API. Try again in a minute.' };
    if (e instanceof Anthropic.APIUserAbortError) return { ok: false, error: 'Cancelled.' };
    if (e instanceof Anthropic.APIConnectionError) return { ok: false, error: "Couldn't reach the Claude API. Check your connection." };
    if (e instanceof Anthropic.APIError) return { ok: false, error: `Claude API error${e.status ? ` ${e.status}` : ''}: ${e.message}` };
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
