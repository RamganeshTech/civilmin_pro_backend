import crypto from "crypto";
import { EvidenceModel, type IEvidence, type  EvidenceContextKind } from "../../models/evidence_model/evidence.model.js";
import { LifeCycleModel } from "../../models/lifecycle_model/lifeCycle.model.js";
import { InspectionLotModel } from "../../models/inspection_model/inspectionLot.model.js";
import { ControlModel } from "../../models/control_model/control.model.js";
import { StatutoryFormModel } from "../../models/statutoryForm_model/statutoryForm.model.js";
// import { GateControlModel, IGateControl, GateControlType, GateControlSeverity } from "../models/GateControl.model";
// Assumed to exist, mirroring the "Inspection Lots" concept in the HTML prototype.
// Drop this import + the two blocks that use it if you haven't built lots yet.
import { type IRaiseControlInput, type  ICloseControlInput, type IGateControlQuery } from "./gateControl.interface.js";
import { LIFECYCLE_GATES_CONFIG } from "../lifeCycle_controllers/lifecycleGates.config.js";
import { assertRoleIsAuthorizedSigner } from "../appointment_controllers/appointment.service.js";
import { assertProjectBelongsToOrg } from "../lifeCycle_controllers/lifeCycle.service.js";
import { processFiles } from "../../utils/s3Upload.js";
import { ApiError } from "../../utils/apiError.js";
import { GateControlModel, type GateControlSeverity, type GateControlType, type IGateControl } from "../../models/gateControl_model/gateControl.model.js";

interface IActor {
  actorId: string;
  actorName: string;
  actorRole: string;
}

function generateControlId(type: string): string {
  const ts = Date.now().toString(36).toUpperCase();
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `${type}-${ts}-${rand}`;
}

/** ---------- RAISE ---------- */
export const raiseGateControl = async (
  organizationId: string,
  projectId: string,
  gateId: string,
  actor: IActor,
  payload: IRaiseControlInput
): Promise<{ control: IGateControl }> => {
  await assertProjectBelongsToOrg(organizationId, projectId);

  if (!payload.type) throw new ApiError(400, "type is required");
  if (!payload.description?.trim()) throw new ApiError(400, "description is required");
  if (!payload.role) throw new ApiError(400, "role is required");
  if (!payload.registrationNumber) throw new ApiError(400, "registrationNumber is required");

  const gateIndex = LIFECYCLE_GATES_CONFIG.findIndex((g) => g.gateId === gateId);
  if (gateIndex === -1) throw new ApiError(400, "Unknown gateId");

  const gate = await LifeCycleModel.findOne({ organizationId, projectId, gateId, isActive: true });
  if (!gate) throw new ApiError(404, "Lifecycle gate not found");

  // Same identity check lockLifeCycleGate uses — the raiser must hold a verified appointment for the claimed role.
  await assertRoleIsAuthorizedSigner(projectId, payload.role, payload.registrationNumber);

  let severity: GateControlSeverity | undefined;
  let rfiBlocking: boolean | undefined;
  let blocksWork: boolean;
  let affectedFromGateId = gateId;

  if (payload.type === "RFI") {
    if (typeof payload.rfiBlocking !== "boolean")
      throw new ApiError(400, "rfiBlocking (boolean) is required for an RFI");
    rfiBlocking = payload.rfiBlocking;
    blocksWork = payload.rfiBlocking;
  } else {
    severity = payload.severity ?? "Major";
    if (!["Critical", "Major", "Minor"].includes(severity))
      throw new ApiError(400, "severity must be Critical, Major or Minor");
    blocksWork = payload.type === "STOP" || payload.type === "CHANGE" || severity !== "Minor";
  }

  if (payload.type === "CHANGE") {
    const requestedGateId = payload.affectedFromGateId || gateId;
    const requestedIndex = LIFECYCLE_GATES_CONFIG.findIndex((g) => g.gateId === requestedGateId);
    if (requestedIndex === -1) throw new ApiError(400, "Unknown affectedFromGateId");
    if (requestedIndex > gateIndex)
      throw new ApiError(400, "affectedFromGateId cannot be later than the gate the change was raised from");
    affectedFromGateId = requestedGateId;
  }

  const control = await GateControlModel.create({
    organizationId,
    projectId,
    controlId: generateControlId(payload.type),
    type: payload.type,
    gateId,
    affectedFromGateId,
    scopeId: payload.scopeId,
    description: payload.description.trim(),
    severity,
    rfiBlocking,
    blocksWork,
    status: "OPEN",
    raisedBy: {
      actorId: actor.actorId,
      actorName: actor.actorName,
      actorRole: actor.actorRole,
      actorReg: payload.registrationNumber,
    },
    raisedAt: new Date(),
    evidenceIds: [],
  });

  // CHANGE invalidates every already-LOCKED gate from affectedFromGateId onward.
  // This un-approves without deleting sign-off history — only a fresh lockLifeCycleGate() clears it.
  if (payload.type === "CHANGE") {
    const affectedIndex = LIFECYCLE_GATES_CONFIG.findIndex((g) => g.gateId === affectedFromGateId);
    const downstreamGateIds = LIFECYCLE_GATES_CONFIG.slice(affectedIndex).map((g) => g.gateId);
    await LifeCycleModel.updateMany(
      { organizationId, projectId, gateId: { $in: downstreamGateIds }, status: "LOCKED", isActive: true },
      { $set: { reviewReason: `${control.controlId}: ${payload.description.trim()}` } }
    );
  }

  // STOP targeting a specific inspection lot blocks that lot too.
  if (payload.type === "STOP" && payload.scopeId) {
    await InspectionLotModel.updateOne(
      { _id: payload.scopeId, organizationId, projectId, status: { $ne: "RELEASED" } },
      { $set: { status: "BLOCKED" } }
    );
  }

  return { control };
};

