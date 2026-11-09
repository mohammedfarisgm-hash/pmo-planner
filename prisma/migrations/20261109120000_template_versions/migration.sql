-- Template version history: the content a template had before it was replaced is kept, append-only.
ALTER TABLE "Template" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;

CREATE TABLE "TemplateVersion" (
    "id" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "structure" JSONB NOT NULL,
    "schemaVersion" INTEGER NOT NULL DEFAULT 1,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TemplateVersion_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TemplateVersion_templateId_version_key" ON "TemplateVersion"("templateId", "version");

ALTER TABLE "TemplateVersion" ADD CONSTRAINT "TemplateVersion_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "Template"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A version is never changed after it is written.
CREATE OR REPLACE FUNCTION template_version_no_update() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'A template version cannot be changed';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER template_version_no_update BEFORE UPDATE ON "TemplateVersion"
  FOR EACH ROW EXECUTE FUNCTION template_version_no_update();
