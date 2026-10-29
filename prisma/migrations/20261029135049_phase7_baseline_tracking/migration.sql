-- AlterTable
ALTER TABLE "Activity" ADD COLUMN     "startNoEarlierThan" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "ragAmberPct" INTEGER NOT NULL DEFAULT 95,
ADD COLUMN     "ragRedPct" INTEGER NOT NULL DEFAULT 85;

-- A baseline is immutable: a new version is a new row, never an edit of an old one.
-- (Deleting is still allowed so that deleting a project can cascade.)
CREATE OR REPLACE FUNCTION baseline_is_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'A baseline cannot be changed once it is saved (version %).', OLD.version;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER baseline_no_update
BEFORE UPDATE ON "Baseline"
FOR EACH ROW EXECUTE FUNCTION baseline_is_immutable();
