import { isValidObjectId } from "mongoose";
import { LifeCycleModel, type ILifeCycle, type IGateChecklistItem, type IGateSignOff } from "../../models/lifecycle_model/lifeCycle.model.js";
import { ApiError } from "../../utils/apiError.js";
import { LIFECYCLE_GATES_CONFIG } from "./lifecycleGates.config.js";
import { pickFields } from "../../utils/utils.js";

interface IUpdateDraftInput {
  checklist?: IGateChecklistItem[];
  notes?: string;
  applicability?: "REQUIRED" | "NA" | "PENDING";
  naReason?: string | null;
  evidenceIds?: string[];
}

const ALLOWED_DRAFT_FIELDS: (keyof IUpdateDraftInput)[] = [
  "checklist",
  "notes",
  "applicability",
  "naReason",
  "evidenceIds",
];

export const assertProjectBelongsToOrg = async (organizationId: string, projectId: string): Promise<void> => {
  if (!isValidObjectId(organizationId)) throw new ApiError(400, "Invalid organizationId");
  if (!isValidObjectId(projectId)) throw new ApiError(400, "Invalid projectId");

  //   const project = await ProjectModel.findOne({ _id: projectId, organizationId, isActive: true });
  //   if (!project) throw new ApiError(404, "Project not found for this organization");
};

export const initializeLifeCycleGates = async (
  organizationId: string,
  projectId: string,
  createdBy: string
): Promise<{ gates: ILifeCycle[] }> => {
  await assertProjectBelongsToOrg(organizationId, projectId);

  // const existingCount = await LifeCycleModel.countDocuments({ projectId, isActive: true });
  // if (existingCount > 0) {
  //   throw new ApiError(409, "Lifecycle gates already initialized for this project");
  // }

  // const docs = LIFECYCLE_GATES_CONFIG.map((g) => ({
  //   organizationId,
  //   projectId,
  //   gateId: g.gateId,
  //   phase: g.phase,
  //   title: g.title,
  //   checklist: g.checklist.map((label) => ({ label, checked: false })),
  //   createdBy,
  // }));

  // const gates = await LifeCycleModel.insertMany(docs);
  // return { gates: gates as unknown as ILifeCycle[] };

  const gates = await initializeConfigDrivenCollection({
    Model: LifeCycleModel,
    projectId,
    config: LIFECYCLE_GATES_CONFIG,
    mapConfigToDoc: (g) => ({
      organizationId,
      projectId,
      gateId: g.gateId,
      phase: g.phase,
      title: g.title,
      checklist: g.checklist.map((label) => ({ label, checked: false })),
      createdBy,
    }),
    alreadyInitializedMessage: "Lifecycle gates already initialized for this project",
  });

  return { gates: gates as unknown as ILifeCycle[] };

};

export const getLifeCycleGates = async (
  organizationId: string,
  projectId: string
): Promise<{ gates: ILifeCycle[] }> => {
  await assertProjectBelongsToOrg(organizationId, projectId);

  const gates = await LifeCycleModel.find({ organizationId, projectId, isActive: true }).sort({ createdAt: 1 });
  return { gates };
};

export const getLifeCycleGateById = async (
  organizationId: string,
  projectId: string,
  gateId: string
): Promise<{ gate: ILifeCycle | null }> => {
  await assertProjectBelongsToOrg(organizationId, projectId);

  const gate = await LifeCycleModel.findOne({ organizationId, projectId, gateId, isActive: true })
    .populate("createdBy", "_id userName")
    .populate("evidenceIds", "_id proof context")
    .populate("controlIds", "_id type description severity blocksWork controlNo affectedFromGateId");

  // if (!gate) throw new ApiError(404, "Lifecycle gate not found");
  if (!gate) return { gate: null }
  return { gate };
};


// Idempotent: creates the 18 gates only if none exist yet for this project, otherwise
// does nothing. Call this at the top of any gate-scoped operation (evidence attach,
// draft update, lock) so none of them 404 just because init was never explicitly called.
export const ensureLifeCycleGatesInitialized = async (
  organizationId: string,
  projectId: string,
  createdBy: string
): Promise<void> => {
  await initializeConfigDrivenCollection({
    Model: LifeCycleModel,
    projectId,
    config: LIFECYCLE_GATES_CONFIG,
    mapConfigToDoc: (g) => ({
      organizationId,
      projectId,
      gateId: g.gateId,
      phase: g.phase,
      title: g.title,
      checklist: g.checklist.map((label) => ({ label, checked: false })),
      createdBy,
    }),
    onAlreadyInitialized: "skip",
  });
};


