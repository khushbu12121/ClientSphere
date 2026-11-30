import path from "node:path";
import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test.describe("authentication", () => {
  test("protected pages redirect to login; login, reload keeps the session; logout ends it", async ({ page }) => {
    await page.goto("/leads");
    await expect(page).toHaveURL(/\/login\?next=%2Fleads/);
    await login(page, "rep1@clientsphere.local");
    await expect(page.getByRole("heading", { name: /Good to see you, Riya/ })).toBeVisible();
    await page.reload(); // access token is only in memory: the httpOnly refresh cookie must restore the session
    await expect(page.getByRole("heading", { name: /Good to see you, Riya/ })).toBeVisible();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login/);
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login/);
  });

  test("wrong password shows a safe message", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email").fill("rep1@clientsphere.local");
    await page.getByLabel("Password").fill("not-the-password");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("main").getByRole("alert")).toHaveText("Email or password is incorrect.");
  });
});

test.describe("role-based UI backed by the API", () => {
  test("support sees no Leads or Pipeline; the API refuses the page anyway", async ({ page }) => {
    await login(page, "support@clientsphere.local");
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link", { name: "Contacts" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Leads" })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Pipeline" })).toHaveCount(0);
    await page.goto("/leads");
    await expect(page.getByRole("main").getByRole("alert")).toContainText("Missing permission: lead:read");
  });

  test("marketing never sees contact phone numbers", async ({ page }) => {
    await login(page, "marketing@clientsphere.local");
    await page.goto("/contacts");
    await expect(page.getByRole("link", { name: "Priya Sharma" })).toBeVisible();
    await expect(page.getByText("+91 98765 43210")).toHaveCount(0);
  });

  test("dashboard figures are scoped to the user", async ({ page }) => {
    await login(page, "admin@clientsphere.local");
    await expect(page.getByText("$261,000")).toBeVisible(); // admin: whole org pipeline
    await page.getByRole("button", { name: "Sign out" }).click();
    await login(page, "rep1@clientsphere.local");
    await expect(page.getByText("$210,000")).toBeVisible(); // rep1: own + collaborated deals
  });
});

test.describe("pipeline Kanban", () => {
  test("move a deal with the keyboard-friendly menu; it persists after reload", async ({ page }) => {
    await login(page, "rep1@clientsphere.local");
    await page.goto("/pipeline");
    const negotiation = page.getByRole("list", { name: "Deals in Negotiation" });
    await expect(negotiation.getByRole("link", { name: "Northwind POS rollout" })).toHaveCount(0);
    await page.getByRole("combobox", { name: "Move Northwind POS rollout to stage" }).selectOption({ label: "Move to Negotiation" });
    await expect(page.getByText("Deal moved")).toBeVisible();
    await page.reload();
    await expect(page.getByRole("list", { name: "Deals in Negotiation" }).getByRole("link", { name: "Northwind POS rollout" })).toBeVisible();
  });

  test("marking a deal lost asks for a reason first", async ({ page }) => {
    await login(page, "rep1@clientsphere.local");
    await page.goto("/pipeline");
    await page.getByRole("combobox", { name: "Move Contoso analytics suite to stage" }).selectOption({ label: "Move to Closed Lost" });
    const dialog = page.getByRole("dialog", { name: "Why was this deal lost?" });
    await expect(dialog.getByRole("button", { name: "Mark as lost" })).toBeDisabled();
    await dialog.getByLabel(/Lost reason/).fill("Budget moved to next year");
    await dialog.getByRole("button", { name: "Mark as lost" }).click();
    await expect(page.getByRole("list", { name: "Deals in Closed Lost" }).getByRole("link", { name: "Contoso analytics suite" })).toBeVisible();
  });
});

test.describe("leads, automation and imports", () => {
  test("a website lead created by marketing is routed to Riya by the automation worker", async ({ page }) => {
    await login(page, "marketing@clientsphere.local");
    await page.goto("/leads");
    await page.getByRole("button", { name: "New lead" }).click();
    const dialog = page.getByRole("dialog", { name: "New lead" });
    await dialog.getByLabel("First name").fill("Esha");
    await dialog.getByLabel("Last name").fill("Gupta");
    await dialog.getByLabel("Email").fill("esha.gupta@e2e.example");
    await dialog.getByLabel("Source").selectOption("website");
    await dialog.getByRole("button", { name: "Create lead" }).click();
    await expect(page.getByRole("heading", { name: "Esha Gupta" })).toBeVisible();
    // The worker assigns it within a few seconds.
    await expect(async () => {
      await page.reload();
      await expect(page.getByText("Riya Rep")).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 15_000 });
  });

  test("duplicate email is reported on the field", async ({ page }) => {
    await login(page, "rep1@clientsphere.local");
    await page.goto("/leads");
    await page.getByRole("button", { name: "New lead" }).click();
    const dialog = page.getByRole("dialog", { name: "New lead" });
    await dialog.getByLabel("First name").fill("Arjun");
    await dialog.getByLabel("Last name").fill("Again");
    await dialog.getByLabel("Email").fill("ARJUN@bluesky.example");
    await dialog.getByRole("button", { name: "Create lead" }).click();
    await expect(dialog.getByText("A lead with this email already exists")).toBeVisible();
  });

  test("import wizard: upload, auto-mapped columns, preview with problems, import", async ({ page }) => {
    await login(page, "marketing@clientsphere.local");
    await page.goto("/imports");
    await page.getByLabel("CSV file").setInputFiles(path.resolve(__dirname, "../../../../samples/csv/leads-mixed.csv"));
    await expect(page.getByRole("combobox", { name: "Field for column First Name" })).toHaveValue("first_name");
    await page.getByRole("button", { name: "Check file" }).click();
    await expect(page.getByRole("button", { name: "Import 4 valid lead(s)" })).toBeVisible();
    await expect(page.getByText("first_name is required")).toBeVisible();
    await page.getByRole("button", { name: "Import 4 valid lead(s)" }).click();
    await expect(page.getByText("Imported 4 lead(s)")).toBeVisible();
    // Same file again => the existing import is returned, nothing imported twice
    await page.getByRole("button", { name: "Import another file" }).click();
    await page.getByLabel("CSV file").setInputFiles(path.resolve(__dirname, "../../../../samples/csv/leads-mixed.csv"));
    await page.getByRole("button", { name: "Check file" }).click();
    await expect(page.getByText("This exact file was already uploaded; returning the existing import.")).toBeVisible();
  });
});
