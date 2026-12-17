import { Types } from "mongoose";
import { ApiError } from "../../utils/apiError.js";
import { ExpenseModel, type ExpenseMode, type ExpenseStatus } from "../../models/expense_model/expense.model.js";
import ProjectModel from "../../models/project_model/project.model.js";
// NOTE: adjust the three import paths above to match your actual folder structure.

export type AnalyticsPeriod = "week" | "month" | "year" | "custom" | "all";

interface DateRangeInput {
    period: AnalyticsPeriod;
    startDate?: string;
    endDate?: string;
}

interface DateRange {
    start: Date | null;
    end: Date | null;
}

/**
 * Turns "week" / "month" / "year" / "custom" into an actual { start, end } Date window.
 * "all" (or nothing matched) returns nulls, meaning "don't filter by date at all".
 */
// Fixed IST (+05:30) offset. Deliberately NOT using server local time (new Date().getHours(), etc.)
// because that depends on the machine/container's OS timezone — which is usually different between
// your local dev machine and production. This way "this week/month/year" always means IST wall-clock
// time, identically in dev and prod, no matter what timezone the server itself is running in.
export const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

// Shifts a real UTC instant so reading it with getUTCFullYear/getUTCMonth/getUTCDate() etc.
// gives you IST wall-clock fields instead of UTC ones.
const toISTWallClock = (date: Date): Date => new Date(date.getTime() + IST_OFFSET_MS);

// Takes IST wall-clock fields (e.g. "1 Nov 2026, 00:00 IST") and returns the real UTC instant
// for that moment — this is what you actually compare against the `date` field in MongoDB.
const istWallClockToUtcInstant = (
    year: number,
    month: number,
    day: number,
    hour = 0,
    minute = 0,
    second = 0,
    ms = 0
): Date => new Date(Date.UTC(year, month, day, hour, minute, second, ms) - IST_OFFSET_MS);

const getDateRange = ({ period, startDate, endDate }: DateRangeInput): DateRange => {
    const nowIST = toISTWallClock(new Date());

    if (period === "week") {
        const day = nowIST.getUTCDay(); // UTC getters on the shifted date = IST wall-clock day
        const diffToMonday = day === 0 ? 6 : day - 1;
        const start = istWallClockToUtcInstant(nowIST.getUTCFullYear(), nowIST.getUTCMonth(), nowIST.getUTCDate() - diffToMonday);
        const end = istWallClockToUtcInstant(nowIST.getUTCFullYear(), nowIST.getUTCMonth(), nowIST.getUTCDate() - diffToMonday + 7);
        return { start, end };
    }

    if (period === "month") {
        const start = istWallClockToUtcInstant(nowIST.getUTCFullYear(), nowIST.getUTCMonth(), 1);
        const end = istWallClockToUtcInstant(nowIST.getUTCFullYear(), nowIST.getUTCMonth() + 1, 1);
        return { start, end };
    }

    if (period === "year") {
        const start = istWallClockToUtcInstant(nowIST.getUTCFullYear(), 0, 1);
        const end = istWallClockToUtcInstant(nowIST.getUTCFullYear() + 1, 0, 1);
        return { start, end };
    }

    if (period === "custom") {
        if (!startDate || !endDate) {
            throw new ApiError(400, "startDate and endDate are required when period is custom");
        }
        // Incoming "YYYY-MM-DD" strings are treated as IST calendar dates, not UTC ones.
        const startWall = new Date(startDate);
        const endWall = new Date(endDate);
        const start = istWallClockToUtcInstant(startWall.getUTCFullYear(), startWall.getUTCMonth(), startWall.getUTCDate());
        const end = istWallClockToUtcInstant(endWall.getUTCFullYear(), endWall.getUTCMonth(), endWall.getUTCDate(), 23, 59, 59, 999);
        return { start, end };
    }

    return { start: null, end: null };
};

