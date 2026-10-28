-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "onboardingCompletedAt" TIMESTAMP(3),
ADD COLUMN     "quadrantThreshold" INTEGER NOT NULL DEFAULT 4;
