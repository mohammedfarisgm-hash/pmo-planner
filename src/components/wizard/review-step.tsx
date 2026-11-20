"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import {
  RaciGrid,
  type RaciActivityRow,
  type RaciStakeholderCol,
} from "@/components/raci/raci-grid";
import {
  RiskRegister,
  type RiskActivity,
  type RiskWorkstream,
} from "@/components/risks/risk-register";
import {
  CommPlan,
  type CommStakeholderOption,
  type MeetingSeriesView,
} from "@/components/comms/comm-plan";
import { MilestonesGates } from "./milestones-gates";
import { gatesTabToFix } from "@/lib/baseline/gates-tab";
import type { ReadinessView } from "@/lib/progress/view-types";
import type { RaciCell } from "@/lib/raci/model";
import type { RiskRow } from "@/lib/risks/model";
import type { CommRowInput } from "@/lib/comms/model";
import { WizardShell } from "./wizard-shell";

export interface ReviewData {
  /** Changes when generation replaces a tab's data, so only that tab remounts. */
  keys: { raci: string; risks: string; comms: string };
  raci: {
    activities: RaciActivityRow[];
    stakeholders: RaciStakeholderCol[];
    cells: RaciCell[];
    violationCount: number;
  };
  risks: { rows: RiskRow[]; workstreams: RiskWorkstream[]; activities: RiskActivity[] };
  comms: {
    rows: CommRowInput[];
    stakeholders: CommStakeholderOption[];
    meetings: MeetingSeriesView[];
    hasTimeline: boolean;
  };
  readiness: ReadinessView;
}

/**
 * Step 7: review the governance documents (RACI, risks, communication plan). Each tab autosaves on its
 * own; this container only keeps their flush functions so leaving the step can wait for pending saves.
 */
export function ReviewStep({
  projectId,
  data,
  reached,
  canEdit,
}: {
  projectId: string;
  data: ReviewData;
  reached: number;
  canEdit: boolean;
}) {
  const router = useRouter();
  const t = useTranslations("wizard.review");
  const [savers] = useState(
    () => new Map<string, { flush: () => Promise<void>; dirty: () => boolean }>()
  );
  const [tab, setTab] = useState("raci");
  // What the gates tab lists, and so what its label counts.
  const gatesToFix = gatesTabToFix(data.readiness).length;
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Called from each tab on every render: it only refreshes a ref, so it never triggers a render.
  const reg = (key: string) => (flush: () => Promise<void>, dirty: () => boolean) => {
    savers.set(key, { flush, dirty });
  };
  const regRaci = reg("raci");
  const regRisks = reg("risks");
  const regComms = reg("comms");

  const flushAll = async () => {
    for (const s of savers.values()) if (s.dirty()) await s.flush();
  };

  const finish = async () => {
    setError(null);
    setLeaving(true);
    try {
      for (const s of savers.values()) if (s.dirty()) await s.flush();
      router.push("/dashboard");
    } catch {
      setError(t("fixBeforeLeaving"));
      setLeaving(false);
    }
  };

  return (
    <WizardShell projectId={projectId} step={7} reached={reached}>
      <div className="space-y-4">
        <p className="text-muted-foreground max-w-3xl text-sm">{t("intro")}</p>
        <Tabs value={tab} onValueChange={(v) => setTab(String(v))}>
          <TabsList aria-label={t("sections")}>
            <TabsTrigger value="raci">
              {t("tabRaci")}
              {data.raci.violationCount > 0
                ? " " + t("toFix", { n: data.raci.violationCount })
                : ""}
            </TabsTrigger>
            <TabsTrigger value="risks">{t("tabRisks", { n: data.risks.rows.length })}</TabsTrigger>
            <TabsTrigger value="comms">{t("tabComms", { n: data.comms.rows.length })}</TabsTrigger>
            <TabsTrigger value="gates">
              {t("tabGates")}
              {gatesToFix > 0 ? " " + t("toFix", { n: gatesToFix }) : ""}
            </TabsTrigger>
          </TabsList>
          <TabsContent value="raci" keepMounted>
            <RaciGrid
              key={data.keys.raci}
              projectId={projectId}
              activities={data.raci.activities}
              stakeholders={data.raci.stakeholders}
              initialCells={data.raci.cells}
              canEdit={canEdit}
              registerSave={regRaci}
            />
          </TabsContent>
          <TabsContent value="risks" keepMounted>
            <RiskRegister
              key={data.keys.risks}
              projectId={projectId}
              initialRows={data.risks.rows}
              workstreams={data.risks.workstreams}
              activities={data.risks.activities}
              canEdit={canEdit}
              registerSave={regRisks}
            />
          </TabsContent>
          <TabsContent value="comms" keepMounted>
            <CommPlan
              key={data.keys.comms}
              projectId={projectId}
              initialRows={data.comms.rows}
              stakeholders={data.comms.stakeholders}
              meetings={data.comms.meetings}
              hasTimeline={data.comms.hasTimeline}
              canEdit={canEdit}
              registerSave={regComms}
            />
          </TabsContent>
          <TabsContent value="gates" keepMounted>
            <MilestonesGates
              projectId={projectId}
              initial={data.readiness}
              canEdit={canEdit}
              active={tab === "gates"}
              flushAll={flushAll}
            />
          </TabsContent>
        </Tabs>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <div className="flex items-center justify-between border-t pt-4">
          <Link href={`/projects/${projectId}/wizard/6`} className="text-sm underline">
            {t("backToSchedule")}
          </Link>
          <Button type="button" onClick={() => void finish()} disabled={leaving}>
            {t("saveAndGo")}
          </Button>
        </div>
      </div>
    </WizardShell>
  );
}
