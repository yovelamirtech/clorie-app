// Google Gemini API provider. Everything Gemini-specific (endpoint, auth header, JSON schema format,
// response parsing, error mapping) lives here, so another provider can replace this file.
import type { Clarification, LibraryItem, MealType } from '../types';
import { MEAL_TYPES, type MealHint } from '../utils/meals';
import { CLASSIFY_PROMPT, buildClassifyMessage, validateClassification } from './classify';
import { PORTION_PROMPT, type PortionFood, buildPortionMessage, validatePortions } from './portionRatio';
import {
  type MealOption,
  RECOMMEND_PROMPT,
  type RecommendRequest,
  buildRecommendMessage,
  validateRecommendations,
} from './recommend';
import {
  AiError,
  type AiErrorKind,
  type ApiConfig,
  type Correction,
  type FoodResult,
  type HttpRequest,
  SYSTEM_PROMPT,
  buildUserMessage,
  invalid,
  validateResult,
} from './food';

// Best model first; when it's rate-limited or overloaded, the request falls back to the
// next one. There's no 3.8 Flash-Lite yet, so the fallback is the 3.5 generation's Flash-Lite
// (ai.google.dev/gemini-api/docs/models, checked 2026-10).
export const MODEL_CHAIN = ['gemini-3.8-flash', 'gemini-3.5-flash-lite'] as const;

/** Failures that move a direct request to the next model in MODEL_CHAIN (the relay does the same). */
export const FALL_BACK_ON: ReadonlySet<AiErrorKind> = new Set<AiErrorKind>(['rate_limit', 'overloaded', 'server']);

export const PROVIDER = {
  id: 'gemini',
  name: 'Gemini',
  defaultModel: MODEL_CHAIN[0],
  keyLabel: 'מפתח Gemini API',
  keyPlaceholder: 'AIza...',
  keyUrl: 'https://aistudio.google.com/apikey',
  keyUrlLabel: 'aistudio.google.com',
};

const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

const FREE_TIER_MESSAGE = 'עברת את מגבלת השכבה החינמית של Gemini. כדאי לנסות שוב בעוד דקה.';

type GeminiError = {
  error?: { code?: number; message?: string; status?: string; details?: { reason?: string }[] };
};

/** Accept "gemini-x" or "models/gemini-x". */
const modelId = (m: string) => m.trim().replace(/^models\//, '');

/** The next model in MODEL_CHAIN after `model`, or undefined if it's the last one (or not in the chain). */
export function nextModelInChain(model: string): string | undefined {
  const idx = MODEL_CHAIN.findIndex((m) => m === modelId(model));
  return idx >= 0 && idx < MODEL_CHAIN.length - 1 ? MODEL_CHAIN[idx + 1] : undefined;
}

/** Map a non-2xx Gemini response to an AiError. */
function httpError(httpStatus: number, bodyText: string): AiError {
  let err: GeminiError['error'] = {};
  try {
    err = (JSON.parse(bodyText) as GeminiError).error ?? {};
  } catch {
    /* non-JSON error body */
  }
  const status = err.status ?? '';
  const message = err.message ?? '';
  const reason = err.details?.find((d) => d.reason)?.reason ?? '';
  const detail = [status, message].filter(Boolean).join(': ') || `HTTP ${httpStatus}`;

  if (httpStatus === 429 || status === 'RESOURCE_EXHAUSTED') return new AiError('rate_limit', detail, FREE_TIER_MESSAGE);
  // Google answers a bad key with 400 API_KEY_INVALID, and a key without access with 403.
  if (httpStatus === 401 || httpStatus === 403 || reason.startsWith('API_KEY') || /api key/i.test(message)) {
    return new AiError('auth', detail);
  }
  if (httpStatus === 404) return new AiError('model', detail);
  if (httpStatus === 503 || status === 'UNAVAILABLE') return new AiError('overloaded', detail);
  if (httpStatus >= 500) return new AiError('server', detail);
  return new AiError('bad_request', detail);
}

const authHeaders = (apiKey: string) => {
  if (!apiKey.trim()) throw new AiError('no_key');
  return { 'x-goog-api-key': apiKey.trim() };
};

/** Send a request from the browser. Returns the HTTP status and body text; throws AiError('network'). */
async function send(req: { url: string; method: string; headers: Record<string, string>; body?: string }) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new AiError('network');
  try {
    const res = await fetch(req.url, { method: req.method, headers: req.headers, body: req.body });
    return { status: res.status, body: await res.text() };
  } catch (e) {
    throw new AiError('network', String(e));
  }
}

