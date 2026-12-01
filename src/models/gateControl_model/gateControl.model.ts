import { Schema, model, Document, Types } from "mongoose";

export type GateControlType = "STOP" | "CHANGE" | "NCR" | "RFI";
export type GateControlSeverity = "Critical" | "Major" | "Minor";
export type GateControlStatus = "OPEN" | "CLOSED";

export interface IControlActor {
  actorId: Types.ObjectId;
  actorName: string;
  actorRole: string;
  actorReg?: string;
}

export interface IGateControl extends Document {
  organizationId: Types.ObjectId;
  projectId: Types.ObjectId;
  controlId: string;              // e.g. "STOP-MX45ZTC6-QY3EK" — human/traceable id
  type: GateControlType;
  gateId: string;                 // gate this was raised from, e.g. "FIR-05"
  affectedFromGateId: string;     // gate from which blocking applies
  scopeId?: Types.ObjectId;       // optional — e.g. an InspectionLot _id
  description: string;
  severity?: GateControlSeverity; // STOP / CHANGE / NCR only
  rfiBlocking?: boolean;          // RFI only
  blocksWork: boolean;            // derived — drives the lock-blocking check
  status: GateControlStatus;
  raisedBy: IControlActor;
  raisedAt: Date;
  evidenceIds: Types.ObjectId[];  // closure evidence, attached while OPEN
  resolution?: string;
  closedBy?: IControlActor;
  closedAt?: Date;
  isActive: boolean;
}

const ActorSchema = new Schema<IControlActor>(
  {
    actorId: { type: Schema.Types.ObjectId, required: true },
    actorName: { type: String, required: true },
    actorRole: { type: String, required: true },
    actorReg: { type: String },
  },
  { _id: false }
);

const GateControlSchema = new Schema<IGateControl>(
  {
    organizationId: { type: Schema.Types.ObjectId, required: true,  },
    projectId: { type: Schema.Types.ObjectId, required: true,  },
    controlId: { type: String, required: true, },
    type: { type: String, enum: ["STOP", "CHANGE", "NCR", "RFI"], required: true },
    gateId: { type: String, required: true,  },
    affectedFromGateId: { type: String, required: true },
    scopeId: { type: Schema.Types.ObjectId },
    description: { type: String, required: true, trim: true },
    severity: { type: String, enum: ["Critical", "Major", "Minor"] },
    rfiBlocking: { type: Boolean },
    blocksWork: { type: Boolean, required: true, default: false },
    status: { type: String, enum: ["OPEN", "CLOSED"], required: true, default: "OPEN",  },
    raisedBy: { type: ActorSchema, required: true },
    raisedAt: { type: Date, required: true, default: Date.now },
    evidenceIds: [{ type: Schema.Types.ObjectId, ref: "Evidence", default: [] }],
    resolution: { type: String, trim: true },
    closedBy: { type: ActorSchema },
    closedAt: { type: Date },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

GateControlSchema.index({ organizationId: 1, projectId: 1, status: 1, blocksWork: 1 });
GateControlSchema.index({ organizationId: 1, projectId: 1, gateId: 1 });

export const GateControlModel = model<IGateControl>("GateControlModel", GateControlSchema);