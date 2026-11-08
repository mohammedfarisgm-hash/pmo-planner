Noto Sans Arabic (Regular 400 and Bold 700), the `arabic` subset, as published by Fontsource
(`@fontsource/noto-sans-arabic` 5.3.0). SIL Open Font License 1.1 (see OFL-LICENSE.txt): free to bundle and redistribute.

Used only by the Arabic PDF export (`src/lib/exports/pdf/fonts.ts`) for Arabic letters. The Arabic subset has no Latin letters
or digits; those are set in the PDF's built-in Helvetica (a Latin Noto file was tried and made the export ~30 times slower).
