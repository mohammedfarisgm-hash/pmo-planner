import type { Day } from "@/lib/scheduler";
import type { ChangeImpact } from "@/lib/change/impact";
import type { ChangeOp } from "@/lib/change/ops";

/** Plain data for the Changes tab: no Prisma types, safe to pass to client components. */

export type ChangeStatus = "PENDING" | "APPROVED" | "REJECTED" | "WITHDRAWN";

export interface ChangeRequestView {
  id: string;
  number: number;
  title: string;
  reason: string;
  status: ChangeStatus;
  /** Another change was approved (or progress moved the numbers) since the impact was computed. */
  needsRefresh: boolean;
  baseVersion: number;
  raisedByName: string | null;
  createdAt: string;
  refreshedAt: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionComment: string | null;
  selfApproved: boolean;
  selfApprovalReason: string | null;
  acknowledgementReason: string | null;
  resultingVersion: number | null;
  operations: ChangeOp[];
  impact: ChangeImpact;
  /** The hash the approver must send back: what they were shown. */
  impactHash: string;
  can: { approve: boolean; reject: boolean; withdraw: boolean; refresh: boolean };
  /** Why the actor cannot approve (shown instead of the button). */
  approveBlockedReason: string | null;
  /** True when the actor raised this request and the organization allows self-approval. */
  needsSelfApprovalReason: boolean;
}

export interface ChangeFormActivity {
  id: string;
  code: string;
  name: string;
  kind: "task" | "milestone" | "gate" | "summary";
  isLeaf: boolean;
  parentId: string | null;
  workstreamId: string;
  workstreamName: string;
  /** Null when it can be removed; otherwise why not. */
  removeBlockedReason: string | null;
  /** Under a started activity or a milestone/gate nothing can be added. */
  canHaveChildren: boolean;
  dependsOn: { predecessorId: string; type: "FS" | "SS" | "FF" | "SF"; lagDays: number }[];
}

export interface ChangeControlView {
  projectId: string;
  /** Change control exists once a baseline does. */
  active: boolean;
  baselineVersion: number | null;
  canRaise: boolean;
  raiseBlockedReason: string | null;
  allowSelfApproval: boolean;
  /** Who may approve besides an Org Admin. */
  sponsorNames: string[];
  requests: ChangeRequestView[];
  form: {
    workstreams: { id: string; name: string }[];
    activities: ChangeFormActivity[];
    stakeholders: { id: string; name: string }[];
    today: Day;
  };
}
