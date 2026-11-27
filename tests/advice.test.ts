import { describe, expect, test } from "bun:test";
import { adviceOf, hintOf, reportOf, WEEK } from "../src/advice.ts";
import { historyOf, K, MINUTE, turn } from "./samples.ts";

/** About 31 requests re-reading 150K: compacted, they would have cost about 49% less. */
const heavyTurn = (endedAt = MINUTE, context = 150 * K) =>
  turn({ endedAt, context, tokens: { inputTokens: 1 * K, outputTokens: 20 * K, cachedReadTokens: 4_500 * K, cachedWriteTokens: 150 * K } });

/** One request at 150K context: nothing to save by compacting yet. */
const lightTurn = (endedAt = MINUTE, context = 150 * K) => turn({ endedAt, context, tokens: { cachedReadTokens: 150 * K, outputTokens: 2 * K } });

/** `count` conversations that each came back after a 6-minute break to a 150K context written to the cache again. */
const breaks = (count: number) =>
  Array.from({ length: count }, (_, index) => {
    const conversationId = `other-${index}`;
    const before = turn({ conversationId, endedAt: index * 100 * MINUTE, context: 150 * K, tokens: { cachedReadTokens: 1_000 * K, cachedWriteTokens: 5 * K } });
    const startedAt = before.endedAt + 6 * MINUTE;
    return [before, turn({ conversationId, startedAt, endedAt: startedAt + MINUTE, context: 152 * K, tokens: { cachedWriteTokens: 152 * K } })];
  }).flat();

const advised = (conversation: ReturnType<typeof turn>[], profile = conversation) => adviceOf(historyOf(conversation, profile), WEEK);

describe("the context meter's hint", () => {
  test("tells how much compacting would have saved, and offers to compact", () => {
    expect(hintOf(advised([heavyTurn()]))).toEqual({
      text: "Each model request re-reads about 150K tokens of context. Compacted to about 30K, its turns would have cost about 49% less.",
      action: "compact",
    });
  });

  test("tells of the profile's caches written again after breaks, while this conversation's context is large", () => {
    expect(hintOf(advised([lightTurn()], breaks(5)))).toEqual({
      text: "In the last 7 days, 5 messages sent after a break of 5 minutes or more wrote a conversation's whole context to the cache again: about 58% of what this profile's turns cost. Compacting before you step away keeps that write small.",
      action: "compact",
    });
  });

  test("gives the finding that saves the larger share", () => {
    expect(hintOf(advised([heavyTurn()], breaks(5)))?.text).toStartWith("In the last 7 days");
    expect(hintOf(advised([heavyTurn()], [heavyTurn(), ...breaks(1)]))?.text).toStartWith("Each model request");
  });

  test("says nothing under a 100K context, or for an agent that doesn't report its context", () => {
    expect(hintOf(advised([lightTurn(MINUTE, 90 * K)], breaks(5)))).toBeNull();
    expect(hintOf(advised([turn({ endedAt: MINUTE, tokens: { cachedReadTokens: 4_500 * K } })], breaks(5)))).toBeNull();
    expect(hintOf(advised([lightTurn()]))).toBeNull();
  });
});

describe("the usage_advice report", () => {
  test("gives the findings, the larger saving first, with what they are weighed in", () => {
    expect(reportOf(advised([heavyTurn()], [heavyTurn(), ...breaks(5)]))).toBe(
      [
        "Usage advice, from the turns Mirador recorded. Costs are tokens weighed by price: a cache read counts as 0.1 of an uncached input token (0.05 on Opus 5.5 and Sonnet 5.5, 0.025 on Fable 5.1 and 5.2), a cache write as 1.25 and an output token as 5.",
        "",
        "Worth changing:",
        "- Each model request re-reads about 150K tokens of context. Compacted to about 30K, its turns would have cost about 49% less, over about 31 model requests. Compacting the conversation now saves most of that on the turns ahead.",
        "- In the last 7 days, 5 messages sent after a break of 5 minutes or more wrote a conversation's whole context to the cache again, as the cache had expired: about 39% of what this profile's turns cost. Compacting a conversation before you step away keeps that write small.",
      ].join("\n"),
    );
  });

  test("says why each rule found nothing", () => {
    expect(reportOf(advised([lightTurn(MINUTE, 90 * K)], breaks(2))).split("\n\n").slice(1)).toEqual([
      "Nothing worth changing.",
      [
        "Fine as it is:",
        "- Heavy context (this conversation): the context is 90K tokens, under 100K.",
        "- Cache written again after breaks (this profile, last 7 days): 2 times, under 5.",
      ].join("\n"),
    ]);
    const busy = turn({ conversationId: "busy", endedAt: 0, context: 50 * K, tokens: { outputTokens: 4_000 * K } });
    expect(reportOf(advised([lightTurn(MINUTE, 90 * K)], [busy, ...breaks(5)]))).toEndWith(
      "- Cache written again after breaks (this profile, last 7 days): 5 times, about 4% of what its turns cost, under 5%.",
    );
    expect(reportOf(advised([lightTurn()])).split("\n\n")[2]).toStartWith(
      "Fine as it is:\n- Heavy context (this conversation): about 1 model request so far, under 20.",
    );
  });

  test("says what it couldn't measure for the agent", () => {
    const withoutContext = [turn({ endedAt: MINUTE, tokens: { cachedReadTokens: 4_500 * K } })];
    expect(reportOf(advised(withoutContext)).split("\n\n").slice(1)).toEqual([
      "Nothing worth changing.",
      [
        "Not measured:",
        "- Heavy context: not measured for this conversation, as its agent doesn't report the size of its context.",
        "- Cache written again after breaks: not measured for this profile, as its agent doesn't report the size of its context.",
      ].join("\n"),
    ]);
  });
});
