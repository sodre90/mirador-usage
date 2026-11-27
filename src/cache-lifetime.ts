import type { ModelRequestSample } from "../mirador/api.ts";
import { K, MINUTE, ONE_HOUR_WRITE, oneHourWriteShareOf, PRICE_RATIO, priceRatioOf, type Missing } from "./turns.ts";

/** The two lifetimes Claude Code can ask of the prompt cache, and the five-minute one kept warm while the user is away. */
export type CachePolicy = "one-hour" | "five-minutes" | "kept-warm";
export const POLICIES: CachePolicy[] = ["one-hour", "five-minutes", "kept-warm"];

const LIFETIME = { "one-hour": 60 * MINUTE, "five-minutes": 5 * MINUTE };
const WRITE_RATIO: Record<CachePolicy, number> = { "one-hour": ONE_HOUR_WRITE, "five-minutes": PRICE_RATIO.cachedWrite, "kept-warm": PRICE_RATIO.cachedWrite };
/** A keep-alive request goes out this long after the last request, and again as long after it, inside the five minutes. */
export const KEEP_WARM_EVERY = 4 * MINUTE + 40_000;
/** About what a keep-alive request costs beside re-reading the cache: its short message, written, and the answer; measured where Mirador sent some. */
export const KEEP_WARM_OVERHEAD = 2 * K;
export const REQUESTS_WORTH_COMPARING = 100;
export const SHARE_WORTH_SWITCHING = 0.05;

/**
 * A profile's model requests replayed with each cache policy: what they would have cost, price-weighted, against the
 * policy it is on, and the keep-alive requests keeping the cache warm would have sent. The keep-alives Mirador sent
 * show it on the kept-warm cache; otherwise its cache writes tell.
 */
export interface CacheLifetime {
  missing: null;
  requests: number;
  current: CachePolicy;
  costs: Record<CachePolicy, number>;
  keepAlives: number;
  cheapest: CachePolicy;
  found: boolean;
}

export function cacheLifetimeOf(sent: ModelRequestSample[]): CacheLifetime | { missing: Missing } {
  const sentToKeepWarm = sent.filter(({ keptWarm }) => keptWarm);
  const requests = sent.filter(({ keptWarm }) => !keptWarm);
  if (requests.length === 0) return { missing: "requests" };
  if (!requests.some((request) => writtenOf(request) > 0)) return { missing: "cache-writes" };
  const overhead = sentToKeepWarm.length > 0 ? sentToKeepWarm.reduce((total, keepAlive) => total + overheadOf(keepAlive), 0) / sentToKeepWarm.length : KEEP_WARM_OVERHEAD;
  const replays = [...Map.groupBy(requests, ({ conversationId }) => conversationId).values()].map((conversation) => replayed(conversation, overhead));
  const costs = costsBy((policy) => replays.reduce((total, { costs }) => total + costs[policy], 0));
  const current: CachePolicy = sentToKeepWarm.length > 0 ? "kept-warm" : oneHourWriteShareOf(requests) >= 0.5 ? "one-hour" : "five-minutes";
  const cheapest = POLICIES.reduce<CachePolicy>((best, policy) => (costs[policy] < costs[best] ? policy : best), current);
  return {
    missing: null,
    requests: requests.length,
    current,
    costs,
    keepAlives: replays.reduce((total, { keepAlives }) => total + keepAlives, 0),
    cheapest,
    found: requests.length >= REQUESTS_WORTH_COMPARING && costs[current] > 0 && savedBy(cheapest, { current, costs }) >= SHARE_WORTH_SWITCHING,
  };
}

/** What switching to a policy would have saved, as a share of what the current one cost; below zero where it costs more. */
export const savedBy = (policy: CachePolicy, { current, costs }: Pick<CacheLifetime, "current" | "costs">) => (costs[current] - costs[policy]) / costs[current];

const costsBy = (costOf: (policy: CachePolicy) => number) => Object.fromEntries(POLICIES.map((policy) => [policy, costOf(policy)])) as Record<CachePolicy, number>;

