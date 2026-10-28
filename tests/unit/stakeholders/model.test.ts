import { describe, expect, it } from "vitest";
import {
  DEFAULT_THRESHOLD,
  QUADRANTS,
  placeInQuadrant,
  quadrantFor,
  quadrantSides,
  roleKey,
  scoreSchema,
  stakeholderListSchema,
  stakeholderRowSchema,
  validateRegister,
  withQuadrant,
  MAX_STAKEHOLDERS,
  type StakeholderRowInput,
} from "@/lib/stakeholders/model";

const row = (over: Partial<StakeholderRowInput> = {}): StakeholderRowInput => ({
  id: "s1",
  name: "CFO / Finance",
  roleTitle: "Approves budget",
  isExternal: false,
  power: 3,
  interest: 3,
  attitude: "NEUTRAL",
  concerns: "",
  engagementStrategy: "",
  linkedUserId: null,
  contactEmail: null,
  ...over,
});

describe("quadrantFor", () => {
  it("the default threshold is 4", () => {
    expect(DEFAULT_THRESHOLD).toBe(4);
  });

  it("with the default threshold: 4 and 5 are high, 3 is not", () => {
    expect(quadrantFor(4, 4, 4)).toBe("MANAGE_CLOSELY");
    expect(quadrantFor(5, 5, 4)).toBe("MANAGE_CLOSELY");
    expect(quadrantFor(3, 3, 4)).toBe("MONITOR");
    expect(quadrantFor(5, 3, 4)).toBe("KEEP_SATISFIED");
    expect(quadrantFor(3, 5, 4)).toBe("KEEP_INFORMED");
  });

  it("the spec's four quadrants: high/high manage closely, high power keep satisfied, high interest keep informed, else monitor", () => {
    expect(quadrantFor(5, 1, 4)).toBe("KEEP_SATISFIED");
    expect(quadrantFor(1, 5, 4)).toBe("KEEP_INFORMED");
    expect(quadrantFor(1, 1, 4)).toBe("MONITOR");
  });

  it("the threshold is a boundary: exactly at it counts as high", () => {
    for (const t of [2, 3, 4, 5]) {
      expect(quadrantFor(t, t, t)).toBe("MANAGE_CLOSELY");
      expect(quadrantFor(t - 1, t - 1, t)).toBe("MONITOR");
      expect(quadrantFor(t, t - 1, t)).toBe("KEEP_SATISFIED");
      expect(quadrantFor(t - 1, t, t)).toBe("KEEP_INFORMED");
    }
  });

  it("the same scores land in different quadrants under different org thresholds", () => {
    expect(quadrantFor(3, 3, 3)).toBe("MANAGE_CLOSELY");
    expect(quadrantFor(3, 3, 4)).toBe("MONITOR");
    expect(quadrantFor(4, 3, 3)).toBe("MANAGE_CLOSELY");
    expect(quadrantFor(4, 3, 5)).toBe("MONITOR");
  });

  it("is total: every score pair at every threshold yields exactly one valid quadrant", () => {
    for (let t = 2; t <= 5; t++)
      for (let p = 1; p <= 5; p++)
        for (let i = 1; i <= 5; i++) expect(QUADRANTS).toContain(quadrantFor(p, i, t));
  });
});