// Same-length window immediately before the current one — used for "% vs previous period".
const getPreviousDateRange = (
    period: AnalyticsPeriod,
    currentStart: Date | null,
    currentEnd: Date | null
): DateRange => {
    if (period === "all" || !currentStart || !currentEnd) return { start: null, end: null };

    if (period === "month") {
        const startIST = toISTWallClock(currentStart);
        const y = startIST.getUTCFullYear();
        const m = startIST.getUTCMonth();
        return { start: istWallClockToUtcInstant(y, m - 1, 1), end: istWallClockToUtcInstant(y, m, 1) };
    }

    if (period === "year") {
        const startIST = toISTWallClock(currentStart);
        const y = startIST.getUTCFullYear();
        return { start: istWallClockToUtcInstant(y - 1, 0, 1), end: istWallClockToUtcInstant(y, 0, 1) };
    }

    // week & custom: shift back by the exact same duration
    const durationMs = currentEnd.getTime() - currentStart.getTime();
    return { start: new Date(currentStart.getTime() - durationMs), end: new Date(currentStart.getTime()) };
};


/**
 * Builds the Mongo $match stage: tenant + active + date window + optional project scope.
 */
const buildMatchStage = (
    organizationId: string,
    projectId: string | undefined,
    dateRange: DateRange
): Record<string, unknown> => {
    const match: Record<string, unknown> = {
        organizationId: new Types.ObjectId(organizationId),
        isActive: true,
    };

    if (projectId) {
        match.projectId = new Types.ObjectId(projectId);
    }

    if (dateRange.start && dateRange.end) {
        match.date = { $gte: dateRange.start, $lt: dateRange.end };
    }

    return match;
};

// ---------- 1. SUMMARY (this week / month / year / custom / all) ----------

export const getExpenseSummary = async (
    organizationId: string,
    projectId: string | undefined,
    period: AnalyticsPeriod,
    startDate?: string,
    endDate?: string
) => {
    const dateRange = getDateRange({ period, startDate, endDate });
    const match = buildMatchStage(organizationId, projectId, dateRange);

    const result = await ExpenseModel.aggregate([
        { $match: match },
        {
            $group: {
                _id: null,
                totalAmount: { $sum: "$amount" },
                totalCount: { $sum: 1 },
                averageAmount: { $avg: "$amount" },
            },
        },
    ]);

    const summary = result[0] || { totalAmount: 0, totalCount: 0, averageAmount: 0 };

    return {
        period,
        startDate: dateRange.start,
        endDate: dateRange.end,
        totalAmount: summary.totalAmount,
        totalCount: summary.totalCount,
        averageAmount: Math.round((summary.averageAmount || 0) * 100) / 100,
    };
};

// ---------- 2. CATEGORY-WISE (for the pie/bar chart) ----------

export const getCategoryWiseExpenses = async (
    organizationId: string,
    projectId: string | undefined,
    period: AnalyticsPeriod,
    startDate?: string,
    endDate?: string
) => {
    const dateRange = getDateRange({ period, startDate, endDate });
    const match = buildMatchStage(organizationId, projectId, dateRange);

    const breakdown = await ExpenseModel.aggregate([
        { $match: match },
        {
            $group: {
                _id: "$category",
                totalAmount: { $sum: "$amount" },
                count: { $sum: 1 },
            },
        },
        { $sort: { totalAmount: -1 } },
        {
            $project: {
                _id: 0,
                category: "$_id",
                totalAmount: 1,
                count: 1,
            },
        },
    ]);

    return {
        period,
        startDate: dateRange.start,
        endDate: dateRange.end,
        breakdown,
        chartData: {
            labels: breakdown.map((item) => item.category),
            data: breakdown.map((item) => item.totalAmount),
        },
    };
};

// ---------- 3. STATUS-WISE (paid / pending / committed) ----------

