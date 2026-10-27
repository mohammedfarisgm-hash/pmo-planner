export const PROJECT_TYPES = [
  "EVENT_CONFERENCE",
  "PRODUCT_LAUNCH",
  "MARKETING_CAMPAIGN",
  "IT_IMPLEMENTATION",
  "DIGITAL_TRANSFORMATION",
  "OFFICE_RELOCATION",
  "PROCESS_IMPROVEMENT",
  "ORGANIZATIONAL_CHANGE",
  "PROCUREMENT_ONBOARDING",
  "CONSTRUCTION_FITOUT",
  "TRAINING_PROGRAM",
  "MA_INTEGRATION",
  "CUSTOM",
] as const;
export type ProjectType = (typeof PROJECT_TYPES)[number];

export const PROJECT_TYPE_LABELS: Record<ProjectType, string> = {
  EVENT_CONFERENCE: "Event / Conference",
  PRODUCT_LAUNCH: "Product Launch",
  MARKETING_CAMPAIGN: "Marketing Campaign",
  IT_IMPLEMENTATION: "IT / System Implementation",
  DIGITAL_TRANSFORMATION: "Digital Transformation",
  OFFICE_RELOCATION: "Office Relocation",
  PROCESS_IMPROVEMENT: "Process Improvement",
  ORGANIZATIONAL_CHANGE: "Organizational Change",
  PROCUREMENT_ONBOARDING: "Procurement / Vendor Onboarding",
  CONSTRUCTION_FITOUT: "Construction / Fit-out",
  TRAINING_PROGRAM: "Training Program",
  MA_INTEGRATION: "M&A / Integration",
  CUSTOM: "Custom / Other",
};

export const PROJECT_SCALES = ["SMALL", "MEDIUM", "LARGE", "ENTERPRISE"] as const;
export type ProjectScaleName = (typeof PROJECT_SCALES)[number];
export const PROJECT_SCALE_LABELS: Record<ProjectScaleName, string> = {
  SMALL: "Small",
  MEDIUM: "Medium",
  LARGE: "Large",
  ENTERPRISE: "Enterprise",
};

export const PM_POSITIONS = [
  "Project Manager",
  "Senior Project Manager",
  "Program Manager",
  "PMO Lead",
] as const;

export const CURRENCIES = [
  "USD",
  "EUR",
  "GBP",
  "SAR",
  "AED",
  "QAR",
  "KWD",
  "BHD",
  "OMR",
  "EGP",
  "JOD",
  "INR",
] as const;

export function isProjectType(v: string): v is ProjectType {
  return (PROJECT_TYPES as readonly string[]).includes(v);
}
