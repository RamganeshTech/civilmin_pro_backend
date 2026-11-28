/**
 * Hand-over revisions (Q3, 2 Nov 2026): when a design changes after it was handed to CivilMind Pro, the new import is a NEW
 * revision and the old one is kept. A higher staff role approves it. Pure logic: the caller stores the list.
 *
 *   pendingApproval → approved → superseded (when a newer revision is approved)
 *
 * Approving a revision that a newer one has overtaken is refused with DRAWING_SUPERSEDED; approving by a role that is not an
 * approver is refused with ROLE_NOT_AUTHORIZED (both are SiteOps codes the team supplied, Q6).
 */
import { REVISION_APPROVER_ROLES } from "./construction.constants.js";
import { CivilMindRejection } from "./construction.civilmindIntegration.js";

export type RevisionStatus = "pendingApproval" | "approved" | "superseded";
export interface HandoffRevision {
  revisionNumber: number;
  designHash: string;
  createdAt: string;
  createdBy: string;
  status: RevisionStatus;
  approvedBy: string | null;
  approvedAt: string | null;
}

/** Adds a revision for the design as it is now. If the newest revision already holds this exact design, nothing new is added. */
export const addRevision = (revisions: HandoffRevision[], designHash: string, createdBy: string, now: Date): { revisions: HandoffRevision[]; added: boolean } => {
  const newest = revisions.reduce<HandoffRevision | null>((best, revision) => (best === null || revision.revisionNumber > best.revisionNumber ? revision : best), null);
  if (newest && newest.designHash === designHash) return { revisions, added: false };
  const next: HandoffRevision = { revisionNumber: (newest?.revisionNumber ?? 0) + 1, designHash, createdAt: now.toISOString(), createdBy, status: "pendingApproval", approvedBy: null, approvedAt: null };
  return { revisions: [...revisions, next], added: true };
};

export const approveRevision = (revisions: HandoffRevision[], revisionNumber: number, approverRole: string, approverId: string, now: Date, approverRoles: readonly string[] = REVISION_APPROVER_ROLES): HandoffRevision[] => {
  if (!approverRoles.includes(approverRole)) throw new CivilMindRejection("ROLE_NOT_AUTHORIZED", `The role "${approverRole}" cannot approve a revision. Ask ${approverRoles.join(", ")}.`);
  const target = revisions.find((revision) => revision.revisionNumber === revisionNumber);
  if (!target) throw new CivilMindRejection("EVIDENCE_MISSING", `Revision ${revisionNumber} does not exist.`);
  const newestNumber = Math.max(...revisions.map((revision) => revision.revisionNumber));
  if (target.status === "superseded" || target.revisionNumber < newestNumber) throw new CivilMindRejection("DRAWING_SUPERSEDED", `Revision ${revisionNumber} has been overtaken by revision ${newestNumber}. Approve the newest one.`);
  if (target.status === "approved") return revisions;
  return revisions.map((revision) => {
    if (revision.revisionNumber === revisionNumber) return { ...revision, status: "approved" as const, approvedBy: approverId, approvedAt: now.toISOString() };
    if (revision.status === "approved") return { ...revision, status: "superseded" as const };
    return revision;
  });
};
