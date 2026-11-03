import { G, milestone as ms, t, type TemplateDef } from "./dsl";

export const ORGANIZATIONAL_CHANGE: TemplateDef = {
  workstreams: [
    {
      name: "Case for Change & Sponsorship",
      tasks: [
        t(
          "Define the change vision, drivers and scope",
          G.I,
          [3, 5, 8],
          "Change Lead",
          "Change vision and case",
          []
        ),
        t(
          "Secure executive sponsorship and leadership alignment",
          G.I,
          [3, 5, 8],
          "Project Sponsor",
          "Sponsor commitment and coalition"
        ),
        t(
          "Assess readiness and change impact by group",
          G.P,
          [5, 8, 12],
          "Change Lead",
          "Readiness and impact assessment",
          ["Define the change vision, drivers and scope"]
        ),
      ],
    },
    {
      name: "Design & Planning",
      tasks: [
        t(
          "Design new structure, roles and ways of working",
          G.P,
          [8, 12, 20],
          "HR",
          "Target organisation design",
          ["Assess readiness and change impact by group"]
        ),
        t(
          "Legal, labour-law and policy review",
          G.P,
          [4, 7, 12],
          "Legal & Compliance",
          "Compliance clearance",
          ["Design new structure, roles and ways of working"]
        ),
        t(
          "Develop change, communication and training plans",
          G.P,
          [4, 6, 10],
          "Change Lead",
          "Change management plan",
          ["Assess readiness and change impact by group"]
        ),
        ms("Change design approved", G.P, "Steering Committee", [
          "Legal, labour-law and policy review",
          "Develop change, communication and training plans",
        ]),
      ],
    },
    {
      name: "Engagement & Communication",
      tasks: [
        t(
          "Announce the change and run leadership briefings",
          G.E,
          [2, 3, 5],
          "Project Sponsor",
          "Announcement delivered",
          ["Change design approved"]
        ),
        t(
          "Manager toolkit and cascade communications",
          G.E,
          [4, 6, 10],
          "Communications Lead",
          "Cascade completed"
        ),
        t(
          "Run listening sessions and feedback loops",
          G.E,
          [10, 15, 25],
          "Change Lead",
          "Feedback log and responses"
        ),
      ],
    },
    {
      name: "Transition & Adoption",
      tasks: [
        t(
          "Deliver role-specific training and coaching",
          G.E,
          [8, 15, 25],
          "HR",
          "Trained and coached staff",
          ["Announce the change and run leadership briefings"]
        ),
        t(
          "Implement new structure, roles and processes",
          G.E,
          [10, 20, 30],
          "HR",
          "New organisation live",
          ["Deliver role-specific training and coaching"]
        ),
        t(
          "Track adoption and resistance indicators",
          G.M,
          [10, 20, 30],
          "Change Lead",
          "Adoption dashboard",
          ["Announce the change and run leadership briefings"]
        ),
        t(
          "Reinforce and embed new behaviours",
          G.M,
          [10, 15, 25],
          "Change Lead",
          "Reinforcement actions",
          ["Implement new structure, roles and processes"]
        ),
        t(
          "Review outcomes and transition to line ownership",
          G.C,
          [3, 5, 8],
          "Change Lead",
          "Outcome review and handover"
        ),
      ],
    },
  ],
};

export const PROCUREMENT_ONBOARDING: TemplateDef = {
  workstreams: [
    {
      name: "Needs & Sourcing Strategy",
      tasks: [
        t(
          "Define business need, requirements and budget",
          G.I,
          [3, 5, 8],
          "Business Owner",
          "Requirements and budget",
          []
        ),
        t(
          "Develop sourcing strategy and evaluation criteria",
          G.P,
          [3, 5, 8],
          "Procurement",
          "Sourcing plan and scorecard"
        ),
        t("Prepare and issue RFI / RFP", G.P, [4, 6, 10], "Procurement", "Issued tender documents"),
      ],
    },
    {
      name: "Evaluation & Selection",
      tasks: [
        t(
          "Receive and clarify vendor responses",
          G.E,
          [8, 12, 20],
          "Procurement",
          "Vendor responses"
        ),
        t(
          "Evaluate proposals, demos and references",
          G.E,
          [5, 8, 12],
          "Evaluation Panel",
          "Scored evaluation"
        ),
        t(
          "Due diligence: financial, security and compliance",
          G.E,
          [5, 8, 15],
          "Legal & Compliance",
          "Due-diligence report",
          ["Evaluate proposals, demos and references"]
        ),
        t(
          "Select preferred vendor and obtain approval",
          G.E,
          [2, 3, 5],
          "Steering Committee",
          "Approved selection",
          ["Due diligence: financial, security and compliance"]
        ),
      ],
    },
    {
      name: "Contracting",
      tasks: [
        t("Negotiate commercial terms and SLAs", G.E, [8, 15, 25], "Procurement", "Agreed terms", [
          "Select preferred vendor and obtain approval",
        ]),
        t(
          "Legal review and contract signature",
          G.E,
          [5, 8, 15],
          "Legal & Compliance",
          "Signed contract"
        ),
        ms("Contract signed", G.E, "Project Sponsor", ["Legal review and contract signature"]),
      ],
    },
    {
      name: "Vendor Onboarding",
      tasks: [
        t(
          "Vendor master data, access and security set-up",
          G.E,
          [3, 5, 8],
          "IT / Security",
          "Vendor onboarded in systems",
          ["Contract signed"]
        ),
        t(
          "Kick-off and governance cadence",
          G.E,
          [1, 2, 3],
          "Business Owner",
          "Governance and contacts agreed"
        ),
        t(
          "Transition services and first deliverables",
          G.E,
          [8, 15, 25],
          "Business Owner",
          "First deliverables accepted"
        ),
        t("First performance and SLA review", G.M, [2, 3, 5], "Procurement", "Performance review", [
          "Transition services and first deliverables",
        ]),
        t(
          "Handover to contract management",
          G.C,
          [2, 3, 5],
          "Procurement",
          "Contract management handover"
        ),
      ],
    },
  ],
};

