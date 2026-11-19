import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import { CONVERTED_FILES } from "./eslint.i18n-files.mjs";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Project-specific:
    "coverage/**",
    "playwright-report/**",
    "test-results/**",
    "exports/**", // scratch files and review output (gitignored): never part of a check

    "src/components/ui/**", // shadcn/ui generated primitives
  ]),
  {
    // Screens that are translated: no hard-coded words, no left/right-only styling (see eslint.i18n-files.mjs).
    files: CONVERTED_FILES,
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXText[value=/[A-Za-z\u0600-\u06FF]{2,}/]",
          message:
            "Hard-coded text: put it in messages/en.json and messages/ar.json and use next-intl.",
        },
        {
          selector:
            "JSXAttribute[name.name=/^(placeholder|aria-label|title|alt)$/] > Literal[value=/[A-Za-z]{2,}/]",
          message: "Hard-coded text: put it in the message files and use next-intl.",
        },
        {
          selector:
            "Literal[value=/(^|\s)(-?)(ml|mr|pl|pr|left|right|text-left|text-right|border-l|border-r|rounded-l|rounded-r|rounded-tl|rounded-tr|rounded-bl|rounded-br)(-|$|\s)/]",
          message:
            "Use a logical class (ms-, me-, ps-, pe-, start-, end-, text-start, text-end, border-s, border-e, rounded-s, rounded-e): the page mirrors in Arabic.",
        },
      ],
    },
  },
]);

export default eslintConfig;
