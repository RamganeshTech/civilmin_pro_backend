import { Types, isValidObjectId } from "mongoose";
import { ApiError } from "../../utils/apiError.js";
import {
  DefectModel,
  type DefectSeverity,
  type DefectStatus,
} from "../../models/defect_model/defect.model.js";

// ============================================================================
// Shared Scope & Filter Helper
// ============================================================================

const MS_PER_DAY = 1000 * 60 * 60 * 24;
const TARGET_RESOLUTION_DAYS = 5;

const buildBaseMatchFilter = (
  organizationId: string,
  projectId?: string,
  stage?: string
): Record<string, unknown> => {
  if (!isValidObjectId(organizationId)) {
    throw new ApiError(400, "Invalid organizationId");
  }
  if (projectId && projectId !== "all" && !isValidObjectId(projectId)) {
    throw new ApiError(400, "Invalid projectId");
  }

  const filter: Record<string, unknown> = {
    organizationId: new Types.ObjectId(organizationId),
    isActive: true,
  };

  if (projectId && projectId !== "all") {
    filter.projectId = new Types.ObjectId(projectId);
  }

  if (stage && stage.trim() && stage.trim().toLowerCase() !== "all") {
    filter.stage = stage.trim();
  }

  return filter;
};

const calcPct = (part: number, total: number): number =>
  total > 0 ? Math.round((part / total) * 100) : 0;

// ============================================================================
// 1. KPI Strip Summary
// ============================================================================

export interface IDefectKpiSummaryResult {
  totalDefects: number;
  open: number;
  inprogress: number;
  rectified: number;
  closed: number;
  overdue: number;
  raisedThisWeek: number;
  avgResolutionDays: number;
  targetResolutionDays: number;
  photoCompliance: {
    compliantCount: number;
    totalCount: number;
    percentage: number;
  };
}

export const getDefectKpiSummary = async (
  organizationId: string,
  projectId?: string,
  stage?: string
): Promise<IDefectKpiSummaryResult> => {
  const matchFilter = buildBaseMatchFilter(organizationId, projectId, stage);
  const now = new Date();
  const sevenDaysAgo = new Date(now.getTime() - 7 * MS_PER_DAY);

  const [summary] = await DefectModel.aggregate<{
    totalDefects: number;
    open: number;
    inprogress: number;
    rectified: number;
    closed: number;
    overdue: number;
    raisedThisWeek: number;
    compliantCount: number;
    avgResolutionDays: number | null;
  }>([
    { $match: matchFilter },
    {
      $project: {
        status: 1,
        dueDate: 1,
        raisedOn: 1,
        closedOn: 1,
        createdAt: 1,
        beforeCount: { $size: { $ifNull: ["$media.before", []] } },
        afterCount: { $size: { $ifNull: ["$media.after", []] } },
      },
    },
    {
      $group: {
        _id: null,
        totalDefects: { $sum: 1 },
        open: { $sum: { $cond: [{ $eq: ["$status", "open"] }, 1, 0] } },
        inprogress: { $sum: { $cond: [{ $eq: ["$status", "inprogress"] }, 1, 0] } },
        rectified: { $sum: { $cond: [{ $eq: ["$status", "rectified"] }, 1, 0] } },
        closed: { $sum: { $cond: [{ $eq: ["$status", "closed"] }, 1, 0] } },
        overdue: {
          $sum: {
            $cond: [
              { $and: [{ $ne: ["$status", "closed"] }, { $lt: ["$dueDate", now] }] },
              1,
              0,
            ],
          },
        },
        raisedThisWeek: {
          $sum: {
            $cond: [
              { $gte: [{ $ifNull: ["$raisedOn", "$createdAt"] }, sevenDaysAgo] },
              1,
              0,
            ],
          },
        },
        compliantCount: {
          $sum: {
            $cond: [
              {
                $cond: [
                  { $eq: ["$status", "closed"] },
                  { $and: [{ $gt: ["$beforeCount", 0] }, { $gt: ["$afterCount", 0] }] },
                  { $gt: ["$beforeCount", 0] },
                ],
              },
              1,
              0,
            ],
          },
        },
        avgResolutionDays: {
          $avg: {
            $cond: [
              {
                $and: [
                  { $eq: ["$status", "closed"] },
                  { $ne: ["$closedOn", null] },
                ],
              },
              {
                $divide: [
                  { $subtract: ["$closedOn", { $ifNull: ["$raisedOn", "$createdAt"] }] },
                  MS_PER_DAY,
                ],
              },
              null,
            ],
          },
        },
      },
    },
  ]);

  const totalDefects = summary?.totalDefects ?? 0;
  const compliantCount = summary?.compliantCount ?? 0;

  return {
    totalDefects,
    open: summary?.open ?? 0,
    inprogress: summary?.inprogress ?? 0,
    rectified: summary?.rectified ?? 0,
    closed: summary?.closed ?? 0,
    overdue: summary?.overdue ?? 0,
    raisedThisWeek: summary?.raisedThisWeek ?? 0,
    avgResolutionDays: Math.round(summary?.avgResolutionDays ?? 0),
    targetResolutionDays: TARGET_RESOLUTION_DAYS,
    photoCompliance: {
      compliantCount,
      totalCount: totalDefects,
      percentage: calcPct(compliantCount, totalDefects),
    },
  };
};

