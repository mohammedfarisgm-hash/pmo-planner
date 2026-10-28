-- CreateEnum
CREATE TYPE "ScheduleBasis" AS ENUM ('MOST_LIKELY', 'PERT');

-- AlterTable
ALTER TABLE "Activity" ADD COLUMN     "approverStakeholderId" TEXT;

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "scheduleBasis" "ScheduleBasis" NOT NULL DEFAULT 'MOST_LIKELY';

-- AddForeignKey
ALTER TABLE "Activity" ADD CONSTRAINT "Activity_approverStakeholderId_fkey" FOREIGN KEY ("approverStakeholderId") REFERENCES "Stakeholder"("id") ON DELETE SET NULL ON UPDATE CASCADE;