export const CONSTRUCTION_FITOUT: TemplateDef = {
  workstreams: [
    {
      name: "Design & Approvals",
      tasks: [
        t(
          "Define brief, programme and budget",
          G.I,
          [3, 5, 8],
          "Project Manager",
          "Project brief",
          []
        ),
        t(
          "Concept and detailed design",
          G.P,
          [10, 20, 35],
          "Architect / Designer",
          "Detailed design package"
        ),
        t(
          "Engineering and MEP design coordination",
          G.P,
          [8, 12, 20],
          "Engineer",
          "Coordinated drawings"
        ),
        t(
          "Authority permits and approvals",
          G.P,
          [10, 20, 40],
          "Project Manager",
          "Permits issued",
          ["Concept and detailed design"]
        ),
        ms("Design and permits approved", G.P, "Project Sponsor", [
          "Engineering and MEP design coordination",
          "Authority permits and approvals",
        ]),
      ],
    },
    {
      name: "Procurement & Contracts",
      tasks: [
        t(
          "Prepare tender package and bill of quantities",
          G.P,
          [5, 8, 12],
          "Quantity Surveyor",
          "Tender package",
          ["Concept and detailed design"]
        ),
        t(
          "Tender, evaluate and award main contract",
          G.E,
          [10, 20, 30],
          "Procurement",
          "Awarded contract",
          ["Prepare tender package and bill of quantities"]
        ),
        t("Order long-lead items", G.E, [3, 5, 8], "Procurement", "Long-lead orders placed", [
          "Tender, evaluate and award main contract",
        ]),
      ],
    },
    {
      name: "Construction",
      tasks: [
        t(
          "Site mobilisation and safety induction",
          G.E,
          [3, 5, 8],
          "Contractor",
          "Mobilised site",
          ["Design and permits approved", "Tender, evaluate and award main contract"]
        ),
        t(
          "Enabling and structural / civil works",
          G.E,
          [10, 20, 35],
          "Contractor",
          "Completed civil works"
        ),
        t("MEP first fix and installation", G.E, [10, 18, 30], "Contractor", "MEP installed"),
        t("Finishes, joinery and fixtures", G.E, [10, 18, 30], "Contractor", "Completed finishes", [
          "MEP first fix and installation",
          "Order long-lead items",
        ]),
        t(
          "Weekly site inspections and progress control",
          G.M,
          [20, 40, 60],
          "Project Manager",
          "Inspection and progress reports",
          ["Site mobilisation and safety induction"]
        ),
      ],
    },
    {
      name: "Quality, Testing & Handover",
      tasks: [
        t(
          "Testing and commissioning of systems",
          G.E,
          [4, 7, 12],
          "Engineer",
          "Commissioning records",
          ["Finishes, joinery and fixtures"]
        ),
        t("Snagging and defect rectification", G.E, [5, 8, 15], "Contractor", "Snag list closed", [
          "Testing and commissioning of systems",
        ]),
        t(
          "Authority final inspection and completion certificate",
          G.E,
          [3, 6, 12],
          "Project Manager",
          "Completion certificate",
          ["Snagging and defect rectification"]
        ),
        t(
          "Handover, as-built documents and training",
          G.C,
          [3, 5, 8],
          "Project Manager",
          "Handover pack",
          ["Authority final inspection and completion certificate"]
        ),
        t(
          "Defects liability period review and final account",
          G.C,
          [3, 5, 8],
          "Quantity Surveyor",
          "Final account"
        ),
      ],
    },
  ],
};

