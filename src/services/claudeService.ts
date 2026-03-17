// src/services/claudeService.ts
// Anthropic Claude API integration for the Sandbox
// Uses Vite dev proxy (/api/claude → api.anthropic.com) to avoid CORS issues.

const STORAGE_KEY = 'jansa_claude_api_key';
const MODEL_KEY = 'jansa_claude_model';

// ─── Available Models ───────────────────────────────────────────────────────

export const CLAUDE_MODELS = [
  { id: 'claude-sonnet-4-5-20250929', label: 'Claude Sonnet 4.5', description: 'Fast & capable — recommended' },
  { id: 'claude-opus-4-5-20251101',   label: 'Claude Opus 4.5',   description: 'Most capable' },
] as const;

export const DEFAULT_CLAUDE_MODEL = 'claude-sonnet-4-5-20250929';

// ─── API Key Management ─────────────────────────────────────────────────────

export function getClaudeApiKey(): string | null {
  return localStorage.getItem(STORAGE_KEY);
}

export function setClaudeApiKey(key: string): void {
  localStorage.setItem(STORAGE_KEY, key.trim());
}

export function clearClaudeApiKey(): void {
  localStorage.removeItem(STORAGE_KEY);
}

export function hasClaudeApiKey(): boolean {
  const key = getClaudeApiKey();
  return !!key && key.length > 10;
}

export function getClaudeModel(): string {
  return localStorage.getItem(MODEL_KEY) || DEFAULT_CLAUDE_MODEL;
}

export function setClaudeModel(model: string): void {
  localStorage.setItem(MODEL_KEY, model);
}

// ─── Types ──────────────────────────────────────────────────────────────────

export interface ClaudeMessage {
  role: 'user' | 'assistant';
  content: string | ClaudeContentBlock[];
}

export interface ClaudeContentBlock {
  type: 'text' | 'image';
  text?: string;
  source?: {
    type: 'base64';
    media_type: string;
    data: string;
  };
}

export interface ClaudeResponse {
  content: string;
  error?: string;
}

// ─── API Call ───────────────────────────────────────────────────────────────

/**
 * Send a message to Claude via the Vite proxy.
 * The proxy forwards /api/claude/messages → https://api.anthropic.com/v1/messages
 */
export async function sendClaudeMessage(
  systemPrompt: string,
  messages: ClaudeMessage[],
  apiKey: string,
  model?: string,
): Promise<ClaudeResponse> {
  const selectedModel = model || getClaudeModel();

  try {
    const response = await fetch('/api/claude/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: selectedModel,
        max_tokens: 4096,
        system: systemPrompt,
        messages,
      }),
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      const errObj = errorData as { error?: { message?: string; type?: string } };
      const errorMsg = errObj?.error?.message;

      if (response.status === 401) {
        return { content: '', error: 'Invalid Claude API key. Please check your key in settings.' };
      }
      if (response.status === 429) {
        return { content: '', error: 'Rate limit exceeded. Please wait a moment and try again.' };
      }
      if (response.status === 529) {
        return { content: '', error: 'Claude is temporarily overloaded. Please try again.' };
      }
      return { content: '', error: errorMsg || `API error (${response.status})` };
    }

    const data = await response.json();
    const result = data as {
      content?: Array<{ type: string; text?: string }>;
    };

    const textBlocks = result.content?.filter(b => b.type === 'text') ?? [];
    const content = textBlocks.map(b => b.text ?? '').join('\n');

    return { content };
  } catch (err) {
    if (err instanceof TypeError && err.message.includes('fetch')) {
      return { content: '', error: 'Network error. Check your connection or that the dev server is running.' };
    }
    return { content: '', error: `Unexpected error: ${(err as Error).message}` };
  }
}

/**
 * Test the Claude API key with a minimal request.
 */
export async function testClaudeApiKey(apiKey: string): Promise<{ valid: boolean; error?: string }> {
  const result = await sendClaudeMessage(
    'Respond with exactly: ok',
    [{ role: 'user', content: 'Say ok' }],
    apiKey,
  );
  if (result.error) return { valid: false, error: result.error };
  return { valid: true };
}
