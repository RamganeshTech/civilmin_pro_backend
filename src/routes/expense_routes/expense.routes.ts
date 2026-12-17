import { Router } from "express";
import * as expenseController from "../../controllers/expense_controllers/expense.controller.js";
import { multiAuthRole } from "../../middleware/auth.middleware.js";
import { upload } from "../../utils/s3Upload.js";


const expenseRoutes = Router();


const readRoles = multiAuthRole("owner", "admin", "cto", "staff");
const writeRoles = multiAuthRole("owner", "admin", "cto", "staff");


expenseRoutes.post("/v1/:organizationId/:projectId", writeRoles, upload.array("files", 20), expenseController.createExpense);
expenseRoutes.get("/v1/:organizationId/:projectId",  readRoles,expenseController.getAllExpensesWithPagination);
expenseRoutes.get("/v1/:organizationId/:projectId/all", readRoles, expenseController.getAllExpensesWithoutPagination);
expenseRoutes.get("/v1/:organizationId/:projectId/:expenseId", readRoles, expenseController.getExpenseById);
expenseRoutes.put("/v1/:organizationId/:projectId/:expenseId", writeRoles, expenseController.updateExpense);
expenseRoutes.put("/v1/:organizationId/:projectId/:expenseId/proofs", writeRoles, upload.array("files", 20), expenseController.updateExpenseProofs);
expenseRoutes.delete("/v1/:organizationId/:projectId/:expenseId/proofs/:proofId", writeRoles, expenseController.deleteExpenseProof);
expenseRoutes.patch("/v1/:organizationId/:projectId/:expenseId/deactivate", writeRoles, expenseController.softDeleteExpense);
expenseRoutes.delete("/v1/:organizationId/:projectId/:expenseId", writeRoles, expenseController.hardDeleteExpense);

export default expenseRoutes;