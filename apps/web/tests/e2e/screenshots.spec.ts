/** Captures README/submission screenshots. Run: CAPTURE=1 npm run e2e -- screenshots.spec.ts */
import path from "node:path";
import { test } from "@playwright/test";
import { login } from "./helpers";

const out = (name: string) => path.resolve(__dirname, "../../../../docs/screenshots", `${name}.png`);

test.skip(!process.env.CAPTURE, "screenshots only when CAPTURE=1");
test.use({ viewport: { width: 1440, height: 900 } });

test("capture main screens @screenshots", async ({ page }) => {
  await login(page, "manager@clientsphere.local");
  await page.waitForSelector("text=Sales forecast");
  await page.mouse.move(5, 5); // no hover tooltip in the picture
  await page.waitForTimeout(500);
  await page.screenshot({ path: out("01-dashboard"), fullPage: true });
  await page.goto("/pipeline");
  await page.waitForSelector("text=Northwind POS rollout");
  await page.screenshot({ path: out("02-pipeline-kanban") });
  await page.goto("/leads");
  await page.waitForSelector("text=Arjun Mehta");
  await page.screenshot({ path: out("03-leads-list") });
  await page.getByRole("link", { name: "Ken Watanabe" }).click();
  await page.waitForSelector("text=Activity timeline");
  await page.screenshot({ path: out("04-lead-detail"), fullPage: true });
  await page.goto("/contacts/60000000-0000-4000-8000-000000000007");
  await page.waitForSelector("text=Fatima Khan");
  await page.screenshot({ path: out("05-contact-many-companies"), fullPage: true });
  await page.goto("/automation");
  await page.waitForSelector("text=Route unassigned web leads to East");
  await page.screenshot({ path: out("06-automation"), fullPage: true });
  await page.goto("/integrations");
  await page.waitForSelector("text=Email (sandbox");
  await page.screenshot({ path: out("07-integrations"), fullPage: true });
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: out("08-dashboard-dark") });
  await page.getByRole("button", { name: "Switch to light mode" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await login(page, "marketing@clientsphere.local");
  await page.goto("/imports");
  await page.getByLabel("CSV file").setInputFiles(path.resolve(__dirname, "../../../../samples/csv/leads-mixed.csv"));
  await page.getByRole("button", { name: "Check file" }).click();
  await page.waitForSelector("text=Import 4 valid lead(s)");
  await page.screenshot({ path: out("09-import-preview"), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/leads");
  await page.waitForSelector("text=Arjun Mehta");
  await page.screenshot({ path: out("10-mobile-leads") });
});
