import { Router } from "express";
import * as projectAuditController from "../../controllers/projectAudit_controllers/projectAudit.controller.js";
import { multiAuthRole } from "../../middleware/auth.middleware.js";

const projectAuditRoutes = Router();

const readRoles = multiAuthRole("owner", "admin", "cto", "staff");

// GET /projects/:organizationId - List all projects with pagination/filters
projectAuditRoutes.get("/v1/:organizationId/:projectId", readRoles, projectAuditController.getProjectAuditLogs);

// GET /projects/:organizationId/:projectId - Get project details
projectAuditRoutes.get("/v1/:organizationId/:projectId/:auditId", readRoles, projectAuditController.getProjectAuditLogById);

export default projectAuditRoutes;