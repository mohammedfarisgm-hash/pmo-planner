/*
  Warnings:

  - You are about to drop the column `risks` on the `Template` table. All the data in the column will be lost.
  - You are about to drop the column `stakeholderRoles` on the `Template` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE "Template" DROP COLUMN "risks",
DROP COLUMN "stakeholderRoles",
ADD COLUMN     "archivedAt" TIMESTAMP(3),
ADD COLUMN     "description" TEXT,
ADD COLUMN     "schemaVersion" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "sourceBuiltIn" TEXT;

-- CreateTable
CREATE TABLE "TemplateUse" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "templateId" TEXT,
    "builtIn" TEXT,
    "projectId" TEXT,
    "usedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TemplateUse_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TemplateUse_organizationId_idx" ON "TemplateUse"("organizationId");

-- CreateIndex
CREATE INDEX "TemplateUse_templateId_idx" ON "TemplateUse"("templateId");

-- AddForeignKey
ALTER TABLE "TemplateUse" ADD CONSTRAINT "TemplateUse_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TemplateUse" ADD CONSTRAINT "TemplateUse_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "Template"("id") ON DELETE CASCADE ON UPDATE CASCADE;
