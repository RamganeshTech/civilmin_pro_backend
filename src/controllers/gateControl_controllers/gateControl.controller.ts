import type { RoleBasedRequest } from "../construction/construction.crmImports.js";
import  {type Response, type NextFunction }  from 'express';
import * as gateControlService from './gateControl.service.js'
import { recordProjectAudit } from "../projectAudit_controllers/projectAudit.service.js";

export const raiseGateControl = async (req: RoleBasedRequest, res: Response,  next: NextFunction): Promise<void> => {
  try {
    const { userId, role, userName } = req.user!;
    const { organizationId, projectId, gateId } = req.params;

    if (!organizationId) { res.status(400).json({ ok: false, message: "organizationId is required" }); return; }
    if (!projectId) { res.status(400).json({ ok: false, message: "projectId is required" }); return; }
    if (!gateId) { res.status(400).json({ ok: false, message: "gateId is required" }); return; }

    const result = await gateControlService.raiseGateControl(
      organizationId, projectId, gateId,
      { actorId: userId, actorName: userName, actorRole: role },
      req.body
    );

    await recordProjectAudit(
      organizationId, projectId,
      { actorId: userId, actorName: userName, actorRole: role },
      "CONTROL_RAISED",
      `${result.control.controlId} (${result.control.type}) raised against ${gateId} by ${userName}`,
      { gateId, controlId: result.control.controlId, type: result.control.type }
    );

    res.status(201).json({ ok: true, data: result, message: "Control raised successfully" });
  } catch (error) { next(error); }
};

export const uploadGateControlEvidence = async (req: RoleBasedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { userId, role, userName } = req.user!;
    const { organizationId, projectId, controlId } = req.params;
    const files = req.files as Express.Multer.File[] | undefined;

    if (!organizationId) { res.status(400).json({ ok: false, message: "organizationId is required" }); return; }
    if (!projectId) { res.status(400).json({ ok: false, message: "projectId is required" }); return; }
    if (!controlId) { res.status(400).json({ ok: false, message: "controlId is required" }); return; }
    if (!files || files.length === 0) { res.status(400).json({ ok: false, message: "At least one file is required" }); return; }

    const result = await gateControlService.uploadControlEvidence(
      organizationId, projectId, controlId, files,
      { actorId: userId, actorName: userName, actorRole: role }
    );

    await recordProjectAudit(
      organizationId, projectId,
      { actorId: userId, actorName: userName, actorRole: role },
      "GATE_CONTROL_EVIDENCE_ATTACHED",
      `${files.length} evidence file(s) attached to ${controlId} by ${userName}`,
      { controlId }
    );

    res.status(200).json({ ok: true, data: result, message: "Evidence uploaded successfully" });
  } catch (error) { next(error); }
};

export const closeGateControl = async (req: RoleBasedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { userId, role, userName } = req.user!;
    const { organizationId, projectId, controlId } = req.params;

    if (!organizationId) { res.status(400).json({ ok: false, message: "organizationId is required" }); return; }
    if (!projectId) { res.status(400).json({ ok: false, message: "projectId is required" }); return; }
    if (!controlId) { res.status(400).json({ ok: false, message: "controlId is required" }); return; }

    const result = await gateControlService.closeGateControl(
      organizationId, projectId, controlId,
      { actorId: userId, actorName: userName, actorRole: role },
      req.body
    );

    await recordProjectAudit(
      organizationId, projectId,
      { actorId: userId, actorName: userName, actorRole: role },
      "GATE_CONTROL_CLOSED",
      `${controlId} closed by ${userName}`,
      { controlId }
    );

    res.status(200).json({ ok: true, data: result, message: "Control closed successfully" });
  } catch (error) { next(error); }
};

export const getAllGateControls = async (req: RoleBasedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { organizationId, projectId } = req.params;
    if (!organizationId) { res.status(400).json({ ok: false, message: "organizationId is required" }); return; }
    if (!projectId) { res.status(400).json({ ok: false, message: "projectId is required" }); return; }

    const result = await gateControlService.getAllGateControls(organizationId, projectId, req.query as any);
    res.status(200).json({ ok: true, data: result, message: "Controls fetched successfully" });
  } catch (error) { next(error); }
};

export const getGateControlById = async (req: RoleBasedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { organizationId, projectId, controlId } = req.params;
    if (!organizationId) { res.status(400).json({ ok: false, message: "organizationId is required" }); return; }
    if (!projectId) { res.status(400).json({ ok: false, message: "projectId is required" }); return; }
    if (!controlId) { res.status(400).json({ ok: false, message: "controlId is required" }); return; }

    const result = await gateControlService.getGateControlById(organizationId, projectId, controlId);
    res.status(200).json({ ok: true, data: result, message: "Control fetched successfully" });
  } catch (error) { next(error); }
};