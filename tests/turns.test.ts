import { describe, expect, test } from "bun:test";
import { oneHourWriteShareOf, priceRatioOf, weightedTokens } from "../src/turns.ts";
import { request } from "./samples.ts";

describe("price ratios", () => {
  test("price cache reads by the turn's model, as Anthropic does", () => {
    expect(priceRatioOf("claude-opus-5-5").cachedRead).toBe(0.05);
    expect(priceRatioOf("claude-sonnet-5-5").cachedRead).toBe(0.05);
    expect(priceRatioOf("claude-fable-5-2").cachedRead).toBe(0.025);
    expect(priceRatioOf("claude-mythos-5-1").cachedRead).toBe(0.025);
    expect(priceRatioOf("cloudera-gateway/claude-opus-5-5").cachedRead).toBe(0.05);
  });

  test("price older and unknown models, and turns with no model, at a tenth", () => {
    expect(priceRatioOf("claude-opus-5").cachedRead).toBe(0.1);
    expect(priceRatioOf("claude-fable-5").cachedRead).toBe(0.1);
    expect(priceRatioOf("claude-haiku-5-5").cachedRead).toBe(0.1);
    expect(priceRatioOf("deepseek-v4.1-flash").cachedRead).toBe(0.1);
    expect(priceRatioOf(null)).toEqual({ input: 1, cachedRead: 0.1, cachedWrite: 1.25, output: 5 });
  });

  test("weigh a turn's tokens at its model's ratios", () => {
    const tokens = { inputTokens: 100, outputTokens: 10, cachedReadTokens: 1_000, cachedWriteTokens: 40 };
    expect(weightedTokens(tokens, "claude-opus-5-5")).toBe(100 + 1_000 * 0.05 + 40 * 1.25 + 10 * 5);
    expect(weightedTokens(tokens, null)).toBe(100 + 1_000 * 0.1 + 40 * 1.25 + 10 * 5);
  });

  test("price cache writes by the share of them that last an hour, which cost 2", () => {
    expect(priceRatioOf("claude-opus-5-5", 1).cachedWrite).toBe(2);
    expect(priceRatioOf("claude-opus-5-5", 0.5).cachedWrite).toBe(1.625);
    const tokens = { inputTokens: 0, outputTokens: 0, cachedReadTokens: 0, cachedWriteTokens: 40 };
    expect(weightedTokens(tokens, null, 1)).toBe(80);
  });

  test("take the share of one-hour writes from a conversation's requests, none where they wrote nothing", () => {
    const requests = [request({ startedAt: 0, oneHour: 3_000 }), request({ startedAt: 1, fiveMinutes: 1_000 }), request({ startedAt: 2, cachedReadTokens: 9_000 })];
    expect(oneHourWriteShareOf(requests)).toBe(0.75);
    expect(oneHourWriteShareOf([request({ startedAt: 0, inputTokens: 10 })])).toBe(0);
    expect(oneHourWriteShareOf([])).toBe(0);
  });
});
