-- DropIndex
DROP INDEX "Activity_projectId_wbsCode_key";

-- AlterTable
ALTER TABLE "IntakeAnswer" ADD COLUMN     "options" JSONB,
ADD COLUMN     "rationale" TEXT;

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "customType" TEXT;

-- CreateIndex
CREATE INDEX "Activity_projectId_wbsCode_idx" ON "Activity"("projectId", "wbsCode");
