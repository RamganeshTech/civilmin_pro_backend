import { Router } from "express";
import { multiAuthRole } from "../../middleware/auth.middleware.js";
import * as statutoryFormController from "../../controllers/statutoryForm_controllers/statutoryForm.controller.js";
import { upload } from "../../utils/s3Upload.js";

const statutoryFormRoutes = Router();

const readRoles = multiAuthRole("owner", "admin", "cto", "staff");
const writeRoles = multiAuthRole("owner", "admin", "cto", "staff");

statutoryFormRoutes.post(
  "/v1/:organizationId/:projectId/init",
  writeRoles,
  statutoryFormController.initializeStatutoryForms
);

statutoryFormRoutes.get("/v1/:organizationId/:projectId", readRoles, statutoryFormController.getStatutoryForms);

statutoryFormRoutes.get(
  "/v1/:organizationId/:projectId/:formId",
  readRoles,
  statutoryFormController.getStatutoryFormById
);


statutoryFormRoutes.get(
  "/v2/:organizationId/:projectId/:formId",
  readRoles,
  statutoryFormController.getStatutoryFormByIdV2
);



statutoryFormRoutes.patch(
  "/v1/:organizationId/:projectId/:formId",
  writeRoles,
  statutoryFormController.updateStatutoryFormDraft
);

statutoryFormRoutes.patch(
  "/v1/:organizationId/:projectId/:formId/sign",
  writeRoles,
  statutoryFormController.signStatutoryForm
);

statutoryFormRoutes.put(
  "/v1/:organizationId/:projectId/:formId/proofs",
  writeRoles,
  upload.array("files", 20),
  statutoryFormController.uploadStatutoryProofs
);


statutoryFormRoutes.get(   // used to check is the lifeycycle gate has competed the correspondign form or not
  "/v1/:organizationId/:projectId/gate/:gateId",
  writeRoles,
  statutoryFormController.getStatutoryFormsByGateController
);

export default statutoryFormRoutes;