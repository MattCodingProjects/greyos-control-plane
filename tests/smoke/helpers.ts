import type { Page } from "@playwright/test"

export async function login(page: Page) {
  await page.goto("/login")
  await page.fill('input[name="email"]', "admin@greyline.local")
  await page.fill('input[name="password"]', "greyos-admin-1")
  await page.click('button[type="submit"]')
  await page.waitForURL("**/")
}