export const TRAINING_PROGRAM: TemplateDef = {
  workstreams: [
    {
      name: "Needs & Design",
      tasks: [
        t(
          "Define learning objectives, audience and success measures",
          G.I,
          [2, 3, 5],
          "Learning Lead",
          "Training brief",
          []
        ),
        t("Training needs analysis", G.P, [4, 6, 10], "Learning Lead", "Needs analysis report"),
        t(
          "Design curriculum, modules and assessments",
          G.P,
          [5, 8, 12],
          "Instructional Designer",
          "Curriculum design"
        ),
        t(
          "Select delivery model, platform and providers",
          G.P,
          [3, 5, 8],
          "Learning Lead",
          "Delivery plan",
          ["Design curriculum, modules and assessments"]
        ),
      ],
    },
    {
      name: "Content Development",
      tasks: [
        t(
          "Develop course content and materials",
          G.E,
          [10, 18, 30],
          "Instructional Designer",
          "Course materials",
          ["Design curriculum, modules and assessments"]
        ),
        t(
          "Build assessments and evaluation tools",
          G.E,
          [3, 5, 8],
          "Instructional Designer",
          "Assessments"
        ),
        t("Pilot session and content review", G.E, [3, 5, 8], "Learning Lead", "Revised content", [
          "Develop course content and materials",
          "Build assessments and evaluation tools",
        ]),
      ],
    },
    {
      name: "Logistics & Enrolment",
      tasks: [
        t(
          "Book trainers, venues and platform",
          G.E,
          [3, 5, 8],
          "Learning Coordinator",
          "Confirmed resources",
          ["Select delivery model, platform and providers"]
        ),
        t(
          "Enrol and communicate with participants",
          G.E,
          [4, 6, 10],
          "Learning Coordinator",
          "Participant list and joining instructions",
          ["Book trainers, venues and platform"]
        ),
        t(
          "Prepare trainers (train-the-trainer)",
          G.E,
          [2, 3, 5],
          "Learning Lead",
          "Prepared trainers",
          ["Pilot session and content review"],
          { justInTime: true }
        ),
      ],
    },
    {
      name: "Delivery & Evaluation",
      tasks: [
        t("Deliver training sessions", G.E, [10, 20, 35], "Trainers", "Delivered programme", [
          "Enrol and communicate with participants",
          "Prepare trainers (train-the-trainer)",
        ]),
        t(
          "Track attendance, completion and assessment results",
          G.M,
          [10, 20, 35],
          "Learning Coordinator",
          "Completion records"
        ),
        t(
          "Participant feedback and learning impact evaluation",
          G.M,
          [3, 5, 8],
          "Learning Lead",
          "Evaluation report",
          ["Deliver training sessions"]
        ),
        t(
          "Follow-up reinforcement and close",
          G.C,
          [3, 5, 8],
          "Learning Lead",
          "Follow-up plan and close report"
        ),
      ],
    },
  ],
};

