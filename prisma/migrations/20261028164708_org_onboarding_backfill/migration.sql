-- Organizations that existed before onboarding was introduced are considered onboarded.
UPDATE "Organization" SET "onboardingCompletedAt" = now() WHERE "onboardingCompletedAt" IS NULL;
