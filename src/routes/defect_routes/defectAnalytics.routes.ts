import { Router } from "express";
import { multiAuthRole } from "../../middleware/auth.middleware.js";
import * as defectAnalyticsController from "../../controllers/defect_controllers/defectAnalytics.controller.js";

const defectAnalyticsRoutes = Router();

const readRoles = multiAuthRole("owner", "admin", "cto", "staff");

defectAnalyticsRoutes.get(
  "/v1/:organizationId/:projectId/kpi-summary",
  readRoles,
  defectAnalyticsController.getDefectKpiSummary
);

defectAnalyticsRoutes.get(
  "/v1/:organizationId/:projectId/status-funnel",
  readRoles,
  defectAnalyticsController.getDefectStatusFunnel
);

defectAnalyticsRoutes.get(
  "/v1/:organizationId/:projectId/severity-breakdown",
  readRoles,
  defectAnalyticsController.getDefectSeverityBreakdown
);

defectAnalyticsRoutes.get(
  "/v1/:organizationId/:projectId/stage-analysis",
  readRoles,
  defectAnalyticsController.getDefectsByStage
);

defectAnalyticsRoutes.get(
  "/v1/:organizationId/:projectId/contractor-performance",
  readRoles,
  defectAnalyticsController.getContractorPerformance
);

defectAnalyticsRoutes.get(
  "/v1/:organizationId/:projectId/govt-code-matrix",
  readRoles,
  defectAnalyticsController.getGovtCodeMatrix
);

defectAnalyticsRoutes.get(
  "/v1/:organizationId/:projectId/timeline-trend",
  readRoles,
  defectAnalyticsController.getDefectTimelineTrend
);

defectAnalyticsRoutes.get(
  "/v1/:organizationId/:projectId/resolution-distribution",
  readRoles,
  defectAnalyticsController.getResolutionDistribution
);

defectAnalyticsRoutes.get(
  "/v1/:organizationId/:projectId/photo-compliance",
  readRoles,
  defectAnalyticsController.getPhotoCompliance
);

defectAnalyticsRoutes.get(
  "/v1/:organizationId/:projectId/overdue-risk",
  readRoles,
  defectAnalyticsController.getOverdueRiskRegister
);

defectAnalyticsRoutes.get(
  "/v1/:organizationId/:projectId/health-summary",
  readRoles,
  defectAnalyticsController.getDefectHealthSummary
);

export default defectAnalyticsRoutes;
