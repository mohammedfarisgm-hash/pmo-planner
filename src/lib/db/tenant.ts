import { prisma } from "./prisma";

/**
 * Models that carry a direct `organizationId` column. Every one of these
 * MUST only ever be queried through `forOrg()` below — never through the
 * raw `prisma` client directly from application/API code. (The raw client
 * stays available for migrations, seed scripts, and NextAuth's adapter,
 * which operates on `User`/`Account`/`Session` before an org context
 * exists.)
 */
const TENANT_SCOPED_MODELS = [
  "Project",
  "Membership",
  "Calendar",
  "StakeholderLibraryEntry",
  "Template",
  "TemplateUse",
  "AIProviderConfig",
  "AIModelPricing",
  "AICapabilityRouting",
  "AIGenerationLog",
  "AuditLog",
] as const;

type TenantScopedModel = (typeof TENANT_SCOPED_MODELS)[number];

/**
 * Returns a Prisma client extension scoped to a single organization.
 *
 * It auto-injects `organizationId` into `where` clauses for read/update/
 * delete operations and into `data` for creates, for every model listed in
 * `TENANT_SCOPED_MODELS`. This is defense-in-depth on top of explicit
 * `organizationId` filters that route handlers should still write
 * themselves — it protects against a forgotten filter leaking data across
 * organizations.
 *
 * Usage:
 *   const db = forOrg(session.organizationId);
 *   const projects = await db.project.findMany(); // auto-scoped
 *
 * Models reached only via relations (Activity, Workstream, Stakeholder,
 * Risk, etc.) are scoped indirectly: load the parent Project first with
 * `loadProjectAccess` (`src/server/projects.ts`), which finds it through
 * this extension, then check that every child id belongs to that project.
 */
export function forOrg(organizationId: string) {
  if (!organizationId) {
    throw new Error("forOrg() requires a non-empty organizationId");
  }

  return prisma.$extends({
    name: `tenant-scope:${organizationId}`,
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          if (!model || !TENANT_SCOPED_MODELS.includes(model as TenantScopedModel)) {
            return query(args);
          }

          const scopedArgs = args as Record<string, unknown> & {
            where?: Record<string, unknown>;
            data?: Record<string, unknown> | Record<string, unknown>[];
          };

          switch (operation) {
            case "findUnique":
            case "findUniqueOrThrow":
            case "findFirst":
            case "findFirstOrThrow":
            case "findMany":
            case "count":
            case "aggregate":
            case "groupBy":
            case "updateMany":
            case "deleteMany": {
              scopedArgs.where = { ...(scopedArgs.where ?? {}), organizationId };
              break;
            }
            case "update":
            case "delete": {
              // These take a unique `where`; we AND in organizationId so the
              // operation throws (not silently no-ops) if the row belongs to
              // another org.
              scopedArgs.where = { ...(scopedArgs.where ?? {}), organizationId };
              break;
            }
            case "create": {
              if (scopedArgs.data && !Array.isArray(scopedArgs.data)) {
                scopedArgs.data = { ...scopedArgs.data, organizationId };
              }
              break;
            }
            case "createMany": {
              if (Array.isArray(scopedArgs.data)) {
                scopedArgs.data = scopedArgs.data.map((row) => ({
                  ...row,
                  organizationId,
                }));
              }
              break;
            }
            case "upsert": {
              const upsertArgs = scopedArgs as Record<string, unknown> & {
                create?: Record<string, unknown>;
              };
              scopedArgs.where = { ...(scopedArgs.where ?? {}), organizationId };
              if (upsertArgs.create) {
                upsertArgs.create = { ...upsertArgs.create, organizationId };
              }
              break;
            }
            default:
              break;
          }

          return query(scopedArgs);
        },
      },
    },
  });
}

export type ScopedPrismaClient = ReturnType<typeof forOrg>;
