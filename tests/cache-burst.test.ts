import { describe, expect, test } from "bun:test";
import { cacheBurstMissesOf } from "../src/cache-burst.ts";
import { K, MINUTE, turn } from "./samples.ts";

describe("cache misses inside a burst", () => {
  test("flags >=10 consecutive turns <4 min apart on the same model reading <50% from cache", () => {
    const turns = [
      turn({ endedAt: 0, context: 120 * K, model: "claude-opus-5-5", tokens: { cachedReadTokens: 100 * K, cachedWriteTokens: 20 * K } }),
      ...Array.from({ length: 12 }, (_, i) => {
        const start = (i + 1) * 2 * MINUTE;
        return turn({
          startedAt: start,
          endedAt: start + 30_000,
          context: 125 * K,
          model: "claude-opus-5-5",
          tokens: { cachedReadTokens: 10 * K, cachedWriteTokens: 115 * K, outputTokens: 1 * K },
        });
      }),
    ];
    const res = cacheBurstMissesOf(turns);
    expect(res).toMatchObject({ missing: null, burstTurns: 12, misses: 12, found: true });
    expect(cacheBurstMissesOf(turns, 0, { freeModel: true })).toMatchObject({ freeModel: true, found: false });
  });

  test("ignores model switches, compactions, breaks >=4m, and healthy cache hits", () => {
    const base = turn({ endedAt: 0, context: 120 * K, model: "claude-opus-5-5", tokens: { cachedReadTokens: 120 * K } });
    const goodHit = turn({ startedAt: MINUTE, endedAt: 2 * MINUTE, context: 125 * K, model: "claude-opus-5-5", tokens: { cachedReadTokens: 120 * K, cachedWriteTokens: 5 * K } });
    const switchedModel = turn({ startedAt: 3 * MINUTE, endedAt: 4 * MINUTE, context: 125 * K, model: "claude-haiku-5-5", tokens: { cachedWriteTokens: 125 * K } });
    const longBreak = turn({ startedAt: 10 * MINUTE, endedAt: 11 * MINUTE, context: 125 * K, model: "claude-haiku-5-5", tokens: { cachedWriteTokens: 125 * K } });
    const res = cacheBurstMissesOf([base, goodHit, switchedModel, longBreak]);
    expect(res).toMatchObject({ missing: null, burstTurns: 1, misses: 0, found: false });
  });
});
