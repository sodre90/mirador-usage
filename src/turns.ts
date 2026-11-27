import type { ModelRequestSample, TurnSample, TurnUsage } from "../mirador/api.ts";

/** What each kind of token costs against an uncached input token. */
export interface PriceRatio {
  input: number;
  cachedRead: number;
  cachedWrite: number;
  output: number;
}

/**
 * Anthropic's ratios, with a cache write at its five-minute price; other providers' are of the same order, so the plugin
 * weighs tokens with them rather than in dollars.
 */
export const PRICE_RATIO: PriceRatio = { input: 1, cachedRead: 0.1, cachedWrite: 1.25, output: 5 };
/** What a write to the one-hour cache costs, against an uncached input token. */
export const ONE_HOUR_WRITE = 2;

/** Models whose cache reads cost less than a tenth of an uncached input token, as Anthropic prices them. */
const CHEAPER_CACHE_READS: { named: RegExp; cachedRead: number }[] = [
  { named: /(?:fable|mythos)-5-[12]\b/, cachedRead: 0.025 },
  { named: /(?:opus|sonnet)-5-5\b/, cachedRead: 0.05 },
];

/**
 * The ratios a turn's model is priced at, its cache writes priced by the share of them that last an hour; a model the
 * plugin doesn't know, or none reported, at Anthropic's usual ones.
 */
export const priceRatioOf = (model: string | null, oneHourWriteShare = 0): PriceRatio => ({
  ...PRICE_RATIO,
  cachedRead: CHEAPER_CACHE_READS.find(({ named }) => model !== null && named.test(model))?.cachedRead ?? PRICE_RATIO.cachedRead,
  cachedWrite: PRICE_RATIO.cachedWrite + (ONE_HOUR_WRITE - PRICE_RATIO.cachedWrite) * oneHourWriteShare,
});

/** A turn's tokens weighed by what each kind costs on its model, in uncached input tokens. */
export const weightedTokens = ({ inputTokens, outputTokens, cachedReadTokens, cachedWriteTokens }: TurnUsage, model: string | null, oneHourWriteShare = 0) => {
  const ratio = priceRatioOf(model, oneHourWriteShare);
  return inputTokens * ratio.input + cachedReadTokens * ratio.cachedRead + cachedWriteTokens * ratio.cachedWrite + outputTokens * ratio.output;
};

/**
 * The share of the cache writes of a conversation's model requests that last an hour: Claude Code on a Claude
 * subscription writes only those, and its profile's environment can ask for either; none for requests that wrote none.
 */
export function oneHourWriteShareOf(requests: ModelRequestSample[]): number {
  const oneHour = requests.reduce((total, { cachedWriteTokens }) => total + cachedWriteTokens.oneHour, 0);
  const all = requests.reduce((total, { cachedWriteTokens }) => total + cachedWriteTokens.oneHour + cachedWriteTokens.fiveMinutes, 0);
  return all > 0 ? oneHour / all : 0;
}

/** What a turn's model requests sent, from the cache or not. */
export const promptTokens = ({ inputTokens, cachedReadTokens, cachedWriteTokens }: TurnUsage) => inputTokens + cachedReadTokens + cachedWriteTokens;

export type TurnWithContext = TurnSample & { context: { used: number; size: number } };
export type MeasuredTurn = TurnWithContext & { tokens: TurnUsage };

export const hasContext = (turn: TurnSample): turn is TurnWithContext => turn.context !== null;
export const isMeasured = (turn: TurnSample): turn is MeasuredTurn => turn.tokens !== null && hasContext(turn);

/** The context fell below half of the turn before's: the agent compacted it, or the user cleared it. */
export const compacted = (before: TurnWithContext, turn: TurnWithContext) => turn.context.used < before.context.used / 2;

/**
 * What a rule couldn't weigh: there were no turns, or their agent reported no tokens, no context size or no cache
 * writes, or its model requests can't be read.
 */
export type Missing = "turns" | "tokens" | "context" | "cache-writes" | "requests";

/** Why turns can't be weighed for context: none ended, none reported tokens, or none the context; null when some can. */
export function missingContextOf(turns: TurnSample[]): Missing | null {
  if (turns.length === 0) return "turns";
  if (!turns.some(({ tokens }) => tokens !== null)) return "tokens";
  if (!turns.some(hasContext)) return "context";
  return null;
}

export const K = 1_000;
export const MINUTE = 60_000;
export const DAY = 24 * 60 * MINUTE;