export const updateLifeCycleGateDraft = async (
  organizationId: string,
  projectId: string,
  gateId: string,
  payload: IUpdateDraftInput,
  actorId: string
): Promise<{ gate: ILifeCycle }> => {
  await assertProjectBelongsToOrg(organizationId, projectId);


  // Skip if already initialized, else initialize, then continue with the actual job.
  await ensureLifeCycleGatesInitialized(organizationId, projectId, actorId);


  const existing = await LifeCycleModel.findOne({ organizationId, projectId, gateId, isActive: true });
  if (!existing) throw new ApiError(404, "Lifecycle gate not found");

  if (existing.status === "LOCKED") {
    throw new ApiError(409, "Gate is locked — cannot edit a signed record");
  }

  const safePayload = pickFields<IUpdateDraftInput>(payload, ALLOWED_DRAFT_FIELDS);

  // Checklist labels/order are fixed by config at init — only fold in `checked`,
  // matched by _id (falling back to index), never replace the array wholesale.
  if (safePayload.checklist) {
    const incoming: IGateChecklistItem[] = safePayload.checklist;
    safePayload.checklist = existing.checklist.map((item: any, idx) => {
      const match =
        incoming.find((c) => c._id && String(c._id) === String(item._id)) ?? incoming[idx];
      return { _id: item._id, label: item.label, checked: match ? !!match.checked : item.checked };
    }) as IGateChecklistItem[];
  }

  // naReason is mandatory once applicability is/becomes NA, and cleared once it isn't.
  const nextApplicability = safePayload.applicability ?? existing.applicability;
  if (nextApplicability === "NA") {
    const naReason = safePayload.naReason ?? existing.naReason;
    if (!naReason || !naReason.trim()) {
      throw new ApiError(400, "naReason is required when applicability is NA");
    }
  } else if (safePayload.applicability && safePayload.applicability !== "NA") {
    if (safePayload.naReason) {
      safePayload.naReason = null;
    }
  }


  const gate = await LifeCycleModel.findOneAndUpdate(
    { organizationId, projectId, gateId, isActive: true },
    { $set: safePayload },
    { new: true }
  );

  if (!gate) throw new ApiError(404, "Lifecycle gate not found");
  return { gate };
};



//  second phase

import { assertRoleIsAuthorizedSigner } from "../appointment_controllers/appointment.service.js";
import { initializeConfigDrivenCollection } from "./configDrivenInit.util.js";
import crypto from 'crypto';
import { EvidenceModel } from "../../models/evidence_model/evidence.model.js";
import { processFiles } from "../../utils/s3Upload.js";

interface ILockGateInput {
  role: string;
  registrationNumber: string;
}

