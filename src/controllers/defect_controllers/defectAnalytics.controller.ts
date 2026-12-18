import type { RoleBasedRequest } from "../../utils/utils.js";
import { type Response, type NextFunction } from "express";
import * as defectAnalyticsService from "./defectAnalytics.service.js";

const extractScope = (req: RoleBasedRequest, res: Response) => {
  const { organizationId, projectId } = req.params;
  if (!organizationId) {
    res.status(400).json({ ok: false, message: "organizationId is required" });
    return null;
  }
  if (!projectId) {
    res.status(400).json({ ok: false, message: "projectId is required" });
    return null;
  }
  return { organizationId, projectId };
};

export const getDefectKpiSummary = async (
  req: RoleBasedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const scope = extractScope(req, res);
    if (!scope) return;
    const { stage } = req.query as { stage?: string };

    const result = await defectAnalyticsService.getDefectKpiSummary(
      scope.organizationId,
      scope.projectId,
      stage
    );
    res.status(200).json({ ok: true, data: result, message: "Defect KPI summary fetched successfully" });
  } catch (error) {
    next(error);
  }
};

export const getDefectStatusFunnel = async (
  req: RoleBasedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const scope = extractScope(req, res);
    if (!scope) return;
    const { stage } = req.query as { stage?: string };

    const result = await defectAnalyticsService.getDefectStatusFunnel(
      scope.organizationId,
      scope.projectId,
      stage
    );
    res.status(200).json({ ok: true, data: result, message: "Defect status funnel fetched successfully" });
  } catch (error) {
    next(error);
  }
};

export const getDefectSeverityBreakdown = async (
  req: RoleBasedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const scope = extractScope(req, res);
    if (!scope) return;
    const { stage } = req.query as { stage?: string };

    const result = await defectAnalyticsService.getDefectSeverityBreakdown(
      scope.organizationId,
      scope.projectId,
      stage
    );
    res.status(200).json({ ok: true, data: result, message: "Severity breakdown fetched successfully" });
  } catch (error) {
    next(error);
  }
};

export const getDefectsByStage = async (
  req: RoleBasedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const scope = extractScope(req, res);
    if (!scope) return;

    const result = await defectAnalyticsService.getDefectsByStage(
      scope.organizationId,
      scope.projectId
    );
    res.status(200).json({ ok: true, data: result, message: "Stage defect analysis fetched successfully" });
  } catch (error) {
    next(error);
  }
};

export const getContractorPerformance = async (
  req: RoleBasedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const scope = extractScope(req, res);
    if (!scope) return;
    const { stage } = req.query as { stage?: string };

    const result = await defectAnalyticsService.getContractorPerformance(
      scope.organizationId,
      scope.projectId,
      stage
    );
    res.status(200).json({ ok: true, data: result, message: "Contractor performance fetched successfully" });
  } catch (error) {
    next(error);
  }
};

export const getGovtCodeMatrix = async (
  req: RoleBasedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const scope = extractScope(req, res);
    if (!scope) return;
    const { stage } = req.query as { stage?: string };

    const result = await defectAnalyticsService.getGovtCodeMatrix(
      scope.organizationId,
      scope.projectId,
      stage
    );
    res.status(200).json({ ok: true, data: result, message: "Govt code matrix fetched successfully" });
  } catch (error) {
    next(error);
  }
};

export const getDefectTimelineTrend = async (
  req: RoleBasedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const scope = extractScope(req, res);
    if (!scope) return;
    const { stage, month } = req.query as { stage?: string; month?: string };

    const result = await defectAnalyticsService.getDefectTimelineTrend(
      scope.organizationId,
      scope.projectId,
      stage,
      month
    );
    res.status(200).json({ ok: true, data: result, message: "Defect timeline trend fetched successfully" });
  } catch (error) {
    next(error);
  }
};

export const getResolutionDistribution = async (
  req: RoleBasedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const scope = extractScope(req, res);
    if (!scope) return;
    const { stage } = req.query as { stage?: string };

    const result = await defectAnalyticsService.getResolutionDistribution(
      scope.organizationId,
      scope.projectId,
      stage
    );
    res.status(200).json({ ok: true, data: result, message: "Resolution distribution fetched successfully" });
  } catch (error) {
    next(error);
  }
};

export const getPhotoCompliance = async (
  req: RoleBasedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const scope = extractScope(req, res);
    if (!scope) return;
    const { stage } = req.query as { stage?: string };

    const result = await defectAnalyticsService.getPhotoCompliance(
      scope.organizationId,
      scope.projectId,
      stage
    );
    res.status(200).json({ ok: true, data: result, message: "Photo compliance fetched successfully" });
  } catch (error) {
    next(error);
  }
};

export const getOverdueRiskRegister = async (
  req: RoleBasedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const scope = extractScope(req, res);
    if (!scope) return;
    const { stage } = req.query as { stage?: string };

    const result = await defectAnalyticsService.getOverdueRiskRegister(
      scope.organizationId,
      scope.projectId,
      stage
    );
    res.status(200).json({ ok: true, data: result, message: "Overdue risk register fetched successfully" });
  } catch (error) {
    next(error);
  }
};

export const getDefectHealthSummary = async (
  req: RoleBasedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const scope = extractScope(req, res);
    if (!scope) return;
    const { stage } = req.query as { stage?: string };

    const result = await defectAnalyticsService.getDefectHealthSummary(
      scope.organizationId,
      scope.projectId,
      stage
    );
    res.status(200).json({ ok: true, data: result, message: "Defect health summary fetched successfully" });
  } catch (error) {
    next(error);
  }
};
