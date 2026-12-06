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

const MODEL_OVERRIDES: { named: RegExp; cachedRead?: number; output?: number }[] = [
  { named: /(?:fable|mythos)-5-[12]\b/i, cachedRead: 0.025 },
  { named: /(?:opus|sonnet)-5-5\b/i, cachedRead: 0.05 },
  { named: /\bgemini-/i, cachedRead: 0.1, output: 6 },
  { named: /\bgpt-|\bo[134](?:-|\b)/i, cachedRead: 0.1, output: 4 },
  { named: /\bdeepseek/i, cachedRead: 0.1, output: 2 },
];

/**
 * The ratios a turn's model is priced at, its cache writes priced by the share of them that last an hour; a model the
 * plugin doesn't know, or none reported, at Anthropic's usual ones.
 */
export function priceRatioOf(model: string | null, oneHourWriteShare = 0): PriceRatio {
  const override = model === null ? undefined : MODEL_OVERRIDES.find(({ named }) => named.test(model));
  return {
    input: PRICE_RATIO.input,
    cachedRead: override?.cachedRead ?? PRICE_RATIO.cachedRead,
    cachedWrite: PRICE_RATIO.cachedWrite + (ONE_HOUR_WRITE - PRICE_RATIO.cachedWrite) * oneHourWriteShare,
    output: override?.output ?? PRICE_RATIO.output,
  };
}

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

export const K = 1_000;
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** Default post-compaction target on 200K–450K windows. */
export const DEFAULT_COMPACTED_CONTEXT = 30 * K;
/** Default post-compaction target on 500K+ (1M-class) windows when not enough compactions have been observed yet. */
export const LARGE_WINDOW_COMPACTED_CONTEXT = 85 * K;
export const LARGE_WINDOW_SIZE = 500 * K;

/** Median post-compaction context observed across a profile's turns, or null when fewer than 2 compactions were seen. */
export function observedCompactionTargetOf(turns: TurnSample[]): number | null {
  const afters: number[] = [];
  for (const conversation of Map.groupBy(turns, ({ conversationId }) => conversationId).values()) {
    const withContext = conversation.filter(hasContext);
    for (let index = 1; index < withContext.length; index++) {
      if (compacted(withContext[index - 1]!, withContext[index]!)) {
        afters.push(withContext[index]!.context.used);
      }
    }
  }
  if (afters.length < 2) return null;
  afters.sort((a, b) => a - b);
  const mid = Math.floor(afters.length / 2);
  const median = afters.length % 2 === 1 ? afters[mid]! : (afters[mid - 1]! + afters[mid]!) / 2;
  return Math.max(20 * K, Math.min(180 * K, Math.round(median / (5 * K)) * (5 * K)));
}

/** Realistic post-compaction context target given the model's window size and any observed compaction history. */
export function compactedTargetFor(windowSize: number, observedMedian: number | null): number {
  if (observedMedian !== null) return observedMedian;
  return windowSize >= LARGE_WINDOW_SIZE ? LARGE_WINDOW_COMPACTED_CONTEXT : DEFAULT_COMPACTED_CONTEXT;
}

/** Per-turn reported cost delta in USD (or null where the agent didn't report USD cost). */
export function turnCostDeltas(turns: TurnSample[]): (number | null)[] {
  let last: { amount: number; currency: string } | null = null;
  return turns.map(({ costSoFar }) => {
    if (!costSoFar) return null;
    const delta = !last || last.currency !== costSoFar.currency || costSoFar.amount < last.amount ? costSoFar.amount : costSoFar.amount - last.amount;
    last = costSoFar;
    return costSoFar.currency === "USD" ? delta : null;
  });
}

/** Sum of reported USD cost deltas across turns grouped by conversation; null when no turn reported USD. */
export function reportedUsdOf(turns: TurnSample[]): number | null {
  let sum = 0;
  let sawAny = false;
  for (const conversation of Map.groupBy(turns, ({ conversationId }) => conversationId).values()) {
    for (const delta of turnCostDeltas(conversation)) {
      if (delta !== null) {
        sum += delta;
        sawAny = true;
      }
    }
  }
  return sawAny ? sum : null;
}

/**
 * What a rule couldn't weigh: there were no turns, or their agent reported no tokens, no context size or no cache
 * activity, or its model requests/plan limits aren't available.
 */
export type Missing = "turns" | "tokens" | "context" | "cache-writes" | "requests" | "plan-limits";

/** Why turns can't be weighed for context: none ended, none reported tokens, or none the context; null when some can. */
export function missingContextOf(turns: TurnSample[]): Missing | null {
  if (turns.length === 0) return "turns";
  if (!turns.some(({ tokens }) => tokens !== null)) return "tokens";
  if (!turns.some(hasContext)) return "context";
  return null;
}
