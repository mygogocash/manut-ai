// What the specs of a lane's row share (item 353): the list draws each lane as one row, and its lines (who works on it, what its state
// means, the pull request, the ports, the names of the tests that failed) are behind the row's chevron. A spec that reads one of those
// lines shows them first, by this, which does nothing when they are already shown.
import { expect, type Page } from "@playwright/test";

export async function showDetails(page: Page, id: string): Promise<void> {
  const row = page.getByTestId(`lane-${id}`);
  if ((await row.getByTestId("lane-details").count()) === 0) await row.getByTestId("lane-expand").click();
  await expect(row.getByTestId("lane-details")).toBeVisible();
}
