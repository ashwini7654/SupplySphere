import { expect, test } from "@playwright/test";

test.describe("SupplySphere E2E Browser Flows", () => {
  test("loads executive dashboard and navigates to login validation", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: /executive operations overview/i })).toBeVisible();

    await page.getByRole("link", { name: /sign in/i }).first().click();
    await expect(page).toHaveURL(/\/login/);

    await page.getByLabel(/email address/i).fill("invalid-email");
    await page.getByLabel(/password/i).fill("short");
    await page.getByRole("button", { name: /sign in/i }).click();

    await expect(page.getByText(/enter a valid email address/i)).toBeVisible();
    await expect(page.getByText(/at least 8 characters/i)).toBeVisible();
  });

  test("navigates across protected workspace routes and prompts authentication", async ({ page }) => {
    await page.goto("/procurement");
    await expect(page.getByRole("heading", { name: /sign in required/i })).toBeVisible();

    await page.goto("/warehouse");
    await expect(page.getByRole("heading", { name: /sign in required/i })).toBeVisible();

    await page.goto("/production");
    await expect(page.getByRole("heading", { name: /sign in required/i })).toBeVisible();
  });
});
