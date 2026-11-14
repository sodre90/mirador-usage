import type { TurnSample, TurnUsage } from "../mirador/api.ts";

/**
 * What each kind of token costs against an uncached input token. Anthropic's ratios, with a cache write at its
 * five-minute price; other providers' are of the same order, so the plugin weighs tokens with them rather than in dollars.
 */
export const PRICE_RATIO = { input: 1, cachedRead: 0.1, cachedWrite: 1.25, output: 5 };

/** A turn's tokens weighed by what each kind costs, in uncached input tokens. */
export const weightedTokens = ({ inputTokens, outputTokens, cachedReadTokens, cachedWriteTokens }: TurnUsage) =>
  inputTokens * PRICE_RATIO.input + cachedReadTokens * PRICE_RATIO.cachedRead + cachedWriteTokens * PRICE_RATIO.cachedWrite + outputTokens * PRICE_RATIO.output;

/** What a turn's model requests sent, from the cache or not. */
export const promptTokens = ({ inputTokens, cachedReadTokens, cachedWriteTokens }: TurnUsage) => inputTokens + cachedReadTokens + cachedWriteTokens;

export type TurnWithContext = TurnSample & { context: { used: number; size: number } };
export type MeasuredTurn = TurnWithContext & { tokens: TurnUsage };

export const hasContext = (turn: TurnSample): turn is TurnWithContext => turn.context !== null;
export const isMeasured = (turn: TurnSample): turn is MeasuredTurn => turn.tokens !== null && hasContext(turn);

/** The context fell below half of the turn before's: the agent compacted it, or the user cleared it. */
export const compacted = (before: TurnWithContext, turn: TurnWithContext) => turn.context.used < before.context.used / 2;

/** What a rule couldn't weigh: there were no turns, or their agent reported no tokens, no context size or no cache writes. */
export type Missing = "turns" | "tokens" | "context" | "cache-writes";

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
