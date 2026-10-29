-- CreateEnum
CREATE TYPE "ChangeRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN');

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "allowChangeSelfApproval" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "ChangeRequest" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "ChangeRequestStatus" NOT NULL DEFAULT 'PENDING',
    "operations" JSONB NOT NULL,
    "impact" JSONB NOT NULL,
    "impactHash" TEXT NOT NULL,
    "baseVersion" INTEGER NOT NULL,
    "needsRefresh" BOOLEAN NOT NULL DEFAULT false,
    "raisedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "refreshedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionComment" TEXT,
    "selfApproved" BOOLEAN NOT NULL DEFAULT false,
    "selfApprovalReason" TEXT,
    "acknowledgementReason" TEXT,
    "resultingVersion" INTEGER,

    CONSTRAINT "ChangeRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ChangeRequest_projectId_status_idx" ON "ChangeRequest"("projectId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ChangeRequest_projectId_number_key" ON "ChangeRequest"("projectId", "number");

-- AddForeignKey
ALTER TABLE "ChangeRequest" ADD CONSTRAINT "ChangeRequest_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A decided change request (approved, rejected or withdrawn) is a record, never edited again. Only a PENDING
-- request can change (impact refresh, a decision). Deleting is still allowed so that deleting a project cascades.
CREATE OR REPLACE FUNCTION change_request_is_immutable() RETURNS trigger AS $$
BEGIN
  IF OLD."status" <> 'PENDING' THEN
    RAISE EXCEPTION 'A decided change request cannot be changed (request %).', OLD."number";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER change_request_no_update
BEFORE UPDATE ON "ChangeRequest"
FOR EACH ROW EXECUTE FUNCTION change_request_is_immutable();