/** ---------- ATTACH EVIDENCE ---------- */
export const uploadControlEvidence = async (
  organizationId: string,
  projectId: string,
  controlId: string,
  files: Express.Multer.File[],
  actor: IActor
): Promise<{ control: IGateControl }> => {
  await assertProjectBelongsToOrg(organizationId, projectId);

  const control = await GateControlModel.findOne({ organizationId, projectId, controlId, isActive: true });
  if (!control) throw new ApiError(404, "Control not found");

  if (control.status === "CLOSED")
    throw new ApiError(409, "Control is closed — cannot attach new evidence to a closed record");

  const uploaded = await processFiles(files);

  const evidenceDocs = files.map((file, idx) => {
    const u = uploaded[idx];
    if (!u) throw new ApiError(500, "Upload result missing for one of the files");
    return {
      organizationId,
      projectId,
      proof: { type: u.type, key: u.key, url: u.url, originalName: u.originalName, uploadedAt: new Date() },
      sha256: crypto.createHash("sha256").update(file.buffer).digest("hex"),
      uploadedBy: actor.actorId,
      uploadedByRole: actor.actorRole,
      context: { kind: "control", refId: control._id },
    };
  });

  const createdEvidence = await EvidenceModel.insertMany(evidenceDocs);
  control.evidenceIds.push(...createdEvidence.map((e) => e._id));
  await control.save();

  return { control };
};

/** ---------- CLOSE ---------- */
const CLOSE_ROLE_MATRIX: Record<GateControlType, string[] | "GATE_ROLES"> = {
  CHANGE: ["Registered Architect / Engineer", "Registered Structural Engineer", "Compliance Manager"],
  STOP: "GATE_ROLES",
  NCR: "GATE_ROLES",
  RFI: [
    "Registered Architect / Engineer",
    "Registered Structural Engineer",
    "Registered Construction Engineer",
    "MEP Lead",
    "Fire & Life Safety Consultant",
  ],
};

