import { describe, expect, it } from "vitest";
import { XMLParser } from "fast-xml-parser";
import { LABELS_AR, MONTHS_AR } from "@/lib/exports/labels-ar";
import { buildMsProjectXml } from "@/lib/exports/msproject-xml/msproject";
import { audienceText, buildPlanPdf } from "@/lib/exports/pdf/plan-document";
import { SAMPLE_HOLIDAY, SAMPLE_START, sampleModel } from "../../helpers/export-model";
import { parsePdf } from "../../helpers/pdf-text";

/** Small things from the review of the sample files. */
describe("a name is not followed by itself in brackets", () => {
  it("'Venue Manager (Venue Manager)' is just 'Venue Manager'; a different stakeholder is still named", () => {
    expect(audienceText("Venue Manager", "Venue Manager")).toBe("Venue Manager");
    expect(audienceText("Venue Manager", " venue manager ")).toBe("Venue Manager");
    expect(audienceText("Sponsors", "Project Sponsor")).toBe("Sponsors (Project Sponsor)");
    expect(audienceText("Project team", "")).toBe("Project team");
  });

  it("the PDF's communication plan never prints a name twice", async () => {
    const model = sampleModel();
    model.comms = [
      { ...model.comms[0], audience: "Venue Manager", stakeholder: "Venue Manager" },
      { ...model.comms[0], audience: "Sponsors", stakeholder: "Project Sponsor" },
    ];
    const text = (await parsePdf(await buildPlanPdf(model))).text;
    expect(text).not.toContain("Venue Manager (Venue Manager)");
    expect(text).toContain("Sponsors (Project Sponsor)");
  });
});

describe("the Gantt snapshot names its months with the year in full, from the month the project starts in", () => {
  it("English: 'Mar 2027' at the start (the project starts on the 7th), then 'Apr 2027'; never 'Apr 27'", async () => {
    expect(SAMPLE_START).toBe("2027-03-07");
    const text = (await parsePdf(await buildPlanPdf(sampleModel()))).text;
    expect(text).toContain("Mar 2027");
    expect(text).toContain("Apr 2027");
    // "Apr 27" reads as the 27th of April
    expect(text).not.toMatch(
      /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec) \d{2}\b(?!\d)/
    );
  });

  it("Arabic: the same months by their Arabic names, with the year in Western digits", async () => {
    const text = (await parsePdf(await buildPlanPdf(sampleModel(), "ar"))).text.normalize("NFKC");
    expect(text).toContain(MONTHS_AR[2]); // مارس
    expect(text).toContain(MONTHS_AR[3]); // أبريل
    expect(text).toMatch(/2027/);
    expect(text).not.toMatch(/\b(Mar|Apr|May) 20?27\b/);
  });
});

describe("MS Project: a calendar exception carries the holiday's name", () => {
  const exceptionsOf = (xml: string) => {
    const doc = new XMLParser({ ignoreAttributes: false }).parse(xml) as {
      Project: { Calendars: { Calendar: { Exceptions?: { Exception: unknown } } } };
    };
    const e = doc.Project.Calendars.Calendar.Exceptions?.Exception;
    return (Array.isArray(e) ? e : e ? [e] : []) as {
      Name: string;
      TimePeriod: { FromDate: string };
    }[];
  };

  it("uses the name the calendar gives the day, escaped", () => {
    const model = sampleModel();
    model.calendar.holidayNames = { [SAMPLE_HOLIDAY]: "Founding Day & <Co>" };
    const xml = buildMsProjectXml(model);
    expect(xml).toContain("<Name>Founding Day &amp; &lt;Co&gt;</Name>");
    const list = exceptionsOf(xml);
    expect(list.length).toBe(1);
    expect(list[0].Name).toBe("Founding Day & <Co>");
    expect(list[0].TimePeriod.FromDate.slice(0, 10)).toBe(SAMPLE_HOLIDAY);
  });

  it("a day with no name keeps the plain words", () => {
    const model = sampleModel();
    model.calendar.holidayNames = {};
    expect(exceptionsOf(buildMsProjectXml(model))[0].Name).toBe("Non-working day");
    delete model.calendar.holidayNames;
    expect(exceptionsOf(buildMsProjectXml(model))[0].Name).toBe("Non-working day");
  });
});

describe("the Arabic RACI legend", () => {
  it("calls the Accountable person المُساءَل, one per activity", () => {
    const legend =
      LABELS_AR["R responsible, A accountable (one per activity), C consulted, I informed."];
    expect(legend).toContain("A المُساءَل (واحد لكل نشاط)");
    expect(legend).not.toContain("مسؤول أمام الجهة");
  });
});
