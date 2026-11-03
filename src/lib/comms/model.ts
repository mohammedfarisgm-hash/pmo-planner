import { z } from "zod";
import {
  addCalendarDays,
  formatDay,
  nextWorkingDay,
  parseDay,
  type Day,
  type WorkCalendar,
} from "@/lib/scheduler/calendar";
import { roleKey, type Quadrant } from "@/lib/stakeholders/model";

/**
 * Communication plan: what each stakeholder or group needs to hear, in what form, how often, over
 * which channel, and who owns it. Pure. Recurring meetings are expanded into DATES here, with the
 * scheduler's working-day calendar, so they can be drawn on the timeline; the AI never picks dates.
 */

export const COMM_FREQUENCIES = [
  "Daily",
  "Weekly",
  "Bi-weekly",
  "Monthly",
  "At each milestone",
  "At each gate",
  "Once",
  "As needed",
] as const;
export type CommFrequency = (typeof COMM_FREQUENCIES)[number];

/** Frequencies a recurring meeting can have. Daily is allowed but too dense to chart. */
export const MEETING_FREQUENCIES = ["Daily", "Weekly", "Bi-weekly", "Monthly"] as const;

export const commRowSchema = z
  .object({
    id: z.string().min(1).max(100),
    stakeholderId: z.string().min(1).max(100).nullable(),
    /** Who this is for when it is not one stakeholder, e.g. "Project team". */
    audienceLabel: z.string().trim().min(1, "Say who this is for").max(160),
    informationNeeded: z.string().trim().min(1, "Say what they need to know").max(1000),
    format: z.string().trim().min(1, "Give a format").max(120),
    frequency: z.enum(COMM_FREQUENCIES),
    channel: z.string().trim().min(1, "Give a channel").max(120),
    ownerRole: z.string().trim().min(1, "Say who owns it").max(120),
    isRecurringMeeting: z.boolean(),
  })
  .refine(
    (r) =>
      !r.isRecurringMeeting || (MEETING_FREQUENCIES as readonly string[]).includes(r.frequency),
    {
      message: "A recurring meeting must be daily, weekly, bi-weekly or monthly",
      path: ["frequency"],
    }
  );
export type CommRowInput = z.infer<typeof commRowSchema>;

export const MAX_COMM_ITEMS = 80;
export const commListSchema = z
  .array(commRowSchema)
  .max(MAX_COMM_ITEMS, `At most ${MAX_COMM_ITEMS} items per project`);

export const newCommId = () => `new-${Math.random().toString(36).slice(2, 10)}`;
export const isNewCommId = (id: string) => id.startsWith("new-");

// ---------------------------------------------------------------------------------------------
// Meeting dates
// ---------------------------------------------------------------------------------------------

const MAX_OCCURRENCES = 200;

/** Same day of the month, `n` months later, clamped to the month's length (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(day: Day, n: number): Day {
  const [y, m, d] = day.split("-").map(Number);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = total % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return formatDay(
    parseDay(`${String(ny).padStart(4, "0")}-${String(nm + 1).padStart(2, "0")}-01`) +
      Math.min(d, last) -
      1
  );
}

/**
 * The dates of a recurring meeting between the project's first and last day: every occurrence is a
 * WORKING day (a date that lands on a weekend or a holiday moves to the next working day, and each
 * occurrence is anchored to the original rhythm so a shift never accumulates). Daily meetings return
 * no dates: they are too dense to chart.
 */
