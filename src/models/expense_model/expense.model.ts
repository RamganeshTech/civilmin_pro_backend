import { Schema, model, Types } from "mongoose";
import mongoose from "mongoose";

export type ExpenseStatus = "paid" | "pending" | "committed";
export type ExpenseMode = "cash" | "bank_transfer" | "cheque" | "upi";


// Your existing reusable upload shape
export interface IUpload {
    type: "image" | "pdf" | "video" | "other";
    key?: string;
    url?: string;
    originalName?: string;
    uploadedAt: Date;
}



const uploadSchema = new Schema<IUpload>({
    type: { type: String, enum: ["image", "pdf", "video", "other"] },
    key: { type: String, },
    url: { type: String, },
    originalName: String,
    uploadedAt: { type: Date, default: new Date() }
}, { _id: true });

export interface IExpense {
    organizationId: Types.ObjectId;
    projectId: Types.ObjectId;

    expenseNo: string;        // auto-generated, e.g. EXP-001

    category: string;
    description: string;
    amount: number;
    date: Date;

    proofs: IUpload[]

    vendor: string | null;
    invoice: string | null;

    status: ExpenseStatus;
    mode: ExpenseMode;
    notes: string | null;

    createdBy: Types.ObjectId;
    isActive: boolean;
}

const expenseSchema = new Schema<IExpense>(
    {
        organizationId: { type: Schema.Types.ObjectId, ref: "OrganizationModel", required: true },
        projectId: { type: Schema.Types.ObjectId, ref: "ProjectModel", required: true },

        expenseNo: { type: String, required: true, trim: true },
        proofs: { type: [uploadSchema], default: null },


        category: { type: String, required: true, trim: true },
        description: { type: String, required: true, trim: true },
        amount: { type: Number, required: true },
        date: { type: Date, required: true },

        vendor: { type: String, default: null },
        invoice: { type: String, default: null },

        status: { type: String, enum: ["paid", "pending", "committed"], default: "paid" },
        mode: { type: String, enum: ["cash", "bank_transfer", "cheque", "upi"], default: "cash" },
        notes: { type: String, default: null },

        createdBy: { type: Schema.Types.ObjectId, ref: "UserModel", required: true },
        isActive: { type: Boolean, default: true },
    },
    { timestamps: true }
);

expenseSchema.pre("validate", async function (this: IExpense & mongoose.Document) {
    if (!this.isNew) {
        return;
    }

    const prefix = "EXP-";

    const ExpenseModelRef = this.constructor as mongoose.Model<IExpense>;

    const lastExpense = await ExpenseModelRef.findOne({
        organizationId: this.organizationId,
        expenseNo: { $regex: `^${prefix}` },
    })
        .sort({ createdAt: -1 })
        .select("expenseNo")
        .lean();

    let nextNumber = 1;

    if (lastExpense?.expenseNo) {
        const lastNumberStr = lastExpense.expenseNo.split("-").pop();
        const lastNumber = parseInt(lastNumberStr || "0", 10);
        nextNumber = lastNumber + 1;
    }

    const paddedNumber = String(nextNumber).padStart(3, "0");
    this.expenseNo = `${prefix}${paddedNumber}`;
});

expenseSchema.index({ organizationId: 1 });
expenseSchema.index({ projectId: 1 });

export const ExpenseModel = model<IExpense>("ExpenseModel", expenseSchema);