export const closeGateControl = async (
  organizationId: string,
  projectId: string,
  controlId: string,
  actor: IActor,
  payload: ICloseControlInput
): Promise<{ control: IGateControl }> => {
  await assertProjectBelongsToOrg(organizationId, projectId);

  if (!payload.resolution || payload.resolution.trim().length < 15)
    throw new ApiError(400, "resolution must be at least 15 characters");
  if (!payload.role) throw new ApiError(400, "role is required");
  if (!payload.registrationNumber) throw new ApiError(400, "registrationNumber is required");

  const control = await GateControlModel.findOne({ organizationId, projectId, controlId, isActive: true });
  if (!control) throw new ApiError(404, "Control not found");
  if (control.status === "CLOSED") throw new ApiError(409, "Control is already closed");

  if (control.evidenceIds.length === 0)
    throw new ApiError(422, "At least one closure evidence file is required before closing this control");

//   const allowedConfig = CLOSE_ROLE_MATRIX[control.type];
//   const allowedRoles =
//     allowedConfig === "GATE_ROLES"
//       ? LIFECYCLE_GATES_CONFIG.find((g) => g.gateId === control.affectedFromGateId)?.roles ?? []
//       : allowedConfig;

//   if (!allowedRoles.includes(payload.role))
//     throw new ApiError(
//       403,
//       `Role '${payload.role}' is not authorized to close a ${control.type} control raised against ${control.affectedFromGateId}`
//     );

  await assertRoleIsAuthorizedSigner(projectId, payload.role, payload.registrationNumber);

  control.status = "CLOSED";
  control.resolution = payload.resolution.trim();
  control.closedBy = {
    actorId: actor.actorId as any,
    actorName: actor.actorName,
    actorRole: payload.role,
    actorReg: payload.registrationNumber,
  };
  control.closedAt = new Date();
  await control.save();

  if (control.type === "STOP" && control.scopeId) {
    await InspectionLotModel.updateOne(
      { _id: control.scopeId, organizationId, projectId, status: "BLOCKED" },
      { $set: { status: "DRAFT" } }
    );
  }

  return { control };
};

/** ---------- READ ---------- */
export const getAllGateControls = async (
  organizationId: string,
  projectId: string,
  query: IGateControlQuery
): Promise<{ controls: IGateControl[]; total: number; page: number; limit: number }> => {
  await assertProjectBelongsToOrg(organizationId, projectId);

  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));

  const filter: Record<string, any> = { organizationId, projectId, isActive: true };
  if (query.status) filter.status = query.status;
  if (query.type) filter.type = query.type;
  if (query.gateId) filter.gateId = query.gateId;
  if (query.search) {
    filter.$or = [
      { description: { $regex: query.search, $options: "i" } },
      { controlId: { $regex: query.search, $options: "i" } },
    ];
  }

  const [controls, total] = await Promise.all([
    GateControlModel.find(filter).sort({ raisedAt: -1 }).skip((page - 1) * limit).limit(limit),
    GateControlModel.countDocuments(filter),
  ]);

  return { controls, total, page, limit };
};

export const getGateControlById = async (
  organizationId: string,
  projectId: string,
  controlId: string
): Promise<{ control: IGateControl }> => {
  await assertProjectBelongsToOrg(organizationId, projectId);

  const control = await GateControlModel.findOne({ organizationId, projectId, controlId, isActive: true });
  if (!control) throw new ApiError(404, "Control not found");

  return { control };
};

/** ---------- used by lockLifeCycleGate ---------- */
export const getOpenBlockingControls = async (
  organizationId: string,
  projectId: string,
  gateId: string
): Promise<IGateControl[]> => {
  const gateIndex = LIFECYCLE_GATES_CONFIG.findIndex((g) => g.gateId === gateId);
  if (gateIndex === -1) return [];

  // affectedFromGateId <= this gate  <=>  affectedFromGateId belongs to this gate or any earlier one
  const upToThisGateIds = LIFECYCLE_GATES_CONFIG.slice(0, gateIndex + 1).map((g) => g.gateId);

  return GateControlModel.find({
    organizationId,
    projectId,
    status: "OPEN",
    blocksWork: true,
    affectedFromGateId: { $in: upToThisGateIds },
    isActive: true,
  });
};