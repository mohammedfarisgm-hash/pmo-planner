import type { L } from "@/lib/exports/lang";

/**
 * The validation library's own messages, said again in the reader's language.
 *
 * Most fields of a form have a message of ours ("Give the project a name"). A rule without one answers with the
 * library's default English sentence ("Too big: expected string to have <=200 characters"), and that sentence reached
 * an Arabic screen as it was. The English is left alone; an Arabic reader gets a sentence of ours with the same figures.
 *
 * The shapes below are those of the library's English locale, `node_modules/zod/v4/locales/en.js` (one per `case` of
 * its function). `tests/unit/i18n/generated-sentences.test.ts` makes the real messages with the installed library, one
 * for every case of that file, and fails if one is not read back here: an upgrade that words a message differently, or
 * adds a kind of message, shows up there.
 *
 * Pure: screens use it in the browser through `screenText`.
 */
export interface TextRule {
  re: RegExp;
  say: (m: RegExpMatchArray, L: L) => string;
}

/** The sentences this module writes (each is the key of its Arabic in `labels-ar.ts`). */
export const VALIDATION_TEMPLATES = {
  required: "This field is required",
  wrongType: "Not a valid value: {expected} was expected, {received} was given",
  expectedValue: "Not a valid value: {value} was expected",
  oneOf: "Not a valid choice: one of {values} was expected",
  atMost: "{what} must not be more than {n}",
  lessThan: "{what} must be less than {n}",
  atLeast: "{what} must not be less than {n}",
  moreThan: "{what} must be more than {n}",
  exactly: "{what} must be exactly {n}",
  startsWith: "Not a valid text: it must start with {text}",
  endsWith: "Not a valid text: it must end with {text}",
  includes: "Not a valid text: it must contain {text}",
  pattern: "Not a valid text: it does not have the form that is asked for ({pattern})",
  format: "Not valid: {format} was expected",
  multipleOf: "Not a valid number: it must be a multiple of {n}",
  unknownKey: "Not a known field: {keys}",
  unknownKeys: "Not known fields: {keys}",
  badKey: "A name in {where} is not valid",
  badElement: "A value in {where} is not valid",
  discriminator: "Not a valid kind: {options} was expected",
  manyMatched: "Not a valid value: it fits more than one of the choices",
  invalid: "Not a valid value",
} as const;

/** What is being counted or measured, by the library's word for where the value came from. */
export const VALIDATION_SUBJECTS = {
  string: "The number of characters",
  array: "The number of items",
  set: "The number of items",
  map: "The number of entries",
  file: "The size in bytes",
  value: "The value",
} as const;

/** The library's names for kinds of value, in words ("expected string, received undefined"). Others stay as they are. */
export const VALIDATION_TYPES = {
  string: "a text",
  number: "a number",
  int: "a whole number",
  bigint: "a whole number",
  boolean: "yes or no",
  array: "a list",
  object: "a group of fields",
  record: "a group of fields",
  map: "a group of fields",
  set: "a list",
  date: "a date",
  undefined: "nothing",
  null: "an empty value",
  NaN: "not a number",
  file: "a file",
} as const;

/** The library's names of text formats that have words of ours; the others keep the library's name ("UUID"). */
export const VALIDATION_FORMATS = {
  "email address": "an e-mail address",
  URL: "a web address",
  "ISO date": "a date",
  "ISO datetime": "a date and time",
  "ISO time": "a time",
  "ISO duration": "a length of time",
  "JSON string": "text in the JSON format",
} as const;

/** Every format name of the library's English locale (the others are the keys above). */
const OTHER_FORMATS = [
  "emoji",
  "UUID",
  "UUIDv4",
  "UUIDv6",
  "nanoid",
  "GUID",
  "cuid",
  "cuid2",
  "ULID",
  "XID",
  "KSUID",
  "IPv4 address",
  "IPv6 address",
  "MAC address",
  "IPv4 range",
  "IPv6 range",
  "base64-encoded string",
  "base64url-encoded string",
  "E.164 number",
  "currency code",
  "credit card number",
  "IBAN",
  "JWT",
];
const FORMAT_NAMES = new Set<string>([...Object.keys(VALIDATION_FORMATS), ...OTHER_FORMATS]);

const typeWord = (L: L, name: string) =>
  name in VALIDATION_TYPES ? L(VALIDATION_TYPES[name as keyof typeof VALIDATION_TYPES]) : name;
const subject = (L: L, origin: string) =>
  L(
    origin in VALIDATION_SUBJECTS
      ? VALIDATION_SUBJECTS[origin as keyof typeof VALIDATION_SUBJECTS]
      : VALIDATION_SUBJECTS.value
  );

/** "<=200", ">3", "exactly 5": which sentence, and the figure. */
function bound(L: L, what: string, side: "big" | "small", adj: string, n: string): string {
  const T = VALIDATION_TEMPLATES;
  if (adj === "exactly ") return L(T.exactly, { what, n });
  if (side === "big") return L(adj === "<=" ? T.atMost : T.lessThan, { what, n });
  return L(adj === ">=" ? T.atLeast : T.moreThan, { what, n });
}

