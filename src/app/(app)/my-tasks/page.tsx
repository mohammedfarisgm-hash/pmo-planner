import Link from "next/link";
import { requireActor } from "@/lib/auth/session";
import { DUE_WINDOW_LABEL } from "@/lib/progress/metrics";
import { loadMyTasks, type MyTask } from "@/server/tracking";
import { StatusBadge, fmtDay } from "@/components/tracking/format";

function Group({ title, tasks, testId }: { title: string; tasks: MyTask[]; testId: string }) {
  return (
    <section aria-labelledby={`${testId}-h`} className="space-y-2">
      <h2 id={`${testId}-h`} className="text-lg font-semibold">
        {title} ({tasks.length})
      </h2>
      {tasks.length === 0 ? (
        <p className="text-muted-foreground text-sm">Nothing here.</p>
      ) : (
        <ul className="divide-y rounded-md border text-sm" data-testid={testId}>
          {tasks.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
              <span>
                <span className="text-muted-foreground mr-1 tabular-nums">{t.code}</span>
                {t.name}
                <span className="text-muted-foreground"> in </span>
                <Link href={`/projects/${t.projectId}/progress`} className="underline">
                  {t.projectName}
                </Link>
              </span>
              <span className="flex items-center gap-2 whitespace-nowrap">
                Due {fmtDay(t.plannedFinish)}
                <StatusBadge status={t.status} />
                {!t.isMilestone && <span className="tabular-nums">{t.percentComplete}%</span>}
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
  const mine = await loadMyTasks(actor);
  return (
    <section className="space-y-6">
      <h1 className="text-2xl font-semibold">My tasks</h1>
      <p className="text-muted-foreground text-sm">As of {fmtDay(mine.today)}.</p>
      <Group title="Overdue" tasks={mine.overdue} testId="my-overdue" />
      <Group title={DUE_WINDOW_LABEL} tasks={mine.dueThisWeek} testId="my-week" />
      <Group title="Later" tasks={mine.later} testId="my-later" />
    </section>
  );
}
