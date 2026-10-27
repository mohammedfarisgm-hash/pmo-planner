-- AlterTable
ALTER TABLE "AIProviderConfig" ADD COLUMN     "chainOrder" INTEGER,
ADD COLUMN     "credentialHint" TEXT,
ADD COLUMN     "monthlyTokenCap" INTEGER;

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "aiAllowPmOverride" BOOLEAN NOT NULL DEFAULT false;
