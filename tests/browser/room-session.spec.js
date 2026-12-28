import { test, expect } from "@playwright/test";

test("browser reload restores the same multiplayer seat using its tab session", async ({ page }) => {
  await page.goto("/tests/browser/room-session.html");
  await page.getByRole("button", { name: "Create and join room" }).click();

  const status = page.locator("#status");
  await expect.poll(async () => {
    const raw = await status.textContent();
    try { return JSON.parse(raw || "{}").type; } catch { return "invalid"; }
  }, { timeout: 15000 }).toBe("authenticated");

  const before = JSON.parse((await status.textContent()) || "{}");
  expect(before.playerId).toBeTruthy();
  expect(before.roomCode).toMatch(/^[A-Z0-9]{6}$/);
  expect(await page.evaluate(() => sessionStorage.getItem("esto_online_room_session"))).toBeTruthy();

  await page.reload();
  await expect.poll(async () => {
    const raw = await status.textContent();
    try { return JSON.parse(raw || "{}").type; } catch { return "invalid"; }
  }, { timeout: 15000 }).toBe("authenticated");

  const after = JSON.parse((await status.textContent()) || "{}");
  expect(after.playerId).toBe(before.playerId);
  expect(after.roomCode).toBe(before.roomCode);
  expect(after.phase).toBe("LOBBY");
  expect(after.reconnected).toBe(true);

  await page.getByRole("button", { name: "Leave room" }).click();
  expect(await page.evaluate(() => sessionStorage.getItem("esto_online_room_session"))).toBeNull();
});
