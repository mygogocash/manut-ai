// K6 (item 397): Models on the person's own computer (Ollama 127.0.0.1:11434 & LM Studio 127.0.0.1:1234).
// Uses stand-in scan results only (never talks to any real Ollama or LM Studio server on this Mac).
import { expect, test } from "@playwright/test";
import { openSettings } from "./start";

test("shows LAN warning, cloud vs local badges with S9 consent, and selects a local model", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __manutLocalScan?: unknown }).__manutLocalScan = {
      memoryGb: 48,
      recommendation: {
        tier: "large",
        suggestedModels: [
          {
            tag: "qwen4:35b-a3b",
            name: "Qwen4 35B A3B",
            purpose: "thai_drafts_strong",
            sourceUrl: "https://ollama.com/library/qwen4",
            checkedAt: "2026-12-27",
          },
          {
            tag: "gemma4:26b",
            name: "Gemma 4 26B",
            purpose: "thai_drafts",
            sourceUrl: "https://ollama.com/library/gemma4",
            checkedAt: "2026-12-27",
          },
        ],
      },
      servers: [
        {
          provider: "ollama",
          status: "ready",
          version: "0.17.1",
          minVersion: "0.17.1",
          exposedOnNetwork: true,
          exposedAddress: "192.168.1.42:11434",
          models: [
            { id: "gemma4:26b", name: "gemma4:26b", cloud: false, contextTokens: 32768 },
            {
              id: "deepseek-v3.1:671b-cloud",
              name: "deepseek-v3.1:671b-cloud",
              cloud: true,
              remoteHost: "https://ollama.com",
            },
          ],
        },
        {
          provider: "lmstudio",
          status: "not_found",
          exposedOnNetwork: false,
          models: [],
        },
      ],
    };
  });

  await page.goto("/");
  await openSettings(page, "ai");

  await expect(page.getByTestId("bai-local-section")).toBeVisible();
  await expect(page.getByTestId("bai-local-ram")).toContainText("qwen4:35b-a3b");
  await expect(page.getByTestId("bai-local-exposed-ollama")).toContainText("192.168.1.42:11434");

  // Local model says "On this computer"; cloud model says "Ollama Cloud (not on this computer)".
  const localRow = page.getByTestId("bai-local-model-ollama-0");
  await expect(localRow.getByTestId("bai-local-badge-local")).toHaveText("On this computer");

  const cloudRow = page.getByTestId("bai-local-model-ollama-1");
  await expect(cloudRow.getByTestId("bai-local-badge-cloud")).toHaveText("Ollama Cloud (not on this computer)");

  // Selecting the cloud model asks for explicit S9 consent first.
  await page.getByTestId("bai-local-use-ollama-1").click();
  await expect(page.getByTestId("bai-local-cloud-consent")).toBeVisible();
  await page.getByTestId("bai-local-cloud-agree").click();
  await expect(page.getByTestId("bai-local-saved-ollama")).toBeVisible();
  await expect(page.getByTestId("bai-local-saved-cloud")).toHaveText("Ollama Cloud (not on this computer)");

  // Switching to the true local model saves it as "On this computer" with no consent prompt.
  await page.getByTestId("bai-local-use-ollama-0").click();
  await expect(page.getByTestId("bai-local-saved-on-device")).toHaveText("On this computer");
});

test("refuses old Ollama (< 0.17.1, CVE-2026-7482) and shows timeout and small-memory suggestions", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __manutLocalScan?: unknown }).__manutLocalScan = {
      memoryGb: 16,
      recommendation: { tier: "small", suggestedModels: [] },
      servers: [
        {
          provider: "ollama",
          status: "old_version",
          version: "0.17.0",
          minVersion: "0.17.1",
          exposedOnNetwork: false,
          models: [],
        },
        {
          provider: "lmstudio",
          status: "timeout",
          exposedOnNetwork: false,
          models: [],
        },
      ],
    };
  });

  await page.goto("/");
  await openSettings(page, "ai");

  await expect(page.getByTestId("bai-local-ram")).toContainText("sorting and short summaries only");
  await expect(page.getByTestId("bai-local-old-ollama")).toContainText("CVE-2026-7482");
  await expect(page.getByTestId("bai-local-old-ollama")).toContainText("0.17.1");
  await expect(page.getByTestId("bai-local-status-lmstudio")).toContainText("2 seconds");
  await expect(page.getByTestId("bai-local-model-ollama-0")).toHaveCount(0);
});
