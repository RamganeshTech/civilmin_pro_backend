import { type Response, type NextFunction } from "express";
import * as expenseService from "./expense.service.js";
import type { RoleBasedRequest } from "../construction/construction.crmImports.js";

export const createExpense = async (
    req: RoleBasedRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const { userId, role, userName } = req.user!;
        const { organizationId, projectId } = req.params;
        const files = req.files as Express.Multer.File[];

        if (!organizationId) { res.status(400).json({ ok: false, message: "organizationId is required" }); return; }
        if (!projectId) { res.status(400).json({ ok: false, message: "projectId is required" }); return; }

        const expense = await expenseService.createExpense(organizationId, projectId, userId, req.body, files);

        // await recordProjectAudit(
        //   organizationId,
        //   projectId,
        //   { actorId: userId, actorName: userName, actorRole: role },
        //   "EXPENSE_CREATED",
        //   `Expense ${expense.expenseNo} logged by ${userName}`,
        //   { expenseId: expense._id }
        // );

        res.status(201).json({ ok: true, data: expense, message: "Expense created successfully" });
    } catch (error) {
        next(error);
    }
};

export const getAllExpensesWithPagination = async (
    req: RoleBasedRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const { organizationId } = req.params;

        if (!organizationId) {
            res.status(400).json({ ok: false, message: "organizationId is required" });
            return;
        }

        const result = await expenseService.getAllExpensesWithPagination(organizationId, req.query);
        res.status(200).json({ ok: true, ...result, message: "Expenses fetched successfully" });
    } catch (error) {
        next(error);
    }
};

export const getAllExpensesWithoutPagination = async (
    req: RoleBasedRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const { organizationId } = req.params;

        if (!organizationId) {
            res.status(400).json({ ok: false, message: "organizationId is required" });
            return;
        }

        const data = await expenseService.getAllExpensesWithoutPagination(organizationId, req.query);
        res.status(200).json({ ok: true, data, message: "Expenses fetched successfully" });
    } catch (error) {
        next(error);
    }
};

export const getExpenseById = async (
    req: RoleBasedRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const { organizationId, projectId, expenseId } = req.params;

        if (!organizationId) {
            res.status(400).json({ ok: false, message: "organizationId is required" });
            return;
        }

        if (!projectId) {
            res.status(400).json({ ok: false, message: "projectId is required" });
            return;
        }

        if (!expenseId) {
            res.status(400).json({ ok: false, message: "expenseId is required" });
            return;
        }


        const expense = await expenseService.getExpenseById(organizationId, projectId, expenseId);
        res.status(200).json({ ok: true, data: expense, message: "Expense fetched successfully" });
    } catch (error) {
        next(error);
    }
};

export const updateExpense = async (
    req: RoleBasedRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const { organizationId, projectId, expenseId } = req.params;

        if (!organizationId) {
            res.status(400).json({ ok: false, message: "organizationId is required" });
            return;
        }

        if (!projectId) {
            res.status(400).json({ ok: false, message: "projectId is required" });
            return;
        }

        if (!expenseId) {
            res.status(400).json({ ok: false, message: "expenseId is required" });
            return;
        }

        const expense = await expenseService.updateExpense(organizationId, projectId, expenseId, req.body);
        res.status(200).json({ ok: true, data: expense, message: "Expense updated successfully" });
    } catch (error) {
        next(error);
    }
};

export const updateExpenseProofs = async (
    req: RoleBasedRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const { userId, role, userName } = req.user!;
        const { organizationId, projectId, expenseId } = req.params;

        if (!organizationId) {
            res.status(400).json({ ok: false, message: "organizationId is required" });
            return;
        }

        if (!projectId) {
            res.status(400).json({ ok: false, message: "projectId is required" });
            return;
        }

        if (!expenseId) {
            res.status(400).json({ ok: false, message: "expenseId is required" });
            return;
        }

        const files = req.files as Express.Multer.File[];

        if (!files || files.length === 0) { res.status(400).json({ ok: false, message: "at least one file is required" }); return; }
        if (files.length > 20) { res.status(400).json({ ok: false, message: "maximum 20 files allowed per upload" }); return; }

        const expense = await expenseService.updateExpenseProofs(organizationId, projectId, expenseId, files);

        // await recordProjectAudit(
        //     organizationId,
        //     projectId,
        //     { actorId: userId, actorName: userName, actorRole: role },
        //     "EXPENSE_PROOF_ADDED",
        //     `${files.length} proof(s) added by ${userName} to expense ${expense.expenseNo}`,
        //     { expenseId, count: files.length }
        // );

        res.status(200).json({ ok: true, data: expense, message: "Proofs uploaded successfully" });
    } catch (error) {
        next(error);
    }
};

export const deleteExpenseProof = async (
    req: RoleBasedRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const { userId, role, userName } = req.user!;
        const { organizationId, projectId, expenseId, proofId } = req.params;

        if (!organizationId) {
            res.status(400).json({ ok: false, message: "organizationId is required" });
            return;
        }

        if (!projectId) {
            res.status(400).json({ ok: false, message: "projectId is required" });
            return;
        }

        if (!expenseId) {
            res.status(400).json({ ok: false, message: "expenseId is required" });
            return;
        }

        if (!proofId) {
            res.status(400).json({ ok: false, message: "proofId is required" });
            return;
        }

        const expense = await expenseService.deleteExpenseProof(organizationId, projectId, expenseId, proofId);

        // await recordProjectAudit(
        //     organizationId,
        //     projectId,
        //     { actorId: userId, actorName: userName, actorRole: role },
        //     "EXPENSE_PROOF_REMOVED",
        //     `Proof removed by ${userName} from expense ${expense.expenseNo}`,
        //     { expenseId, proofId }
        // );

        res.status(200).json({ ok: true, data: expense, message: "Proof deleted successfully" });
    } catch (error) {
        next(error);
    }
};

export const softDeleteExpense = async (
    req: RoleBasedRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const { organizationId, projectId, expenseId } = req.params;

        if (!organizationId) {
            res.status(400).json({ ok: false, message: "organizationId is required" });
            return;
        }

        if (!projectId) {
            res.status(400).json({ ok: false, message: "projectId is required" });
            return;
        }

        if (!expenseId) {
            res.status(400).json({ ok: false, message: "expenseId is required" });
            return;
        }

        const expense = await expenseService.softDeleteExpense(organizationId, projectId, expenseId);
        res.status(200).json({ ok: true, data: expense, message: "Expense deactivated successfully" });
    } catch (error) {
        next(error);
    }
};

export const hardDeleteExpense = async (
    req: RoleBasedRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const { organizationId, projectId, expenseId } = req.params;

        if (!organizationId) {
            res.status(400).json({ ok: false, message: "organizationId is required" });
            return;
        }

        if (!projectId) {
            res.status(400).json({ ok: false, message: "projectId is required" });
            return;
        }

        if (!expenseId) {
            res.status(400).json({ ok: false, message: "expenseId is required" });
            return;
        }

        await expenseService.hardDeleteExpense(organizationId, projectId, expenseId);
        res.status(200).json({ ok: true, message: "Expense deleted permanently" });
    } catch (error) {
        next(error);
    }
};