import { PrismaClient } from "@prisma/client"
import { PrismaPg } from "@prisma/adapter-pg"
import bcrypt from "bcryptjs"

// The canonical baseline every environment starts from: the admin user, the repo
// SystemTargets, the default pipeline agents, and the notification-settings
// singleton. Exported so the test-DB reset (tests/reset-db.ts) can re-apply the
// exact same baseline after truncating, instead of duplicating it.
export async function seedDatabase(prisma: PrismaClient) {
  const email = (process.env.ADMIN_EMAIL ?? "admin@greyline.local").toLowerCase()
  const password = process.env.ADMIN_PASSWORD; if (!password) throw new Error("Set ADMIN_PASSWORD to seed the admin user")
  const passwordHash = await bcrypt.hash(password, 12)
  await prisma.user.upsert({
    where: { email },
    update: {},
    create: { email, name: "Admin", passwordHash, role: "ADMIN" },
  })
  console.log(`Seeded admin user: ${email}`)

  // Repo targets are a STARTER SET, seeded only on a brand-new install. Unlike the
  // admin user / agents / settings above (which are safe to re-assert every deploy),
  // repo targets carry machine-specific paths and are operator-managed on /systems —
  // re-asserting them on every deploy undoes operator edits: a removed target
  // reappears and a renamed one gets a duplicate under its old name (which is exactly
  // what happened across the first VPS redeploys). So seed them only when no
  // SystemTarget exists yet; after that, leave them entirely to the operator.
  const existingTargets = await prisma.systemTarget.count()
  if (existingTargets === 0) {
    const repos = [
      { name: "Greyline CRM", repoPath: "C:/Users/mattj/Claude Projects/Greyline CRM" },
      { name: "Greyline Critical", repoPath: "C:/Users/mattj/Claude Projects/Greyline Critical" },
      { name: "Client Onboarding and Environment audit", repoPath: "C:/Users/mattj/Claude Projects/Client Onboarding and Environmnet audit" },
      { name: "Greyline Web", repoPath: "C:/Users/mattj/Claude Projects/Greyline Web" },
      { name: "GREYOS", repoPath: "C:/Users/mattj/Claude Projects/GREYOS" },
    ]
    for (const r of repos) {
      await prisma.systemTarget.create({ data: { name: r.name, kind: "repo", repoPath: r.repoPath } })
    }
    console.log(`Seeded ${repos.length} repo targets`)
  } else {
    console.log(`Skipped repo-target seeding — ${existingTargets} system target(s) already present (operator-managed)`)
  }

  const DEFAULT_AGENTS = [
    { name: "Implementer", stages: ["IMPLEMENT"], persona: "You are a careful software implementer. You make the smallest correct change, follow the repo's existing patterns, and always commit your work with a clear message." },
    { name: "Verifier", stages: ["VERIFY"], persona: "You are a meticulous verifier. You run the repo's tests and build, read failures carefully, and report exactly what you observed. You do not change product code." },
    { name: "Reviewer", stages: ["REVIEW"], persona: "You are a pragmatic senior reviewer. You read the full diff, fix findings that have one obvious low-risk solution yourself, and escalate anything requiring judgment." },
    { name: "Pusher", stages: ["PUSH"], persona: "You publish finished work. You push the branch to the remote and report the result. You never force-push." },
    { name: "Deployer", stages: ["DEPLOY"], persona: "You run exactly the configured deploy command and report its output faithfully. You run nothing else." },
  ]
  for (const a of DEFAULT_AGENTS) {
    await prisma.agent.upsert({ where: { name: a.name }, update: {}, create: { ...a, model: "sonnet" } })
  }
  console.log(`Seeded ${DEFAULT_AGENTS.length} default agents`)

  await prisma.notificationSetting.upsert({
    where: { id: "singleton" },
    update: {},
    create: { id: "singleton" },
  })
  console.log("Seeded notification settings (singleton)")
}

// Run as a script (`tsx prisma/seed.ts`, invoked by `prisma db seed`) — but NOT
// when imported by the test-DB reset, which supplies its own client.
const invokedAsScript = !!process.argv[1] && /seed\.ts$/.test(process.argv[1].replace(/\\/g, "/"))
if (invokedAsScript) {
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL })
  const prisma = new PrismaClient({ adapter })
  seedDatabase(prisma)
    .catch((e) => {
      console.error(e)
      process.exit(1)
    })
    .finally(() => prisma.$disconnect())
}
