import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
import fs from "node:fs";

const base = "http://localhost:3100";
const out = process.env.UI_OUT;
fs.mkdirSync(out, { recursive: true });
const token = process.env.UI_TOKEN;
const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
const session = {
  access_token: token,
  refresh_token: "test",
  token_type: "bearer",
  expires_in: 86400,
  expires_at: payload.exp,
  user: { id: payload.sub, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} },
};
const cookie = "base64-" + Buffer.from(JSON.stringify(session)).toString("base64url");

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
await ctx.addCookies([{ name: "sb-127-auth-token", value: cookie, url: base }]);
const page = await ctx.newPage();
const problems = [];
page.on("console", (m) => m.type() === "error" && !m.text().includes("/_next/hmr") && !m.text().includes("/realtime/v1") && problems.push(`console: ${m.text()}`));
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));

const pages = (process.env.UI_PAGES ?? "/tour,/team,/players,/league,/league?tab=calendar,/league?tab=playoffs,/transactions,/more,/admin,/draft").split(",");
for (const path of pages) {
  const res = await page.goto(base + path, { waitUntil: "networkidle" });
  const status = res?.status();
  const name = path.replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "") || "root";
  await page.screenshot({ path: `${out}/${name}.png`, fullPage: true });
  console.log(`${status} ${path} → ${page.url().replace(base, "")}`);
  if (!status || status >= 400) problems.push(`HTTP ${status} on ${path}`);
}
// первая карточка игрока
await page.goto(base + "/players?filter=all", { waitUntil: "networkidle" });
const href = await page.locator('a[href^="/players/"]').first().getAttribute("href");
if (href) {
  const r = await page.goto(base + href, { waitUntil: "networkidle" });
  await page.screenshot({ path: `${out}/player_card.png`, fullPage: true });
  console.log(`${r?.status()} ${href}`);
}

// взаимодействия: замена в составе и сохранение
await page.goto(base + "/team", { waitUntil: "networkidle" });
const benchFirst = page.locator("text=Скамейка").locator("xpath=following::button[1]");
await benchFirst.click();
const swappable = page.locator(".pitch button:not([disabled])").first();
await swappable.click();
await page.getByRole("button", { name: "Сохранить состав" }).click();
await page.getByText("Состав сохранён").first().waitFor({ timeout: 10000 });
console.log("lineup saved");
await page.screenshot({ path: `${out}/team_after_save.png` });

// свободный агент: взять и отчислить
await page.goto(base + "/players", { waitUntil: "networkidle" });
await page.getByRole("button", { name: /^(Взять|Заявка)$/ }).first().click();
await page.locator(".fixed.inset-0 button").first().click();
await page.waitForTimeout(1500);
await page.screenshot({ path: `${out}/players_after_add.png` });
console.log("free agent action done");

await browser.close();
if (problems.length) {
  console.log("PROBLEMS:\n" + problems.join("\n"));
  process.exitCode = 1;
} else console.log("UI OK");
