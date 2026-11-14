import type { CanvasHost } from "./mirador/api.ts";
import { adviceOf, hintOf, reportOf } from "./src/advice.ts";

const usage: CanvasHost = {
  items: {},
  tools: {
    usage_advice: {
      description:
        "Where this conversation and its profile could spend fewer tokens: a large context every request re-reads, and caches written again after breaks, each with what it cost. usage_stats has the plain figures.",
      input: { type: "object", properties: {}, additionalProperties: false },
      onDemand: true,
      command: { description: "Where this conversation and its profile could spend fewer tokens" },
      run: (_input, { usageHistory }) => reportOf(adviceOf(usageHistory, Date.now())),
    },
  },
  guidance: { instructions: "- usage_advice: when the user asks how to spend fewer tokens, or why a conversation costs so much." },
  contextHint: ({ usageHistory }) => hintOf(adviceOf(usageHistory, Date.now())),
};

export default usage;
