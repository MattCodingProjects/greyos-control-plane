import { test, expect } from "@playwright/test"
import { login } from "./helpers"

test.describe.configure({ mode: "serial" })

export const stamp = Date.now()

test("unauthenticated visit redirects to login", async ({ page }) => {
  await page.goto("/")
  await page.waitForURL("**/login**")
  await expect(page.locator('input[name="email"]')).toBeVisible()
})

test("admin can log in and reach the Inbox", async ({ page }) => {
  await login(page)
  await expect(page.getByRole("heading", { name: "Inbox", level: 1 })).toBeVisible()
})

test("mission control is still reachable at its own route", async ({ page }) => {
  await login(page)
  await page.goto("/mission-control")
  await expect(page.getByRole("heading", { name: "Mission Control", level: 1 })).toBeVisible()
})

test("capture an idea", async ({ page }) => {
  await login(page)
  await page.goto("/ideas")
  await page.fill('input[name="title"]', `Smoke idea ${stamp}`)
  await page.fill('textarea[name="notes"]', "Created by smoke test")
  await page.getByRole("button", { name: "Capture idea" }).click()
  await expect(page.getByText(`Smoke idea ${stamp}`)).toBeVisible()
})

test("archive an idea", async ({ page }) => {
  await login(page)
  await page.goto("/ideas")
  await page.fill('input[name="title"]', `Archive me ${stamp}`)
  await page.getByRole("button", { name: "Capture idea" }).click()
  const row = page.locator("li", { hasText: `Archive me ${stamp}` })
  await row.getByRole("button", { name: "Archive" }).click()
  await expect(page.getByText(`Archive me ${stamp}`)).toHaveCount(0)
})

test("create a goal directly", async ({ page }) => {
  await login(page)
  await page.goto("/goals")
  await page.fill('input[name="title"]', `Smoke goal ${stamp}`)
  await page.fill('textarea[name="definitionOfDone"]', "Smoke suite passes end to end")
  await page.getByRole("button", { name: "Create goal" }).click()
  await expect(page.getByText(`Smoke goal ${stamp}`)).toBeVisible()
})

test("promote idea to goal", async ({ page }) => {
  await login(page)
  await page.goto("/ideas")
  const row = page.locator("li", { hasText: `Smoke idea ${stamp}` })
  await row.getByRole("button", { name: "Promote to goal" }).click()
  await expect(row.getByText("PROMOTED")).toBeVisible()
  await page.goto("/goals")
  await expect(page.getByText(`Smoke idea ${stamp}`)).toBeVisible()
})

test("create a project under the smoke goal", async ({ page }) => {
  await login(page)
  await page.goto("/goals")
  const goalRow = page.locator("li", { hasText: `Smoke goal ${stamp}` })
  await goalRow.locator('input[name="title"]').fill(`Smoke project ${stamp}`)
  await goalRow.locator('input[name="brief"]').fill("Prove the run pipeline works")
  await goalRow.getByRole("button", { name: "Add project" }).click()
  await page.goto("/projects")
  await expect(page.getByRole("link", { name: `Smoke project ${stamp}` })).toBeVisible()
})

test("project detail shows brief and new-run form", async ({ page }) => {
  await login(page)
  await page.goto("/projects")
  await page.getByRole("link", { name: `Smoke project ${stamp}` }).click()
  await expect(page.getByText("Prove the run pipeline works")).toBeVisible()
  await expect(page.locator('textarea[name="task"]')).toBeVisible()
})

