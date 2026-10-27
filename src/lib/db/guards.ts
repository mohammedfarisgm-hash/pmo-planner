import { prisma } from "./prisma";

/**
 * Models like Activity, Workstream, Stakeholder, Risk, etc. don't carry an
 * `organizationId` column directly — they hang off a `Project`, which does.
 * These helpers verify the parent project belongs to the caller's
 * organization before any read/write, so a guessed/leaked ID from another
 * tenant can never be used to reach another org's data.
 *
 * Phase 1+ route handlers and server actions should call one of these at
 * the top of every handler that takes a `projectId` (or an ID of something
 * that hangs off a project) from the client.
 */

export class TenantAccessError extends Error {
  constructor(message = "Not found") {
    super(message);
    this.name = "TenantAccessError";
  }
}

/** Throws TenantAccessError if the project does not belong to organizationId. */
export async function assertProjectInOrg(projectId: string, organizationId: string): Promise<void> {
  const project = await prisma.project.findFirst({
    where: { id: projectId, organizationId },
    select: { id: true },
  });
  if (!project) {
    throw new TenantAccessError(`Project ${projectId} not found in organization ${organizationId}`);
  }
}

/**
 * Loads a project scoped to the organization, or throws. Prefer this over
 * a bare `prisma.project.findUnique` anywhere a projectId arrives from
 * client input.
 */
export async function getProjectOrThrow(projectId: string, organizationId: string) {
  const project = await prisma.project.findFirst({
    where: { id: projectId, organizationId },
  });
  if (!project) {
    throw new TenantAccessError(`Project ${projectId} not found in organization ${organizationId}`);
  }
  return project;
}
