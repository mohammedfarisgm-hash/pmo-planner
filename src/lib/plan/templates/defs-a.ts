import { G, milestone as ms, t, type TemplateDef } from "./dsl";

export const EVENT_CONFERENCE: TemplateDef = {
  workstreams: [
    {
      name: "Programme & Content",
      tasks: [
        t(
          "Define event objectives, audience and format",
          G.I,
          [2, 3, 5],
          "Project Manager",
          "Event brief",
          []
        ),
        t("Design agenda and session structure", G.P, [3, 5, 8], "Programme Lead", "Draft agenda"),
        t(
          "Identify and invite speakers",
          G.E,
          [5, 8, 15],
          "Programme Lead",
          "Confirmed speaker list"
        ),
        t(
          "Collect speaker content and AV requirements",
          G.E,
          [5, 8, 12],
          "Programme Lead",
          "Final content and AV needs"
        ),
        t(
          "Finalise agenda and run-of-show",
          G.E,
          [2, 3, 5],
          "Programme Lead",
          "Final agenda and run-of-show"
        ),
      ],
    },
    {
      name: "Venue & Logistics",
      tasks: [
        t(
          "Define venue requirements and shortlist venues",
          G.P,
          [3, 5, 8],
          "Logistics Lead",
          "Venue shortlist",
          ["Define event objectives, audience and format"]
        ),
        t("Site visits and venue selection", G.P, [3, 5, 10], "Logistics Lead", "Selected venue"),
        t(
          "Negotiate and sign venue contract",
          G.E,
          [3, 6, 12],
          "Procurement",
          "Signed venue contract"
        ),
        t(
          "Book catering, AV and equipment suppliers",
          G.E,
          [4, 7, 12],
          "Logistics Lead",
          "Supplier contracts"
        ),
        t(
          "Plan travel, accommodation and transport",
          G.E,
          [3, 5, 8],
          "Logistics Lead",
          "Logistics plan",
          ["Negotiate and sign venue contract"]
        ),
        // As late as possible: the venue is set up and rehearsed in the working days just before the event, not weeks ahead.
        t(
          "Venue set-up and technical rehearsal",
          G.E,
          [2, 3, 4],
          "Logistics Lead",
          "Venue ready",
          ["Book catering, AV and equipment suppliers", "Finalise agenda and run-of-show"],
          { justInTime: true }
        ),
      ],
    },
    {
      name: "Marketing & Registration",
      tasks: [
        t(
          "Build event messaging and brand assets",
          G.P,
          [3, 5, 8],
          "Marketing Lead",
          "Messaging and creative",
          ["Design agenda and session structure"]
        ),
        t(
          "Set up registration platform and ticketing",
          G.E,
          [3, 5, 8],
          "Marketing Lead",
          "Live registration site",
          ["Negotiate and sign venue contract"]
        ),
        t("Launch promotion campaign", G.E, [3, 5, 8], "Marketing Lead", "Campaign live", [
          "Set up registration platform and ticketing",
          "Build event messaging and brand assets",
        ]),
        t(
          "Manage registrations and attendee communications",
          G.E,
          [15, 25, 35],
          "Marketing Lead",
          "Attendee list and reminders"
        ),
        ms("Registration closes", G.E, "Marketing Lead", ["^"]),
      ],
    },
    {
      name: "Finance & Procurement",
      tasks: [
        t(
          "Prepare event budget and sponsorship plan",
          G.P,
          [3, 5, 8],
          "Finance Partner",
          "Approved budget",
          ["Define event objectives, audience and format"]
        ),
        t(
          "Secure sponsorships and partner commitments",
          G.E,
          [10, 20, 30],
          "Sales Lead",
          "Sponsorship agreements"
        ),
        t(
          "Process supplier payments and track spend",
          G.M,
          [3, 5, 8],
          "Finance Partner",
          "Spend tracker",
          ["Book catering, AV and equipment suppliers"]
        ),
      ],
    },
    {
      name: "Event Delivery",
      tasks: [
        // Finishes with the rehearsal, just before the event (it reviews the last rehearsal day), not weeks before.
        t(
          "Final readiness review",
          G.E,
          [1, 2, 2],
          "Project Manager",
          "Readiness checklist",
          ["Venue set-up and technical rehearsal|FF", "Registration closes"],
          { justInTime: true }
        ),
        // The event itself: one activity for each day it runs, held to that day (the timeline step adds or removes days to
        // match the event's dates). They come after Go-Live Approval.
        t("Execute Day 1", G.E, [1, 1, 1], "Programme Lead", "Event day 1 delivered", [], {
          eventDay: 1,
        }),
        t("Execute Day 2", G.E, [1, 1, 1], "Programme Lead", "Event day 2 delivered", [], {
          eventDay: 2,
        }),
        t(
          "Post-event survey and report",
          G.C,
          [3, 5, 8],
          "Marketing Lead",
          "Feedback report and ROI summary",
          ["Execute Day 2"]
        ),
        t(
          "Settle suppliers and close finances",
          G.C,
          [3, 5, 8],
          "Finance Partner",
          "Final accounts"
        ),
        // On the last event day, after the programme: the venue is cleared and the hired equipment goes back. Held to
        // that day like an "Execute Day N" activity, so a weekend does not push it to the next working day.
        t(
          "Venue tear-down and equipment return",
          G.C,
          [1, 1, 2],
          "Logistics Lead",
          "Venue handed back and equipment returned",
          [],
          { lastEventDay: true }
        ),
      ],
    },
  ],
};

