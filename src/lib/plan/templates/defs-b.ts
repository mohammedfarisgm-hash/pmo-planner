import { G, milestone as ms, t, type TemplateDef } from "./dsl";

export const IT_IMPLEMENTATION: TemplateDef = {
  workstreams: [
    {
      name: "Requirements & Design",
      tasks: [
        t(
          "Gather business requirements and success criteria",
          G.I,
          [5, 8, 12],
          "Business Analyst",
          "Requirements specification",
          []
        ),
        t(
          "Assess current systems, data and integrations",
          G.P,
          [4, 7, 10],
          "Solution Architect",
          "Current-state assessment"
        ),
        t(
          "Design solution architecture and integrations",
          G.P,
          [6, 10, 15],
          "Solution Architect",
          "Solution design",
          [
            "Gather business requirements and success criteria",
            "Assess current systems, data and integrations",
          ]
        ),
        t(
          "Security and compliance review of the design",
          G.P,
          [3, 5, 8],
          "IT / Security",
          "Security approval",
          ["Design solution architecture and integrations"]
        ),
        ms("Design approved", G.P, "Steering Committee", [
          "Security and compliance review of the design",
        ]),
      ],
    },
    {
      name: "Build & Configure",
      tasks: [
        t(
          "Set up environments",
          G.E,
          [3, 5, 8],
          "IT / Security",
          "Dev, test and production environments",
          ["Design approved"]
        ),
        t(
          "Configure and develop core functionality",
          G.E,
          [15, 25, 40],
          "Delivery Lead",
          "Configured solution"
        ),
        t(
          "Build integrations and interfaces",
          G.E,
          [8, 15, 25],
          "Integration Engineer",
          "Working integrations",
          ["Set up environments"]
        ),
        t(
          "Plan and execute data migration",
          G.E,
          [8, 15, 25],
          "Data Lead",
          "Migrated and reconciled data",
          ["Set up environments"]
        ),
      ],
    },
    {
      name: "Testing & Quality",
      tasks: [
        t("Prepare test strategy and test cases", G.P, [4, 6, 10], "Quality Lead", "Test plan", [
          "Design approved",
        ]),
        t("System and integration testing", G.E, [8, 12, 20], "Quality Lead", "Test results", [
          "Configure and develop core functionality",
          "Build integrations and interfaces",
          "Prepare test strategy and test cases",
        ]),
        t("User acceptance testing", G.E, [6, 10, 15], "Business Lead", "UAT sign-off", [
          "System and integration testing",
          "Plan and execute data migration",
        ]),
        t(
          "Performance and security testing",
          G.E,
          [3, 5, 8],
          "IT / Security",
          "Performance and security report",
          ["System and integration testing"]
        ),
      ],
    },
    {
      name: "Change & Training",
      tasks: [
        t(
          "Stakeholder impact assessment and change plan",
          G.P,
          [3, 5, 8],
          "Change Lead",
          "Change plan",
          ["Gather business requirements and success criteria"]
        ),
        t(
          "Develop training materials and user guides",
          G.E,
          [5, 8, 12],
          "Training Lead",
          "Training content",
          ["Configure and develop core functionality"]
        ),
        t("Deliver end-user training", G.E, [5, 8, 12], "Training Lead", "Trained users", [
          "Develop training materials and user guides",
          "User acceptance testing",
        ]),
      ],
    },
    {
      name: "Cutover & Support",
      tasks: [
        t("Plan cutover and rollback", G.P, [3, 5, 8], "Delivery Lead", "Cutover plan", [
          "System and integration testing",
        ]),
        t(
          "Go/no-go readiness review",
          G.M,
          [1, 2, 2],
          "Project Manager",
          "Go/no-go decision pack",
          [
            "User acceptance testing",
            "Performance and security testing",
            "Deliver end-user training",
            "Plan cutover and rollback",
          ],
          { justInTime: true }
        ),
        t("Cutover and go-live", G.E, [1, 2, 4], "Delivery Lead", "System live", [
          "Go/no-go readiness review",
        ]),
        t(
          "Hypercare support",
          G.M,
          [10, 15, 20],
          "Support Lead",
          "Stabilised system and issue log",
          ["Cutover and go-live"]
        ),
        t(
          "Handover to operations and support",
          G.C,
          [3, 5, 8],
          "Support Lead",
          "Operational handover",
          ["Hypercare support"]
        ),
      ],
    },
  ],
};