export function meetingDates(
  frequency: string,
  startDay: Day,
  finishDay: Day,
  calendar: WorkCalendar
): Day[] {
  if (parseDay(finishDay) < parseDay(startDay)) return [];
  const first = nextWorkingDay(calendar, startDay);
  if (parseDay(first) > parseDay(finishDay)) return [];
  const anchor = (k: number): Day | null =>
    frequency === "Weekly"
      ? addCalendarDays(first, 7 * k)
      : frequency === "Bi-weekly"
        ? addCalendarDays(first, 14 * k)
        : frequency === "Monthly"
          ? addMonths(first, k)
          : null;
  if (anchor(0) === null) return [];
  const out: Day[] = [];
  for (let k = 0; k < MAX_OCCURRENCES; k++) {
    const day = nextWorkingDay(calendar, anchor(k)!);
    if (parseDay(day) > parseDay(finishDay)) break;
    if (out[out.length - 1] !== day) out.push(day);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Template fallback, generated from the stakeholder quadrants
// ---------------------------------------------------------------------------------------------

/**
 * The Project Manager writes and runs the communication plan, so the PM is never an audience of it. (The project team,
 * which the PM leads, has its own weekly meeting.)
 */
export const isProjectManagerName = (name: string): boolean =>
  roleKey(name) === roleKey("Project Manager");

export interface CommStakeholder {
  id: string;
  name: string;
  isExternal: boolean;
  quadrant: Quadrant;
  concerns: string;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

function forStakeholder(s: CommStakeholder): Omit<CommRowInput, "id"> {
  const concerns = s.concerns.trim()
    ? ` They care about: ${s.concerns.trim().replace(/\.$/, "")}.`
    : "";
  const base = { stakeholderId: s.id, audienceLabel: s.name };
  if (norm(s.name) === "steering committee")
    return {
      ...base,
      informationNeeded: `Progress against the plan, risks and the decisions that need the committee.${concerns}`,
      format: "Steering committee meeting",
      frequency: "Monthly",
      channel: "Meeting room or video call",
      ownerRole: "Project Manager",
      isRecurringMeeting: true,
    };
  if (norm(s.name) === "project sponsor")
    return {
      ...base,
      informationNeeded: `Progress, decisions needed, risks and budget.${concerns}`,
      format: "One-to-one check-in",
      frequency: "Weekly",
      channel: "Meeting or video call",
      ownerRole: "Project Manager",
      isRecurringMeeting: true,
    };
  switch (s.quadrant) {
    case "MANAGE_CLOSELY":
      return {
        ...base,
        informationNeeded: `Detailed progress, decisions needed from them, and risks that affect them.${concerns}`,
        format: "Status meeting and report",
        frequency: "Weekly",
        channel: s.isExternal ? "Video call and email" : "Meeting or video call",
        ownerRole: "Project Manager",
        isRecurringMeeting: true,
      };
    case "KEEP_SATISFIED":
      return {
        ...base,
        informationNeeded: `A short summary of progress, risks and anything that needs their approval.${concerns}`,
        format: "Summary status report",
        frequency: "Monthly",
        channel: "Email",
        ownerRole: "Project Manager",
        isRecurringMeeting: false,
      };
    case "KEEP_INFORMED":
      return {
        ...base,
        informationNeeded: `What is happening, what changes for them and what is expected of them.${concerns}`,
        format: "Update email or newsletter",
        frequency: "Bi-weekly",
        channel: s.isExternal ? "Email" : "Email or team chat",
        ownerRole: "Project Manager",
        isRecurringMeeting: false,
      };
    default:
      return {
        ...base,
        informationNeeded: `Key milestones and any change that affects them.${concerns}`,
        format: "Milestone notice",
        frequency: "At each milestone",
        channel: "Email",
        ownerRole: "Project Manager",
        isRecurringMeeting: false,
      };
  }
}

/** The project team always gets a weekly meeting, whoever is on the stakeholder list. */
export const PROJECT_TEAM_ITEM: Omit<CommRowInput, "id"> = {
  stakeholderId: null,
  audienceLabel: "Project team",
  informationNeeded: "Priorities for the week, blockers, upcoming deadlines and who needs help.",
  format: "Team meeting",
  frequency: "Weekly",
  channel: "Meeting or video call",
  ownerRole: "Project Manager",
  isRecurringMeeting: true,
};

/**
 * A communication plan from the stakeholder quadrants: manage closely get a weekly meeting, keep
 * satisfied a monthly summary, keep informed a bi-weekly update and monitor a notice at each
 * milestone; the Sponsor and Steering Committee get their own meetings; the team meets weekly.
 */
export function templateComms(stakeholders: readonly CommStakeholder[]): CommRowInput[] {
  const items = [
    PROJECT_TEAM_ITEM,
    ...stakeholders.filter((s) => !isProjectManagerName(s.name)).map(forStakeholder),
  ];
  return items.slice(0, MAX_COMM_ITEMS).map((i) => ({ ...i, id: newCommId() }));
}

/** The template item for ONE stakeholder (used to top up whoever an AI answer left out). */
export function templateCommFor(s: CommStakeholder): CommRowInput {
  return { ...forStakeholder(s), id: newCommId() };
}
