import type { PrismaClient } from "@prisma/client";

/**
 * Housekeeping for the demo organization (the one `prisma/seed.ts` makes): what the `demo:data` command does. No `server-only`
 * import: the command runs with tsx, outside Next.js. Everything takes the client and the organization name, so tests use a
 * throw-away organization.
 */
export const DEMO_ORG_NAME = "Demo Organization";

/** The browser tests name every project they make "E2E ..."; a test that fails half way can leave one behind. */
export const TEST_LEFTOVER_PREFIX = "E2E ";
export const isTestLeftover = (name: string) => name.startsWith(TEST_LEFTOVER_PREFIX);

/**
 * Where the command may run. It deletes data, so it refuses a production environment and any database that is not on this
 * machine or the compose network, unless the person says `--allow-remote`.
 */
export function targetProblem(env: {
  databaseUrl: string | undefined;
  nodeEnv: string | undefined;
  allowRemote: boolean;
}): string | null {
  if (env.nodeEnv === "production")
    return "NODE_ENV is production: this command only runs on development data.";
  if (!env.databaseUrl) return "DATABASE_URL is not set.";
  let host = "";
  try {
    host = new URL(env.databaseUrl).hostname;
  } catch {
    return "DATABASE_URL is not a valid URL.";
  }
  const local = ["localhost", "127.0.0.1", "[::1]", "::1", "postgres"];
  if (!local.includes(host) && !env.allowRemote)
    return `The database host is "${host}", not this machine. Pass --allow-remote only if you are sure.`;
  return null;
}

export interface DemoStatus {
  organizationFound: boolean;
  users: string[];
  projects: { id: string; name: string; status: string; testLeftover: boolean }[];
}

export async function demoStatus(
  prisma: PrismaClient,
  orgName = DEMO_ORG_NAME
): Promise<DemoStatus> {
  const org = await prisma.organization.findFirst({
    where: { name: orgName },
    select: { id: true },
  });
  if (!org) return { organizationFound: false, users: [], projects: [] };
  const [users, projects] = await Promise.all([
    prisma.user.findMany({
      where: { organizationId: org.id },
      select: { email: true },
      orderBy: { email: "asc" },
    }),
    prisma.project.findMany({
      where: { organizationId: org.id },
      select: { id: true, name: true, status: true },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  return {
    organizationFound: true,
    users: users.map((u) => u.email),
    projects: projects.map((p) => ({ ...p, testLeftover: isTestLeftover(p.name) })),
  };
}

/**
 * Removes the projects the browser tests left behind (names starting "E2E ") from the demo organization, and nothing else:
 * not the seeded project, not a project somebody made by hand, not another organization's. Without `apply` it only lists them.
 */
export async function cleanTestLeftovers(
  prisma: PrismaClient,
  opts: { apply: boolean; orgName?: string }
): Promise<{ found: string[]; deleted: number }> {
  const status = await demoStatus(prisma, opts.orgName);
  const leftovers = status.projects.filter((p) => p.testLeftover);
  if (!opts.apply || leftovers.length === 0)
    return { found: leftovers.map((p) => p.name), deleted: 0 };
  const org = await prisma.organization.findFirstOrThrow({
    where: { name: opts.orgName ?? DEMO_ORG_NAME },
    select: { id: true },
  });
  const r = await prisma.project.deleteMany({
    where: { organizationId: org.id, id: { in: leftovers.map((p) => p.id) } },
  });
  return { found: leftovers.map((p) => p.name), deleted: r.count };
}