export const getStatusWiseExpenses = async (
    organizationId: string,
    projectId: string | undefined,
    period: AnalyticsPeriod,
    startDate?: string,
    endDate?: string
) => {
    const dateRange = getDateRange({ period, startDate, endDate });
    const match = buildMatchStage(organizationId, projectId, dateRange);

    const breakdown = await ExpenseModel.aggregate([
        { $match: match },
        {
            $group: {
                _id: "$status",
                totalAmount: { $sum: "$amount" },
                count: { $sum: 1 },
            },
        },
        { $sort: { totalAmount: -1 } },
        {
            $project: {
                _id: 0,
                status: "$_id",
                totalAmount: 1,
                count: 1,
            },
        },
    ]);

    return {
        period,
        startDate: dateRange.start,
        endDate: dateRange.end,
        breakdown,
        chartData: {
            labels: breakdown.map((item) => item.status as ExpenseStatus),
            data: breakdown.map((item) => item.totalAmount),
        },
    };
};

// ---------- 4. PAYMENT MODE-WISE (cash / bank_transfer / cheque / upi) ----------

export const getModeWiseExpenses = async (
    organizationId: string,
    projectId: string | undefined,
    period: AnalyticsPeriod,
    startDate?: string,
    endDate?: string
) => {
    const dateRange = getDateRange({ period, startDate, endDate });
    const match = buildMatchStage(organizationId, projectId, dateRange);

    const breakdown = await ExpenseModel.aggregate([
        { $match: match },
        {
            $group: {
                _id: "$mode",
                totalAmount: { $sum: "$amount" },
                count: { $sum: 1 },
            },
        },
        { $sort: { totalAmount: -1 } },
        {
            $project: {
                _id: 0,
                mode: "$_id",
                totalAmount: 1,
                count: 1,
            },
        },
    ]);

    return {
        period,
        startDate: dateRange.start,
        endDate: dateRange.end,
        breakdown,
        chartData: {
            labels: breakdown.map((item) => item.mode as ExpenseMode),
            data: breakdown.map((item) => item.totalAmount),
        },
    };
};

// ---------- 5. PROJECT-WISE (across the whole org) ----------

export const getProjectWiseExpenses = async (
    organizationId: string,
    period: AnalyticsPeriod,
    startDate?: string,
    endDate?: string
) => {
    const dateRange = getDateRange({ period, startDate, endDate });
    // No projectId scoping here — this endpoint IS the project breakdown.
    const match = buildMatchStage(organizationId, undefined, dateRange);

    const grouped = await ExpenseModel.aggregate([
        { $match: match },
        {
            $group: {
                _id: "$projectId",
                totalAmount: { $sum: "$amount" },
                count: { $sum: 1 },
            },
        },
        { $sort: { totalAmount: -1 } },
    ]);

    const projectIds = grouped.map((item) => item._id);
    const projects = await ProjectModel.find({ _id: { $in: projectIds } })
        .select("projectName projectCode")
        .lean();

    const projectMap = new Map(projects.map((p) => [String(p._id), p]));

    const breakdown = grouped.map((item) => {
        const project = projectMap.get(String(item._id));
        return {
            projectId: item._id,
            projectName: project?.projectName || "Unknown Project",
            projectCode: project?.projectCode || null,
            totalAmount: item.totalAmount,
            count: item.count,
        };
    });

    return {
        period,
        startDate: dateRange.start,
        endDate: dateRange.end,
        breakdown,
        chartData: {
            labels: breakdown.map((item) => item.projectName),
            data: breakdown.map((item) => item.totalAmount),
        },
    };
};


const STALE_PENDING_THRESHOLD_DAYS = 15;