/** "בדיקת חיבור": list the models, and make sure the configured one is available to this key. */
export async function testConnection(cfg: ApiConfig): Promise<void> {
  const res = await send({ url: `${BASE_URL}/models?pageSize=1000`, method: 'GET', headers: authHeaders(cfg.apiKey) });
  if (res.status < 200 || res.status >= 300) throw httpError(res.status, res.body);
  let data: { models?: { name: string }[] };
  try {
    data = JSON.parse(res.body);
  } catch (e) {
    throw new AiError('invalid', String(e));
  }
  const wanted = `models/${modelId(cfg.model)}`;
  if (data.models && !data.models.some((m) => m.name === wanted)) {
    throw new AiError('model', `${wanted} is not in the model list for this key`);
  }
}

// OpenAPI-subset schema for generationConfig.responseSchema: one flat object, no oneOf.
const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    status: { type: 'STRING', enum: ['ok', 'needs_clarification'] },
    questions: {
      type: 'ARRAY',
      description: 'Only when status is "needs_clarification". 1-4 questions.',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' },
          question: { type: 'STRING', description: 'Short question in Hebrew' },
          options: { type: 'ARRAY', items: { type: 'STRING' }, description: '2-4 short answer options in Hebrew, or empty for an open question' },
        },
        required: ['id', 'question', 'options'],
        propertyOrdering: ['id', 'question', 'options'],
      },
    },
    title: { type: 'STRING', description: 'Only when status is "ok". Hebrew, up to 5 words.' },
    mealType: { type: 'STRING', enum: [...MEAL_TYPES], description: 'Only when status is "ok".' },
    items: {
      type: 'ARRAY',
      description: 'Only when status is "ok".',
      items: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING' },
          quantity: { type: 'STRING' },
          calories: { type: 'INTEGER' },
          protein: { type: 'NUMBER' },
          assumption: { type: 'STRING' },
          libraryItemId: { type: 'STRING', nullable: true },
          variantId: { type: 'STRING', nullable: true, description: "The matched library item's variant, if it has variants." },
          newVariantLabel: { type: 'STRING', description: 'Only for a matched library item with variants, when this is a version it lacks.' },
          margin: { type: 'INTEGER', description: 'Safety margin in percent (0, 5, 10 or 15), not included in calories.' },
          saveToLibrary: { type: 'BOOLEAN' },
          libraryName: { type: 'STRING', description: 'Only when saveToLibrary is true.' },
          libraryUnit: { type: 'STRING', description: 'Only when saveToLibrary is true.' },
          libraryVariant: { type: 'STRING', description: 'Only when saveToLibrary is true, for a food that comes in versions.' },
          caloriesPerUnit: { type: 'INTEGER', description: 'Only when saveToLibrary is true or newVariantLabel is set.' },
          proteinPerUnit: { type: 'NUMBER', description: 'Only when saveToLibrary is true or newVariantLabel is set.' },
          caloriesStated: { type: 'BOOLEAN', description: 'Only when saveToLibrary is true or newVariantLabel is set.' },
        },
        required: ['name', 'quantity', 'calories', 'protein', 'margin'],
        propertyOrdering: [
          'name', 'quantity', 'calories', 'protein', 'assumption', 'libraryItemId', 'variantId', 'newVariantLabel', 'margin',
          'saveToLibrary', 'libraryName', 'libraryUnit', 'libraryVariant', 'caloriesPerUnit', 'proteinPerUnit', 'caloriesStated',
        ],
      },
    },
  },
  required: ['status'],
  propertyOrdering: ['status', 'questions', 'title', 'mealType', 'items'],
};

type GenerateResponse = {
  promptFeedback?: { blockReason?: string };
  candidates?: {
    finishReason?: string;
    content?: { parts?: { text?: string; thought?: boolean }[] };
  }[];
};

