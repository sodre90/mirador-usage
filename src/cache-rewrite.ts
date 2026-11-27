import type { TurnSample } from "../mirador/api.ts";
import { compacted, hasContext, isMeasured, K, MINUTE, missingContextOf, priceRatioOf, weightedTokens, type Missing, type TurnWithContext } from "./turns.ts";

/** The prompt cache's shortest lifetime: a message after a longer break may find the cache gone. */
export const BREAK = 5 * MINUTE;
export const LARGE_CONTEXT = 100 * K;
export const REWRITES_WORTH_TELLING = 5;
export const SHARE_WORTH_TELLING = 0.05;

/**
 * Messages sent after a break that wrote a large context to the cache again, as the cache had expired, and what that
 * cost beyond reading the cache, against what every turn cost, price-weighted.
 */
export interface CacheRewrites {
  missing: null;
  rewrites: number;
  weighted: number;
  wasted: number;
  found: boolean;
}

export function cacheRewritesOf(turns: TurnSample[], oneHourWriteShare = 0): CacheRewrites | { missing: Missing } {
  const missing = missingContextOf(turns) ?? (turns.some(({ tokens }) => (tokens?.cachedWriteTokens ?? 0) > 0) ? null : "cache-writes");
  if (missing) return { missing };
  const rewritten = [...Map.groupBy(turns, ({ conversationId }) => conversationId).values()].flatMap((conversation) =>
    conversation.slice(1).flatMap((turn, index) => {
      const tokens = rewrittenAfterBreak(conversation[index]!, turn);
      return tokens === null ? [] : [{ tokens, ratio: priceRatioOf(turn.model, oneHourWriteShare) }];
    }),
  );
  const weighted = turns.reduce((total, { tokens, model }) => total + (tokens ? weightedTokens(tokens, model, oneHourWriteShare) : 0), 0);
  const wasted = rewritten.reduce((total, { tokens, ratio }) => total + tokens * (ratio.cachedWrite - ratio.cachedRead), 0);
  return {
    missing: null,
    rewrites: rewritten.length,
    weighted,
    wasted,
    found: rewritten.length >= REWRITES_WORTH_TELLING && weighted > 0 && wasted / weighted >= SHARE_WORTH_TELLING,
  };
}

/** The tokens of the context before that the turn wrote to the cache again after a break; null when it didn't. */
function rewrittenAfterBreak(before: TurnSample, turn: TurnSample): number | null {
  if (!hasContext(before) || !isMeasured(turn) || turn.startedAt === null) return null;
  if (turn.startedAt - before.endedAt < BREAK || before.context.used < LARGE_CONTEXT || compacted(before, turn)) return null;
  const rewritten = Math.min(before.context.used, turn.tokens.cachedWriteTokens - Math.max(0, grownBy(before, turn)));
  return rewritten >= before.context.used / 2 ? rewritten : null;
}

const grownBy = (before: TurnWithContext, turn: TurnWithContext) => turn.context.used - before.context.used;
