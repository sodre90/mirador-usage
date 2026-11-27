import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { helpers, startHostWithThisPlugin, type TestHost } from "./mirador.ts";

let host: TestHost;
let promptsFile: string;
const PROFILE = "Work";

test.beforeAll(async () => {
  ({ host, promptsFile } = await startHostWithThisPlugin());
});
test.afterAll(async () => {
  await host?.stop();
  await host?.cleanUp();
});

/** Runs the plugin's command from the composer, as the user would, and returns where its reply shows. */
async function runAdviceCommand(page: Page) {
  const composer = page.locator(".composer:visible textarea");
  await composer.fill("/usage:usage_advice");
  await composer.press("Enter");
  await expect(composer, "a command without arguments runs at once").toHaveValue("");
  return page.locator(".plugin-command-reply:visible");
}

test("a conversation that re-reads a large context gets advice on its context meter, Compact now, and a report from /usage:usage_advice", async ({ page }) => {
  await helpers().signIn(page, host);
  await helpers().addWorkspace(page, host.projectDir);
  const editor = await helpers().createProfile(page, PROFILE, "", "", "opencode");
  await editor.getByRole("button", { name: "Close" }).click();
  await page.getByLabel("Agent", { exact: true }).selectOption({ label: `${PROFILE} · opencode` });
  const conversationId = await helpers().startConversation(page, { withModels: false });
  const statusline = page.getByRole("region", { name: "Statusline" });
  const advice = "Each model request re-reads about 150K tokens of context. Compacted to about 30K, its turns would have cost about 49% less.";

  await test.step("a turn of about 31 requests that each re-read 150K tokens", async () => {
    await helpers().sendMessage(page, `WRITE ${JSON.stringify([{ usage: "150000 200000" }, { tokens: "1000 20000 4500000 150000" }])}`);
    await helpers().waitForTurnToEnd(page);
    await expect(statusline.getByRole("button", { name: "Context 75% used" })).toHaveAttribute("data-hint", new RegExp(`\\n\\n${advice.replaceAll(".", "\\.")}`));
  });

  await test.step("the command and the agent's tool report it, with what the plugin couldn't find", async () => {
    const reply = await runAdviceCommand(page);
    await expect(reply).toContainText("Worth changing:\n- Each model request re-reads about 150K tokens of context.");
    await expect(reply).toContainText("over about 31 model requests.");
    await expect(reply).toContainText("Fine as it is:\n- Cache written again after breaks (this profile, last 7 days): 0 times, under 5.");
    await reply.getByRole("button", { name: "Dismiss" }).click();
    expect(readFileSync(promptsFile, "utf8"), "the agent heard nothing of the command").not.toContain("usage_advice");
    const asAgent = await helpers().callCanvasTool(host, conversationId, "use_tool", { tool: "usage_advice", input: {} });
    expect(asAgent, "an on-demand tool runs through use_tool").toContain("Worth changing:\n- Each model request re-reads about 150K tokens of context.");
  });

  await test.step("Compact now on the meter compacts the conversation, and the advice goes", async () => {
    await statusline.getByRole("button", { name: "Context 75% used" }).click();
    const popover = page.getByRole("dialog", { name: "Context advice" });
    await expect(popover.locator("p")).toHaveText([`Usage ${advice}`]);
    await popover.getByRole("button", { name: "Compact now" }).click();
    await expect(page.locator(".timeline:visible .message.user").last()).toHaveText("/compact");
    await helpers().waitForTurnToEnd(page);
    await expect(statusline.getByLabel("Context 10% used")).not.toHaveAttribute("data-hint", /re-reads/);
    await expect(statusline.getByRole("button", { name: /^Context/ })).toHaveCount(0);
    const reply = await runAdviceCommand(page);
    await expect(reply).toContainText("Nothing worth changing.");
    await expect(reply).toContainText("- Heavy context (this conversation): the context is 20K tokens, under 100K.");
  });
});