export const PRODUCT_LAUNCH: TemplateDef = {
  workstreams: [
    {
      name: "Product Readiness",
      tasks: [
        t(
          "Confirm launch scope, positioning and success metrics",
          G.I,
          [3, 5, 8],
          "Product Manager",
          "Launch brief",
          []
        ),
        t(
          "Finalise product specification and packaging",
          G.P,
          [5, 10, 15],
          "Product Manager",
          "Release specification"
        ),
        t(
          "Complete quality assurance and acceptance testing",
          G.E,
          [8, 12, 20],
          "Quality Lead",
          "QA sign-off"
        ),
        t(
          "Regulatory and compliance checks",
          G.E,
          [5, 10, 20],
          "Legal & Compliance",
          "Compliance clearance",
          ["Finalise product specification and packaging"]
        ),
        t(
          "Production / inventory readiness",
          G.E,
          [8, 15, 25],
          "Operations Lead",
          "Stock or release build ready",
          ["Complete quality assurance and acceptance testing"]
        ),
      ],
    },
    {
      name: "Go-to-Market",
      tasks: [
        t(
          "Define target segments, pricing and channels",
          G.P,
          [4, 6, 10],
          "Marketing Lead",
          "Go-to-market plan",
          ["Confirm launch scope, positioning and success metrics"]
        ),
        t(
          "Develop launch messaging and creative",
          G.P,
          [5, 8, 12],
          "Marketing Lead",
          "Messaging and creative assets"
        ),
        t(
          "Prepare press, partner and influencer outreach",
          G.E,
          [4, 6, 10],
          "Communications Lead",
          "Outreach pack",
          ["Develop launch messaging and creative"]
        ),
        t(
          "Execute pre-launch teaser campaign",
          G.E,
          [5, 8, 12],
          "Marketing Lead",
          "Teaser campaign delivered",
          ["^"],
          { justInTime: true }
        ),
        t(
          "Launch day campaign execution",
          G.E,
          [1, 2, 3],
          "Marketing Lead",
          "Launch campaign live",
          ["Execute pre-launch teaser campaign", "Production / inventory readiness"]
        ),
      ],
    },
    {
      name: "Sales & Customer Readiness",
      tasks: [
        t(
          "Build sales enablement materials and train sales",
          G.E,
          [5, 8, 12],
          "Sales Lead",
          "Trained sales team",
          ["Define target segments, pricing and channels"]
        ),
        t(
          "Prepare customer support playbooks and training",
          G.E,
          [4, 6, 10],
          "Customer Service Lead",
          "Support readiness",
          ["Finalise product specification and packaging"]
        ),
        t(
          "Set up order, billing and fulfilment processes",
          G.E,
          [5, 8, 12],
          "Operations Lead",
          "Order-to-cash process",
          ["Finalise product specification and packaging"]
        ),
      ],
    },
    {
      name: "Launch Control",
      tasks: [
        t(
          "Launch readiness review",
          G.M,
          [1, 2, 3],
          "Project Manager",
          "Go/no-go decision pack",
          [
            "Complete quality assurance and acceptance testing",
            "Regulatory and compliance checks",
            "Build sales enablement materials and train sales",
            "Prepare customer support playbooks and training",
            "Set up order, billing and fulfilment processes",
          ],
          { justInTime: true }
        ),
        ms("Launch", G.E, "Project Sponsor", [
          "Launch readiness review",
          "Launch day campaign execution",
        ]),
        t(
          "Hypercare and early-life monitoring",
          G.M,
          [10, 15, 20],
          "Product Manager",
          "Issue log and KPI tracking",
          ["Launch"]
        ),
        t(
          "Launch retrospective and handover to business as usual",
          G.C,
          [2, 3, 5],
          "Product Manager",
          "Retrospective report",
          ["Hypercare and early-life monitoring"]
        ),
      ],
    },
  ],
};

