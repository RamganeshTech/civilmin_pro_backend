import { type Response, type NextFunction } from "express";
import * as expenseAnalyticsService from "./expenseAnalytics.service.js";
import type { RoleBasedRequest } from "../construction/construction.crmImports.js";
import type { AnalyticsPeriod } from "./expenseAnalytics.service.js";
// NOTE: adjust the RoleBasedRequest import path to match your actual middleware file.

const ALLOWED_PERIODS = ["week", "month", "year", "custom", "all"];

const resolvePeriod = (period: string | undefined): AnalyticsPeriod => {
    if (period && ALLOWED_PERIODS.includes(period)) {
        return period as AnalyticsPeriod;
    }
    return "month"; // default if frontend doesn't send one
};

// 1. Total money spent in the given window (week/month/year/custom/all)
export const getExpenseSummary = async (
    req: RoleBasedRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const { organizationId } = req.params;
        const { projectId, period, startDate, endDate } = req.query;

        if (!organizationId) {
            res.status(400).json({ ok: false, message: "organizationId is required" });
            return;
        }

        const data = await expenseAnalyticsService.getExpenseSummary(
            organizationId,
            projectId,
            resolvePeriod(period),
            startDate,
            endDate
        );

        res.status(200).json({ ok: true, data, message: "Expense summary fetched successfully" });
    } catch (error) {
        next(error);
    }
};

// 2. How much was spent per category — ready for a pie/bar chart
export const getCategoryWiseExpenses = async (
    req: RoleBasedRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const { organizationId } = req.params;
        const { projectId, period, startDate, endDate } = req.query;

        if (!organizationId) {
            res.status(400).json({ ok: false, message: "organizationId is required" });
            return;
        }

        const data = await expenseAnalyticsService.getCategoryWiseExpenses(
            organizationId,
            projectId,
            resolvePeriod(period),
            startDate,
            endDate
        );

        res.status(200).json({ ok: true, data, message: "Category-wise expenses fetched successfully" });
    } catch (error) {
        next(error);
    }
};

// 3. How much is paid vs pending vs committed
export const getStatusWiseExpenses = async (
    req: RoleBasedRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const { organizationId } = req.params;
        const { projectId, period, startDate, endDate } = req.query;

        if (!organizationId) {
            res.status(400).json({ ok: false, message: "organizationId is required" });
            return;
        }

        const data = await expenseAnalyticsService.getStatusWiseExpenses(
            organizationId,
            projectId,
            resolvePeriod(period),
            startDate,
            endDate
        );

        res.status(200).json({ ok: true, data, message: "Status-wise expenses fetched successfully" });
    } catch (error) {
        next(error);
    }
};

// 4. How money is actually moving — cash/bank/cheque/upi
export const getModeWiseExpenses = async (
    req: RoleBasedRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const { organizationId } = req.params;
        const { projectId, period, startDate, endDate } = req.query;

        if (!organizationId) {
            res.status(400).json({ ok: false, message: "organizationId is required" });
            return;
        }

        const data = await expenseAnalyticsService.getModeWiseExpenses(
            organizationId,
            projectId,
            resolvePeriod(period),
            startDate,
            endDate
        );

        res.status(200).json({ ok: true, data, message: "Payment mode-wise expenses fetched successfully" });
    } catch (error) {
        next(error);
    }
};

// 5. How spend is split across projects in this organization
export const getProjectWiseExpenses = async (
    req: RoleBasedRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const { organizationId } = req.params;
        const { period, startDate, endDate } = req.query;

        if (!organizationId) {
            res.status(400).json({ ok: false, message: "organizationId is required" });
            return;
        }

        const data = await expenseAnalyticsService.getProjectWiseExpenses(
            organizationId,
            resolvePeriod(period),
            startDate,
            endDate
        );

        res.status(200).json({ ok: true, data, message: "Project-wise expenses fetched successfully" });
    } catch (error) {
        next(error);
    }
};


export const getExpenseKpis = async (
    req: RoleBasedRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const { organizationId } = req.params;
        const { projectId, period, startDate, endDate } = req.query;

        if (!organizationId) {
            res.status(400).json({ ok: false, message: "organizationId is required" });
            return;
        }

        const data = await expenseAnalyticsService.getExpenseKpis(
            organizationId,
            projectId,
            resolvePeriod(period),
            startDate,
            endDate
        );

        res.status(200).json({ ok: true, data, message: "Expense KPIs fetched successfully" });
    } catch (error) {
        next(error);
    }
};