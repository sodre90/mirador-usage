import type { ContextHint, UsageHistory } from "../mirador/api.ts";
import { BREAK, cacheRewritesOf, REWRITES_WORTH_TELLING, SHARE_WORTH_TELLING, type CacheRewrites } from "./cache-rewrite.ts";
import { COMPACTED_CONTEXT, HEAVY_CONTEXT, heavyContextOf, REQUESTS_WORTH_COMPACTING, SHARE_WORTH_COMPACTING, type HeavyContext } from "./heavy-context.ts";
import { DAY, MINUTE, type Missing } from "./turns.ts";

export const WEEK = 7 * DAY;

export interface Advice {
  /** Over this conversation's turns. */
  heavyContext: HeavyContext | { missing: Missing };
  /** Over the last seven days of turns on this conversation's profile. */
  cacheRewrites: CacheRewrites | { missing: Missing };
}

export const adviceOf = (history: UsageHistory, now: number): Advice => ({
  heavyContext: heavyContextOf(history.turns()),
  cacheRewrites: cacheRewritesOf(history.profileTurns(now - WEEK)),
});

interface Finding {
  share: number;
  hint: string;
  report: string;
}

const tokens = (count: number) => (count >= 1_000_000 ? `${(count / 1_000_000).toFixed(1)}M` : `${Math.round(count / 1_000)}K`);
const percent = (share: number) => `${Math.round(share * 100)}%`;
const turnsSinceCompaction = ({ compactedBefore }: HeavyContext) => (compactedBefore ? "the turns since it last compacted" : "its turns");
const counted = (count: number, thing: string) => `${count} ${thing}${count === 1 ? "" : "s"}`;
const requests = ({ requests }: HeavyContext) => counted(Math.round(requests), "model request");
const BREAK_WORDS = `a break of ${BREAK / MINUTE} minutes or more`;

function heavyContextFinding(rule: HeavyContext): Finding {
  const rereads = `Each model request re-reads about ${tokens(rule.context)} tokens of context.`;
  const saving = `Compacted to about ${tokens(COMPACTED_CONTEXT)}, ${turnsSinceCompaction(rule)} would have cost about ${percent(rule.saved / rule.weighted)} less`;
  return {
    share: rule.saved / rule.weighted,
    hint: `${rereads} ${saving}.`,
    report: `${rereads} ${saving}, over about ${requests(rule)}. Compacting the conversation now saves most of that on the turns ahead.`,
  };
}

function cacheRewritesFinding(rule: CacheRewrites): Finding {
  const what = `${counted(rule.rewrites, "message")} sent after ${BREAK_WORDS} wrote a conversation's whole context to the cache again`;
  const share = `about ${percent(rule.wasted / rule.weighted)} of what this profile's turns cost`;
  return {
    share: rule.wasted / rule.weighted,
    hint: `In the last 7 days, ${what}: ${share}. Compacting before you step away keeps that write small.`,
    report: `In the last 7 days, ${what}, as the cache had expired: ${share}. Compacting a conversation before you step away keeps that write small.`,
  };
}

const findingsOf = ({ heavyContext, cacheRewrites }: Advice) =>
  [
    heavyContext.missing === null && heavyContext.found ? heavyContextFinding(heavyContext) : null,
    cacheRewrites.missing === null && cacheRewrites.found ? cacheRewritesFinding(cacheRewrites) : null,
  ]
    .filter((finding) => finding !== null)
    .toSorted((a, b) => b.share - a.share);

/** The top finding, while this conversation's context is large enough for compacting it to help. */
export function hintOf(advice: Advice): ContextHint | null {
  const { heavyContext } = advice;
  if (heavyContext.missing !== null || heavyContext.context < HEAVY_CONTEXT) return null;
  const [top] = findingsOf(advice);
  return top ? { text: top.hint, action: "compact" } : null;
}

const MISSING_WORDS: Record<Missing, string> = {
  turns: "no turn has ended yet",
  tokens: "its agent reported no tokens for its turns",
  context: "its agent doesn't report the size of its context",
  "cache-writes": "its agent reports no writes to the prompt cache",
};

function heavyContextQuiet(rule: HeavyContext) {
  const lead = "Heavy context (this conversation):";
  if (rule.context < HEAVY_CONTEXT) return `${lead} the context is ${tokens(rule.context)} tokens, under ${tokens(HEAVY_CONTEXT)}.`;
  if (rule.requests < REQUESTS_WORTH_COMPACTING) return `${lead} about ${requests(rule)} ${rule.compactedBefore ? "since it last compacted" : "so far"}, under ${REQUESTS_WORTH_COMPACTING}.`;
  return `${lead} compacting would have saved about ${percent(rule.weighted > 0 ? rule.saved / rule.weighted : 0)} of what ${turnsSinceCompaction(rule)} cost, under ${percent(SHARE_WORTH_COMPACTING)}.`;
}

function cacheRewritesQuiet(rule: CacheRewrites) {
  const lead = `Cache written again after breaks (this profile, last 7 days): ${counted(rule.rewrites, "time")}`;
  if (rule.rewrites < REWRITES_WORTH_TELLING) return `${lead}, under ${REWRITES_WORTH_TELLING}.`;
  return `${lead}, about ${percent(rule.weighted > 0 ? rule.wasted / rule.weighted : 0)} of what its turns cost, under ${percent(SHARE_WORTH_TELLING)}.`;
}

/** The report the usage_advice tool gives the agent, or the user from the slash menu. */
export function reportOf(advice: Advice): string {
  const { heavyContext, cacheRewrites } = advice;
  const findings = findingsOf(advice).map(({ report }) => `- ${report}`);
  const quiet = [
    heavyContext.missing === null && !heavyContext.found ? heavyContextQuiet(heavyContext) : null,
    cacheRewrites.missing === null && !cacheRewrites.found ? cacheRewritesQuiet(cacheRewrites) : null,
  ].flatMap((line) => (line ? [`- ${line}`] : []));
  const unmeasured = [
    heavyContext.missing === null ? null : `- Heavy context: not measured for this conversation, as ${MISSING_WORDS[heavyContext.missing]}.`,
    cacheRewrites.missing === null ? null : `- Cache written again after breaks: not measured for this profile, as ${MISSING_WORDS[cacheRewrites.missing]}.`,
  ].flatMap((line) => line ?? []);
  return [
    "Usage advice, from the turns Mirador recorded. Costs are tokens weighed by price: a cache read counts as 0.1 of an uncached input token (0.05 on Opus 5.5 and Sonnet 5.5, 0.025 on Fable 5.1 and 5.2), a cache write as 1.25 and an output token as 5.",
    findings.length > 0 ? ["Worth changing:", ...findings].join("\n") : "Nothing worth changing.",
    quiet.length > 0 ? ["Fine as it is:", ...quiet].join("\n") : null,
    unmeasured.length > 0 ? ["Not measured:", ...unmeasured].join("\n") : null,
  ]
    .filter((section) => section !== null)
    .join("\n\n");
}
