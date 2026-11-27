import type { ContextHint, UsageHistory } from "../mirador/api.ts";
import { cacheLifetimeOf, KEEP_WARM_EVERY, POLICIES, REQUESTS_WORTH_COMPARING, savedBy, SHARE_WORTH_SWITCHING, type CacheLifetime, type CachePolicy } from "./cache-lifetime.ts";
import { BREAK, cacheRewritesOf, REWRITES_WORTH_TELLING, SHARE_WORTH_TELLING, type CacheRewrites } from "./cache-rewrite.ts";
import { COMPACTED_CONTEXT, HEAVY_CONTEXT, heavyContextOf, REQUESTS_WORTH_COMPACTING, SHARE_WORTH_COMPACTING, type HeavyContext } from "./heavy-context.ts";
import { DAY, MINUTE, oneHourWriteShareOf, type Missing } from "./turns.ts";

export const WEEK = 7 * DAY;

export interface Advice {
  /** Over this conversation's turns. */
  heavyContext: HeavyContext | { missing: Missing };
  /** Over the last seven days of turns on this conversation's profile. */
  cacheRewrites: CacheRewrites | { missing: Missing };
  /** Over the last seven days of model requests on this conversation's profile; only the report replays them. */
  cacheLifetime?: CacheLifetime | { missing: Missing };
}

/**
 * The advice the context meter shows, from this conversation's turns and its profile's. The conversation's own cache
 * writes tell how long its profile's last: its environment sets that.
 */
export async function adviceOf(history: UsageHistory, now: number): Promise<Advice> {
  const oneHourWriteShare = oneHourWriteShareOf(await history.requests());
  return {
    heavyContext: heavyContextOf(history.turns(), oneHourWriteShare),
    cacheRewrites: cacheRewritesOf(history.profileTurns(now - WEEK), oneHourWriteShare),
  };
}

/** The advice the report gives: the meter's, and the profile's requests replayed with each cache lifetime. */
export async function reportedAdviceOf(history: UsageHistory, now: number): Promise<Advice> {
  const [advice, requests] = await Promise.all([adviceOf(history, now), history.profileRequests(now - WEEK)]);
  return { ...advice, cacheLifetime: cacheLifetimeOf(requests) };
}

interface Finding {
  share: number;
  hint: string;
  report: string;
}

const tokens = (count: number) => (count >= 1_000_000 ? `${(count / 1_000_000).toFixed(1)}M` : `${Math.round(count / 1_000)}K`);
const percent = (share: number) => `${Math.round(share * 100)}%`;
const turnsSinceCompaction = ({ compactedBefore }: HeavyContext) => (compactedBefore ? "the turns since it last compacted" : "its turns");
const counted = (count: number, thing: string) => `${count.toLocaleString("en-US")} ${thing}${count === 1 ? "" : "s"}`;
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

const POLICY_WORDS: Record<CachePolicy, string> = {
  "one-hour": "the one-hour prompt cache",
  "five-minutes": "the five-minute prompt cache",
  "kept-warm": "the five-minute prompt cache kept warm",
};

const SWITCH_WORDS: Record<CachePolicy, string> = {
  "one-hour": "set ENABLE_PROMPT_CACHING_1H=1 in the profile's environment",
  "five-minutes": "set CLAUDE_CODE_PROMPT_CACHE_TTL=5m in the profile's environment",
  "kept-warm": "turn on Keep the prompt cache warm in the profile's settings",
};

const sentence = (words: string) => `${words[0]!.toUpperCase()}${words.slice(1)}.`;

const switchWords = ({ current, cheapest }: CacheLifetime) =>
  sentence(current === "kept-warm" ? `turn off Keep the prompt cache warm in the profile's settings, and ${SWITCH_WORDS[cheapest]}` : SWITCH_WORDS[cheapest]);

const KEEP_WARM_WORDS = `a request every ${Math.floor(KEEP_WARM_EVERY / MINUTE)} minutes ${(KEEP_WARM_EVERY % MINUTE) / 1_000} seconds while you're away`;

function cacheLifetimeFinding(rule: CacheLifetime): Finding {
  const keptWarm = rule.cheapest === "kept-warm" ? `, with ${KEEP_WARM_WORDS} (about ${rule.keepAlives.toLocaleString("en-US")} of them),` : "";
  const report = `In the last 7 days, this profile's ${counted(rule.requests, "model request")} would have cost about ${percent(savedBy(rule.cheapest, rule))} less on ${POLICY_WORDS[rule.cheapest]}${keptWarm} than on ${POLICY_WORDS[rule.current]} it uses. ${switchWords(rule)}`;
  return { share: savedBy(rule.cheapest, rule), hint: report, report };
}

