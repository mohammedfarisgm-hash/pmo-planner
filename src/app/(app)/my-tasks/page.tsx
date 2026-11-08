import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { requireActor } from "@/lib/auth/session";
import { DUE_WINDOW_DAYS } from "@/lib/progress/metrics";
import { loadMyTasks, type MyTask } from "@/server/tracking";
import { StatusBadge, fmtDay } from "@/components/tracking/format";

async function Group({ title, tasks, testId }: { title: string; tasks: MyTask[]; testId: string }) {
  const t = await getTranslations("myTasks");
  const tag = await getLocale();
  return (
    <section aria-labelledby={`${testId}-h`} className="space-y-2">
      <h2 id={`${testId}-h`} className="text-lg font-semibold">
        {title} ({tasks.length})
      </h2>
      {tasks.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t("nothing")}</p>
      ) : (
        <ul className="divide-y rounded-md border text-sm" data-testid={testId}>
          {tasks.map((task) => (
            <li key={task.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
              <span>
                <span className="text-muted-foreground me-1 tabular-nums">{task.code}</span>
                {task.name}
                <span className="text-muted-foreground"> {t("in")} </span>
                <Link href={`/projects/${task.projectId}/progress`} className="underline">
                  {task.projectName}
                </Link>
              </span>
              <span className="flex items-center gap-2 whitespace-nowrap">
                {t("due", { date: fmtDay(task.plannedFinish, tag) })}
                <StatusBadge status={task.status} />
                {!task.isMilestone && <span className="tabular-nums">{task.percentComplete}%</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Work assigned to the signed-in person across baselined projects, grouped by urgency. */
export default async function MyTasksPage() {
  const actor = await requireActor();
  const t = await getTranslations("myTasks");
  const tag = await getLocale();
  const mine = await loadMyTasks(actor);
  return (
    <section className="space-y-6">
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
      <p className="text-muted-foreground text-sm">
        {t("asOf", { date: fmtDay(mine.today, tag) })}
      </p>
      <Group title={t("overdue")} tasks={mine.overdue} testId="my-overdue" />
      <Group
        title={t("dueWindow", { days: DUE_WINDOW_DAYS })}
        tasks={mine.dueThisWeek}
        testId="my-week"
      />
      <Group title={t("later")} tasks={mine.later} testId="my-later" />
    </section>
  );
}