export const DIGITAL_TRANSFORMATION: TemplateDef = {
  workstreams: [
    {
      name: "Strategy & Governance",
      tasks: [
        t(
          "Define transformation vision, outcomes and scope",
          G.I,
          [5, 8, 12],
          "Transformation Lead",
          "Vision and outcome map",
          []
        ),
        t(
          "Establish programme governance and decision rights",
          G.P,
          [3, 5, 8],
          "PMO Lead",
          "Governance model"
        ),
        t(
          "Build business case and funding plan",
          G.P,
          [5, 8, 12],
          "Finance Partner",
          "Approved business case",
          ["Define transformation vision, outcomes and scope"]
        ),
        t(
          "Prioritise initiatives and define roadmap",
          G.P,
          [5, 8, 12],
          "Transformation Lead",
          "Prioritised roadmap",
          ["Build business case and funding plan"]
        ),
      ],
    },
    {
      name: "Current-State & Target Design",
      tasks: [
        t(
          "Assess current processes, systems and capabilities",
          G.P,
          [8, 12, 20],
          "Business Analyst",
          "Current-state assessment",
          ["Define transformation vision, outcomes and scope"]
        ),
        t(
          "Design target operating model and architecture",
          G.P,
          [8, 12, 20],
          "Enterprise Architect",
          "Target operating model",
          ["Assess current processes, systems and capabilities"]
        ),
        t(
          "Define data, security and integration approach",
          G.P,
          [5, 8, 12],
          "IT / Security",
          "Technology approach",
          ["Design target operating model and architecture"]
        ),
        ms("Target design approved", G.P, "Steering Committee", [
          "Define data, security and integration approach",
          "Prioritise initiatives and define roadmap",
        ]),
      ],
    },
    {
      name: "Delivery Waves",
      tasks: [
        t(
          "Mobilise delivery teams and vendors",
          G.E,
          [5, 8, 15],
          "Delivery Lead",
          "Mobilised teams",
          ["Target design approved"]
        ),
        t(
          "Wave 1: pilot capability delivery",
          G.E,
          [20, 30, 45],
          "Delivery Lead",
          "Pilot in production"
        ),
        t(
          "Pilot review and lessons applied",
          G.M,
          [3, 5, 8],
          "Transformation Lead",
          "Pilot review and adjusted plan"
        ),
        t(
          "Wave 2: scale to wider business",
          G.E,
          [25, 40, 60],
          "Delivery Lead",
          "Scaled capability"
        ),
        t(
          "Decommission legacy processes and systems",
          G.E,
          [8, 15, 25],
          "Operations Lead",
          "Legacy retired"
        ),
      ],
    },
    {
      name: "People & Change Management",
      tasks: [
        t(
          "Stakeholder and change impact analysis",
          G.P,
          [4, 6, 10],
          "Change Lead",
          "Impact assessment",
          ["Define transformation vision, outcomes and scope"]
        ),
        t("Communications and engagement plan", G.P, [3, 5, 8], "Change Lead", "Engagement plan"),
        t("Skills assessment and training programme", G.E, [8, 15, 25], "HR", "Trained workforce", [
          "Target design approved",
        ]),
        t(
          "Adoption tracking and reinforcement",
          G.M,
          [10, 20, 30],
          "Change Lead",
          "Adoption metrics",
          ["Wave 1: pilot capability delivery"]
        ),
      ],
    },
    {
      name: "Value Realisation",
      tasks: [
        t(
          "Define and baseline benefit KPIs",
          G.P,
          [3, 5, 8],
          "Finance Partner",
          "Benefits baseline",
          ["Build business case and funding plan"]
        ),
        t("Track and report benefits", G.M, [5, 10, 15], "PMO Lead", "Benefit reports", [
          "Wave 1: pilot capability delivery",
        ]),
        t(
          "Transition to business as usual and close",
          G.C,
          [3, 5, 8],
          "Transformation Lead",
          "BAU handover",
          ["Wave 2: scale to wider business", "Decommission legacy processes and systems"]
        ),
      ],
    },
  ],
};

