export interface IRaiseControlInput {
  type: "STOP" | "CHANGE" | "NCR" | "RFI";
  description: string;
  severity?: "Critical" | "Major" | "Minor";   // required for STOP / CHANGE / NCR
  rfiBlocking?: boolean;                        // required for RFI
  affectedFromGateId?: string;                  // CHANGE only — "earliest affected gate"
  scopeId?: string;                             // optional, e.g. an InspectionLot _id
  role: string;
  registrationNumber: string;
}

export interface ICloseControlInput {
  resolution: string;
  role: string;
  registrationNumber: string;
}

export interface IGateControlQuery {
  page?: number;
  limit?: number;
  status?: "OPEN" | "CLOSED";
  type?: "STOP" | "CHANGE" | "NCR" | "RFI";
  gateId?: string;
  search?: string;
}