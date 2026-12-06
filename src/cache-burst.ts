import type { TurnSample } from "../mirador/api.ts";
import { K, MINUTE, priceRatioOf, promptTokens, weightedTokens, type Missing } from "./turns.ts";

/** Turns starting within 4 minutes of the previous turn on the same model should stay inside even a 5-minute cache. */
export const BURST_GAP = 4 * MINUTE;
export const BURST_MIN_PROMPT = 20 * K;
export const BURST_LOW_HIT = 0.5;
export const BURST_MISSES_WORTH_TELLING = 10;
export const BURST_SHARE_WORTH_TELLING = 0.05;

export interface CacheBurstOptions {
  freeModel?: boolean;
}

/**
 * Turns inside an active burst (<4 min gap, same model) where less than half of the prompt came from the cache,
 * suggesting cache invalidation (changing tools/system prompt, load-balanced backends, or disabled caching).
 */
export interface CacheBurstMisses {
  missing: null;
  burstTurns: number;
  misses: number;
  weighted: number;
  wasted: number;
  freeModel: boolean;
  found: boolean;
}

export function cacheBurstMissesOf(turns: TurnSample[], oneHourWriteShare = 0, options: CacheBurstOptions = {}): CacheBurstMisses | { missing: Missing } {
  if (turns.length === 0) return { missing: "turns" };
  if (!turns.some(({ tokens }) => tokens !== null)) return { missing: "tokens" };
  const hasAnyCache = turns.some(({ tokens }) => (tokens?.cachedReadTokens ?? 0) > 0 || (tokens?.cachedWriteTokens ?? 0) > 0);
  if (!hasAnyCache) return { missing: "cache-writes" };

  const freeModel = options.freeModel === true;
  let burstTurns = 0;
  let misses = 0;
  let wasted = 0;
  const weighted = turns.reduce((total, { tokens, model }) => total + (tokens ? weightedTokens(tokens, model, oneHourWriteShare) : 0), 0);

  for (const conversation of Map.groupBy(turns, ({ conversationId }) => conversationId).values()) {
    for (let index = 1; index < conversation.length; index++) {
      const before = conversation[index - 1]!;
      const turn = conversation[index]!;
      if (!turn.tokens || turn.startedAt === null) continue;
      if (before.model && turn.model && before.model !== turn.model) continue;
      const gap = turn.startedAt - before.endedAt;
      if (gap < 0 || gap >= BURST_GAP) continue;
      const prompt = promptTokens(turn.tokens);
      if (prompt < BURST_MIN_PROMPT) continue;
      // Ignore turns that compacted or shrank context dramatically
      if (before.context && turn.context && turn.context.used < before.context.used / 2) continue;

      burstTurns += 1;
      const hitRate = turn.tokens.cachedReadTokens / prompt;
      if (hitRate >= BURST_LOW_HIT) continue;
      misses += 1;
      const ratio = priceRatioOf(turn.model, oneHourWriteShare);
      const uncached = turn.tokens.inputTokens + turn.tokens.cachedWriteTokens;
      const expectedCached = Math.max(0, Math.min(uncached, before.context?.used ?? prompt * 0.8));
      const writeCost = turn.tokens.cachedWriteTokens > 0 ? ratio.cachedWrite : ratio.input;
      wasted += expectedCached * Math.max(0, writeCost - ratio.cachedRead);
    }
  }

  return {
    missing: null,
    burstTurns,
    misses,
    weighted,
    wasted,
    freeModel,
    found: !freeModel && misses >= BURST_MISSES_WORTH_TELLING && weighted > 0 && wasted / weighted >= BURST_SHARE_WORTH_TELLING,
  };
}
