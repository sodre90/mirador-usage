import { expect, test } from "bun:test";
import type { CanvasToolContext, StatuslineContext } from "../mirador/api.ts";
import type { InspectViewData } from "../src/inspect.ts";
import usage from "../host.ts";
import { historyOf, K, MINUTE, turn } from "./samples.ts";

const heavyTurn = turn({ endedAt: Date.now() - MINUTE, context: 150 * K, tokens: { outputTokens: 20 * K, cachedReadTokens: 4_500 * K, cachedWriteTokens: 150 * K } });
const usageHistory = historyOf([heavyTurn]);

test("the meter's hint and the usage_advice tool read the conversation's turns as Mirador gives them", async () => {
  expect(await usage.contextHint?.({ usageHistory } as StatuslineContext)).toMatchObject({ action: "compact", text: expect.stringContaining("re-reads about 150K tokens") });
  const tool = usage.tools.usage_advice!;
  expect(tool).toMatchObject({ onDemand: true, command: { description: "Where this conversation and its profile could spend fewer tokens" } });
  expect(await tool.run({}, { usageHistory } as CanvasToolContext<InspectViewData>)).toContain("Worth changing:\n- Each model request re-reads about 150K tokens of context.");
});
