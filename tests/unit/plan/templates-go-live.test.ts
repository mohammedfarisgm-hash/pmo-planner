import { describe, expect, it } from "vitest";
import { GO_LIVE_RULES, templatePlan } from "@/lib/plan/templates";
import { PROJECT_TYPES } from "@/lib/plan/project-types";
import { GATE_KEYS, STANDARD_KEYS } from "@/lib/plan/standard";
import { findCycle } from "@/lib/plan/graph";
import { hasErrors, validatePlan } from "@/lib/plan/ops";
import { createCalendar, schedulePlan } from "@/lib/scheduler";
import type { Plan } from "@/lib/plan/types";
import { schedFromPlan } from "../../helpers/sched-from-plan";

/** Everything a task waits for, directly or not. */
function before(plan: Plan, id: string): Set<string> {
  const byId = new Map(plan.activities.map((a) => [a.id, a]));
  const seen = new Set<string>();
  const walk = (x: string) => {
    for (const d of byId.get(x)!.dependencies)
      if (!seen.has(d.predecessorId)) {
        seen.add(d.predecessorId);
        walk(d.predecessorId);
      }
  };
  walk(id);
  return seen;
}

/** Words that name the delivery itself. A task with one of them is never preparation for Go-Live Approval. */
const DELIVERY_WORDS =
  /\b(run the event|launch day|cutover|deliver training|campaign live|move complete|pack, move|wave \d|decommission|day 1)\b|^launch$|^execute day \d/i;

const PREPARING = /^(plan|prepare|design|define|develop|build|book|set up)\b/i;

describe("no template has delivery or post-event work before its Go-Live gate", () => {
  for (const type of PROJECT_TYPES) {
    describe(type, () => {
      const plan = templatePlan(type);
      const goLive = plan.activities.find((a) => a.standardKey === GATE_KEYS.golive)!;
      const closure = plan.activities.find((a) => a.standardKey === GATE_KEYS.closure)!;
      const preGoLive = before(plan, goLive.id);
      const named = (n: string) => plan.activities.find((a) => a.name === n);

      it("the template's own delivery tasks wait for Go-Live Approval and nothing before it waits for them", () => {
        for (const n of GO_LIVE_RULES[type].afterGoLive) {
          const a = named(n);
          expect(a, `${type}: "${n}" is in the template`).toBeDefined();
          expect(preGoLive.has(a!.id), `"${n}" is not before Go-Live`).toBe(false);
          expect(before(plan, a!.id).has(goLive.id), `"${n}" waits for Go-Live`).toBe(true);
        }
      });

      it("every closing task (post-delivery, post-event) waits for Go-Live Approval, and the closure gate waits for it", () => {
        const closing = plan.activities.filter(
          (a) => !a.standardKey && a.processGroup === "CLOSING"
        );
        for (const a of closing) {
          expect(preGoLive.has(a.id), `"${a.name}" is not before Go-Live`).toBe(false);
          expect(before(plan, a.id).has(goLive.id), `"${a.name}" waits for Go-Live`).toBe(true);
          expect(before(plan, closure.id).has(a.id), `the closure gate waits for "${a.name}"`).toBe(
            true
          );
        }
      });

      it("the readiness reviews come before Go-Live Approval", () => {
        for (const n of GO_LIVE_RULES[type].beforeGoLive ?? [])
          expect(preGoLive.has(named(n)!.id), n).toBe(true);
      });

      it("nothing that names the delivery itself is preparation for the gate", () => {
        for (const a of plan.activities.filter((x) => !x.standardKey && !x.isGate))
          // (Planning or preparing the delivery is preparation: "Plan cutover and rollback" is rightly before the gate.)
          if (DELIVERY_WORDS.test(a.name) && !PREPARING.test(a.name))
            expect(preGoLive.has(a.id), `"${a.name}" must not be before Go-Live`).toBe(false);
      });

      it("the closing items wait for the delivery, and the plan is valid with every standard item once", () => {
        const lessons = plan.activities.find((a) => a.standardKey === "LESSONS_LEARNED")!;
        for (const n of GO_LIVE_RULES[type].afterGoLive.filter((x) => !named(x)!.isMilestone))
          expect(
            before(plan, lessons.id).has(named(n)!.id),
            `Lessons Learned waits for "${n}"`
          ).toBe(true);
        expect(findCycle(plan.activities)).toBeNull();
        expect(hasErrors(validatePlan(plan, STANDARD_KEYS))).toBe(false);
        for (const key of STANDARD_KEYS)
          expect(plan.activities.filter((a) => a.standardKey === key)).toHaveLength(1);
      });

      it("scheduled, the delivery and the closing work all come after the Go-Live gate", () => {
        const s = schedulePlan(schedFromPlan(plan), {
          calendar: createCalendar({ weekendDays: [5, 6] }),
          startDay: "2027-03-07",
        });
        const gate = s.byId[goLive.id];
        for (const n of GO_LIVE_RULES[type].afterGoLive)
          expect(s.byId[named(n)!.id].startIndex >= gate.startIndex, n).toBe(true);
        for (const a of plan.activities.filter(
          (x) => !x.standardKey && x.processGroup === "CLOSING"
        ))
          expect(s.byId[a.id].startIndex >= gate.startIndex, a.name).toBe(true);
        // And the closure gate is the last of them.
        expect(s.byId[closure.id].startIndex).toBe(s.finishIndex);
      });
    });
  }
});

describe("the event template", () => {
  const plan = templatePlan("EVENT_CONFERENCE");
  const goLive = plan.activities.find((a) => a.standardKey === GATE_KEYS.golive)!;
  const named = (n: string) => plan.activities.find((a) => a.name === n)!;

  it("has no 'Run the event': the event is Execute Day N, one for each day, stored by number", () => {
    expect(plan.activities.some((a) => /run the event/i.test(a.name))).toBe(false);
    const days = plan.activities.filter((a) => a.eventDay);
    expect(days.map((a) => [a.name, a.eventDay])).toEqual([
      ["Execute Day 1", 1],
      ["Execute Day 2", 2],
    ]);
    for (const d of days) expect(d.dependencies.map((x) => x.predecessorId)).toEqual([goLive.id]);
  });

  it("the event is in the plan once: adding the event's days to it adds nothing for the event itself", () => {
    // Syncing the days finds them already there.
    expect(plan.activities.filter((a) => /^execute day/i.test(a.name))).toHaveLength(2);
  });

  it("the post-event survey and the settlement come after the last event day, before the closure gate", () => {
    const closure = plan.activities.find((a) => a.standardKey === GATE_KEYS.closure)!;
    const survey = named("Post-event survey and report");
    const settle = named("Settle suppliers and close finances");
    expect(before(plan, survey.id).has(named("Execute Day 2").id)).toBe(true);
    expect(before(plan, settle.id).has(survey.id)).toBe(true);
    expect(before(plan, closure.id).has(survey.id)).toBe(true);
    expect(before(plan, closure.id).has(settle.id)).toBe(true);
    expect(before(plan, goLive.id).has(survey.id)).toBe(false);
    expect(before(plan, goLive.id).has(settle.id)).toBe(false);
  });

  it("the final readiness review comes before Go-Live Approval", () => {
    expect(before(plan, goLive.id).has(named("Final readiness review").id)).toBe(true);
  });
});
