import { ENGLISH, comma, countOf, semicolon, type L } from "@/lib/exports/lang";

/**
 * The plain lines that describe what a change request does ("Add activity "X" (1.16), 3 working days, 1 link").
 *
 * They are written once, in English, when the request is raised (`src/lib/change/ops.ts` and `governance.ts`) and stored with
 * the request, so an Arabic export cannot ask the code that made them for another language. It reads each line back into its
 * parts instead and writes the same sentence in the export's language. The names inside the quotes (activities, stakeholders)
 * are people's words and stay as they were typed. The set of lines is closed: `tests/unit/exports/change-lines.test.ts`
 * makes one of every kind through the real functions and checks it is understood here.
 *
 * English is returned untouched. A line that is not one of the known kinds is returned as it is, never guessed at.
 */

const QUOTED = '"(.*)"';
const CODE_NAME = "(\\S+) (.+)";

interface Rule {
  re: RegExp;
  say: (m: RegExpMatchArray, L: L) => string;
}

const countText = (L: L, n: number, noun: string, many?: string) => countOf(L, n, noun, many);
const lagText = (L: L, lag: string) => (lag ? comma(L) + L("{lag}d", { lag }) : "");

const RULES: Rule[] = [
  {
    // Add activity "X" (1.16), 3 working days, 1 link
    re: new RegExp(
      `^Add (gate|milestone|activity) ${QUOTED} \\(([^()]*)\\)(?:, (\\d+) working days?)?(?:, (\\d+) links?)?$`
    ),
    say: (m, L) =>
      L('Add {kind} "{name}" ({code})', { kind: L(m[1]), name: m[2], code: m[3] }) +
      (m[4] ? comma(L) + countText(L, Number(m[4]), "working day") : "") +
      (m[5] ? comma(L) + countText(L, Number(m[5]), "link") : ""),
  },
  {
    // Remove "X" (1.16) and 3 activities under it
    re: new RegExp(`^Remove ${QUOTED} \\(([^()]*)\\)(?: and (\\d+) activit(?:y|ies) under it)?$`),
    say: (m, L) =>
      L('Remove "{name}" ({code})', { name: m[1], code: m[2] }) +
      (m[3]
        ? L(" and {n} under it", { n: countText(L, Number(m[3]), "activity", "activities") })
        : ""),
  },
  {
    re: new RegExp(
      `^Add link: ${CODE_NAME} waits for ${CODE_NAME} \\((\\w+)(?:, ([+-]?\\d+)d)?\\)$`
    ),
    say: (m, L) =>
      L("Add link: {succ} waits for {pred} ({detail})", {
        succ: `${m[1]} ${m[2]}`,
        pred: `${m[3]} ${m[4]}`,
        detail: m[5] + lagText(L, m[6] ?? ""),
      }),
  },
  {
    re: new RegExp(
      `^Change link: ${CODE_NAME} waits for ${CODE_NAME} \\((\\w+)(?:, ([+-]?\\d+)d)?\\)$`
    ),
    say: (m, L) =>
      L("Change link: {succ} waits for {pred} ({detail})", {
        succ: `${m[1]} ${m[2]}`,
        pred: `${m[3]} ${m[4]}`,
        detail: m[5] + lagText(L, m[6] ?? ""),
      }),
  },
  {
    re: new RegExp(`^Remove link: ${CODE_NAME} no longer waits for ${CODE_NAME}$`),
    say: (m, L) =>
      L("Remove link: {succ} no longer waits for {pred}", {
        succ: `${m[1]} ${m[2]}`,
        pred: `${m[3]} ${m[4]}`,
      }),
  },
  {
    re: /^Move the event from (\S+) - (\S+) to (\S+) - (\S+)$/,
    say: (m, L) =>
      L("Move the event from {a} - {b} to {c} - {d}", { a: m[1], b: m[2], c: m[3], d: m[4] }),
  },
  {
    // Execution activities: add Execute Day 4, Execute Day 5; remove Execute Day 3
    re: /^Execution activities: (?:add (.+?))?(?:; )?(?:remove (.+))?$/,
    say: (m, L) => {
      const parts: string[] = [];
      if (m[1]) parts.push(L("add {list}", { list: translateList(m[1], L) }));
      if (m[2]) parts.push(L("remove {list}", { list: translateList(m[2], L) }));
      return L("Execution activities: {parts}", { parts: parts.join(semicolon(L)) });
    },
  },
  {
    re: new RegExp(`^Add stakeholder ${QUOTED}( \\(linked to a user\\))?$`),
    say: (m, L) =>
      L('Add stakeholder "{name}"', { name: m[1] }) + (m[2] ? L(" (linked to a user)") : ""),
  },
  {
    re: new RegExp(`^Edit stakeholder ${QUOTED}: (.+)$`),
    say: (m, L) =>
      L('Edit stakeholder "{name}": {fields}', {
        name: m[1],
        fields: m[2]
          .split(", ")
          .map((f) => L(f))
          .join(comma(L)),
      }),
  },
  {
    re: new RegExp(`^Remove stakeholder ${QUOTED}$`),
    say: (m, L) => L('Remove stakeholder "{name}"', { name: m[1] }),
  },
  {
    re: new RegExp(`^RACI: (.+) is (A/R|R|A|C|I) on ${CODE_NAME}$`),
    say: (m, L) =>
      L("RACI: {name} is {letter} on {label}", {
        name: m[1],
        letter: m[2],
        label: `${m[3]} ${m[4]}`,
      }),
  },
  {
    re: new RegExp(`^RACI: (.+) no longer has a role on ${CODE_NAME}$`),
    say: (m, L) =>
      L("RACI: {name} no longer has a role on {label}", { name: m[1], label: `${m[2]} ${m[3]}` }),
  },
  {
    re: new RegExp(`^Gate ${CODE_NAME} is now approved by (.+)$`),
    say: (m, L) =>
      L("Gate {label} is now approved by {name}", { label: `${m[1]} ${m[2]}`, name: m[3] }),
  },
  {
    re: /^This changes who counts as the project sponsor, and so who can approve change requests\.$/,
    say: (_m, L) =>
      L("This changes who counts as the project sponsor, and so who can approve change requests."),
  },
];

/** "Execute Day 4, Execute Day 5": the names are the plan's own words and stay as they are. */
function translateList(list: string, L: L): string {
  return list.split(", ").join(comma(L));
}

/** The line in the language of the export; English (and any line of an unknown kind) comes back as it is. */
export function changeLine(line: string, L: L = ENGLISH): string {
  if (L.lang === "en") return line;
  for (const rule of RULES) {
    const m = line.match(rule.re);
    if (m) return rule.say(m, L);
  }
  return line;
}

/** True when `changeLine` knows the shape of the line (used by the test that every kind of line is covered). */
export function isKnownChangeLine(line: string): boolean {
  return RULES.some((r) => r.re.test(line));
}
