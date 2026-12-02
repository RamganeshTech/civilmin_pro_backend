import { Schema, model, Types } from "mongoose";

export type ControlType = "STOP" | "NCR" | "RFI" | "CHANGE";
export type ControlStatus = "OPEN" | "CLOSED";

export interface IControlClosure {
  actorId: Types.ObjectId;
  actorName: string;
  actorRole: string;
  actorReg: string;
  closedAt: Date;
}

export interface IControl {
  organizationId: Types.ObjectId;
  projectId: Types.ObjectId;
    controlNo: string;                       // CON-001, CON-002, ... CON-1000, ... — org-wise sequence, set once at creation
  type: ControlType;
  description: string;
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  blocksWork: boolean;
  affectedFromGateId: string;              // gate index/id this control affects onward
  scopeId: Types.ObjectId | null;          // optional — ref InspectionLotModel if scoped to one lot
  status: ControlStatus;
  resolution: string | null;
  evidenceIds: Types.ObjectId[];
  closure: IControlClosure | null;
  createdBy: Types.ObjectId;
  isActive: boolean;
}

const closureSchema = new Schema<IControlClosure>(
  {
    actorId: { type: Schema.Types.ObjectId, ref: "UserModel", required: true },
    actorName: { type: String, required: true },
    actorRole: { type: String, required: true },
    actorReg: { type: String, required: true },
    closedAt: { type: Date, required: true },
  },
  { _id: false }
);

const controlSchema = new Schema<IControl>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: "OrganizationModel", required: true },
    projectId: { type: Schema.Types.ObjectId, ref: "ProjectModel", required: true },
    type: { type: String, enum: ["STOP", "NCR", "RFI", "CHANGE"], required: true },
        controlNo: { type: String , default: null},
    description: { type: String, required: true },
    severity: { type: String, enum: ["LOW", "MEDIUM", "HIGH", "CRITICAL"], default: "MEDIUM" },
    blocksWork: { type: Boolean, default: false },
    affectedFromGateId: { type: String, required: true },
    scopeId: { type: Schema.Types.ObjectId, ref: "InspectionLotModel", default: null },
    status: { type: String, enum: ["OPEN", "CLOSED"], default: "OPEN" },
    resolution: { type: String, default: null },
    evidenceIds: [{ type: Schema.Types.ObjectId, ref: "EvidenceModel" }],
    closure: { type: closureSchema, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: "UserModel", required: true },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);


controlSchema.pre("save", async function (this: IControl & { isNew: boolean }) {
  // Only generate once, on creation — never touch it again on updates/closures
  if (!this.isNew) {
    return;
  }

  const prefix = "CON-";

  // Scoped per organization only, same as MaterialCategory's refNo
  const lastControl = await ControlModel.findOne({
    organizationId: this.organizationId,
    controlNo: { $regex: `^${prefix}` },
  })
    .sort({ createdAt: -1 })
    .select("controlNo")
    .lean();

  let nextNumber = 1;

  if (lastControl?.controlNo) {
    const lastNumberStr = lastControl.controlNo.split("-").pop();
    const lastNumber = parseInt(lastNumberStr || "0", 10);
    nextNumber = lastNumber + 1;
  }

  const paddedNumber = String(nextNumber).padStart(3, "0");
  this.controlNo = `${prefix}${paddedNumber}`;
});

controlSchema.index({ organizationId: 1 });
controlSchema.index({ projectId: 1, status: 1 });

export const ControlModel = model<IControl>("ControlModel", controlSchema);