// Combines: spend overview (total + % vs previous period + count), where money is going
// (top category + top project), and risk flags (biggest single expense, missing proof/invoice
// count, stale pending expenses older than 15 days).
export const getExpenseKpis = async (
    organizationId: string,
    projectId: string | undefined,
    period: AnalyticsPeriod,
    startDate?: string,
    endDate?: string
) => {
    const dateRange = getDateRange({ period, startDate, endDate });
    const match = buildMatchStage(organizationId, projectId, dateRange);
    const previousRange = getPreviousDateRange(period, dateRange.start, dateRange.end);
    const previousMatch = buildMatchStage(organizationId, projectId, previousRange);

    // ---- Spend overview ----
    const [currentTotals] = await ExpenseModel.aggregate([
        { $match: match },
        { $group: { _id: null, totalAmount: { $sum: "$amount" }, totalCount: { $sum: 1 } } },
    ]);

    const [previousTotals] = await ExpenseModel.aggregate([
        { $match: previousMatch },
        { $group: { _id: null, totalAmount: { $sum: "$amount" } } },
    ]);

    const totalAmount = currentTotals?.totalAmount || 0;
    const totalCount = currentTotals?.totalCount || 0;
    const previousTotalAmount = previousTotals?.totalAmount || 0;

    let percentChangeVsPreviousPeriod: number | null = null;
    if (previousRange.start && previousRange.end) {
        percentChangeVsPreviousPeriod =
            previousTotalAmount === 0
                ? totalAmount > 0 ? 100 : 0
                : Math.round(((totalAmount - previousTotalAmount) / previousTotalAmount) * 10000) / 100;
    }

    // ---- Where the money is going (category + project; no vendor) ----
    const [topCategoryResult] = await ExpenseModel.aggregate([
        { $match: match },
        { $group: { _id: "$category", totalAmount: { $sum: "$amount" }, count: { $sum: 1 } } },
        { $sort: { totalAmount: -1 } },
        { $limit: 1 },
    ]);

    const topCategory = topCategoryResult
        ? {
              category: topCategoryResult._id,
              totalAmount: topCategoryResult.totalAmount,
              count: topCategoryResult.count,
              percentOfTotal: totalAmount > 0 ? Math.round((topCategoryResult.totalAmount / totalAmount) * 10000) / 100 : 0,
          }
        : null;

    // Top project only makes sense org-wide — skip it if the caller already scoped to one project.
    let topProject = null;
    if (!projectId) {
        const [topProjectResult] = await ExpenseModel.aggregate([
            { $match: match },
            { $group: { _id: "$projectId", totalAmount: { $sum: "$amount" }, count: { $sum: 1 } } },
            { $sort: { totalAmount: -1 } },
            { $limit: 1 },
        ]);

        if (topProjectResult) {
            const project = await ProjectModel.findById(topProjectResult._id).select("projectName projectCode").lean();
            topProject = {
                projectId: topProjectResult._id,
                projectName: project?.projectName || "Unknown Project",
                projectCode: project?.projectCode || null,
                totalAmount: topProjectResult.totalAmount,
                count: topProjectResult.count,
            };
        }
    }

    // ---- Risk / compliance flags ----
    const [highestSingleExpense] = await ExpenseModel.find(match)
        .sort({ amount: -1 })
        .limit(1)
        .select("expenseNo amount category vendor date projectId status")
        .lean();

    const missingDocumentationCount = await ExpenseModel.countDocuments({
        ...match,
        $or: [{ proofs: { $in: [null, []] } }, { invoice: null }],
    });

    const staleCutoff = new Date(Date.now() - STALE_PENDING_THRESHOLD_DAYS * 24 * 60 * 60 * 1000);
    const staleMatch: Record<string, unknown> = {
        organizationId: new Types.ObjectId(organizationId),
        isActive: true,
        status: "pending",
        date: { $lte: staleCutoff },
    };
    if (projectId) staleMatch.projectId = new Types.ObjectId(projectId);

    const [staleStats] = await ExpenseModel.aggregate([
        { $match: staleMatch },
        { $group: { _id: null, totalAmount: { $sum: "$amount" }, count: { $sum: 1 } } },
    ]);

    return {
        period,
        startDate: dateRange.start,
        endDate: dateRange.end,
        spendOverview: { totalAmount, totalCount, percentChangeVsPreviousPeriod },
        whereMoneyIsGoing: { topCategory, topProject },
        riskFlags: {
            highestSingleExpense: highestSingleExpense || null,
            missingDocumentationCount,
            stalePendingExpenses: {
                thresholdDays: STALE_PENDING_THRESHOLD_DAYS,
                count: staleStats?.count || 0,
                totalAmount: staleStats?.totalAmount || 0,
            },
        },
    };
};