export const MARKETING_CAMPAIGN: TemplateDef = {
  workstreams: [
    {
      name: "Strategy & Planning",
      tasks: [
        t(
          "Define campaign objectives, KPIs and target audience",
          G.I,
          [2, 3, 5],
          "Marketing Lead",
          "Campaign brief",
          []
        ),
        t(
          "Research audience, competitors and channels",
          G.P,
          [4, 6, 10],
          "Marketing Analyst",
          "Insight summary"
        ),
        t(
          "Develop campaign strategy, messaging and channel plan",
          G.P,
          [4, 6, 10],
          "Marketing Lead",
          "Campaign strategy"
        ),
        t(
          "Set campaign budget and approval",
          G.P,
          [2, 3, 5],
          "Finance Partner",
          "Approved budget",
          ["Develop campaign strategy, messaging and channel plan"]
        ),
      ],
    },
    {
      name: "Creative & Content",
      tasks: [
        t(
          "Create creative concepts and select direction",
          G.P,
          [4, 6, 10],
          "Creative Lead",
          "Approved concept",
          ["Develop campaign strategy, messaging and channel plan"]
        ),
        t("Produce content and creative assets", G.E, [8, 12, 20], "Creative Lead", "Final assets"),
        t(
          "Legal and brand review of materials",
          G.E,
          [2, 4, 7],
          "Legal & Compliance",
          "Approved materials"
        ),
        t(
          "Localise and adapt assets by channel",
          G.E,
          [3, 5, 8],
          "Creative Lead",
          "Channel-ready assets"
        ),
      ],
    },
    {
      name: "Channels & Execution",
      tasks: [
        t(
          "Set up channels, tracking and analytics",
          G.E,
          [3, 5, 8],
          "Digital Marketing Lead",
          "Tracking and dashboards",
          ["Develop campaign strategy, messaging and channel plan"]
        ),
        t(
          "Book media and partner placements",
          G.E,
          [3, 5, 10],
          "Media Planner",
          "Booked placements",
          ["Set campaign budget and approval"]
        ),
        t(
          "Soft launch and quality check",
          G.E,
          [1, 2, 3],
          "Digital Marketing Lead",
          "Verified launch",
          ["Localise and adapt assets by channel", "Set up channels, tracking and analytics"],
          { justInTime: true }
        ),
        t(
          "Campaign live: run and optimise",
          G.E,
          [15, 25, 40],
          "Digital Marketing Lead",
          "Live campaign with weekly optimisation",
          ["Soft launch and quality check", "Book media and partner placements"]
        ),
      ],
    },
    {
      name: "Measurement & Reporting",
      tasks: [
        t(
          "Weekly performance reporting",
          G.M,
          [1, 2, 3],
          "Marketing Analyst",
          "Performance reports",
          ["Set up channels, tracking and analytics"]
        ),
        t(
          "Final analysis and ROI report",
          G.C,
          [3, 5, 8],
          "Marketing Analyst",
          "ROI and learnings report",
          ["Campaign live: run and optimise"]
        ),
        t(
          "Hand over assets and learnings to the team",
          G.C,
          [1, 2, 3],
          "Marketing Lead",
          "Asset library and playbook"
        ),
      ],
    },
  ],
};
