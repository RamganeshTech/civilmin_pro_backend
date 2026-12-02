import { isValidObjectId } from "mongoose";
import { ApiError } from "../../utils/apiError.js";
import { pickFields } from "../../utils/utils.js";
import { ControlModel, type IControl, type ControlType } from "../../models/control_model/control.model.js";
import { LifeCycleModel } from "../../models/lifecycle_model/lifeCycle.model.js";

interface ICreateControlInput {
  type: ControlType;
  description: string;
  severity?: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  blocksWork?: boolean;
  affectedFromGateId: string;
  scopeId?: string;
  affectsStage?: string;
}

interface ICloseControlInput {
  role: string;
  registrationNumber: string;
  resolution: string;
}

const ALLOWED_CREATE_FIELDS: (keyof ICreateControlInput)[] = [
  "type",
  "description",
  "severity",
  "blocksWork",
  "affectedFromGateId",
  "scopeId",
  "affectsStage"
];

const assertProjectBelongsToOrg = async (organizationId: string, projectId: string): Promise<void> => {
  if (!isValidObjectId(organizationId)) throw new ApiError(400, "Invalid organizationId");
  if (!isValidObjectId(projectId)) throw new ApiError(400, "Invalid projectId");

  //   const project = await ProjectModel.findOne({ _id: projectId, organizationId, isActive: true });
  //   if (!project) throw new ApiError(404, "Project not found for this organization");
};

export const createControl = async (
  organizationId: string,
  projectId: string,
  createdBy: string,
  payload: ICreateControlInput
): Promise<{ control: IControl }> => {
  await assertProjectBelongsToOrg(organizationId, projectId);

  const safePayload = pickFields<ICreateControlInput>(payload, ALLOWED_CREATE_FIELDS);

  if (!safePayload.type) throw new ApiError(400, "type is required");
  if (!safePayload.description || !safePayload.description.trim()) {
    throw new ApiError(400, "description is required");
  }
  if (!safePayload.affectedFromGateId) throw new ApiError(400, "affectedFromGateId is required");

  // // STOP-WORK and CHANGE controls block work by nature, regardless of what the caller sends.
  // const blocksWork =
  //   safePayload.type === "STOP" || safePayload.type === "CHANGE" ? true : !!safePayload.blocksWork;

  // const control = await ControlModel.create({
  //   ...safePayload,
  //   description: safePayload.description.trim(),
  //   blocksWork,
  //   organizationId,
  //   projectId,
  //   createdBy,
  // });

  // if (safePayload.type === "CHANGE") {
  //   await LifeCycleModel.updateOne(
  //     { organizationId, projectId, gateId: safePayload.affectedFromGateId, status: "LOCKED", isActive: true },
  //     { $set: { reviewReason: `${control._id}: ${safePayload.description.trim()}` } }
  //   );
  // }

  // return { control };


  // Only these types block work by nature; CHANGE is the inverse — it unlocks.
  const blocksWork =
    safePayload.type === "STOP" || safePayload.type === "NCR"
      ? true
      : safePayload.type === "RFI"
        ? !!safePayload.affectsStage
        : safePayload.type === "CHANGE"
          ? false
          : !!safePayload.blocksWork;

  const control = await ControlModel.create({
    ...safePayload,
    description: safePayload.description.trim(),
    blocksWork,
    organizationId,
    projectId,
    createdBy,
  });

  const reviewReason = `${control._id}: ${safePayload.description.trim()}`;

  if (safePayload.type === "STOP") {
    // Block the gate itself.
    await LifeCycleModel.updateOne(
      { organizationId, projectId, gateId: safePayload.affectedFromGateId, isActive: true },
      { $set: { status: "LOCKED", reviewReason }, $addToSet: { controlIds: control._id } }
    );
  }

  if (safePayload.type === "NCR") {
    // Block the stage; stays locked until this NCR is closed elsewhere
    // (the NCR-close flow must clear status back and null out reviewReason
    // only if no other open STOP/NCR/CHANGE-review still references the gate).
    await LifeCycleModel.updateOne(
      { organizationId, projectId, gateId: safePayload.affectedFromGateId, isActive: true },
      { $set: { status: "LOCKED", reviewReason }, $addToSet: { controlIds: control._id } }
    );
  }

  if (safePayload.type === "RFI" && safePayload.affectsStage) {
    // Only block the stage when the RFI is scoped to this stage.
    await LifeCycleModel.updateOne(
      { organizationId, projectId, gateId: safePayload.affectedFromGateId, isActive: true },
      { $set: { status: "LOCKED", reviewReason }, $addToSet: { controlIds: control._id } }
    );
  }

  if (safePayload.type === "CHANGE") {
    // Unlock the stage so work can proceed while the change is processed.
    await LifeCycleModel.updateOne(
      { organizationId, projectId, gateId: safePayload.affectedFromGateId, status: "LOCKED", isActive: true },
      { $set: { status: "DRAFT", reviewReason }, $addToSet: { controlIds: control._id } }
    );
  }

  return { control };
};

