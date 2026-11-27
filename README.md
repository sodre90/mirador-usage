# Usage

A [Mirador](https://github.com/sodre90/mirador) plugin that tells you where your conversations could spend fewer tokens. It reads the turns Mirador records for each conversation (their tokens, context size and timing) with every agent that reports them, and Claude Code's model requests from its transcripts. It never speaks up by itself: its advice waits on the context meter, and in a report you or the agent can ask for.

![The context meter's advice, with Compact now](screenshots/context-advice-light.png)

## What it looks for

- **Heavy context.** Every model request re-reads the whole context. The plugin weighs what the turns since the conversation last compacted cost against what they would have cost with the context compacted to about 30K tokens. It speaks up once the context is 100K tokens or more, the turns made about 20 model requests or more, and compacting would have saved a fifth of their cost or more.
- **Cache written again after breaks.** The prompt cache lasts five minutes, or an hour for Claude Code on a Claude subscription and for profiles that ask for it. A message sent after a longer break can find it gone, and the agent then writes the whole context to the cache again, at 1.25 times the price of an uncached input token (2 times for the one-hour cache) where reading the cache costs a tenth or less. The plugin counts how often that happened on the profile over the last seven days. It tells you once it happened 5 times or more and cost 5% of what the profile's turns cost or more.
- **Prompt cache lifetime.** Claude Code writes to a five-minute or a one-hour cache, which costs more to write but outlives longer breaks. Mirador can also keep the five-minute cache warm while you're away, with a short request every 4 minutes 40 seconds, for as long as those cost less than writing the cache again. The plugin replays the profile's Claude Code model requests of the last seven days with each of the three, leaving out the keep-alives Mirador sent, whose cost it takes as measured. It tells you which costs least, and how to switch to it, once that saves 5% or more over 100 requests or more. Only the report gives it.

Costs are tokens weighed by price, not dollars. A cache read counts as 0.1 of an uncached input token, 0.05 on Opus 5.5 and Sonnet 5.5 and 0.025 on Fable 5.1 and 5.2; a cache write counts as 1.25, or 2 for the one-hour cache, and an output token as 5. These are Anthropic's ratios; other providers' are of the same order.

## Where it shows

- **The context meter.** While the conversation's context is 100K tokens or more, the meter's tooltip ends with the finding that saves the most. Where the agent has `/compact`, a click on the meter opens the advice with **Compact now**, which sends `/compact` once the agent's turn ends.
- **`/usage:usage_advice`.** It runs from the slash menu without the agent hearing of it. The report shows above the composer until you dismiss it. For each rule it gives the finding, why it found nothing, or what the agent doesn't report.
- **The `usage_advice` tool.** The agent can read the same report when you ask it how to spend fewer tokens. Claude Code with tool search on loads it only when it looks for it.

![The report /usage:usage_advice shows above the composer](screenshots/usage-advice-light.png)

## Agents

| Agent | Heavy context | Cache written again | Cache lifetime |
|---|---|---|---|
| Claude Code | Yes | Yes | Yes |
| Codex | Yes | Not yet: OpenAI bills no cache writes, so an expired cache shows as uncached input | No: Mirador reads model requests only from Claude Code's transcripts |
| opencode | Yes | When its provider reports cache writes | No |
| pi | Yes | When its provider reports cache writes | No |
| antigravity | No: it doesn't report the size of its context | No | No |

The report says which of these it couldn't measure for the conversation's agent.

Needs Mirador's plugin API 26, which brought Claude Code's model requests to plugins; API 22 brought each conversation's turns, and advice on the context meter.

## Develop

```bash
bun install
bun run typecheck
bun run test     # unit tests of the rules and the advice
scripts/e2e.sh   # e2e in a Mirador test host from MIRADOR_DIR, with Mirador's Playwright
MIRADOR_SCREENSHOTS=1 scripts/e2e.sh e2e/screenshots.spec.ts                            # retakes the light screenshots
MIRADOR_SCREENSHOTS=1 SCREENSHOT_SCHEME=dark scripts/e2e.sh e2e/screenshots.spec.ts     # and the dark ones
```

`MIRADOR_DIR` is Mirador's checkout, by default `../visualized-claude-sessions`.