// ============================================================================
// 2. Defect Status Funnel
// ============================================================================

export interface IDefectStatusFunnelItem {
  status: DefectStatus;
  label: string;
  description: string;
  count: number;
  percentage: number;
}

export interface IPendingVerificationDefect {
  _id: string;
  defectNo: string;
  stage: string | null;
  location: string | null;
  severity: DefectSeverity;
  assignedToName: string | null;
}

export interface IDefectStatusFunnelResult {
  totalDefects: number;
  funnel: IDefectStatusFunnelItem[];
  pendingVerification: {
    count: number;
    defects: IPendingVerificationDefect[];
  };
}

const FUNNEL_STAGES: Array<{
  status: DefectStatus;
  label: string;
  description: string;
}> = [
  { status: "open", label: "Open", description: "defects raised, no action yet" },
  { status: "inprogress", label: "In Progress", description: "contractor working" },
  { status: "rectified", label: "Rectified", description: "pending your verification" },
  { status: "closed", label: "Closed", description: "with proof photo" },
];

export const getDefectStatusFunnel = async (
  organizationId: string,
  projectId?: string,
  stage?: string
): Promise<IDefectStatusFunnelResult> => {
  const matchFilter = buildBaseMatchFilter(organizationId, projectId, stage);

  const [aggregated] = await DefectModel.aggregate<{
    statusCounts: Array<{ _id: DefectStatus; count: number }>;
    pendingVerification: Array<{
      _id: Types.ObjectId;
      defectNo: string;
      stage: string | null;
      location: string | null;
      severity: DefectSeverity;
      assignedTo?: { name?: string | null };
    }>;
  }>([
    { $match: matchFilter },
    {
      $facet: {
        statusCounts: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
        pendingVerification: [
          { $match: { status: "rectified" } },
          { $sort: { updatedAt: -1 } },
          {
            $project: {
              _id: 1,
              defectNo: 1,
              stage: 1,
              location: 1,
              severity: 1,
              "assignedTo.name": 1,
            },
          },
        ],
      },
    },
  ]);

  const countByStatus = new Map<DefectStatus, number>();
  for (const row of aggregated?.statusCounts ?? []) {
    countByStatus.set(row._id, row.count);
  }

  const totalDefects = FUNNEL_STAGES.reduce(
    (sum, item) => sum + (countByStatus.get(item.status) ?? 0),
    0
  );

  const funnel: IDefectStatusFunnelItem[] = FUNNEL_STAGES.map((item) => {
    const count = countByStatus.get(item.status) ?? 0;
    return {
      status: item.status,
      label: item.label,
      description: item.description,
      count,
      percentage: calcPct(count, totalDefects),
    };
  });

  const pendingDefects: IPendingVerificationDefect[] = (
    aggregated?.pendingVerification ?? []
  ).map((d) => ({
    _id: d._id.toString(),
    defectNo: d.defectNo,
    stage: d.stage ?? null,
    location: d.location ?? null,
    severity: d.severity,
    assignedToName: d.assignedTo?.name ?? null,
  }));

  return {
    totalDefects,
    funnel,
    pendingVerification: {
      count: pendingDefects.length,
      defects: pendingDefects,
    },
  };
};