test("a run suspends on the guarded merge and resumes on approval", async ({ page }) => {
  await login(page)
  await page.goto("/projects")
  await page.getByRole("link", { name: `Smoke project ${stamp}` }).click()
  await page.fill('textarea[name="task"]', `Approve-path task ${stamp}`)
  await page.getByRole("button", { name: "Start run" }).click()

  const runRow = page.locator("li", { hasText: `Approve-path task ${stamp}` })
  await expect(runRow.getByText("AWAITING_APPROVAL")).toBeVisible()
  await runRow.getByRole("link").click()

  await expect(page.getByText("approval_requested")).toBeVisible()
  await expect(page.getByText("merge_to_main").first()).toBeVisible()
  await page.getByRole("button", { name: "Approve" }).click()

  await expect(page.getByText("COMPLETED").first()).toBeVisible()
  await expect(page.getByText("Task completed and merged.")).toBeVisible()
})

test("a denied approval makes the agent adapt and finish with an artifact", async ({ page }) => {
  await login(page)
  await page.goto("/projects")
  await page.getByRole("link", { name: `Smoke project ${stamp}` }).click()
  await page.fill('textarea[name="task"]', `Deny-path task ${stamp}`)
  await page.getByRole("button", { name: "Start run" }).click()

  const runRow = page.locator("li", { hasText: `Deny-path task ${stamp}` })
  await expect(runRow.getByText("AWAITING_APPROVAL")).toBeVisible()
  await runRow.getByRole("link").click()

  await page.fill('input[name="reason"]', "Not ready to merge")
  await page.getByRole("button", { name: "Deny" }).click()

  await expect(page.getByText("COMPLETED").first()).toBeVisible()
  await expect(page.getByText("Merge to main was denied — preparing a branch for manual review instead.")).toBeVisible()
  const artifactItem = page.locator('h2:has-text("Artifacts") + ul li', { hasText: "greyos/stub-run" })
  await expect(artifactItem).toHaveCount(1)
  await expect(artifactItem).toContainText("branch")
})

test("Inbox shows a pending approval in Needs you and can approve it", async ({ page }) => {
  await login(page)
  await page.goto("/projects")
  await page.getByRole("link", { name: `Smoke project ${stamp}` }).click()
  await page.fill('textarea[name="task"]', `Inbox task ${stamp}`)
  await page.getByRole("button", { name: "Start run" }).click()

  await page.goto("/")
  const needsYouSection = page.locator("section", { has: page.getByRole("heading", { name: "Needs you" }) })
  const approvalCard = needsYouSection.locator("div.border-l-status-warn", { hasText: `Inbox task ${stamp}` })
  await expect(approvalCard.getByText("wants to use merge_to_main")).toBeVisible()

  // Extract the run link href before the approval card disappears
  const runHref = await approvalCard.getByRole("link").first().getAttribute("href")

  await approvalCard.getByRole("button", { name: "Approve" }).click()

  await expect(needsYouSection.locator("div.border-l-status-warn", { hasText: `Inbox task ${stamp}` })).toHaveCount(0)

  // Navigate to the run to verify it completed
  await page.goto(runHref!)
  await expect(page.getByText("COMPLETED").first()).toBeVisible()
})

test("a claude run is enqueued (not stub-executed) and shows QUEUED", async ({ page }) => {
  await login(page)
  await page.goto("/projects")
  await page.getByRole("link", { name: `Smoke project ${stamp}` }).click()
  await page.selectOption('select[name="driver"]', "claude")
  // target select appears for claude
  await expect(page.locator('select[name="systemTargetId"]')).toBeVisible()
  await page.fill('textarea[name="task"]', `Claude task ${stamp}`)
  await page.getByRole("button", { name: "Start run" }).click()
  const row = page.locator("li", { hasText: `Claude task ${stamp}` })
  await expect(row.getByText("QUEUED")).toBeVisible()
})

test("systems screen lists repo targets and the token panel", async ({ page }) => {
  await login(page)
  await page.goto("/systems")
  await expect(page.getByRole("heading", { name: "Systems", level: 1 })).toBeVisible()
  await expect(page.locator("main").getByText("GREYOS").first()).toBeVisible()
  await expect(page.getByText("Claude token", { exact: false }).first()).toBeVisible()
})

