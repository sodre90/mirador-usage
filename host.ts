import type { CanvasHost } from "./mirador/api.ts";
import { adviceOf, hintOf, reportedAdviceOf, reportOf } from "./src/advice.ts";

const usage: CanvasHost = {
  items: {},
  tools: {
    usage_advice: {
      description:
        "Where this conversation and its profile could spend fewer tokens: a large context every request re-reads, caches written again after breaks, and which prompt cache lifetime costs least, each with what it cost. usage_stats has the plain figures.",
      input: { type: "object", properties: {}, additionalProperties: false },
      onDemand: true,
      command: { description: "Where this conversation and its profile could spend fewer tokens" },
      run: async (_input, { usageHistory }) => reportOf(await reportedAdviceOf(usageHistory, Date.now())),
    },
  },
  guidance: { instructions: "- usage_advice: when the user asks how to spend fewer tokens, or why a conversation costs so much." },
  contextHint: async ({ usageHistory }) => hintOf(await adviceOf(usageHistory, Date.now())),
};

export default usage;
