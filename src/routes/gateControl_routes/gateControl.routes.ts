




import { Router } from "express";
import { multiAuthRole } from "../../middleware/auth.middleware.js";
import * as gateController from "../../controllers/gateControl_controllers/gateControl.controller.js";
import { upload } from "../../utils/s3Upload.js";

const gateControlRoutes = Router();

const readRoles = multiAuthRole("owner", "admin", "cto", "staff");
const writeRoles = multiAuthRole("owner", "admin", "cto", "staff");


gateControlRoutes.post("/v1/organizations/:organizationId/projects/:projectId/gates/:gateId/controls",
    writeRoles, gateController.raiseGateControl);
gateControlRoutes.post("/v1/organizations/:organizationId/projects/:projectId/controls/:controlId/evidence",
    writeRoles,
    upload.array("files", 20),
    gateController.uploadGateControlEvidence);
gateControlRoutes.post("/v1/organizations/:organizationId/projects/:projectId/controls/:controlId/close",
    writeRoles, gateController.closeGateControl);
gateControlRoutes.get("/v1/organizations/:organizationId/projects/:projectId/controls",
    readRoles, gateController.getAllGateControls);
gateControlRoutes.get("/v1/organizations/:organizationId/projects/:projectId/controls/:controlId",
    readRoles, gateController.getGateControlById);

export default gateControlRoutes
