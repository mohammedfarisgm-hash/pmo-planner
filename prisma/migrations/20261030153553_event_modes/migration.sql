-- AlterTable
ALTER TABLE "Activity" ADD COLUMN     "eventDay" INTEGER;

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "eventFlexible" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "noFixedDate" BOOLEAN NOT NULL DEFAULT false;