// ============================================================================
// 3. Severity Breakdown
// ============================================================================

export interface ISeverityBreakdownItem {
  severity: DefectSeverity;
  count: number;
  percentage: number;
}

export interface ICriticalByStatusItem {
  status: DefectStatus;
  label: string;
  count: number;
  percentage: number;
}

export interface IDefectSeverityBreakdownResult {
  totalDefects: number;
  breakdown: ISeverityBreakdownItem[];
  criticalTotal: number;
  criticalByStatus: ICriticalByStatusItem[];
}

const SEVERITIES: DefectSeverity[] = ["Critical", "Major", "Minor"];

export const getDefectSeverityBreakdown = async (
  organizationId: string,
  projectId?: string,
  stage?: string
): Promise<IDefectSeverityBreakdownResult> => {
  const matchFilter = buildBaseMatchFilter(organizationId, projectId, stage);

  const [aggregated] = await DefectModel.aggregate<{
    bySeverity: Array<{ _id: DefectSeverity; count: number }>;
    criticalByStatus: Array<{ _id: DefectStatus; count: number }>;
  }>([
    { $match: matchFilter },
    {
      $facet: {
        bySeverity: [{ $group: { _id: "$severity", count: { $sum: 1 } } }],
        criticalByStatus: [
          { $match: { severity: "Critical" } },
          { $group: { _id: "$status", count: { $sum: 1 } } },
        ],
      },
    },
  ]);

  const severityMap = new Map<DefectSeverity, number>();
  for (const row of aggregated?.bySeverity ?? []) {
    severityMap.set(row._id, row.count);
  }

  const criticalStatusMap = new Map<DefectStatus, number>();
  for (const row of aggregated?.criticalByStatus ?? []) {
    criticalStatusMap.set(row._id, row.count);
  }

  const totalDefects = SEVERITIES.reduce(
    (sum, s) => sum + (severityMap.get(s) ?? 0),
    0
  );
  const criticalTotal = severityMap.get("Critical") ?? 0;

  return {
    totalDefects,
    breakdown: SEVERITIES.map((severity) => {
      const count = severityMap.get(severity) ?? 0;
      return { severity, count, percentage: calcPct(count, totalDefects) };
    }),
    criticalTotal,
    criticalByStatus: FUNNEL_STAGES.map((item) => {
      const count = criticalStatusMap.get(item.status) ?? 0;
      return {
        status: item.status,
        label: item.label,
        count,
        percentage: calcPct(count, criticalTotal),
      };
    }),
  };
};

// ============================================================================
// 4. Defects per Construction Stage & Stage x Severity Heatmap
// ============================================================================

export interface IStageDefectItem {
  stage: string;
  total: number;
  Critical: number;
  Major: number;
  Minor: number;
}

export interface IDefectsByStageResult {
  totalDefects: number;
  stages: IStageDefectItem[];
}

export const getDefectsByStage = async (
  organizationId: string,
  projectId?: string
): Promise<IDefectsByStageResult> => {
  const matchFilter = buildBaseMatchFilter(organizationId, projectId);

  const rows = await DefectModel.aggregate<IStageDefectItem>([
    { $match: matchFilter },
    {
      $group: {
        _id: {
          $cond: [
            { $or: [{ $eq: ["$stage", null] }, { $eq: ["$stage", ""] }] },
            "Unspecified",
            "$stage",
          ],
        },
        total: { $sum: 1 },
        Critical: { $sum: { $cond: [{ $eq: ["$severity", "Critical"] }, 1, 0] } },
        Major: { $sum: { $cond: [{ $eq: ["$severity", "Major"] }, 1, 0] } },
        Minor: { $sum: { $cond: [{ $eq: ["$severity", "Minor"] }, 1, 0] } },
      },
    },
    { $sort: { total: -1, _id: 1 } },
    {
      $project: {
        _id: 0,
        stage: "$_id",
        total: 1,
        Critical: 1,
        Major: 1,
        Minor: 1,
      },
    },
  ]);

  const totalDefects = rows.reduce((sum, r) => sum + r.total, 0);

  return {
    totalDefects,
    stages: rows,
  };
};

