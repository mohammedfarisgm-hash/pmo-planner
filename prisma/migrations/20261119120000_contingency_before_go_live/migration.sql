-- Where the contingency of a project with a fixed date sits (decision 21, answered 19 November 2026).
--
-- Every project that EXISTS keeps the rule it was planned and baselined with: the contingency shared out in front of the
-- approval gates (false). Nothing about such a project changes.
ALTER TABLE "Project" ADD COLUMN "contingencyBeforeGoLive" BOOLEAN NOT NULL DEFAULT false;

-- Every project made from now on holds the whole contingency in front of Go-Live Approval (true).
ALTER TABLE "Project" ALTER COLUMN "contingencyBeforeGoLive" SET DEFAULT true;
