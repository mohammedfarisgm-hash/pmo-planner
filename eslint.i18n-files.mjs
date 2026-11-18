/**
 * The files whose text is in the message files (messages/en.json, messages/ar.json). In these files ESLint refuses
 * hard-coded visible text and physical left/right CSS classes (use start/end ones, so the page mirrors in Arabic).
 * A screen is added here in the same change that moves its text into the messages; the list only grows.
 */
export const CONVERTED_FILES = [
  "src/app/(auth)/**/*.tsx",
  "src/app/(app)/layout.tsx",
  "src/components/language-switch.tsx",
  "src/components/theme-toggle.tsx",
  "src/components/tracking/format.tsx",
  "src/app/(app)/dashboard/page.tsx",
  "src/app/(app)/my-tasks/page.tsx",
  "src/app/(app)/onboarding/page.tsx",
  // Slice 7c: the new-project form and the whole wizard (Steps 1-7), with the components its steps are made of.
  "src/app/(app)/projects/new/**/*.tsx",
  "src/app/(app)/projects/[[]projectId]/wizard/**/*.tsx",
  "src/components/wizard/**/*.tsx",
  "src/components/stakeholders/**/*.tsx",
  "src/components/raci/**/*.tsx",
  "src/components/risks/**/*.tsx",
  "src/components/comms/**/*.tsx",
  "src/components/gantt/**/*.tsx",
];