// ============================================================================
// 5. Contractor Performance Scorecard & Volume
// ============================================================================

export interface IContractorPerformanceItem {
  contractorName: string;
  userId: string | null;
  total: number;
  open: number;
  inprogress: number;
  rectified: number;
  closed: number;
  overdue: number;
  avgResolutionDays: number | null;
  performance: "Good" | "Fair" | "Poor";
}

export interface IContractorPerformanceResult {
  contractors: IContractorPerformanceItem[];
}

export const getContractorPerformance = async (
  organizationId: string,
  projectId?: string,
  stage?: string
): Promise<IContractorPerformanceResult> => {
  const matchFilter = buildBaseMatchFilter(organizationId, projectId, stage);
  const now = new Date();

  const rows = await DefectModel.aggregate<{
    _id: string;
    userId: Types.ObjectId | null;
    total: number;
    open: number;
    inprogress: number;
    rectified: number;
    closed: number;
    overdue: number;
    avgResolutionDays: number | null;
  }>([
    { $match: matchFilter },
    {
      $group: {
        _id: { $ifNull: ["$assignedTo.name", "Unassigned"] },
        userId: { $first: "$assignedTo.userId" },
        total: { $sum: 1 },
        open: { $sum: { $cond: [{ $eq: ["$status", "open"] }, 1, 0] } },
        inprogress: { $sum: { $cond: [{ $eq: ["$status", "inprogress"] }, 1, 0] } },
        rectified: { $sum: { $cond: [{ $eq: ["$status", "rectified"] }, 1, 0] } },
        closed: { $sum: { $cond: [{ $eq: ["$status", "closed"] }, 1, 0] } },
        overdue: {
          $sum: {
            $cond: [
              { $and: [{ $ne: ["$status", "closed"] }, { $lt: ["$dueDate", now] }] },
              1,
              0,
            ],
          },
        },
        avgResolutionDays: {
          $avg: {
            $cond: [
              {
                $and: [
                  { $eq: ["$status", "closed"] },
                  { $ne: ["$closedOn", null] },
                ],
              },
              {
                $divide: [
                  { $subtract: ["$closedOn", { $ifNull: ["$raisedOn", "$createdAt"] }] },
                  MS_PER_DAY,
                ],
              },
              null,
            ],
          },
        },
      },
    },
    { $sort: { total: -1, overdue: -1, _id: 1 } },
  ]);

  const contractors: IContractorPerformanceItem[] = rows.map((row) => {
    const avgDays =
      row.avgResolutionDays !== null && row.avgResolutionDays !== undefined
        ? Math.round(row.avgResolutionDays)
        : null;

    let performance: "Good" | "Fair" | "Poor" = "Fair";
    if (row.overdue >= 2 || (avgDays !== null && avgDays > 10)) {
      performance = "Poor";
    } else if (row.overdue === 0 && (avgDays === null || avgDays <= TARGET_RESOLUTION_DAYS)) {
      performance = "Good";
    }

    return {
      contractorName: row._id,
      userId: row.userId ? row.userId.toString() : null,
      total: row.total,
      open: row.open,
      inprogress: row.inprogress,
      rectified: row.rectified,
      closed: row.closed,
      overdue: row.overdue,
      avgResolutionDays: avgDays,
      performance,
    };
  });

  return { contractors };
};

// ============================================================================
// 6. IS Code / Govt Code Violation Matrix
// ============================================================================

export interface IGovtCodeMatrixItem {
  govtCode: string;
  total: number;
  Critical: number;
  Major: number;
  Minor: number;
  defects: Array<{
    _id: string;
    defectNo: string;
    severity: DefectSeverity;
    description: string | null;
  }>;
}

