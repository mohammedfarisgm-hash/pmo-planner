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
];
