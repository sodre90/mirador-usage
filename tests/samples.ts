import type { TurnSample, TurnUsage, UsageHistory } from "../mirador/api.ts";

export const K = 1_000;
export const MINUTE = 60_000;

/** A turn of conversation c1 that took a minute, on a 200K window, without tokens, context or model unless given. */
export function turn({
  conversationId = "c1",
  endedAt,
  startedAt = endedAt - MINUTE,
  tokens = null,
  context = null,
  model = null,
}: {
  conversationId?: string;
  endedAt: number;
  startedAt?: number | null;
  tokens?: Partial<TurnUsage> | null;
  context?: number | null;
  model?: string | null;
}): TurnSample {
  return {
    conversationId,
    startedAt,
    endedAt,
    model,
    tokens: tokens && { inputTokens: 0, outputTokens: 0, cachedReadTokens: 0, cachedWriteTokens: 0, ...tokens },
    toolCalls: null,
    context: context === null ? null : { used: context, size: 200 * K },
    costSoFar: null,
  };
}

export const historyOf = (conversation: TurnSample[], profile: TurnSample[] = conversation): UsageHistory => ({
  turns: (since = 0) => conversation.filter(({ endedAt }) => endedAt >= since),
  profileTurns: (since) => profile.filter(({ endedAt }) => endedAt >= since),
});
