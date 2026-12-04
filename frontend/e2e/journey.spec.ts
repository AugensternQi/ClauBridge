import { expect, test } from "@playwright/test";

// Throwaway test identity, created fresh on every run (simulated environment only).
const PASSWORD = "E2e-Journey-2026";
const uniqueEmail = (tag: string) => `e2e-${tag}-${Date.now()}-${Math.floor(Math.random() * 1e4)}@example.com`;

test("public site shows live pricing and copyable support contacts", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("¥599").first()).toBeVisible();
  await expect(page.getByText("¥7,000").first()).toBeVisible();
  await expect(page.getByText("J_yanPig0927").first()).toBeVisible();
  await expect(page.getByText("Augenstern_Qizy").first()).toBeVisible();
  // The simulated-environment notice must be impossible to miss.
  await expect(page.getByText("当前为模拟环境").first()).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("register → onboard → buy monthly with simulated payment → subscription active", async ({ page }, info) => {
  const email = uniqueEmail(info.project.name);

  await page.goto("/register?plan=monthly");
  await page.getByLabel("称呼").fill("端到端测试");
  await page.getByLabel("邮箱").fill(email);
  await page.getByLabel("密码").fill(PASSWORD);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "创建账号" }).click();

  await expect(page).toHaveURL(/\/app\/welcome/);
  await page.getByRole("button", { name: "跳过，直接选择套餐" }).click();

  await expect(page).toHaveURL(/\/app\/purchase/);
  await page.getByRole("button", { name: "确认下单" }).click();

  await expect(page).toHaveURL(/\/app\/orders\/\d+/);
  await expect(page.getByText("模拟收银台")).toBeVisible();
  await page.getByRole("button", { name: /^模拟支付 ¥599/ }).click();
  await expect(page.getByRole("heading", { name: "订阅已开通" })).toBeVisible();

  await page.getByRole("link", { name: "查看订阅" }).click();
  await expect(page).toHaveURL(/\/app\/subscriptions\/\d+/);
  await expect(page.getByText("生效中").first()).toBeVisible();
  await page.getByRole("button", { name: "查看凭据" }).click();
  await expect(page.getByText(/^SIMULATED-/)).toBeVisible();
});

test("signed-out visitors are sent to login and customers cannot open the admin portal", async ({ page }) => {
  await page.goto("/app/billing");
  await expect(page).toHaveURL(/\/login/);

  const res = await page.request.get("/api/admin/dashboard");
  expect(res.status()).toBe(401);

  // Seeded demo customer (python -m app.cli seed-demo; local development only).
  const login = await page.request.post("/api/auth/login", {
    headers: { "X-Requested-With": "ClauBridge" },
    data: { email: "demo@example.com", password: process.env.E2E_DEMO_PASSWORD ?? "DemoPass2026!" },
  });
  test.skip(!login.ok(), "demo data not seeded");
  const admin = await page.request.get("/api/admin/dashboard");
  expect(admin.status()).toBe(403);
});