export const getControls = async (
  organizationId: string,
  projectId: string,
  status?: string
): Promise<{ controls: IControl[] }> => {
  await assertProjectBelongsToOrg(organizationId, projectId);

  const filter: Record<string, unknown> = { organizationId, projectId, isActive: true };
  if (status) filter.status = status;

  const controls = await ControlModel.find(filter)
    .populate("createdBy", "_id userName")
    .populate("closure.actorId", "_id userName")
    .sort({ createdAt: -1 });

  return { controls };
};


export const getControlsV2 = async (
  organizationId: string,
  projectId: string,
  query: { status?: string; type?: string; gateId?: string; search?: string; page?: number; limit?: number }
): Promise<{ controls: IControl[]; total: number; page: number; limit: number }> => {
  await assertProjectBelongsToOrg(organizationId, projectId);

  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));

  const filter: Record<string, unknown> = { organizationId, projectId, isActive: true };
  if (query.status) filter.status = query.status;
  if (query.type) filter.type = query.type;
  if (query.gateId) filter.affectedFromGateId = query.gateId;
  if (query.search) filter.description = { $regex: query.search, $options: "i" };

  const [controls, total] = await Promise.all([
    ControlModel.find(filter)
      .populate("createdBy", "_id userName")
      .populate("closure.actorId", "_id userName")
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    ControlModel.countDocuments(filter),
  ]);

  return { controls, total, page, limit };
};

export const getControlById = async (
  organizationId: string,
  projectId: string,
  controlId: string
): Promise<{ control: IControl }> => {
  await assertProjectBelongsToOrg(organizationId, projectId);

  if (!isValidObjectId(controlId)) throw new ApiError(400, "Invalid controlId");

  const control = await ControlModel.findOne({ _id: controlId, organizationId, projectId, isActive: true })
    .populate("createdBy", "_id userName")
    .populate("evidenceIds", "_id proof context")
    .populate("closure.actorId", "_id userName");

  if (!control) throw new ApiError(404, "Control not found");

  return { control };
};

// export const closeControl = async (
//   organizationId: string,
//   projectId: string,
//   controlId: string,
//   actorId: string,
//   actorName: string,
//   payload: ICloseControlInput
// ): Promise<{ control: IControl }> => {
//   await assertProjectBelongsToOrg(organizationId, projectId);

//   if (!isValidObjectId(controlId)) throw new ApiError(400, "Invalid controlId");
//   if (!payload.role) throw new ApiError(400, "role is required");
//   if (!payload.registrationNumber) throw new ApiError(400, "registrationNumber is required");
//   if (!payload.resolution || !payload.resolution.trim()) {
//     throw new ApiError(400, "resolution is required");
//   }

//   const control = await ControlModel.findOne({ _id: controlId, organizationId, projectId, isActive: true });
//   if (!control) throw new ApiError(404, "Control not found");