export interface IGovtCodeMatrixResult {
  codes: IGovtCodeMatrixItem[];
  untaggedCount: number;
}

export const getGovtCodeMatrix = async (
  organizationId: string,
  projectId?: string,
  stage?: string
): Promise<IGovtCodeMatrixResult> => {
  const matchFilter = buildBaseMatchFilter(organizationId, projectId, stage);

  const [aggregated] = await DefectModel.aggregate<{
    codes: Array<{
      _id: string;
      total: number;
      Critical: number;
      Major: number;
      Minor: number;
      defects: Array<{
        _id: Types.ObjectId;
        defectNo: string;
        severity: DefectSeverity;
        description: string | null;
      }>;
    }>;
    untagged: Array<{ count: number }>;
  }>([
    { $match: matchFilter },
    {
      $facet: {
        codes: [
          {
            $match: {
              govtCode: { $nin: [null, ""] },
            },
          },
          {
            $group: {
              _id: "$govtCode",
              total: { $sum: 1 },
              Critical: { $sum: { $cond: [{ $eq: ["$severity", "Critical"] }, 1, 0] } },
              Major: { $sum: { $cond: [{ $eq: ["$severity", "Major"] }, 1, 0] } },
              Minor: { $sum: { $cond: [{ $eq: ["$severity", "Minor"] }, 1, 0] } },
              defects: {
                $push: {
                  _id: "$_id",
                  defectNo: "$defectNo",
                  severity: "$severity",
                  description: "$description",
                },
              },
            },
          },
          { $sort: { total: -1, _id: 1 } },
        ],
        untagged: [
          {
            $match: {
              $or: [{ govtCode: null }, { govtCode: "" }],
            },
          },
          { $count: "count" },
        ],
      },
    },
  ]);

  return {
    codes: (aggregated?.codes ?? []).map((row) => ({
      govtCode: row._id,
      total: row.total,
      Critical: row.Critical,
      Major: row.Major,
      Minor: row.Minor,
      defects: row.defects.map((d) => ({
        _id: d._id.toString(),
        defectNo: d.defectNo,
        severity: d.severity,
        description: d.description ?? null,
      })),
    })),
    untaggedCount: aggregated?.untagged?.[0]?.count ?? 0,
  };
};

// ============================================================================
// 7. Timeline & Trend Analysis (Weekly Trend + Daily Calendar Activity)
// ============================================================================

export interface IWeeklyTrendBucket {
  weekLabel: string;
  raised: number;
  closed: number;
  inprogress: number;
}

export interface IDailyCalendarBucket {
  date: string;
  raised: number;
  closed: number;
}

export interface IDefectTimelineTrendResult {
  month: string;
  weeklyTrend: IWeeklyTrendBucket[];
  dailyActivity: IDailyCalendarBucket[];
}

