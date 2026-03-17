// src/services/openaiService.ts
// OpenAI API integration — direct browser calls (no backend required)

const STORAGE_KEY = 'takt_openai_api_key';
const MODEL_STORAGE_KEY = 'takt_openai_model';
const API_URL = 'https://api.openai.com/v1/chat/completions';

// ─── Available Models ───────────────────────────────────────────────────────

export const AVAILABLE_MODELS = [
  { id: 'gpt-4o', label: 'GPT-4o', description: 'Recommended — best quality' },
  { id: 'gpt-4o-mini', label: 'GPT-4o Mini', description: 'Recommended — fast & smart' },
  { id: 'gpt-4-turbo', label: 'GPT-4 Turbo', description: 'Good quality' },
  { id: 'gpt-4', label: 'GPT-4', description: 'Good quality, slower' },
  { id: 'gpt-3.5-turbo', label: 'GPT-3.5 Turbo', description: 'Not recommended — poor at structured output' },
  { id: 'o1', label: 'o1', description: 'Reasoning model' },
  { id: 'o1-mini', label: 'o1 Mini', description: 'Fast reasoning' },
  { id: 'o3-mini', label: 'o3 Mini', description: 'Latest reasoning' },
] as const;

export const DEFAULT_MODEL = 'gpt-4o';

// ─── API Key Management ─────────────────────────────────────────────────────

export function getApiKey(): string | null {
  return localStorage.getItem(STORAGE_KEY);
}

export function setApiKey(key: string): void {
  localStorage.setItem(STORAGE_KEY, key.trim());
}

export function clearApiKey(): void {
  localStorage.removeItem(STORAGE_KEY);
}

export function hasApiKey(): boolean {
  const key = getApiKey();
  return !!key && key.length > 10;
}

// ─── Model Selection ────────────────────────────────────────────────────────

export function getSelectedModel(): string {
  return localStorage.getItem(MODEL_STORAGE_KEY) || DEFAULT_MODEL;
}

export function setSelectedModel(model: string): void {
  localStorage.setItem(MODEL_STORAGE_KEY, model);
}

// ─── Types ──────────────────────────────────────────────────────────────────

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface OpenAIResponse {
  content: string;
  error?: string;
}

// ─── API Calls ──────────────────────────────────────────────────────────────

/**
 * Send a chat completion request to OpenAI.
 * @param messages  Full message history (system + user + assistant turns)
 * @param apiKey    User's OpenAI API key
 * @param model     Model to use (default: saved selection or gpt-4o)
 */
export async function sendChatCompletion(
  messages: ChatMessage[],
  apiKey: string,
  model?: string,
): Promise<OpenAIResponse> {
  const selectedModel = model || getSelectedModel();

  // o1/o3 models don't support system messages or temperature — adapt
  const isReasoningModel = selectedModel.startsWith('o1') || selectedModel.startsWith('o3');

  let apiMessages = messages;
  if (isReasoningModel) {
    // Convert system messages to user messages for reasoning models
    apiMessages = messages.map(m =>
      m.role === 'system' ? { ...m, role: 'user' as const } : m
    );
  }

  try {
    const body: Record<string, unknown> = {
      model: selectedModel,
      messages: apiMessages,
      max_tokens: 4096,
    };

    // Reasoning models don't support temperature
    if (!isReasoningModel) {
      body.temperature = 0.3;
    }

    const response = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      const errorMsg = (errorData as { error?: { message?: string } })?.error?.message;

      if (response.status === 401) {
        return { content: '', error: 'Invalid API key. Please check your key in settings.' };
      }
      if (response.status === 429) {
        return { content: '', error: 'Rate limit exceeded. Please wait a moment and try again.' };
      }
      if (response.status === 404) {
        return { content: '', error: `Model "${selectedModel}" not available on your account. Try a different model.` };
      }
      if (response.status === 503 || response.status === 500) {
        return { content: '', error: 'OpenAI service is temporarily unavailable. Please try again.' };
      }
      return { content: '', error: errorMsg || `API error (${response.status})` };
    }

    const data = await response.json();
    const content = (data as {
      choices?: Array<{ message?: { content?: string } }>;
    })?.choices?.[0]?.message?.content ?? '';

    return { content };
  } catch (err) {
    if (err instanceof TypeError && err.message.includes('fetch')) {
      return { content: '', error: 'Network error. Please check your internet connection.' };
    }
    return { content: '', error: `Unexpected error: ${(err as Error).message}` };
  }
}

/**
 * Test the API key with a minimal request using the selected model.
 */
export async function testApiKey(apiKey: string): Promise<{ valid: boolean; error?: string }> {
  const result = await sendChatCompletion(
    [{ role: 'user', content: 'Say "ok"' }],
    apiKey,
  );
  if (result.error) return { valid: false, error: result.error };
  return { valid: true };
}
