// Драфт-комната в браузере: лобби → жребий → старт → пик. Состояние: после run.sh -t "загружает".
import { createRequire } from "node:module";
import fs from "node:fs";
const { chromium } = createRequire(import.meta.url)("playwright");
const base = "http://localhost:3100";
const out = process.env.UI_OUT;
fs.mkdirSync(out, { recursive: true });
const token = process.env.UI_TOKEN;
const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
const session = { access_token: token, refresh_token: "t", token_type: "bearer", expires_in: 86400, expires_at: payload.exp, user: { id: payload.sub } };
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
await ctx.addCookies([{ name: "sb-127-auth-token", value: "base64-" + Buffer.from(JSON.stringify(session)).toString("base64url"), url: base }]);
const page = await ctx.newPage();
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("console", (m) => m.type() === "error" && !/_next\/hmr|realtime\/v1/.test(m.text()) && problems.push(m.text()));

await page.goto(base + "/draft", { waitUntil: "networkidle" });
// звёздочка в список пожеланий
await page.getByLabel("В список пожеланий").nth(2).click();
await page.screenshot({ path: `${out}/draft_lobby.png` });
await page.getByRole("button", { name: "Провести жребий" }).click();
await page.getByText("Жребий проведён").first().waitFor();
await page.getByRole("button", { name: "Начать драфт" }).click();
await page.getByText(/Пик 1 из 108/).waitFor({ timeout: 15000 });
await page.screenshot({ path: `${out}/draft_room.png` });
const myTurn = await page.getByText("Ваш ход!").count();
console.log("room opened, my turn:", myTurn > 0);
if (myTurn) {
  await page.getByRole("button", { name: "Выбрать" }).and(page.locator(":not([disabled])")).first().click();
  await page.getByText(/Пик 2 из 108/).waitFor({ timeout: 10000 });
  console.log("picked");
} else {
  // ход другого менеджера: комиссар ставит паузу и продолжает
  await page.getByRole("button", { name: "Пауза" }).click();
  await page.getByRole("button", { name: "Продолжить" }).waitFor();
  await page.getByRole("button", { name: "Продолжить" }).click();
  console.log("pause/resume ok");
}
await page.getByRole("button", { name: "Сетка" }).click();
await page.screenshot({ path: `${out}/draft_board.png` });
await page.getByRole("button", { name: /Мой состав/ }).click();
await page.screenshot({ path: `${out}/draft_squad.png` });
await browser.close();
console.log(problems.length ? "PROBLEMS:\n" + problems.join("\n") : "DRAFT UI OK");