export const getDefectTimelineTrend = async (
  organizationId: string,
  projectId?: string,
  stage?: string,
  month?: string
): Promise<IDefectTimelineTrendResult> => {
  const matchFilter = buildBaseMatchFilter(organizationId, projectId, stage);

  const now = new Date();
  let year = now.getUTCFullYear();
  let monthIdx = now.getUTCMonth();

  if (month && /^\d{4}-\d{2}$/.test(month)) {
    const parts = month.split("-");
    const y = Number(parts[0]);
    const m = Number(parts[1]);
    if (!Number.isNaN(y) && !Number.isNaN(m) && m >= 1 && m <= 12) {
      year = y;
      monthIdx = m - 1;
    }
  }

  const startOfMonth = new Date(Date.UTC(year, monthIdx, 1, 0, 0, 0, 0));
  const endOfMonth = new Date(Date.UTC(year, monthIdx + 1, 0, 23, 59, 59, 999));
  const daysInMonth = endOfMonth.getUTCDate();
  const monthStr = `${year}-${String(monthIdx + 1).padStart(2, "0")}`;

  const docs = await DefectModel.find({
    ...matchFilter,
    $or: [
      { raisedOn: { $gte: startOfMonth, $lte: endOfMonth } },
      { closedOn: { $gte: startOfMonth, $lte: endOfMonth } },
      { createdAt: { $gte: startOfMonth, $lte: endOfMonth } },
    ],
  })
    .select("status raisedOn closedOn createdAt")
    .lean();

  const weekRanges = [
    { label: "Week 1 (1-7)", start: 1, end: 7 },
    { label: "Week 2 (8-14)", start: 8, end: 14 },
    { label: "Week 3 (15-21)", start: 15, end: 21 },
    { label: `Week 4 (22-${daysInMonth})`, start: 22, end: daysInMonth },
  ];

  const weeklyTrend: IWeeklyTrendBucket[] = weekRanges.map((w) => ({
    weekLabel: w.label,
    raised: 0,
    closed: 0,
    inprogress: 0,
  }));

  const dailyMap = new Map<string, { raised: number; closed: number }>();
  for (let day = 1; day <= daysInMonth; day++) {
    const key = `${monthStr}-${String(day).padStart(2, "0")}`;
    dailyMap.set(key, { raised: 0, closed: 0 });
  }

  const getWeekIndex = (dayOfMonth: number): number => {
    if (dayOfMonth <= 7) return 0;
    if (dayOfMonth <= 14) return 1;
    if (dayOfMonth <= 21) return 2;
    return 3;
  };

  for (const doc of docs) {
    const raisedDate = new Date((doc as any).raisedOn ?? (doc as any).createdAt);
    if (raisedDate >= startOfMonth && raisedDate <= endOfMonth) {
      const day = raisedDate.getUTCDate();
      const dateKey = `${monthStr}-${String(day).padStart(2, "0")}`;
      const bucket = dailyMap.get(dateKey);
      if (bucket) bucket.raised += 1;

      const weeklyBucket = weeklyTrend[getWeekIndex(day)];
      if (weeklyBucket) {
        weeklyBucket.raised += 1;
        if (doc.status === "inprogress") {
          weeklyBucket.inprogress += 1;
        }
      }
    }

    if (doc.closedOn) {
      const closedDate = new Date(doc.closedOn);
      if (closedDate >= startOfMonth && closedDate <= endOfMonth) {
        const day = closedDate.getUTCDate();
        const dateKey = `${monthStr}-${String(day).padStart(2, "0")}`;
        const bucket = dailyMap.get(dateKey);
        if (bucket) bucket.closed += 1;
        const closedBucket = weeklyTrend[getWeekIndex(day)];
        if (closedBucket) closedBucket.closed += 1;
      }
    }
  }

  const dailyActivity: IDailyCalendarBucket[] = Array.from(dailyMap.entries()).map(
    ([date, counts]) => ({
      date,
      raised: counts.raised,
      closed: counts.closed,
    })
  );

  return {
    month: monthStr,
    weeklyTrend,
    dailyActivity,
  };
};

// ============================================================================
// 8. Resolution Time Distribution
// ============================================================================

export interface IResolutionBucket {
  label: string;
  count: number;
  percentage: number;
}

export interface IResolutionBySeverity {
  severity: DefectSeverity;
  avgDays: number;
  count: number;
}

export interface IResolutionDistributionResult {
  resolvedCount: number;
  avgDays: number;
  targetDays: number;
  buckets: IResolutionBucket[];
  bySeverity: IResolutionBySeverity[];
}