const findingsOf = ({ heavyContext, cacheRewrites, cacheLifetime }: Advice) =>
  [
    heavyContext.missing === null && heavyContext.found ? heavyContextFinding(heavyContext) : null,
    cacheRewrites.missing === null && cacheRewrites.found ? cacheRewritesFinding(cacheRewrites) : null,
    cacheLifetime && cacheLifetime.missing === null && cacheLifetime.found ? cacheLifetimeFinding(cacheLifetime) : null,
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
  requests: "Mirador reads model requests only from Claude Code's transcripts",
};

function heavyContextQuiet(rule: HeavyContext) {
  const lead = "Heavy context (this conversation):";
  if (rule.context < HEAVY_CONTEXT) return `${lead} the context is ${tokens(rule.context)} tokens, under ${tokens(HEAVY_CONTEXT)}.`;
  if (rule.requests < REQUESTS_WORTH_COMPACTING) return `${lead} about ${requests(rule)} ${rule.compactedBefore ? "since it last compacted" : "so far"}, under ${REQUESTS_WORTH_COMPACTING}.`;
  return `${lead} compacting would have saved about ${percent(rule.weighted > 0 ? rule.saved / rule.weighted : 0)} of what ${turnsSinceCompaction(rule)} cost, under ${percent(SHARE_WORTH_COMPACTING)}.`;
}

function cacheLifetimeQuiet(rule: CacheLifetime) {
  const lead = "Prompt cache lifetime (this profile, last 7 days):";
  if (rule.requests < REQUESTS_WORTH_COMPARING) return `${lead} ${counted(rule.requests, "model request")}, under ${REQUESTS_WORTH_COMPARING}.`;
  const against = (policy: CachePolicy) => {
    const saved = savedBy(policy, rule);
    return `about ${percent(Math.abs(saved))} ${saved >= 0 ? "less" : "more"}`;
  };
  const [other, last] = POLICIES.filter((policy) => policy !== rule.current) as [CachePolicy, CachePolicy];
  return `${lead} over ${counted(rule.requests, "model request")}, ${POLICY_WORDS[other]} would have cost ${against(other)} than ${POLICY_WORDS[rule.current]} it uses, and ${POLICY_WORDS[last]} ${against(last)}, under ${percent(SHARE_WORTH_SWITCHING)}.`;
}

function cacheRewritesQuiet(rule: CacheRewrites) {
  const lead = `Cache written again after breaks (this profile, last 7 days): ${counted(rule.rewrites, "time")}`;
  if (rule.rewrites < REWRITES_WORTH_TELLING) return `${lead}, under ${REWRITES_WORTH_TELLING}.`;
  return `${lead}, about ${percent(rule.weighted > 0 ? rule.wasted / rule.weighted : 0)} of what its turns cost, under ${percent(SHARE_WORTH_TELLING)}.`;
}

/** The report the usage_advice tool gives the agent, or the user from the slash menu. */
export function reportOf(advice: Advice): string {
  const { heavyContext, cacheRewrites, cacheLifetime } = advice;
  const findings = findingsOf(advice).map(({ report }) => `- ${report}`);
  const quiet = [
    heavyContext.missing === null && !heavyContext.found ? heavyContextQuiet(heavyContext) : null,
    cacheRewrites.missing === null && !cacheRewrites.found ? cacheRewritesQuiet(cacheRewrites) : null,
    cacheLifetime && cacheLifetime.missing === null && !cacheLifetime.found ? cacheLifetimeQuiet(cacheLifetime) : null,
  ].flatMap((line) => (line ? [`- ${line}`] : []));
  const unmeasured = [
    heavyContext.missing === null ? null : `- Heavy context: not measured for this conversation, as ${MISSING_WORDS[heavyContext.missing]}.`,
    cacheRewrites.missing === null ? null : `- Cache written again after breaks: not measured for this profile, as ${MISSING_WORDS[cacheRewrites.missing]}.`,
    !cacheLifetime || cacheLifetime.missing === null ? null : `- Prompt cache lifetime: not compared for this profile, as ${MISSING_WORDS[cacheLifetime.missing]}.`,
  ].flatMap((line) => line ?? []);
  return [
    "Usage advice, from the turns Mirador recorded and Claude Code's model requests. Costs are tokens weighed by price: a cache read counts as 0.1 of an uncached input token (0.05 on Opus 5.5 and Sonnet 5.5, 0.025 on Fable 5.1 and 5.2), a cache write as 1.25 (2 for the one-hour cache) and an output token as 5.",
    findings.length > 0 ? ["Worth changing:", ...findings].join("\n") : "Nothing worth changing.",
    quiet.length > 0 ? ["Fine as it is:", ...quiet].join("\n") : null,
    unmeasured.length > 0 ? ["Not measured:", ...unmeasured].join("\n") : null,
  ]
    .filter((section) => section !== null)
    .join("\n\n");
}
