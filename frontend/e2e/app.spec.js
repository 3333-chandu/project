// Full user journeys through the real UI, API, database and video pipeline.
import { expect, test } from "@playwright/test";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { installFakeSpeech } from "./fake-speech.js";

const SAMPLE = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures/sample.pdf");

test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(installFakeSpeech);
});

async function openSample(page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Plant Energy/ }).first().click();
  await expect(page.getByRole("heading", { level: 2, name: "Plant Energy" })).toBeVisible();
}

test("upload a PDF and read it", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("No documents yet.")).toBeVisible();

  await page.locator('input[type="file"]').setInputFiles(SAMPLE);
  await expect(page.getByRole("heading", { level: 2, name: "Plant Energy" })).toBeVisible();
  await expect(page).toHaveURL(/\?doc=[0-9a-f]{32}/);

  // Original text and structure.
  await expect(page.getByRole("heading", { name: "Chapter 1: Sunlight and Leaves" })).toBeVisible();
  await expect(page.getByText("Paragraph 1 of chapter 1.", { exact: false })).toBeVisible();
  const contents = page.getByRole("navigation", { name: "Contents" });
  await expect(contents.getByRole("button")).toHaveCount(3);

  // Contents navigation.
  await contents.getByRole("button", { name: /Making Sugar/ }).click();
  await expect(page.getByRole("textbox", { name: "Current page" })).toHaveValue("3");

  // Search.
  await page.getByRole("searchbox", { name: "Search in document" }).fill("paragraph 2");
  await expect(page.getByText("1 / 3")).toBeVisible();
  await page.getByRole("searchbox", { name: "Search in document" }).press("Enter");
  await expect(page.getByText("2 / 3")).toBeVisible();
  await expect(page.locator("mark.match.active")).toHaveText(/Paragraph 2/i);
});

test("reading position survives a reload", async ({ page }) => {
  await openSample(page);
  await page.getByRole("navigation", { name: "Contents" }).getByRole("button", { name: /Water and Air/ }).click();
  await expect(page.getByRole("textbox", { name: "Current page" })).toHaveValue("2");
  // Wait for the debounced save to reach the server.
  await expect(page.locator(".doc-list li.selected")).toContainText("Read just now", { timeout: 10_000 });

  await page.reload();
  await expect(page.getByText(/Continuing where you left off: page 2/)).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Current page" })).toHaveValue("2");
});

test("listen with synchronized highlighting, then resume", async ({ page }) => {
  await openSample(page);
  await page.getByRole("tab", { name: "Listen" }).click();
  await expect(page.getByRole("combobox", { name: "Voice" })).toHaveValue("test-voice");

  // Start from a specific paragraph on page 3.
  await page.locator('[data-page="3"] [data-block="2"]').click({ position: { x: 5, y: 5 } });
  await expect(page.getByText("Reading aloud")).toBeVisible();
  await expect(page.locator(".block.speaking")).toHaveCount(1);
  await expect(page.locator("mark.speech-word")).toBeVisible();
  await expect(page.getByText(/Page 3 · Part/)).toBeVisible();

  await page.getByRole("button", { name: "Pause" }).click();
  await expect(page.getByText("Paused")).toBeVisible();
  const pausedWord = await page.locator("mark.speech-word").textContent();

  await page.reload();
  await expect(page.getByRole("tab", { name: "Listen" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText(/Ready to continue from page 3/)).toBeVisible();
  await page.getByRole("button", { name: "Play" }).click();
  const firstSpoken = await page.evaluate(() => window.speechSynthesis.spoken[0]);
  expect(firstSpoken.startsWith(pausedWord.trim())).toBe(true);
});

test("generate and play a narrated video", async ({ page }) => {
  await openSample(page);
  await page.getByRole("tab", { name: "Watch" }).click();
  await expect(page.getByText("Create a narrated video")).toBeVisible();
  await page.getByRole("button", { name: "Generate video" }).click();

  await expect(page.getByText(/Generating video · Pages 1–3/)).toBeVisible();
  const video = page.locator("video");
  await expect(video).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText(/3 slides|4 slides|5 slides|6 slides/)).toBeVisible();

  // The browser can load and decode it, and captions are attached.
  const duration = await video.evaluate(
    (v) =>
      new Promise((resolve) => {
        if (v.readyState >= 1) resolve(v.duration);
        else v.addEventListener("loadedmetadata", () => resolve(v.duration), { once: true });
      }),
  );
  expect(duration).toBeGreaterThan(5);
  const cues = await video.evaluate(
    (v) =>
      new Promise((resolve) => {
        const t = v.textTracks[0];
        t.mode = "hidden";
        const check = () => (t.cues?.length ? resolve([...t.cues].map((c) => c.text)) : setTimeout(check, 100));
        check();
      }),
  );
  expect(cues).toContain("Chapter 1: Sunlight and Leaves");
  expect(cues.some((c) => c.includes("Paragraph 3 of chapter 3."))).toBe(true);
});

test("delete a document", async ({ page }) => {
  await page.goto("/");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Delete sample.pdf" }).click();
  await expect(page.getByText("No documents yet.")).toBeVisible();
});

test("recognises code and notes, and asks before reading code", async ({ page }) => {
  await page.goto("/");
  await page.locator('input[type="file"]').setInputFiles(SAMPLE.replace("sample.pdf", "code.pdf"));
  await expect(page.locator("pre.block-code")).toContainText("    if price > 3:\n        total += price");
  await expect(page.locator("aside.block-note")).toContainText("Note: indentation matters");

  await page.getByRole("tab", { name: "Listen" }).click();
  await page.getByRole("button", { name: "Play" }).click();
  await page.getByRole("button", { name: "Read it" }).click();
  await expect
    .poll(() => page.evaluate(() => window.speechSynthesis.spoken))
    .toContain("total plus equals price");
  await expect(page.getByText("Finished")).toBeVisible();

  await page.getByRole("tab", { name: "Watch" }).click();
  await expect(page.getByRole("button", { name: "Generate video" })).toBeDisabled();
  await page.getByLabel("Just show it on screen").check();
  await expect(page.getByRole("button", { name: "Generate video" })).toBeEnabled();

  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Delete code.pdf" }).click();
  await expect(page.getByText("No documents yet.")).toBeVisible();
});