export const getResolutionDistribution = async (
  organizationId: string,
  projectId?: string,
  stage?: string
): Promise<IResolutionDistributionResult> => {
  const matchFilter = buildBaseMatchFilter(organizationId, projectId, stage);

  const docs = await DefectModel.find({
    ...matchFilter,
    status: "closed",
    closedOn: { $ne: null },
  })
    .select("severity raisedOn closedOn createdAt")
    .lean();

  const bucketCounts = {
    "1-3 days": 0,
    "4-7 days": 0,
    "8-14 days": 0,
    "15+ days": 0,
  };

  const sevTotals: Record<DefectSeverity, { sum: number; count: number }> = {
    Critical: { sum: 0, count: 0 },
    Major: { sum: 0, count: 0 },
    Minor: { sum: 0, count: 0 },
  };

  let totalDays = 0;

  for (const doc of docs) {
    const start = new Date((doc as any).raisedOn ?? (doc as any).createdAt).getTime();
    const end = new Date(doc.closedOn!).getTime();
    const days = Math.max(1, Math.round((end - start) / MS_PER_DAY));
    totalDays += days;

    if (days <= 3) bucketCounts["1-3 days"] += 1;
    else if (days <= 7) bucketCounts["4-7 days"] += 1;
    else if (days <= 14) bucketCounts["8-14 days"] += 1;
    else bucketCounts["15+ days"] += 1;

    sevTotals[doc.severity].sum += days;
    sevTotals[doc.severity].count += 1;
  }

  const resolvedCount = docs.length;

  return {
    resolvedCount,
    avgDays: resolvedCount > 0 ? Math.round(totalDays / resolvedCount) : 0,
    targetDays: TARGET_RESOLUTION_DAYS,
    buckets: (Object.keys(bucketCounts) as Array<keyof typeof bucketCounts>).map((label) => ({
      label,
      count: bucketCounts[label],
      percentage: calcPct(bucketCounts[label], resolvedCount),
    })),
    bySeverity: SEVERITIES.map((severity) => ({
      severity,
      count: sevTotals[severity].count,
      avgDays:
        sevTotals[severity].count > 0
          ? Math.round(sevTotals[severity].sum / sevTotals[severity].count)
          : 0,
    })),
  };
};

// ============================================================================
// 9. Photo Evidence Compliance
// ============================================================================

export interface IPhotoComplianceResult {
  totalDefects: number;
  compliantCount: number;
  compliancePercentage: number;
  metrics: {
    beforeUploaded: { count: number; total: number; percentage: number };
    afterOnClosed: { count: number; total: number; percentage: number };
    govtCodeTagged: { count: number; total: number; percentage: number };
    multiPhoto: { count: number; total: number; percentage: number };
  };
  missingGovtCodeDefectNos: string[];
}

export const getPhotoCompliance = async (
  organizationId: string,
  projectId?: string,
  stage?: string
): Promise<IPhotoComplianceResult> => {
  const matchFilter = buildBaseMatchFilter(organizationId, projectId, stage);

  const docs = await DefectModel.find(matchFilter)
    .select("defectNo status govtCode media")
    .lean();

  const totalDefects = docs.length;
  let compliantCount = 0;
  let beforeUploadedCount = 0;
  let closedCount = 0;
  let afterOnClosedCount = 0;
  let govtCodeTaggedCount = 0;
  let multiPhotoCount = 0;
  const missingGovtCodeDefectNos: string[] = [];

  for (const d of docs) {
    const beforeLen = d.media?.before?.length ?? 0;
    const afterLen = d.media?.after?.length ?? 0;

    if (beforeLen > 0) beforeUploadedCount += 1;
    if (beforeLen + afterLen >= 2) multiPhotoCount += 1;

    if (d.status === "closed") {
      closedCount += 1;
      if (afterLen > 0) afterOnClosedCount += 1;
    }

    const isCompliant = d.status === "closed" ? beforeLen > 0 && afterLen > 0 : beforeLen > 0;
    if (isCompliant) compliantCount += 1;

    if (d.govtCode && d.govtCode.trim()) {
      govtCodeTaggedCount += 1;
    } else if (d.defectNo) {
      missingGovtCodeDefectNos.push(d.defectNo);
    }
  }

  return {
    totalDefects,
    compliantCount,
    compliancePercentage: calcPct(compliantCount, totalDefects),
    metrics: {
      beforeUploaded: {
        count: beforeUploadedCount,
        total: totalDefects,
        percentage: calcPct(beforeUploadedCount, totalDefects),
      },
      afterOnClosed: {
        count: afterOnClosedCount,
        total: closedCount,
        percentage: calcPct(afterOnClosedCount, closedCount),
      },
      govtCodeTagged: {
        count: govtCodeTaggedCount,
        total: totalDefects,
        percentage: calcPct(govtCodeTaggedCount, totalDefects),
      },
      multiPhoto: {
        count: multiPhotoCount,
        total: totalDefects,
        percentage: calcPct(multiPhotoCount, totalDefects),
      },
    },
    missingGovtCodeDefectNos,
  };
};

