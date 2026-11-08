-- A person's language is their own choice; until they make one they follow the organization default.
ALTER TABLE "User" ALTER COLUMN "locale" DROP NOT NULL;
ALTER TABLE "User" ALTER COLUMN "locale" DROP DEFAULT;
UPDATE "User" SET "locale" = NULL;
ALTER TABLE "Organization" ADD COLUMN "defaultLocale" TEXT NOT NULL DEFAULT 'en';
