import { humanize } from "@/lib/labels";

/** The groups of `enums` in the message files; each mirrors one label map in `src/lib/labels.ts` (checked by a test). */
export type EnumGroup =
  | "orgRole"
  | "projectRole"
  | "projectStatus"
  | "changeStatus"
  | "aiCapability"
  | "aiProvider"
  | "dependencyType"
  | "scheduleBasis"
  | "templateVisibility"
  | "auditAction"
  | "progressStatus"
  | "projectType"
  | "quadrant"
  | "attitude"
  | "raciRole";

interface Translator {
  (key: string): string;
  has(key: string): boolean;
}

/** The word for a database enum value in the person's language; an unknown value is humanized, never shown raw. Pass `useTranslations("enums")` / `getTranslations("enums")`. */
export function enumLabel(t: Translator, group: EnumGroup, value: string): string {
  const key = `${group}.${value}`;
  return t.has(key) ? t(key) : humanize(value);
}
