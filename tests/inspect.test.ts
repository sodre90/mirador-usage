import { describe, expect, test } from "bun:test";
import type { ConversationUsageDetail } from "../mirador/api.ts";
import { inspectDataOf, inspectSummaryText } from "../src/inspect.ts";
import { K, MINUTE, request, turn } from "./samples.ts";

describe("conversation inspection payload", () => {
  test("aggregates turns, compactions, tool bloaters, subagents, keep-warm pings and real spend", () => {
    const detail: ConversationUsageDetail = {
      conversationId: "c1",
      title: "Fix build",
      workspaceId: "w1",
      workspaceName: "mirador",
      agent: "claude",
      profileId: "p1",
      profileName: "Claude Personal",
      kind: "normal",
      createdAt: 0,
      keepCacheWarm: true,
      freeModel: false,
      canCompact: true,
      turns: [
        {
          ...turn({ endedAt: MINUTE, context: 250 * K, windowSize: 1_000 * K, model: "claude-opus-5-5", costSoFar: { amount: 0.4, currency: "USD" }, toolCalls: 4, tokens: { cachedReadTokens: 800 * K, cachedWriteTokens: 50 * K, outputTokens: 4 * K } }),
          promptPreview: "Fix the failing e2e tests",
          topTools: [
            { tool: "Bash", kind: "execute", calls: 3, failed: 1, outputChars: 40_000, durationMs: 8_000 },
            { tool: "Read", kind: "read", calls: 1, failed: 0, outputChars: 10_000, durationMs: 200 },
          ],
        },
        {
          ...turn({ endedAt: 10 * MINUTE, startedAt: 9 * MINUTE, context: 90 * K, windowSize: 1_000 * K, model: "claude-opus-5-5", costSoFar: { amount: 0.55, currency: "USD" }, toolCalls: 1, tokens: { cachedReadTokens: 100 * K, cachedWriteTokens: 20 * K, outputTokens: 2 * K } }),
          promptPreview: "/compact",
          topTools: [{ tool: "Bash", kind: "execute", calls: 1, failed: 0, outputChars: 5_000, durationMs: 1_000 }],
        },
      ],
      subagents: { count: 2, inputTokens: 1_000, outputTokens: 5_000, cachedReadTokens: 100 * K, cachedWriteTokens: 10 * K },
      requests: [
        request({ startedAt: 0, cachedReadTokens: 200 * K, fiveMinutes: 50 * K }),
        request({ startedAt: 5 * MINUTE, cachedReadTokens: 250 * K, fiveMinutes: 200, outputTokens: 5, keptWarm: true }),
      ],
      realSpend: { total: { amount: 0.52, currency: "USD" } },
    };

    const data = inspectDataOf(detail, null, 11 * MINUTE);
    expect(data.totals.compactions).toBe(1);
    expect(data.totals.realSpendUsd).toBe(0.52);
    expect(data.totals.reportedUsd).toBeCloseTo(0.55);
    expect(data.toolBloaters[0]).toMatchObject({ tool: "Bash", calls: 4, failed: 1, outputChars: 45_000 });
    expect(data.keepWarm).toMatchObject({ pings: 1, regularRequests: 1 });
    expect(data.turns[1]?.compacted).toBe(true);
    expect(inspectSummaryText(data)).toContain("$0.52 (gateway)");
    expect(inspectSummaryText(data)).toContain("Top output tool: Bash");
  });
});