export const lockLifeCycleGate = async (
  organizationId: string,
  projectId: string,
  gateId: string,
  actorId: string,
  actorName: string,
  payload: ILockGateInput
): Promise<{ gate: ILifeCycle }> => {
  await assertProjectBelongsToOrg(organizationId, projectId);

  if (!payload.role) throw new ApiError(400, "role is required");
  if (!payload.registrationNumber) throw new ApiError(400, "registrationNumber is required");

  // const gate = await LifeCycleModel.findOne({ organizationId, projectId, gateId, isActive: true });
  // if (!gate) throw new ApiError(404, "Lifecycle gate not found");

  // if (gate.status === "LOCKED") {
  //   throw new ApiError(409, "Gate is already locked");
  // }

  // // 1. Confirm the signer holds a verified, active appointment for the claimed role
  // // on this exact project — mirrors the HTML's signPolicyOK check.
  // await assertRoleIsAuthorizedSigner(projectId, payload.role, payload.registrationNumber);

  // // 2. Every checklist item must be checked before a gate can lock.
  // const allChecked = gate.checklist.every((item) => item.checked);
  // if (!allChecked) {
  //   throw new ApiError(400, "All checklist items must be completed before locking this gate");
  // }

  // // 3. Evidence must exist unless the gate was explicitly marked Not Applicable.
  // if (gate.applicability !== "NA" && gate.evidenceIds.length === 0) {
  //   throw new ApiError(400, "At least one evidence attachment is required to lock this gate");
  // }

  // // NOTE: not yet enforced here — add once these modules exist:
  // //   - block lock if an open Control (STOP/critical NCR) targets this gate
  // //   - block lock if this gate's related Inspection Lots aren't RELEASED
  // //   - block lock if this gate's related Statutory Forms aren't COMPLETE

  // gate.status = "LOCKED";
  // gate.signOff = {


  const gateIndex = LIFECYCLE_GATES_CONFIG.findIndex((g) => g.gateId === gateId);
  if (gateIndex === -1) throw new ApiError(400, "Unknown gateId");

  const gate = await LifeCycleModel.findOne({ organizationId, projectId, gateId, isActive: true });
  if (!gate) throw new ApiError(404, "Make some changes in the stage and then lock the form or Lifecycle gate not found");

  if (gate.status === "LOCKED") {
    throw new ApiError(409, "Gate is already locked");
  }

  // 1. Sequential hard stop — every earlier gate in the fixed 18-gate sequence must be LOCKED.
  if (gateIndex > 0) {
    const priorGateIds = LIFECYCLE_GATES_CONFIG.slice(0, gateIndex).map((g) => g.gateId);
    const priorGates = await LifeCycleModel.find({
      organizationId,
      projectId,
      gateId: { $in: priorGateIds },
      isActive: true,
    }).select("gateId status");
    const lockedSet = new Set(priorGates.filter((g) => g.status === "LOCKED").map((g) => g.gateId));
    const incomplete = priorGateIds.filter((id) => !lockedSet.has(id));
    if (incomplete.length) {
      throw new ApiError(409, `Prior lifecycle gate(s) not locked: ${incomplete.join(", ")}`);
    }
  }

  // 2. Confirm the signer holds a verified, active appointment for the claimed role
  // on this exact project — mirrors the HTML's signPolicyOK check.
  await assertRoleIsAuthorizedSigner(projectId, payload.role, payload.registrationNumber);

  // 3. Applicability must be decided before locking.
  if (gate.applicability === "PENDING") {
    throw new ApiError(400, "Set applicability to REQUIRED or NA before locking this gate");
  }

  if (gate.applicability === "NA") {
    if (!gate.naReason || !gate.naReason.trim()) {
      throw new ApiError(400, "naReason is required to lock a gate marked Not Applicable");
    }
  } else {
    const allChecked = gate.checklist.every((item) => item.checked);
    if (!allChecked) {
      throw new ApiError(400, "All checklist items must be completed before locking this gate");
    }
    if (gate.evidenceIds.length === 0) {
      throw new ApiError(400, "At least one evidence attachment is required to lock this gate");
    }
  }

  // NOTE: not yet enforced here — add once these modules exist:
  //   - block lock if an open Control (STOP/critical NCR) targets this gate
  //   - block lock if this gate's related Inspection Lots aren't RELEASED
  //   - block lock if this gate's related Statutory Forms aren't COMPLETE

  const { hasOpenBlockingControlForGate } = await import("../../controllers/control_controllers/control.service.js");
  if (await hasOpenBlockingControlForGate(projectId, gateId)) {
    throw new ApiError(409, "Blocked by an open control against this gate");
  }


  const { areAllFormsCompleteForGate } = await import("../../controllers/statutoryForm_controllers/statutoryForm.service.js");
  if (!(await areAllFormsCompleteForGate(projectId, gateId))) {
    throw new ApiError(409, "Blocked: statutory form(s) for this gate are not COMPLETE/NA yet");
  }

  // 6. Legal source set must be fully verified before the lifecycle can even start — only
  //    enforced at the first gate (sequential lock already guarantees every later gate is
  //    unreachable until this one is LOCKED, so checking it here is sufficient).
  if (gateIndex === 0) {
    const { isSourceSetVerified } = await import("../../controllers/legalSource_controllers/legalSource.service.js");
    if (!(await isSourceSetVerified(projectId))) {
      throw new ApiError(409, "Blocked: legal source register is not fully verified");
    }
  }


  gate.status = "LOCKED";
  gate.reviewReason = null; // clear stale "prior approval invalidated" state on successful (re-)lock
  gate.signOff = {
    actorId: actorId as any,
    actorName,
    actorRole: payload.role,
    actorReg: payload.registrationNumber,
    signedAt: new Date(),
  };

  await gate.save();

  return { gate };
};


export interface IGateEvidenceActor {
  actorId: string;
  actorName: string;
  actorRole: string;
}


export const uploadGateEvidence = async (
  organizationId: string,
  projectId: string,
  gateId: string,
  files: Express.Multer.File[],
  actor: IGateEvidenceActor
): Promise<{ gate: ILifeCycle }> => {

  await assertProjectBelongsToOrg(organizationId, projectId);

  // Skip if already initialized, else initialize, then continue with the actual job.
  await ensureLifeCycleGatesInitialized(organizationId, projectId, actor.actorId);

  const gate = await LifeCycleModel.findOne({ organizationId, projectId, gateId, isActive: true });
  if (!gate) throw new ApiError(404, "Lifecycle gate not found");

  // Mirrors the form rule: a signed/locked record is immutable — no new evidence after lock.
  if (gate.status === "LOCKED") {
    throw new ApiError(409, "Gate is locked — cannot attach new evidence to a signed record");
  }

  const uploaded = await processFiles(files);

  const evidenceDocs = files.map((file, idx) => {
    const u = uploaded[idx];
    if (!u) throw new ApiError(500, "Upload result missing for one of the files");

    return {
      organizationId,
      projectId,
      proof: {
        type: u.type,
        key: u.key,
        url: u.url,
        originalName: u.originalName,
        uploadedAt: new Date(),
      },
      sha256: crypto.createHash("sha256").update(file.buffer).digest("hex"),
      uploadedBy: actor.actorId,
      uploadedByRole: actor.actorRole,
      context: { kind: "gate", refId: gate._id },
    };
  });

  const createdEvidence = await EvidenceModel.insertMany(evidenceDocs);
  gate.evidenceIds.push(...createdEvidence.map((e) => e._id));
  await gate.save();

  return { gate };
};