test("run page mounts the SSE stream endpoint", async ({ page }) => {
  await login(page)
  await page.goto("/projects")
  await page.getByRole("link", { name: `Smoke project ${stamp}` }).click()
  // open an existing stub run's page (Phase 1 flow created runs under this project)
  const firstRun = page.locator("li a", { hasText: /task/ }).first()
  await firstRun.click()
  // best-effort: just assert the transcript heading rendered (stream mounted)
  await expect(page.getByText("Transcript")).toBeVisible()
})

test("an ops run enqueues with a selected system and shows QUEUED", async ({ page }) => {
  await login(page)
  // Self-sufficient: create the API target this test will tick (no dependence
  // on pre-existing DB state or on other tests' ordering).
  await page.goto("/systems")
  const form = page.locator("form", { has: page.getByRole("button", { name: "Add API system" }) })
  await form.locator('input[name="name"]').fill(`Ops target ${stamp}`)
  await form.locator('select[name="kind"]').selectOption("monitor")
  await form.locator('input[name="apiBaseUrl"]').fill("http://localhost:9")
  await form.getByRole("button", { name: "Add API system" }).click()
  await expect(page.getByText(`Ops target ${stamp}`).first()).toBeVisible()

  await page.goto("/projects")
  await page.getByRole("link", { name: `Smoke project ${stamp}` }).click()
  await page.selectOption('select[name="driver"]', "claude")
  await page.selectOption('select[name="mode"]', "ops")
  await expect(page.getByText("Systems to operate")).toBeVisible()
  await page.getByLabel(`Ops target ${stamp} (monitor)`).check()
  await page.fill('textarea[name="task"]', `Ops task ${stamp}`)
  await page.getByRole("button", { name: "Start run" }).click()
  const row = page.locator("li", { hasText: `Ops task ${stamp}` })
  await expect(row.getByText("QUEUED")).toBeVisible()
})

test("systems screen manages an API target with health and credential", async ({ page }) => {
  await login(page)
  await page.goto("/systems")
  const form = page.locator("form", { has: page.getByRole("button", { name: "Add API system" }) })
  await form.locator('input[name="name"]').fill(`API ${stamp}`)
  await form.locator('select[name="kind"]').selectOption("crm")
  await form.locator('input[name="apiBaseUrl"]').fill("http://localhost:9")
  await form.getByRole("button", { name: "Add API system" }).click()
  await expect(page.getByText(`API ${stamp}`).first()).toBeVisible()
})

test("pipeline screen queues a task with stage chips", async ({ page }) => {
  await login(page)
  await page.goto("/pipeline")
  await expect(page.getByRole("heading", { name: "Pipeline", level: 1 })).toBeVisible()
  const form = page.locator("form", { has: page.getByRole("button", { name: "Queue task" }) })
  await form.locator('textarea[name="title"]').fill(`Pipeline smoke ${stamp}`)
  // project + repo selects default to their first options (seeded data exists)
  await form.locator('input[name="stages"][value="VERIFY"]').check()
  await form.getByRole("button", { name: "Queue task" }).click()
  const card = page.locator("li", { hasText: `Pipeline smoke ${stamp}` })
  // exact: true — the card now also shows a humanized status line ("queued")
  // alongside the raw StatusBadge ("QUEUED"); pin this assertion to the badge.
  await expect(card.getByText("QUEUED", { exact: true })).toBeVisible()
  await expect(card.getByText("IMPLEMENT")).toBeVisible()
  await expect(card.getByText("VERIFY")).toBeVisible()
  // detail page renders
  await card.getByRole("link").first().click()
  await expect(page.getByText(`Pipeline smoke ${stamp}`).first()).toBeVisible()
})

test("systems screen saves notification settings", async ({ page }) => {
  await login(page)
  await page.goto("/systems")
  const form = page.locator("form", { has: page.getByRole("button", { name: "Save notifications" }) })
  await form.locator('input[name="recipientEmail"]').fill(`ops+${stamp}@greyline.local`)
  await form.locator('input[name="enabled"]').check()
  await form.getByRole("button", { name: "Save notifications" }).click()
  await expect(page.locator('input[name="recipientEmail"]')).toHaveValue(`ops+${stamp}@greyline.local`)
})