//   if (control.status === "CLOSED") {
//     throw new ApiError(409, "Control is already closed");
//   }

//   const { assertRoleIsAuthorizedSigner } = await import("../appointment_controllers/appointment.service.js");
//   await assertRoleIsAuthorizedSigner(projectId, payload.role, payload.registrationNumber);

//   control.status = "CLOSED";
//   control.resolution = payload.resolution.trim();
//   control.closure = {
//     actorId: actorId as any,
//     actorName,
//     actorRole: payload.role,
//     actorReg: payload.registrationNumber,
//     closedAt: new Date(),
//   };

//   await control.save();

//   return { control };
// };


export const closeControl = async (
  organizationId: string,
  projectId: string,
  controlId: string,
  actorId: string,
  actorName: string,
  payload: ICloseControlInput
): Promise<{ control: IControl }> => {
  await assertProjectBelongsToOrg(organizationId, projectId);

  if (!isValidObjectId(controlId)) throw new ApiError(400, "Invalid controlId");
  if (!payload.role) throw new ApiError(400, "role is required");
  if (!payload.registrationNumber) throw new ApiError(400, "registrationNumber is required");
  if (!payload.resolution || !payload.resolution.trim()) {
    throw new ApiError(400, "resolution is required");
  }

  const control = await ControlModel.findOne({ _id: controlId, organizationId, projectId, isActive: true });
  if (!control) throw new ApiError(404, "Control not found");

  if (control.status === "CLOSED") {
    throw new ApiError(409, "Control is already closed");
  }

  const { assertRoleIsAuthorizedSigner } = await import("../appointment_controllers/appointment.service.js");
  await assertRoleIsAuthorizedSigner(projectId, payload.role, payload.registrationNumber);

  control.status = "CLOSED";
  control.resolution = payload.resolution.trim();
  control.closure = {
    actorId: actorId as any,
    actorName,
    actorRole: payload.role,
    actorReg: payload.registrationNumber,
    closedAt: new Date(),
  };

  await control.save();

  // Pull this control off its gate's raises list regardless of whether it blocked —
  // it's resolved now, so it shouldn't show up as an active raise anymore.
  if (control.affectedFromGateId) {
    await LifeCycleModel.updateOne(
      { organizationId, projectId, gateId: control.affectedFromGateId, isActive: true },
      { $pull: { controlIds: control._id } }
    );
  }

  // Only this control's own gate can be affected, and only if it was actually
  // a blocker (STOP / NCR / stage-scoped RFI). CHANGE never blocked, so closing
  // it has nothing to unlock here.
  if (control.blocksWork && control.affectedFromGateId) {
    const remainingBlockers = await ControlModel.countDocuments({
      organizationId,
      projectId,
      affectedFromGateId: control.affectedFromGateId,
      isActive: true,
      blocksWork: true,
      status: { $ne: "CLOSED" },
      _id: { $ne: control._id },
    });

    // Unlock only once every other open blocking control on this gate is closed too.
    if (remainingBlockers === 0) {
      await LifeCycleModel.updateOne(
        { organizationId, projectId, gateId: control.affectedFromGateId, status: "LOCKED", isActive: true },
        { $set: { status: "DRAFT", reviewReason: null } }
      );
    }
  }

  return { control };
};

// Used internally by Gate lock / Lot release checks —
// confirms no open blocking control targets this gate or lot.
export const hasOpenBlockingControlForGate = async (projectId: string, gateId: string): Promise<boolean> => {
  const count = await ControlModel.countDocuments({
    projectId,
    affectedFromGateId: gateId,
    status: "OPEN",
    blocksWork: true,
    isActive: true,
  });
  return count > 0;
};

export const hasOpenBlockingControlForLot = async (projectId: string, lotId: string): Promise<boolean> => {
  const count = await ControlModel.countDocuments({
    projectId,
    scopeId: lotId,
    status: "OPEN",
    blocksWork: true,
    isActive: true,
  });
  return count > 0;
};