// ============================================================================
// 10. Overdue Risk Register
// ============================================================================

export interface IRiskRegisterItem {
  _id: string;
  defectNo: string;
  description: string | null;
  severity: DefectSeverity;
  status: DefectStatus;
  assignedToName: string | null;
  dueDate: Date;
  daysOverdue: number;
}

export interface IOverdueRiskResult {
  overdueCount: number;
  dueSoonCount: number;
  overdue: IRiskRegisterItem[];
  dueSoon: IRiskRegisterItem[];
  underControl: IRiskRegisterItem[];
}

export const getOverdueRiskRegister = async (
  organizationId: string,
  projectId?: string,
  stage?: string
): Promise<IOverdueRiskResult> => {
  const matchFilter = buildBaseMatchFilter(organizationId, projectId, stage);
  const now = new Date();
  const threeDaysLater = new Date(now.getTime() + 3 * MS_PER_DAY);

  const openDocs = await DefectModel.find({
    ...matchFilter,
    status: { $ne: "closed" },
  })
    .select("defectNo description severity status assignedTo dueDate")
    .sort({ dueDate: 1 })
    .lean();

  const overdue: IRiskRegisterItem[] = [];
  const dueSoon: IRiskRegisterItem[] = [];
  const underControl: IRiskRegisterItem[] = [];

  for (const d of openDocs) {
    const due = new Date(d.dueDate);
    const diffDays = Math.ceil((now.getTime() - due.getTime()) / MS_PER_DAY);
    const item: IRiskRegisterItem = {
      _id: d._id.toString(),
      defectNo: d.defectNo,
      description: d.description ?? null,
      severity: d.severity,
      status: d.status,
      assignedToName: d.assignedTo?.name ?? null,
      dueDate: due,
      daysOverdue: Math.max(0, diffDays),
    };

    if (due < now) {
      overdue.push(item);
    } else if (due <= threeDaysLater) {
      dueSoon.push(item);
    } else {
      underControl.push(item);
    }
  }

  return {
    overdueCount: overdue.length,
    dueSoonCount: dueSoon.length,
    overdue,
    dueSoon,
    underControl,
  };
};

// ============================================================================
// 11. Project Health Summary
// ============================================================================

export interface IDefectHealthSummaryResult {
  grade: "A" | "B" | "C" | "D+" | "F";
  closeRate: number;
  targetCloseRate: number;
  criticalOpenCount: number;
  overdueCount: number;
  photoCompliancePercentage: number;
}

export const getDefectHealthSummary = async (
  organizationId: string,
  projectId?: string,
  stage?: string
): Promise<IDefectHealthSummaryResult> => {
  const [kpi, severity] = await Promise.all([
    getDefectKpiSummary(organizationId, projectId, stage),
    getDefectSeverityBreakdown(organizationId, projectId, stage),
  ]);

  const closeRate = calcPct(kpi.closed, kpi.totalDefects);
  const criticalClosed =
    severity.criticalByStatus.find((s) => s.status === "closed")?.count ?? 0;
  const criticalOpenCount = Math.max(0, severity.criticalTotal - criticalClosed);

  let grade: IDefectHealthSummaryResult["grade"] = "B";
  if (kpi.totalDefects === 0 || (closeRate >= 85 && kpi.overdue === 0 && criticalOpenCount === 0)) {
    grade = "A";
  } else if (closeRate >= 70 && kpi.overdue <= 1 && criticalOpenCount === 0) {
    grade = "B";
  } else if (closeRate >= 45 && kpi.overdue <= 2) {
    grade = "C";
  } else if (closeRate >= 20 || kpi.overdue <= 4) {
    grade = "D+";
  } else {
    grade = "F";
  }

  return {
    grade,
    closeRate,
    targetCloseRate: 70,
    criticalOpenCount,
    overdueCount: kpi.overdue,
    photoCompliancePercentage: kpi.photoCompliance.percentage,
  };
};
