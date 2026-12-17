// The active AI provider. To switch providers, point these exports at another module with the same API.
export {
  FALL_BACK_ON,
  MODEL_CHAIN,
  PROVIDER,
  analyzeFood,
  buildAnalyzeRequest,
  buildAnalyzeRequestChain,
  buildClassifyRequestChain,
  buildRecommendRequestChain,
  classifyMeals,
  nextModelInChain,
  parseAnalyzeResponse,
  parseClassifyResponse,
  parseRecommendResponse,
  recommendMeals,
  testConnection,
  typicalPortions,
} from './gemini';
export {
  AiError,
  MAX_CORRECTIONS,
  MAX_CORRECTION_LENGTH,
  type AiErrorKind,
  type Correction,
  type FoodResult, type HttpRequest, type Question } from './food';
export { OVER_TARGET_BUDGET, type MealOption, type RecommendRequest } from './recommend';
export type { PortionFood } from './portionRatio';