const BLOCKED_FINISH = new Set(['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'RECITATION']);

/** A generateContent request: system prompt, one user message, JSON output in the given schema. */
function generateRequest(cfg: ApiConfig, system: string, user: string, schema: object): HttpRequest {
  return {
    url: `${BASE_URL}/models/${encodeURIComponent(modelId(cfg.model))}:generateContent`,
    headers: { ...authHeaders(cfg.apiKey), 'content-type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: schema,
        // Thinking tokens count toward this limit, so leave plenty of room.
        maxOutputTokens: 8192,
      },
    }),
  };
}

/** The generateContent request for a food description, ready to send directly or through the relay. */
export function buildAnalyzeRequest(
  cfg: ApiConfig,
  text: string,
  library: LibraryItem[],
  hint: MealHint,
  answers?: Clarification[],
  correction?: Correction,
): HttpRequest {
  return generateRequest(cfg, SYSTEM_PROMPT, buildUserMessage(text, library, hint, answers, correction), RESPONSE_SCHEMA);
}

/** The JSON object a generateContent answer carries. Throws AiError. status 0 = no answer (network). */
function parseGenerateResponse(status: number, bodyText: string): unknown {
  if (status === 0) throw new AiError('network', bodyText);
  if (status < 200 || status >= 300) throw httpError(status, bodyText);
  let data: GenerateResponse;
  try {
    data = JSON.parse(bodyText) as GenerateResponse;
  } catch (e) {
    throw new AiError('invalid', String(e));
  }

  if (data.promptFeedback?.blockReason) throw new AiError('refusal', data.promptFeedback.blockReason);
  const candidate = data.candidates?.[0];
  if (!candidate) invalid('no candidates');
  if (candidate.finishReason && BLOCKED_FINISH.has(candidate.finishReason)) throw new AiError('refusal', candidate.finishReason);
  if (candidate.finishReason === 'MAX_TOKENS') invalid('response truncated (MAX_TOKENS)');

  // parts[0] is the answer; skip thought parts in case a model returns them.
  const raw = candidate.content?.parts?.find((p) => !p.thought && typeof p.text === 'string')?.text;
  if (!raw) invalid('empty response');
  try {
    return JSON.parse(raw);
  } catch {
    invalid('response is not valid JSON');
  }
}

/** Turn the HTTP answer to buildAnalyzeRequest into a result. Throws AiError. status 0 = no answer (network). */
export function parseAnalyzeResponse(
  status: number,
  bodyText: string,
  library: LibraryItem[],
  answers?: Clarification[],
): FoodResult {
  const result = validateResult(parseGenerateResponse(status, bodyText), library);
  if (answers?.length && result.status === 'needs_clarification') invalid('asked again after answers');
  return result;
}

/**
 * Requests for the configured model and, when it's in MODEL_CHAIN, every model after it — in that
 * order. The relay tries them in sequence, moving to the next on a rate-limit or overload, so a request
 * that waits on the relay gets the same fallback the direct (in-app) path does.
 */
export function buildAnalyzeRequestChain(
  cfg: ApiConfig,
  text: string,
  library: LibraryItem[],
  hint: MealHint,
  answers?: Clarification[],
  correction?: Correction,
): HttpRequest[] {
  return requestChain(cfg, (c) => buildAnalyzeRequest(c, text, library, hint, answers, correction));
}

/** `build` for the configured model and, when it's in MODEL_CHAIN, every model after it, in that order. */
function requestChain(cfg: ApiConfig, build: (cfg: ApiConfig) => HttpRequest): HttpRequest[] {
  const models = [cfg.model];
  for (let next = nextModelInChain(cfg.model); next; next = nextModelInChain(next)) models.push(next);
  return models.map((model) => build({ ...cfg, model }));
}

export async function analyzeFood(
  cfg: ApiConfig,
  text: string,
  library: LibraryItem[],
  hint: MealHint,
  answers?: Clarification[],
  correction?: Correction,
): Promise<FoodResult> {
  const res = await send({ method: 'POST', ...buildAnalyzeRequest(cfg, text, library, hint, answers, correction) });
  return parseAnalyzeResponse(res.status, res.body, library, answers);
}

/**
 * Send a generateContent request directly from the browser. On a rate limit or overload, step down MODEL_CHAIN
 * and retry right away, for this call only (like the add flow does for food analysis).
 */
