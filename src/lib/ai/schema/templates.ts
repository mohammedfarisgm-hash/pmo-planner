import { z } from "zod";

/**
 * Output schema for tailorTemplate: a list of CHANGES to a template, never a whole plan. The template's activities are
 * given to the model under short keys ("a7"); every change names a key. There is no field for a date, a person or a
 * dependency type: the model can rename work, change durations (in working days), remove work and add work that follows
 * existing work. Dates are calculated afterwards by the scheduler, from these durations and the project's own calendar
 * and event dates. Optional fields are `.nullable()` (strict structured-output modes).
 */
const key = z.string().min(1).max(40);
const duration = z.number().min(0).max(500);

export const tailorTemplateSchema = z.object({
  rename: z.array(z.object({ key, name: z.string().min(2).max(200) })).max(100),
  durations: z
    .array(z.object({ key, durationO: duration, durationM: duration, durationP: duration }))
    .max(200),
  remove: z.array(key).max(60),
  add: z
    .array(
      z.object({
        /** A NEW key, not one of the template's. */
        key,
        /** The key of the workstream it belongs to ("w2"). */
        workstream: key,
        name: z.string().min(2).max(200),
        description: z.string().max(400),
        deliverable: z.string().max(200),
        durationO: duration,
        durationM: duration,
        durationP: duration,
        /** A ROLE, never a person. */
        ownerRole: z.string().max(120),
        /** Keys of the work it must wait for. */
        after: z.array(key).max(5),
      })
    )
    .max(40),
  /** One or two sentences: what was adapted and why. */
  notes: z.string().max(1000),
});
export type TailorTemplateOutput = z.infer<typeof tailorTemplateSchema>;
