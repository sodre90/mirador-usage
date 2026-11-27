import type { TurnSample } from "../mirador/api.ts";
import { compacted, hasContext, isMeasured, K, missingContextOf, priceRatioOf, promptTokens, weightedTokens, type MeasuredTurn, type Missing, type TurnWithContext } from "./turns.ts";

/** About what a compacted conversation's context comes to: the summary, the system prompt and the tools. */
export const COMPACTED_CONTEXT = 30 * K;
export const HEAVY_CONTEXT = 100 * K;
export const REQUESTS_WORTH_COMPACTING = 20;
export const SHARE_WORTH_COMPACTING = 0.2;

/**
 * Every model request re-reads the whole context. Over the turns since the conversation last compacted: what they cost,
 * price-weighted, and how much of it reading a context compacted to about 30K would have saved.
 */
export interface HeavyContext {
  missing: null;
  /** The context the last turn left. */
  context: number;
  /** About how many model requests the turns made: what they sent, over the context each re-read. */
  requests: number;
  weighted: number;
  saved: number;
  compactedBefore: boolean;
  found: boolean;
}

export function heavyContextOf(turns: TurnSample[], oneHourWriteShare = 0): HeavyContext | { missing: Missing } {
  const missing = missingContextOf(turns);
  if (missing) return { missing };
  const withContext = turns.filter(hasContext);
  const lastCompaction = withContext.findLastIndex((turn, index) => index > 0 && compacted(withContext[index - 1]!, turn));
  const sinceCompaction = withContext.slice(lastCompaction + 1).map((turn, index) => ({ turn, before: withContext[lastCompaction + index] }));
  const weighed = sinceCompaction.flatMap(({ turn, before }) => (isMeasured(turn) ? [weighedTurn(turn, before, oneHourWriteShare)] : []));
  const sum = (of: (turn: (typeof weighed)[number]) => number) => weighed.reduce((total, turn) => total + of(turn), 0);
  const context = withContext.at(-1)!.context.used;
  const requests = sum(({ requests }) => requests);
  const weighted = sum(({ weighted }) => weighted);
  const saved = sum(({ saved }) => saved);
  return {
    missing: null,
    context,
    requests,
    weighted,
    saved,
    compactedBefore: lastCompaction >= 0,
    found: context >= HEAVY_CONTEXT && requests >= REQUESTS_WORTH_COMPACTING && weighted > 0 && saved / weighted >= SHARE_WORTH_COMPACTING,
  };
}

/** The context a turn's requests re-read: between what the turn before left and what this one did. */
function weighedTurn(turn: MeasuredTurn, before: TurnWithContext | undefined, oneHourWriteShare: number) {
  const reread = before ? (before.context.used + turn.context.used) / 2 : turn.context.used;
  const weighted = weightedTokens(turn.tokens, turn.model, oneHourWriteShare);
  if (reread === 0) return { requests: 0, weighted, saved: 0 };
  const shareCompactingSaves = Math.max(0, 1 - COMPACTED_CONTEXT / reread);
  return {
    requests: promptTokens(turn.tokens) / reread,
    weighted,
    saved: turn.tokens.cachedReadTokens * shareCompactingSaves * priceRatioOf(turn.model).cachedRead,
  };
}
