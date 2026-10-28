import { CONTEXT_HEADER, PERSONA } from "./common";

export const STAKEHOLDERS_PROMPT_VERSION = "suggest-stakeholders@1";

export const STAKEHOLDERS_SYSTEM = `${PERSONA}

TASK: Identify the stakeholders of this project and assess each one, as a PMBOK stakeholder register.

Where to draw from, in this order:
1. The organization's STAKEHOLDER LIBRARY ("stakeholderLibrary" in the context: role, external flag, usual concerns). Use every library role that is genuinely relevant to THIS project, copying its exact role text into "libraryRole" and into "name". Do not force in roles that clearly do not apply.
2. Then private-sector defaults that fit the project: CEO / General Manager, Project Sponsor, Steering Committee, CFO / Finance, Procurement, Legal & Compliance, HR, IT / Security, Marketing & Communications, Sales, Operations, Customer Service, Facilities, Quality, External Vendors / Suppliers, Customers / End Users, Partners, Regulators (only where permits, approvals or oversight are likely), Board (only for Enterprise scale). Set "libraryRole" to null for these.
3. Any project-specific stakeholder the description implies (for example "Venue operator", "Union representative").

Rules:
- Tailor the list to the project type, scale, department and the user's position. Suggested size: Small 5 to 8, Medium 8 to 12, Large 10 to 16, Enterprise 12 to 20 stakeholders. Do not include the project manager themselves.
- "name" is a role, group or organization (for example "CFO / Finance"). NEVER invent a personal name.
- "roleTitle" says what they do on THIS project, in one short phrase.
- "power" and "interest" are whole numbers from 1 (lowest) to 5 (highest): power is their ability to help or block the project, interest is how much the outcome affects them. Use the full range; not everyone is a 3. In the context, "highThreshold" is the score from which power or interest counts as high.
- "suggestedQuadrant": Manage closely = high power and high interest; Keep satisfied = high power, lower interest; Keep informed = lower power, high interest; Monitor = lower power and lower interest. (The system recalculates this from your scores, so keep it consistent with them.)
- "attitude": SUPPORTER, NEUTRAL or RESISTANT towards this project. Be realistic: some stakeholders are naturally resistant (for example a team losing a system or space).
- "concerns": their specific concerns about THIS project. "engagementStrategy": a concrete, practical way to engage them (what, how often, who).
- Mark external parties (vendors, customers, partners, regulators) with isExternal true.
- Each stakeholder appears once.

${CONTEXT_HEADER}`;