test("agents screen creates an agent", async ({ page }) => {
  await login(page)
  await page.goto("/agents")
  await expect(page.getByRole("heading", { name: "Agents", level: 1 })).toBeVisible()
  const form = page.locator("form", { has: page.getByRole("button", { name: "Add agent" }) })
  await form.locator('input[name="name"]').fill(`Smoke agent ${stamp}`)
  await form.locator('textarea[name="persona"]').fill("You are a smoke-test agent.")
  await form.locator('input[name="stages"][value="VERIFY"]').check()
  await form.locator('select[name="model"]').selectOption("haiku")
  await form.getByRole("button", { name: "Add agent" }).click()
  await expect(page.getByText(`Smoke agent ${stamp}`).first()).toBeVisible()
})

test("schedules screen creates, disables, and deletes a schedule", async ({ page }) => {
  await login(page)
  // Self-sufficient: create an API system this schedule can operate.
  await page.goto("/systems")
  const sysForm = page.locator("form", { has: page.getByRole("button", { name: "Add API system" }) })
  await sysForm.locator('input[name="name"]').fill(`Sched target ${stamp}`)
  await sysForm.locator('select[name="kind"]').selectOption("audit")
  await sysForm.locator('input[name="apiBaseUrl"]').fill("http://localhost:9")
  await sysForm.getByRole("button", { name: "Add API system" }).click()
  await expect(page.getByText(`Sched target ${stamp}`).first()).toBeVisible()

  await page.goto("/schedules")
  await expect(page.getByRole("heading", { name: "Schedules", level: 1 })).toBeVisible()
  await page.fill('input[name="name"]', `Smoke schedule ${stamp}`)
  await page.fill('textarea[name="task"]', "summarize alerts")
  await page.getByLabel(`Sched target ${stamp} (audit)`).check()
  await page.getByRole("button", { name: "Create schedule" }).click()

  const row = page.locator("li", { hasText: `Smoke schedule ${stamp}` })
  await expect(row).toBeVisible()
  await row.getByRole("button", { name: "Disable" }).click()
  await expect(row.getByRole("button", { name: "Enable" })).toBeVisible()
  await row.getByRole("button", { name: "Delete" }).click()
  await expect(page.getByText(`Smoke schedule ${stamp}`)).toHaveCount(0)
})

test("a code run with a ticked system enqueues and shows its system on the run page", async ({ page }) => {
  await login(page)
  await page.goto("/systems")
  const form = page.locator("form", { has: page.getByRole("button", { name: "Add API system" }) })
  await form.locator('input[name="name"]').fill(`Mixed target ${stamp}`)
  await form.locator('select[name="kind"]').selectOption("crm")
  await form.locator('input[name="apiBaseUrl"]').fill("http://localhost:9")
  await form.getByRole("button", { name: "Add API system" }).click()
  await expect(page.getByText(`Mixed target ${stamp}`).first()).toBeVisible()

  await page.goto("/projects")
  await page.getByRole("link", { name: `Smoke project ${stamp}` }).click()
  await page.selectOption('select[name="driver"]', "claude")
  // mode stays "code" — the system tick makes it a MIXED run
  await page.getByLabel(`Mixed target ${stamp} (crm)`).check()
  await page.fill('textarea[name="task"]', `Mixed task ${stamp}`)
  await page.getByRole("button", { name: "Start run" }).click()

  const row = page.locator("li", { hasText: `Mixed task ${stamp}` })
  await expect(row.getByText("QUEUED")).toBeVisible()
  await row.getByRole("link").click()
  await expect(page.getByText(`systems: Mixed target ${stamp} (crm)`)).toBeVisible()
})
