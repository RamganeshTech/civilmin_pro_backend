import { Types } from "mongoose";
import { ExpenseModel, type ExpenseMode, type ExpenseStatus, type IExpense, type IUpload } from "../../models/expense_model/expense.model.js";
import { assertProjectBelongsToOrg } from "../lifeCycle_controllers/lifeCycle.service.js";
import { ApiError } from "../../utils/apiError.js";
import { processFiles, uploadFileToS3 } from "../../utils/s3Upload.js";

interface CreateExpenseInput {
    category: string;
    description: string;
    amount: number;
    date: Date;
    vendor?: string | null;
    invoice?: string | null;
    status?: ExpenseStatus;
    mode?: ExpenseMode;
    notes?: string | null;
}

interface UpdateExpenseInput {
    category?: string;
    description?: string;
    amount?: number;
    date?: Date;
    vendor?: string | null;
    invoice?: string | null;
    status?: ExpenseStatus;
    mode?: ExpenseMode;
    notes?: string | null;
}

interface PaginationQuery {
    page?: number;
    limit?: number;
    projectId?: string;
    category?: string;
    status?: ExpenseStatus;
    search?: string;
}

export const createExpense = async (
    organizationId: string,
    projectId: string,
    userId: string,
    data: CreateExpenseInput,
    files: Express.Multer.File[] | undefined
): Promise<IExpense> => {
    await assertProjectBelongsToOrg(organizationId, projectId);

    if (files && files.length > 20) {
        throw new ApiError(400, "maximum 20 proofs allowed per upload");
    }

    let proofs: IUpload[] = [];
    if (files && files.length > 0) {
        const uploaded = await processFiles(files);
        proofs = uploaded.map((u) => ({
            type: u.type,
            key: u.key,
            url: u.url,
            originalName: u.originalName,
            uploadedAt: u.uploadedAt,
        })) as IUpload[];
    }

    const expense = await ExpenseModel.create({
        organizationId,
        projectId,
        category: data.category,
        description: data.description,
        amount: data.amount,
        date: data.date,
        vendor: data.vendor ?? null,
        invoice: data.invoice ?? null,
        status: data.status ?? "paid",
        mode: data.mode ?? "cash",
        notes: data.notes ?? null,
        proofs,
        createdBy: userId,
    });

    return expense;
};

export const getAllExpensesWithPagination = async (
    organizationId: string,
    query: PaginationQuery
): Promise<{ data: IExpense[]; total: number; page: number; limit: number }> => {
    const page = Math.max(Number(query.page) || 1, 1);
    const limit = Math.max(Number(query.limit) || 20, 1);
    const skip = (page - 1) * limit;

    const filter: Record<string, unknown> = { organizationId, isActive: true };
    if (query.projectId) filter.projectId = query.projectId;
    if (query.category) filter.category = query.category;
    if (query.status) filter.status = query.status;
    if (query.search) {
        const regex = new RegExp(query.search, "i");
        filter.$or = [{ description: regex }, { vendor: regex }, { invoice: regex }];
    }

    const [data, total] = await Promise.all([
        ExpenseModel.find(filter).sort({ date: -1 }).skip(skip).limit(limit).lean(),
        ExpenseModel.countDocuments(filter),
    ]);

    return { data: data as unknown as IExpense[], total, page, limit };
};

export const getAllExpensesWithoutPagination = async (
    organizationId: string,
    query: Pick<PaginationQuery, "category" | "status" | "projectId">
): Promise<IExpense[]> => {
    const filter: Record<string, unknown> = { organizationId, isActive: true };
    if (query.projectId) filter.projectId = query.projectId;
    if (query.category) filter.category = query.category;
    if (query.status) filter.status = query.status;

    return ExpenseModel.find(filter).sort({ date: -1 }).lean() as unknown as IExpense[];
};

export const getExpenseById = async (
    organizationId: string,
    projectId: string,
    expenseId: string
): Promise<IExpense> => {
    const expense = await ExpenseModel.findOne({
        _id: expenseId,
        organizationId,
        projectId,
        isActive: true,
    });
    if (!expense) throw new ApiError(404, "Expense not found");
    return expense;
};

export const updateExpense = async (
    organizationId: string,
    projectId: string,
    expenseId: string,
    data: UpdateExpenseInput
): Promise<IExpense> => {
    const expense = await ExpenseModel.findOne({
        _id: expenseId,
        organizationId,
        projectId,
        isActive: true,
    });
    if (!expense) throw new ApiError(404, "Expense not found");

    if (data.category !== undefined) expense.category = data.category;
    if (data.description !== undefined) expense.description = data.description;
    if (data.amount !== undefined) expense.amount = data.amount;
    if (data.date !== undefined) expense.date = data.date;
    if (data.vendor !== undefined) expense.vendor = data.vendor;
    if (data.invoice !== undefined) expense.invoice = data.invoice;
    if (data.status !== undefined) expense.status = data.status;
    if (data.mode !== undefined) expense.mode = data.mode;
    if (data.notes !== undefined) expense.notes = data.notes;

    await expense.save();
    return expense;
};

export const updateExpenseProofs = async (
    organizationId: string,
    projectId: string,
    expenseId: string,
    files: Express.Multer.File[]
): Promise<IExpense> => {
    if (!files || files.length === 0) throw new ApiError(400, "at least one file is required");
    if (files.length > 20) throw new ApiError(400, "maximum 20 files allowed per upload");

    const expense = await ExpenseModel.findOne({
        _id: expenseId,
        organizationId,
        projectId,
        isActive: true,
    });
    if (!expense) throw new ApiError(404, "Expense not found");

    const uploaded = await processFiles(files);
    uploaded.forEach((u) => {
        expense.proofs.push({
            type: u.type,
            key: u.key,
            url: u.url,
            originalName: u.originalName,
            uploadedAt: u.uploadedAt,
        } as IUpload);
    });

    await expense.save();
    return expense;
};

export const deleteExpenseProof = async (
    organizationId: string,
    projectId: string,
    expenseId: string,
    proofId: string
): Promise<IExpense> => {
    const expense = await ExpenseModel.findOne({
        _id: expenseId,
        organizationId,
        projectId,
        isActive: true,
    });
    if (!expense) throw new ApiError(404, "Expense not found");

    const exists = expense.proofs.some((p: any) => p._id.toString() === proofId);
    if (!exists) throw new ApiError(404, "Proof not found");

    expense.proofs = expense.proofs.filter((p: any) => p._id.toString() !== proofId) as any;
    await expense.save();
    return expense;
};

export const softDeleteExpense = async (
    organizationId: string,
    projectId: string,
    expenseId: string
): Promise<IExpense> => {
    const expense = await ExpenseModel.findOne({ _id: expenseId, organizationId, projectId });
    if (!expense) throw new ApiError(404, "Expense not found");

    expense.isActive = false;
    await expense.save();
    return expense;
};

export const hardDeleteExpense = async (
    organizationId: string,
    projectId: string,
    expenseId: string
): Promise<void> => {
    const result = await ExpenseModel.deleteOne({ _id: expenseId, organizationId, projectId });
    if (result.deletedCount === 0) throw new ApiError(404, "Expense not found");
};