import { Router } from "express";
import * as expenseAnalyticsController from "../../controllers/expense_controllers/expenseAnalytics.controller.js";
import { multiAuthRole } from "../../middleware/auth.middleware.js";

const expenseAnalyticsRoutes = Router();

const readRoles = multiAuthRole("owner", "admin", "cto", "staff");

// query params on all: period=week|month|year|custom|all, startDate, endDate, projectId(optional)
expenseAnalyticsRoutes.get("/v1/:organizationId/summary", readRoles, expenseAnalyticsController.getExpenseSummary);
expenseAnalyticsRoutes.get("/v1/:organizationId/category-wise", readRoles, expenseAnalyticsController.getCategoryWiseExpenses);
expenseAnalyticsRoutes.get("/v1/:organizationId/status-wise", readRoles, expenseAnalyticsController.getStatusWiseExpenses);
expenseAnalyticsRoutes.get("/v1/:organizationId/mode-wise", readRoles, expenseAnalyticsController.getModeWiseExpenses);
expenseAnalyticsRoutes.get("/v1/:organizationId/project-wise", readRoles, expenseAnalyticsController.getProjectWiseExpenses);
expenseAnalyticsRoutes.get("/v1/:organizationId/kpis", readRoles, expenseAnalyticsController.getExpenseKpis);

export default expenseAnalyticsRoutes;