async function generateWithFallback(cfg: ApiConfig, system: string, user: string, schema: object): Promise<unknown> {
  let model = cfg.model;
  for (;;) {
    try {
      const res = await send({ method: 'POST', ...generateRequest({ ...cfg, model }, system, user, schema) });
      return parseGenerateResponse(res.status, res.body);
    } catch (e) {
      const next = e instanceof AiError && FALL_BACK_ON.has(e.kind) ? nextModelInChain(model) : undefined;
      if (!next) throw e;
      model = next;
    }
  }
}

const CLASSIFY_SCHEMA = {
  type: 'OBJECT',
  properties: {
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' },
          mealTypes: { type: 'ARRAY', items: { type: 'STRING', enum: [...MEAL_TYPES] } },
        },
        required: ['id', 'mealTypes'],
        propertyOrdering: ['id', 'mealTypes'],
      },
    },
  },
  required: ['items'],
};

/** Ask which meals each library item fits. Returns item id → meal types (items it skipped are missing). */
export async function classifyMeals(cfg: ApiConfig, items: LibraryItem[]): Promise<Map<string, MealType[]>> {
  const parsed = await generateWithFallback(cfg, CLASSIFY_PROMPT, buildClassifyMessage(items), CLASSIFY_SCHEMA);
  return validateClassification(parsed, items);
}

/** classifyMeals as a fallback chain for the relay. */
export function buildClassifyRequestChain(cfg: ApiConfig, items: LibraryItem[]): HttpRequest[] {
  return requestChain(cfg, (c) => generateRequest(c, CLASSIFY_PROMPT, buildClassifyMessage(items), CLASSIFY_SCHEMA));
}

/** The relay's answer to buildClassifyRequestChain. Throws AiError. */
export function parseClassifyResponse(status: number, bodyText: string, items: LibraryItem[]): Map<string, MealType[]> {
  return validateClassification(parseGenerateResponse(status, bodyText), items);
}

const RECOMMEND_SCHEMA = {
  type: 'OBJECT',
  properties: {
    options: {
      type: 'ARRAY',
      description: '3-5 options.',
      items: {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING' },
          items: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                name: { type: 'STRING' },
                quantity: { type: 'STRING' },
                calories: { type: 'INTEGER' },
                protein: { type: 'NUMBER' },
                libraryItemId: { type: 'STRING', nullable: true },
              },
              required: ['name', 'quantity', 'calories', 'protein'],
              propertyOrdering: ['name', 'quantity', 'calories', 'protein', 'libraryItemId'],
            },
          },
          note: { type: 'STRING' },
        },
        required: ['title', 'items'],
        propertyOrdering: ['title', 'items', 'note'],
      },
    },
  },
  required: ['options'],
};

/** Meal suggestions within a calorie budget, sent directly (the user is waiting for them). */
export async function recommendMeals(cfg: ApiConfig, req: RecommendRequest): Promise<MealOption[]> {
  const parsed = await generateWithFallback(cfg, RECOMMEND_PROMPT, buildRecommendMessage(req), RECOMMEND_SCHEMA);
  return validateRecommendations(parsed, req.library);
}

/** recommendMeals as a fallback chain for the relay. */
export function buildRecommendRequestChain(cfg: ApiConfig, req: RecommendRequest): HttpRequest[] {
  return requestChain(cfg, (c) => generateRequest(c, RECOMMEND_PROMPT, buildRecommendMessage(req), RECOMMEND_SCHEMA));
}

/** The relay's answer to buildRecommendRequestChain. Throws AiError. */
export function parseRecommendResponse(status: number, bodyText: string, library: LibraryItem[]): MealOption[] {
  return validateRecommendations(parseGenerateResponse(status, bodyText), library);
}

const PORTION_SCHEMA = {
  type: 'OBJECT',
  properties: {
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' },
          amount: { type: 'NUMBER', description: "In the food's own unit." },
        },
        required: ['id', 'amount'],
        propertyOrdering: ['id', 'amount'],
      },
    },
  },
  required: ['items'],
};

/**
 * How much of each food goes into a usual serving of them together, in each food's own unit (item id →
 * amount). Sent directly: the user is waiting for it, and it's asked once per set of foods.
 */
export async function typicalPortions(cfg: ApiConfig, foods: PortionFood[]): Promise<Map<string, number>> {
  const parsed = await generateWithFallback(cfg, PORTION_PROMPT, buildPortionMessage(foods), PORTION_SCHEMA);
  return validatePortions(parsed, foods);
}