describe("placeInQuadrant (grid drag and keyboard moves)", () => {
  it("always lands in the requested quadrant, for every start, target and threshold", () => {
    for (let t = 2; t <= 5; t++)
      for (let p = 1; p <= 5; p++)
        for (let i = 1; i <= 5; i++)
          for (const target of QUADRANTS) {
            const next = placeInQuadrant({ power: p, interest: i }, target, t);
            expect(quadrantFor(next.power, next.interest, t), `${p},${i} -> ${target} @${t}`).toBe(
              target
            );
            expect(scoreSchema.safeParse(next.power).success).toBe(true);
            expect(scoreSchema.safeParse(next.interest).success).toBe(true);
          }
  });

  it("changes as little as possible: an axis already on the right side keeps its value", () => {
    expect(placeInQuadrant({ power: 5, interest: 2 }, "MANAGE_CLOSELY", 4)).toEqual({
      power: 5,
      interest: 4,
    });
    expect(placeInQuadrant({ power: 5, interest: 5 }, "MANAGE_CLOSELY", 4)).toEqual({
      power: 5,
      interest: 5,
    });
    expect(placeInQuadrant({ power: 2, interest: 5 }, "KEEP_INFORMED", 4)).toEqual({
      power: 2,
      interest: 5,
    });
  });

  it("moving to a high side uses the threshold, to a low side uses threshold - 1", () => {
    expect(placeInQuadrant({ power: 1, interest: 1 }, "MANAGE_CLOSELY", 4)).toEqual({
      power: 4,
      interest: 4,
    });
    expect(placeInQuadrant({ power: 5, interest: 5 }, "MONITOR", 4)).toEqual({
      power: 3,
      interest: 3,
    });
    expect(placeInQuadrant({ power: 5, interest: 5 }, "MONITOR", 2)).toEqual({
      power: 1,
      interest: 1,
    });
  });

  it("is idempotent", () => {
    const once = placeInQuadrant({ power: 1, interest: 5 }, "KEEP_SATISFIED", 4);
    expect(placeInQuadrant(once, "KEEP_SATISFIED", 4)).toEqual(once);
  });

  it("describes the sides of each quadrant", () => {
    expect(quadrantSides("MANAGE_CLOSELY")).toEqual({ highPower: true, highInterest: true });
    expect(quadrantSides("KEEP_SATISFIED")).toEqual({ highPower: true, highInterest: false });
    expect(quadrantSides("KEEP_INFORMED")).toEqual({ highPower: false, highInterest: true });
    expect(quadrantSides("MONITOR")).toEqual({ highPower: false, highInterest: false });
  });
});

describe("validation", () => {
  it("power and interest are integers from 1 to 5", () => {
    for (const ok of [1, 2, 3, 4, 5]) expect(scoreSchema.safeParse(ok).success).toBe(true);
    for (const bad of [0, 6, -1, 2.5, Number.NaN, "3", null])
      expect(scoreSchema.safeParse(bad).success, String(bad)).toBe(false);
  });

  it("a row needs a name and valid scores; the client's quadrant is ignored", () => {
    expect(stakeholderRowSchema.safeParse(row()).success).toBe(true);
    expect(stakeholderRowSchema.safeParse(row({ name: "  " })).success).toBe(false);
    expect(stakeholderRowSchema.safeParse(row({ power: 9 })).success).toBe(false);
    const parsed = stakeholderRowSchema.parse({ ...row(), quadrant: "MANAGE_CLOSELY" });
    expect("quadrant" in parsed).toBe(false);
  });

  it("rejects unknown attitudes and bad emails", () => {
    expect(stakeholderRowSchema.safeParse({ ...row(), attitude: "ANGRY" }).success).toBe(false);
    expect(stakeholderRowSchema.safeParse(row({ contactEmail: "nope" })).success).toBe(false);
    expect(stakeholderRowSchema.safeParse(row({ contactEmail: "a@b.test" })).success).toBe(true);
    expect(stakeholderRowSchema.safeParse(row({ contactEmail: "" })).success).toBe(true);
  });

  it("limits the size of a register", () => {
    const many = Array.from({ length: MAX_STAKEHOLDERS + 1 }, (_, i) => row({ id: `s${i}` }));
    expect(stakeholderListSchema.safeParse(many).success).toBe(false);
    expect(stakeholderListSchema.safeParse(many.slice(0, MAX_STAKEHOLDERS)).success).toBe(true);
  });

  it("flags duplicate ids but allows one person to hold several roles", () => {
    expect(validateRegister([row({ id: "a" }), row({ id: "a" })])).toHaveLength(1);
    expect(
      validateRegister([
        row({ id: "a", linkedUserId: "u1" }),
        row({ id: "b", name: "Sponsor", linkedUserId: "u1" }),
      ])
    ).toEqual([]);
  });

  it("withQuadrant derives the quadrant from the scores and threshold", () => {
    expect(withQuadrant(row({ power: 5, interest: 5 }), 4).quadrant).toBe("MANAGE_CLOSELY");
    expect(withQuadrant(row({ power: 5, interest: 5 }), 5).quadrant).toBe("MANAGE_CLOSELY");
    expect(withQuadrant(row({ power: 4, interest: 4 }), 5).quadrant).toBe("MONITOR");
  });

  it("roleKey treats punctuation, case and '&' vs 'and' as the same role", () => {
    expect(roleKey("Legal & Compliance")).toBe(roleKey("legal and compliance"));
    expect(roleKey("CFO / Finance")).toBe(roleKey("cfo finance"));
    expect(roleKey("HR")).not.toBe(roleKey("Procurement"));
  });
});