export const OFFICE_RELOCATION: TemplateDef = {
  workstreams: [
    {
      name: "Planning & Site Selection",
      tasks: [
        t(
          "Define relocation requirements, headcount and budget",
          G.I,
          [3, 5, 8],
          "Project Manager",
          "Requirements and budget",
          []
        ),
        t("Shortlist and evaluate sites", G.P, [8, 12, 20], "Facilities Lead", "Site shortlist"),
        t(
          "Negotiate lease and legal review",
          G.P,
          [10, 20, 35],
          "Legal & Compliance",
          "Signed lease",
          ["Shortlist and evaluate sites"]
        ),
        ms("Site secured", G.P, "Project Sponsor", ["Negotiate lease and legal review"]),
      ],
    },
    {
      name: "Fit-out & Facilities",
      tasks: [
        t(
          "Space planning and fit-out design",
          G.P,
          [5, 8, 12],
          "Facilities Lead",
          "Approved layout",
          ["Site secured"]
        ),
        t(
          "Appoint contractors and furniture suppliers",
          G.E,
          [5, 8, 12],
          "Procurement",
          "Contracts awarded"
        ),
        t("Execute fit-out works", G.E, [20, 30, 45], "Facilities Lead", "Completed fit-out", [
          "Appoint contractors and furniture suppliers",
        ]),
        t(
          "Permits, safety and building inspections",
          G.E,
          [3, 5, 10],
          "Facilities Lead",
          "Occupancy approval",
          ["Execute fit-out works"]
        ),
      ],
    },
    {
      name: "IT & Telecoms",
      tasks: [
        t(
          "Design network, telephony and AV requirements",
          G.P,
          [4, 6, 10],
          "IT / Security",
          "IT design",
          ["Space planning and fit-out design"]
        ),
        t(
          "Order and install network and equipment",
          G.E,
          [8, 12, 20],
          "IT / Security",
          "Installed infrastructure",
          ["Design network, telephony and AV requirements"]
        ),
        t(
          "Test connectivity and security",
          G.E,
          [2, 3, 5],
          "IT / Security",
          "Verified IT services",
          ["Order and install network and equipment"]
        ),
      ],
    },
    {
      name: "Move & People",
      tasks: [
        t(
          "Employee communications and seat allocation",
          G.P,
          [3, 5, 8],
          "HR",
          "Move communications and seating plan",
          ["Site secured"]
        ),
        t(
          "Select moving company and plan move schedule",
          G.E,
          [3, 5, 8],
          "Facilities Lead",
          "Move plan",
          ["Appoint contractors and furniture suppliers"]
        ),
        t("Pack, move and unpack by team", G.E, [3, 5, 8], "Facilities Lead", "Teams relocated", [
          "Permits, safety and building inspections",
          "Test connectivity and security",
          "Select moving company and plan move schedule",
        ]),
        ms("Move complete", G.E, "Project Sponsor", ["Pack, move and unpack by team"]),
        t(
          "Post-move support and issue resolution",
          G.M,
          [5, 8, 12],
          "Facilities Lead",
          "Resolved issue log",
          ["Move complete"]
        ),
        t(
          "Exit old premises and settle obligations",
          G.C,
          [5, 10, 15],
          "Facilities Lead",
          "Premises handed back",
          ["Move complete"]
        ),
      ],
    },
  ],
};

export const PROCESS_IMPROVEMENT: TemplateDef = {
  workstreams: [
    {
      name: "Define & Measure",
      tasks: [
        t(
          "Define problem, scope and improvement goals",
          G.I,
          [2, 3, 5],
          "Process Owner",
          "Problem statement and goals",
          []
        ),
        t(
          "Map current-state process end to end",
          G.P,
          [4, 6, 10],
          "Process Analyst",
          "Current-state process map"
        ),
        t(
          "Collect baseline performance data",
          G.P,
          [5, 8, 12],
          "Process Analyst",
          "Baseline metrics",
          ["Map current-state process end to end"]
        ),
        t(
          "Interview process users and capture pain points",
          G.P,
          [3, 5, 8],
          "Process Analyst",
          "Voice-of-the-user findings",
          ["Define problem, scope and improvement goals"]
        ),
      ],
    },
    {
      name: "Analyse & Design",
      tasks: [
        t(
          "Root-cause analysis and workshops",
          G.P,
          [4, 6, 10],
          "Process Analyst",
          "Root causes and opportunities",
          ["Collect baseline performance data"]
        ),
        t("Design future-state process", G.P, [5, 8, 12], "Process Analyst", "Future-state design"),
        t(
          "Assess impact on roles, systems and controls",
          G.P,
          [3, 5, 8],
          "Process Owner",
          "Impact assessment"
        ),
        ms("Design approved", G.P, "Steering Committee", [
          "Assess impact on roles, systems and controls",
        ]),
      ],
    },
    {
      name: "Implement & Embed",
      tasks: [
        t("Pilot new process in one area", G.E, [8, 12, 20], "Process Owner", "Pilot results", [
          "Design approved",
        ]),
        t("Refine process based on pilot", G.E, [3, 5, 8], "Process Analyst", "Refined process"),
        t(
          "Implement quick wins in parallel",
          G.E,
          [3, 5, 8],
          "Process Owner",
          "Quick wins delivered",
          ["Design approved"]
        ),
        t(
          "Update procedures, tools and controls",
          G.E,
          [4, 6, 10],
          "Process Analyst",
          "Updated documentation and tools"
        ),
        t(
          "Train teams and roll out",
          G.E,
          [6, 10, 15],
          "Process Owner",
          "Process live across the business",
          ["Refine process based on pilot", "Update procedures, tools and controls"]
        ),
      ],
    },
    {
      name: "Control & Sustain",
      tasks: [
        t(
          "Set up KPI dashboard and ownership",
          G.M,
          [3, 5, 8],
          "Process Analyst",
          "KPI dashboard",
          ["Train teams and roll out"]
        ),
        t(
          "Run audit of process compliance after rollout",
          G.M,
          [2, 3, 5],
          "Quality Lead",
          "Compliance audit report",
          ["Train teams and roll out"]
        ),
        t(
          "Post-implementation review against baseline",
          G.M,
          [3, 5, 8],
          "Process Owner",
          "Benefits report"
        ),
        t(
          "Handover to process owner",
          G.C,
          [1, 2, 3],
          "Process Owner",
          "Control plan and handover"
        ),
      ],
    },
  ],
};
