import { test, expect } from "@playwright/test";

async function waitForTerminalStatus(page) {
  await page.waitForFunction(() => {
    try {
      const value = JSON.parse(document.querySelector("#status")?.textContent || "{}");
      return value.type === "authenticated" || value.type === "error";
    } catch {
      return false;
    }
  }, null, { timeout: 15000 });
  return JSON.parse((await page.locator("#status").textContent()) || "{}");
}

test("browser reload restores the same multiplayer seat using its tab session", async ({ page }) => {
  page.on("pageerror", (error) => console.error("BROWSER_PAGE_ERROR", error.message));
  page.on("console", (message) => {
    if (message.type() === "error") console.error("BROWSER_CONSOLE_ERROR", message.text());
  });

  await page.goto("/tests/browser/room-session.html");
  await page.getByRole("button", { name: "Create and join room" }).click();

  const status = page.locator("#status");
  const before = await waitForTerminalStatus(page);
  expect(before, `Initial browser room connection failed: ${JSON.stringify(before)}`).toMatchObject({ type: "authenticated" });
  expect(before.playerId).toBeTruthy();
  expect(before.roomCode).toMatch(/^[A-Z0-9]{6}$/);
  expect(await page.evaluate(() => sessionStorage.getItem("esto_online_room_session"))).toBeTruthy();

  await page.reload();
  const after = await waitForTerminalStatus(page);
  expect(after, `Browser refresh recovery failed: ${JSON.stringify(after)}`).toMatchObject({ type: "authenticated" });
  expect(after.playerId).toBe(before.playerId);
  expect(after.roomCode).toBe(before.roomCode);
  expect(after.phase).toBe("LOBBY");
  expect(typeof after.reconnected).toBe("boolean");

  await page.getByRole("button", { name: "Leave room" }).click();
  expect(await page.evaluate(() => sessionStorage.getItem("esto_online_room_session"))).toBeNull();
});
