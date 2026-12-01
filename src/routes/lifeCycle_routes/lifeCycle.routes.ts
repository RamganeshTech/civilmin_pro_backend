import { Router } from "express";
import { multiAuthRole } from "../../middleware/auth.middleware.js";
import * as lifeCycleController from "../../controllers/lifeCycle_controllers/lifeCycle.controller.js";
import { upload } from "../../utils/s3Upload.js";

const lifeCycleRoutes = Router();

const readRoles = multiAuthRole("owner", "admin", "cto", "staff");
const writeRoles = multiAuthRole("owner", "admin", "cto", "staff");

lifeCycleRoutes.post(
  "/v1/:organizationId/:projectId/init",
  writeRoles,
  lifeCycleController.initializeLifeCycleGates
);

lifeCycleRoutes.get(
  "/v1/:organizationId/:projectId",
  readRoles,
  lifeCycleController.getLifeCycleGates
);

lifeCycleRoutes.get(
  "/v1/:organizationId/:projectId/:gateId",
  readRoles,
  lifeCycleController.getLifeCycleGateById
);

lifeCycleRoutes.patch(
  "/v1/:organizationId/:projectId/:gateId",
  writeRoles,
  lifeCycleController.updateLifeCycleGateDraft
);

lifeCycleRoutes.patch(
  "/v1/:organizationId/:projectId/:gateId/lock",
  writeRoles,
  lifeCycleController.lockLifeCycleGate
);

lifeCycleRoutes.put(
  "/v1/:organizationId/:projectId/:gateId/evidence",
  writeRoles,
  upload.array("files", 20),
  lifeCycleController.uploadGateEvidence
);


export default lifeCycleRoutes;