const T = VALIDATION_TEMPLATES;

export const VALIDATION_RULES: readonly TextRule[] = [
  // invalid_type: a field that was left out is "required"; anything else names the two kinds of value.
  {
    re: /^Invalid input: expected (\S+), received (\S+)$/,
    say: (m, L) =>
      m[2] === "undefined" || m[2] === "null"
        ? L(T.required)
        : L(T.wrongType, { expected: typeWord(L, m[1]), received: typeWord(L, m[2]) }),
  },
  // invalid_value
  {
    re: /^Invalid option: expected one of (.+)$/,
    say: (m, L) => L(T.oneOf, { values: m[1] }),
  },
  // too_big, too_small: a count ("to have") or a value ("to be")
  {
    re: /^Too big: expected (\w+) to (?:have|be) (<=|<|exactly )(-?[\d.]+(?:e[+-]?\d+)?n?)(?: \w+)?$/,
    say: (m, L) => bound(L, subject(L, m[1]), "big", m[2], m[3]),
  },
  {
    re: /^Too small: expected (\w+) to (?:have|be) (>=|>|exactly )(-?[\d.]+(?:e[+-]?\d+)?n?)(?: \w+)?$/,
    say: (m, L) => bound(L, subject(L, m[1]), "small", m[2], m[3]),
  },
  // invalid_format
  {
    re: /^Invalid string: must start with (".*")$/,
    say: (m, L) => L(T.startsWith, { text: m[1] }),
  },
  {
    re: /^Invalid string: must end with (".*")$/,
    say: (m, L) => L(T.endsWith, { text: m[1] }),
  },
  {
    re: /^Invalid string: must include (".*")$/,
    say: (m, L) => L(T.includes, { text: m[1] }),
  },
  {
    re: /^Invalid string: must match pattern (.+)$/,
    say: (m, L) => L(T.pattern, { pattern: m[1] }),
  },
  // not_multiple_of
  {
    re: /^Invalid number: must be a multiple of (.+)$/,
    say: (m, L) => L(T.multipleOf, { n: m[1] }),
  },
  // unrecognized_keys
  {
    re: /^Unrecognized key: (.+)$/,
    say: (m, L) => L(T.unknownKey, { keys: m[1] }),
  },
  {
    re: /^Unrecognized keys: (.+)$/,
    say: (m, L) => L(T.unknownKeys, { keys: m[1] }),
  },
  // invalid_key, invalid_element
  {
    re: /^Invalid key in (\w+)$/,
    say: (m, L) => L(T.badKey, { where: typeWord(L, m[1]) }),
  },
  {
    re: /^Invalid value in (\w+)$/,
    say: (m, L) => L(T.badElement, { where: typeWord(L, m[1]) }),
  },
  // invalid_union
  {
    re: /^Invalid discriminator value\. Expected (.+)$/,
    say: (m, L) => L(T.discriminator, { options: m[1] }),
  },
  {
    re: /^Invalid input: more than one option matched$/,
    say: (_m, L) => L(T.manyMatched),
  },
  // invalid_value with one allowed value (after the more exact "Invalid input: ..." shapes above)
  {
    re: /^Invalid input: expected (.+)$/,
    say: (m, L) => L(T.expectedValue, { value: m[1] }),
  },
  // invalid_union with nothing more to say, a pattern or a template that did not match, and the fallback
  {
    re: /^Invalid input$/,
    say: (_m, L) => L(T.invalid),
  },
  // invalid_format with the library's name of the format ("Invalid email address"): only the names it has
  {
    re: /^Invalid (.+)$/,
    say: (m, L) =>
      L(T.format, {
        format:
          m[1] in VALIDATION_FORMATS
            ? L(VALIDATION_FORMATS[m[1] as keyof typeof VALIDATION_FORMATS])
            : m[1],
      }),
  },
];

/** True for the last rule only when the format is one the library names (it must not catch "Invalid change"). */
export function isValidationDefault(text: string): boolean {
  return ruleFor(text) !== null;
}

function ruleFor(text: string): { rule: TextRule; m: RegExpMatchArray } | null {
  for (let i = 0; i < VALIDATION_RULES.length; i++) {
    const rule = VALIDATION_RULES[i];
    const m = text.match(rule.re);
    if (!m) continue;
    // The loosest shape, "Invalid <format>", is the library's only for a format it names.
    if (i === VALIDATION_RULES.length - 1 && !FORMAT_NAMES.has(m[1])) return null;
    return { rule, m };
  }
  return null;
}

/** The library's default message in the reader's language, or null when the text is not one of its messages. */
export function validationText(text: string, L: L): string | null {
  const hit = ruleFor(text);
  return hit ? hit.rule.say(hit.m, L) : null;
}
