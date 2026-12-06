import { describe, expect, test } from "bun:test";
import { cacheLifetimeOf, KEEP_WARM_EVERY, turnCacheLifetimeOf, type CacheLifetime } from "../src/cache-lifetime.ts";
import { K, MINUTE, request, turn } from "./samples.ts";

/** A conversation on Opus 5.5 that wrote a 100K context to the one-hour cache, then came back after `breakMinutes` to read it and write 1K more. */
const cameBackAfter = (breakMinutes: number, conversationId = "c1") => [
  request({ conversationId, startedAt: 0, oneHour: 100 * K }),
  request({ conversationId, startedAt: breakMinutes * MINUTE, cachedReadTokens: 100 * K, oneHour: 1 * K }),
];

const compared = (requests: ReturnType<typeof request>[]) => cacheLifetimeOf(requests) as CacheLifetime;

describe("comparing the prompt cache's lifetimes", () => {
  test("keeps a cache warm through a half-hour break with six keep-alive requests, cheaper than the one-hour cache", () => {
    const rule = compared(cameBackAfter(30));
    expect(rule).toMatchObject({ missing: null, requests: 2, current: "one-hour", keepAlives: 6, cheapest: "kept-warm", found: false });
    expect(rule.costs["one-hour"]).toBeCloseTo(100 * K * 2 + (100 * K * 0.05 + 1 * K * 2));
    expect(rule.costs["five-minutes"]).toBeCloseTo(100 * K * 1.25 + 101 * K * 1.25);
    expect(rule.costs["kept-warm"]).toBeCloseTo(100 * K * 1.25 + 6 * (100 * K * 0.05 + 2 * K) + (100 * K * 0.05 + 1 * K * 1.25));
  });

  test("gives up keeping it warm where writing it again costs less, and the five-minute cache is then cheapest", () => {
    const rule = compared(cameBackAfter(120));
    expect(rule).toMatchObject({ keepAlives: 17, cheapest: "five-minutes" });
    expect(rule.costs["one-hour"]).toBeCloseTo(100 * K * 2 + 101 * K * 2);
    expect(rule.costs["kept-warm"]).toBeCloseTo(100 * K * 1.25 + 17 * (100 * K * 0.05 + 2 * K) + 101 * K * 1.25);
  });

  test("finds it worth switching over a hundred requests or more, from the lifetime most cache writes had", () => {
    const halfHourBreaks = Array.from({ length: 60 }, (_, index) => cameBackAfter(30, `c${index}`)).flat();
    expect(compared(halfHourBreaks)).toMatchObject({ requests: 120, current: "one-hour", cheapest: "kept-warm", keepAlives: 360, found: true });
    const onFiveMinutes = halfHourBreaks.map(({ cachedWriteTokens, ...rest }) => ({ ...rest, cachedWriteTokens: { fiveMinutes: cachedWriteTokens.oneHour, oneHour: 0 } }));
    expect(compared(onFiveMinutes)).toMatchObject({ current: "five-minutes", cheapest: "kept-warm", found: true });
  });

  test("reads from the cache what a request read after its context was compacted, not what the request before sent", () => {
    const compacting = [
      request({ startedAt: 0, cachedReadTokens: 100 * K, oneHour: 1 * K }),
      request({ startedAt: 30 * MINUTE, cachedReadTokens: 10 * K, oneHour: 20 * K }),
    ];
    expect(compared(compacting).costs["kept-warm"]).toBeCloseTo(100 * K * 0.05 + 1 * K * 1.25 + 6 * (101 * K * 0.05 + 2 * K) + (10 * K * 0.05 + 20 * K * 1.25));
  });

  test("reads from the cache only what a request read after the conversation switched models, as each model's cache is its own", () => {
    const switching = [
      request({ startedAt: 0, cachedReadTokens: 100 * K, oneHour: 1 * K }),
      request({ startedAt: 2 * MINUTE, model: "claude-fable-5-2", cachedReadTokens: 5 * K, oneHour: 96 * K }),
    ];
    expect(compared(switching).costs["five-minutes"]).toBeCloseTo(100 * K * 0.05 + 1 * K * 1.25 + (5 * K * 0.025 + 96 * K * 1.25));
  });

  test("takes a profile Mirador kept warm as on the kept-warm cache, replaying its own requests and pricing keep-alives as measured", () => {
    const keepAlive = (startedAt: number) => request({ startedAt, inputTokens: 10, cachedReadTokens: 100 * K, fiveMinutes: 100, outputTokens: 5, keptWarm: true });
    const keptWarm = [
      request({ startedAt: 0, fiveMinutes: 100 * K }),
      ...Array.from({ length: 6 }, (_, index) => keepAlive((index + 1) * KEEP_WARM_EVERY)),
      request({ startedAt: 30 * MINUTE, cachedReadTokens: 100 * K, fiveMinutes: 1 * K }),
    ];
    const rule = compared(keptWarm);
    expect(rule).toMatchObject({ requests: 2, current: "kept-warm", keepAlives: 6 });
    const measuredOverhead = 10 + 100 * 1.25 + 5 * 5;
    expect(rule.costs["kept-warm"]).toBeCloseTo(100 * K * 1.25 + 6 * (100 * K * 0.05 + measuredOverhead) + (100 * K * 0.05 + 1 * K * 1.25));
  });

  test("has nothing to compare for an agent whose requests Mirador can't read, or that wrote no cache", () => {
    expect(cacheLifetimeOf([])).toEqual({ missing: "requests" });
    expect(cacheLifetimeOf([request({ startedAt: 0, inputTokens: 5 * K })])).toEqual({ missing: "cache-writes" });
  });

  test("compares five-minute vs kept-warm at turn granularity for non-Claude agents, skipping room turns", () => {
    const turns = Array.from({ length: 12 }, (_, index) => {
      const cid = `pi-${index}`;
      const t0 = index * 90 * MINUTE;
      return [
        turn({ conversationId: cid, endedAt: t0, context: 180 * K, model: "gpt-6.1-sol", tokens: { cachedReadTokens: 180 * K, cachedWriteTokens: 5 * K, outputTokens: 1 * K } }),
        turn({
          conversationId: cid,
          startedAt: t0 + 15 * MINUTE,
          endedAt: t0 + 16 * MINUTE,
          context: 185 * K,
          model: "gpt-6.1-sol",
          tokens: { cachedWriteTokens: 185 * K, outputTokens: 1 * K },
        }),
      ];
    }).flat();
    const res = turnCacheLifetimeOf(turns, { keepCacheWarm: false });
    expect(res).toMatchObject({ missing: null, source: "turns", current: "five-minutes", cheapest: "kept-warm", found: true });

    // Rooms aren't kept warm, so room breaks shouldn't recommend turning keep-warm on
    const roomTurns = turns.map((t) => ({ ...t, conversationKind: "room" as const }));
    const roomRes = turnCacheLifetimeOf(roomTurns, { keepCacheWarm: false });
    expect(roomRes).toMatchObject({ missing: null, keepAlives: 0, found: false });
  });
});