export const MA_INTEGRATION: TemplateDef = {
  workstreams: [
    {
      name: "Integration Governance",
      tasks: [
        t(
          "Set up Integration Management Office and governance",
          G.I,
          [3, 5, 8],
          "Integration Lead",
          "IMO charter and governance",
          []
        ),
        t(
          "Define integration strategy, principles and synergy targets",
          G.I,
          [5, 8, 12],
          "Integration Lead",
          "Integration strategy and synergy plan"
        ),
        t("Day-1 readiness plan", G.P, [5, 8, 12], "Integration Lead", "Day-1 plan", [
          "Define integration strategy, principles and synergy targets",
        ]),
        ms("Day 1", G.E, "Project Sponsor", ["Day-1 readiness plan"]),
      ],
    },
    {
      name: "People & Culture",
      tasks: [
        t("Retention plan for key talent", G.P, [4, 6, 10], "HR", "Retention programme", [
          "Define integration strategy, principles and synergy targets",
        ]),
        t(
          "Organisation design and role mapping",
          G.P,
          [8, 15, 25],
          "HR",
          "Combined organisation structure",
          ["Define integration strategy, principles and synergy targets"]
        ),
        t(
          "Employee communications and culture integration",
          G.E,
          [15, 25, 40],
          "Communications Lead",
          "Communication and culture plan delivered"
        ),
      ],
    },
    {
      name: "Systems & Operations",
      tasks: [
        t(
          "IT and data landscape assessment",
          G.P,
          [8, 12, 20],
          "IT / Security",
          "Systems integration plan",
          ["Define integration strategy, principles and synergy targets"]
        ),
        t(
          "Operational and process integration",
          G.E,
          [20, 35, 60],
          "Operations Lead",
          "Integrated operations",
          ["Day 1"]
        ),
        t(
          "Systems consolidation and data migration",
          G.E,
          [25, 40, 70],
          "IT / Security",
          "Consolidated systems",
          ["IT and data landscape assessment", "Day 1"]
        ),
      ],
    },
    {
      name: "Commercial & Legal",
      tasks: [
        t(
          "Customer and supplier communication and retention",
          G.E,
          [5, 10, 15],
          "Sales Lead",
          "Customer retention actions",
          ["Day-1 readiness plan"]
        ),
        t(
          "Contracts, licences and regulatory transfers",
          G.E,
          [10, 20, 40],
          "Legal & Compliance",
          "Transferred contracts and licences",
          ["Day-1 readiness plan"]
        ),
        t(
          "Finance, reporting and control integration",
          G.E,
          [15, 25, 40],
          "Finance Partner",
          "Unified reporting and controls",
          ["Day 1"]
        ),
      ],
    },
    {
      name: "Synergy Tracking & Closure",
      tasks: [
        t(
          "Track synergies and integration KPIs",
          G.M,
          [20, 40, 70],
          "Integration Lead",
          "Synergy reports",
          ["Day 1"]
        ),
        t(
          "Integration health checks and risk reviews",
          G.M,
          [10, 20, 30],
          "Integration Lead",
          "Health check reports",
          ["Day 1"]
        ),
        t(
          "Close integration and transition to business as usual",
          G.C,
          [5, 8, 12],
          "Integration Lead",
          "BAU transition and close report",
          ["Operational and process integration", "Systems consolidation and data migration"]
        ),
      ],
    },
  ],
};

export const CUSTOM: TemplateDef = {
  workstreams: [
    {
      name: "Scope & Requirements",
      tasks: [
        t(
          "Clarify objectives, deliverables and success criteria",
          G.I,
          [2, 3, 5],
          "Project Manager",
          "Objectives and success criteria",
          []
        ),
        t(
          "Gather and document requirements",
          G.P,
          [4, 6, 10],
          "Business Analyst",
          "Requirements document"
        ),
        t(
          "Plan resources, budget and approach",
          G.P,
          [3, 5, 8],
          "Project Manager",
          "Resource and budget plan"
        ),
        t(
          "Identify and engage suppliers or specialist resources",
          G.P,
          [3, 5, 10],
          "Procurement",
          "Engaged suppliers and resources",
          ["Clarify objectives, deliverables and success criteria"]
        ),
      ],
    },
    {
      name: "Delivery",
      tasks: [
        t("Design the solution or approach", G.P, [5, 8, 12], "Delivery Lead", "Approved design", [
          "Gather and document requirements",
        ]),
        t(
          "Build or execute the core work",
          G.E,
          [15, 25, 40],
          "Delivery Lead",
          "Core deliverables"
        ),
        t(
          "Review and quality-check deliverables",
          G.E,
          [3, 5, 8],
          "Quality Lead",
          "Quality-checked deliverables"
        ),
        t(
          "Run a mid-point progress and scope review",
          G.M,
          [1, 2, 3],
          "Project Manager",
          "Progress review and decisions",
          ["Design the solution or approach"]
        ),
        t("Stakeholder acceptance", G.E, [2, 3, 5], "Project Sponsor", "Accepted deliverables"),
      ],
    },
    {
      name: "Change & Communication",
      tasks: [
        t(
          "Plan and run stakeholder communications",
          G.E,
          [10, 20, 30],
          "Project Manager",
          "Communications delivered"
        ),
        t(
          "Prepare users or recipients for the outcome",
          G.E,
          [3, 6, 10],
          "Delivery Lead",
          "Readiness actions",
          ["Review and quality-check deliverables"]
        ),
        t(
          "Collect feedback and resolve issues after delivery",
          G.M,
          [3, 5, 10],
          "Project Manager",
          "Issue and feedback log",
          ["Stakeholder acceptance"]
        ),
      ],
    },
    {
      name: "Transition & Closure",
      tasks: [
        t(
          "Prepare operating guides and support arrangements",
          G.E,
          [3, 5, 8],
          "Delivery Lead",
          "Operating guides and support plan",
          ["Review and quality-check deliverables"]
        ),
        t(
          "Hand over to the owning team",
          G.C,
          [2, 3, 5],
          "Project Manager",
          "Handover documentation",
          ["Stakeholder acceptance", "Prepare operating guides and support arrangements"]
        ),
        t("Post-delivery review", G.C, [2, 3, 5], "Project Manager", "Review report"),
      ],
    },
  ],
};
