import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { helpers, startHostWithThisPlugin, type TestHost } from "./mirador.ts";

/** Opt-in because it is not a test: MIRADOR_SCREENSHOTS=1 scripts/e2e.sh e2e/screenshots.spec.ts */
test.skip(process.env.MIRADOR_SCREENSHOTS !== "1", "set MIRADOR_SCREENSHOTS=1 to retake the plugin's screenshots");

const screenshotsDirectory = process.env.SCREENSHOTS_DIR ?? join(import.meta.dirname, "..", "screenshots");
const scheme = process.env.SCREENSHOT_SCHEME === "dark" ? "dark" : "light";
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: scheme });

let host: TestHost;

test.beforeAll(async () => {
  ({ host } = await startHostWithThisPlugin());
});
test.afterAll(async () => {
  await host?.stop();
  await host?.cleanUp();
});

/** A screenshot of the smallest box that holds every one of `parts`, with a margin around it. */
async function takeScreenshot(page: Page, name: string, parts: Locator[], margin = 12) {
  mkdirSync(screenshotsDirectory, { recursive: true });
  await page.mouse.move(0, 0);
  const boxes = (await Promise.all(parts.map((part) => part.boundingBox()))).filter((box) => box !== null);
  const left = Math.min(...boxes.map(({ x }) => x)) - margin;
  const top = Math.min(...boxes.map(({ y }) => y)) - margin;
  const right = Math.max(...boxes.map(({ x, width }) => x + width)) + margin;
  const bottom = Math.max(...boxes.map(({ y, height }) => y + height)) + margin;
  await page.screenshot({ path: join(screenshotsDirectory, `${name}-${scheme}.png`), clip: { x: Math.max(0, left), y: Math.max(0, top), width: right - left, height: bottom - top } });
}

test("screenshots", async ({ page }) => {
  await page.context().addInitScript((theme) => localStorage.setItem("mirador-theme", theme), scheme);
  await helpers().signIn(page, host);
  await helpers().addWorkspace(page, host.projectDir);
  const editor = await helpers().createProfile(page, "Work", "", "", "opencode");
  await editor.getByRole("button", { name: "Close" }).click();
  await page.getByLabel("Agent", { exact: true }).selectOption({ label: "Work · opencode" });
  await helpers().startConversation(page, { withModels: false });
  await helpers().sendMessage(page, "TITLE Speed up the nightly build");
  await helpers().waitForTurnToEnd(page);
  await helpers().sendMessage(page, `WRITE ${JSON.stringify([{ read: "{{folder}}/build.sh" }, { read: "{{folder}}/ci.yml" }, { usage: "168000 200000" }, { tokens: "2400 31000 5600000 172000" }])}`);
  await helpers().waitForTurnToEnd(page);

  const statusline = page.getByRole("region", { name: "Statusline" });
  const composer = page.locator(".composer:visible");
  await statusline.getByRole("button", { name: /^Context \d+% used$/ }).click();
  const popover = page.getByRole("dialog", { name: "Context advice" });
  await expect(popover.getByRole("button", { name: "Compact now" })).toBeVisible();
  await takeScreenshot(page, "context-advice", [popover, composer, statusline]);
  await page.keyboard.press("Escape");
  await expect(popover).toHaveCount(0);

  await composer.locator("textarea").fill("/usage:usage_advice");
  await composer.locator("textarea").press("Enter");
  const reply = page.locator(".plugin-command-reply:visible");
  await expect(reply).toContainText("Worth changing:");
  await takeScreenshot(page, "usage-advice", [reply, composer, statusline]);
});