const writtenOf = ({ cachedWriteTokens }: ModelRequestSample) => cachedWriteTokens.fiveMinutes + cachedWriteTokens.oneHour;
/** What a request sent that the cache can hold: everything but the few tokens after its last cache breakpoint. */
const cacheableOf = (request: ModelRequestSample) => request.cachedReadTokens + writtenOf(request);

/** A request's cost with `fromCache` of what it sent read from the cache and the rest of what the cache can hold written to it. */
function costWith(request: ModelRequestSample, fromCache: number, writeRatio: number) {
  const ratio = priceRatioOf(request.model);
  return request.inputTokens * ratio.input + fromCache * ratio.cachedRead + (cacheableOf(request) - fromCache) * writeRatio + request.outputTokens * ratio.output;
}

/**
 * What a warm cache serves a request: what the request before sent, unless the context was compacted in between or the
 * model changed, whose cache is its own, or what the request read, if more. A request after a break the cache didn't
 * outlive read little.
 */
function warmPrefixOf(request: ModelRequestSample, before: ModelRequestSample) {
  if (request.model !== before.model || cacheableOf(request) < cacheableOf(before) / 2) return request.cachedReadTokens;
  return Math.max(request.cachedReadTokens, Math.min(cacheableOf(before), cacheableOf(request)));
}

/** What a cold cache serves a request: what it read where it found the cache cold, as a prompt others share; nothing where it found it warm. */
const coldPrefixOf = (request: ModelRequestSample, warmPrefix: number) => (request.cachedReadTokens < warmPrefix / 2 ? request.cachedReadTokens : 0);

/** What a keep-alive Mirador sent cost beside re-reading the cache: its message, written to the cache, and its answer. */
const overheadOf = (keepAlive: ModelRequestSample) =>
  keepAlive.inputTokens * PRICE_RATIO.input + writtenOf(keepAlive) * PRICE_RATIO.cachedWrite + keepAlive.outputTokens * PRICE_RATIO.output;

/** Keeping the cache warm is worth it for as many keep-alive requests as cost less than writing what it holds again. */
function keepingWarm(before: ModelRequestSample, overhead: number) {
  const { cachedRead } = priceRatioOf(before.model);
  const cost = cacheableOf(before) * cachedRead + overhead;
  return { cost, most: Math.floor((cacheableOf(before) * (PRICE_RATIO.cachedWrite - cachedRead)) / cost) };
}

/** One conversation's requests, oldest first, each costed after the break since the one before; the first as it was. */
function replayed(requests: ModelRequestSample[], keepAliveOverhead: number) {
  const costs = costsBy(() => 0);
  let keepAlives = 0;
  requests.forEach((request, index) => {
    const before = requests[index - 1];
    if (!before) {
      for (const policy of POLICIES) costs[policy] += costWith(request, request.cachedReadTokens, WRITE_RATIO[policy]);
      return;
    }
    const gap = request.startedAt - before.startedAt;
    const warm = warmPrefixOf(request, before);
    const cold = coldPrefixOf(request, warm);
    const outlived = (lifetime: number, writeRatio: number) => costWith(request, gap <= lifetime ? warm : cold, writeRatio);
    costs["one-hour"] += outlived(LIFETIME["one-hour"], WRITE_RATIO["one-hour"]);
    costs["five-minutes"] += outlived(LIFETIME["five-minutes"], WRITE_RATIO["five-minutes"]);
    if (gap <= LIFETIME["five-minutes"]) {
      costs["kept-warm"] += costWith(request, warm, WRITE_RATIO["kept-warm"]);
      return;
    }
    const { cost, most } = keepingWarm(before, keepAliveOverhead);
    const needed = Math.floor(gap / KEEP_WARM_EVERY);
    const sent = Math.min(needed, most);
    keepAlives += sent;
    costs["kept-warm"] += sent * cost + costWith(request, needed <= most ? warm : cold, WRITE_RATIO["kept-warm"]);
  });
  return { costs, keepAlives };
}
