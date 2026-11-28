// export interface IStatutoryFormConfig {
//   formId: string;
//   gateId: string;
//   title: string;
// }

// export const STATUTORY_FORMS_CONFIG: IStatutoryFormConfig[] = [
//   { formId: "FORM-01", gateId: "STR-04", title: "Structural Design Basis Report" },
//   { formId: "FORM-02", gateId: "COM-07", title: "Commencement Notice" },
//   { formId: "FORM-03", gateId: "PLT-10", title: "Progress Certificate — Plinth" },
//   { formId: "FORM-04", gateId: "LST-12", title: "Progress Certificate — Last Storey" },
//   { formId: "FORM-05", gateId: "ASB-15", title: "Completion Report" },
//   { formId: "FORM-06", gateId: "ASB-15", title: "Supervision Certificate" },
//   { formId: "FORM-07", gateId: "ASB-15", title: "Structural Stability Certificate" },
//   { formId: "FORM-08", gateId: "ASB-15", title: "Site Supervision Report" },
//   { formId: "FORM-09-PLINTH", gateId: "PLT-10", title: "Structural Inspection Report — Plinth" },
//   { formId: "FORM-09-LASTSTOREY", gateId: "LST-12", title: "Structural Inspection Report — Last Storey" },
//   { formId: "FORM-10", gateId: "ASB-15", title: "Technical Audit Report" },
//   { formId: "AUTH-COMP-OCC", gateId: "OCC-16", title: "Completion / Occupancy Approval" },
// ];



export interface IStatutoryFormConfig {
  formId: string;
  gateId: string;
  title: string;
  role: string;        // responsible role, e.g. "Registered Structural Engineer"
  defaultNote: string; // default applicability note shown to user
  source: string;       // static legal citation label
}

export const STATUTORY_FORMS_CONFIG: IStatutoryFormConfig[] = [
  { formId: "FORM-01", gateId: "STR-04", title: "Structural Design Basis Report", role: "Registered Structural Engineer", defaultNote: "Required", source: "TNCDBR Rule 51(3) / Annexure XIV" },
  { formId: "FORM-02", gateId: "COM-07", title: "Commencement Notice", role: "Registered Architect / Engineer / applicable professional", defaultNote: "Required", source: "Annexure XIV" },
  { formId: "FORM-03", gateId: "PLT-10", title: "Progress Certificate — Plinth", role: "Applicable registered professionals", defaultNote: "Required when Rule 20 route applies", source: "TNCDBR Rule 20 / Annexure XIV" },
  { formId: "FORM-04", gateId: "LST-12", title: "Progress Certificate — Last Storey", role: "Applicable registered professionals", defaultNote: "Required when Rule 20 route applies", source: "TNCDBR Rule 20 / Annexure XIV" },
  { formId: "FORM-05", gateId: "ASB-15", title: "Completion Report", role: "Applicant / registered professionals as prescribed", defaultNote: "Determine from project completion route", source: "TNCDBR Rule 20 / Annexure XIV" },
  { formId: "FORM-06", gateId: "ASB-15", title: "Building Completion Certificate by RA/RE", role: "Registered Architect / Engineer", defaultNote: "Determine from project completion route", source: "Annexure XIV" },
  { formId: "FORM-07", gateId: "ASB-15", title: "Building Completion Certificate by Construction Engineer", role: "Registered Construction Engineer", defaultNote: "Determine applicability", source: "Annexure XIV" },
  { formId: "FORM-08", gateId: "ASB-15", title: "Building Completion Certificate by Structural Engineer", role: "Registered Structural Engineer", defaultNote: "Determine applicability", source: "Annexure XIV" },
  { formId: "FORM-09-PLINTH", gateId: "PLT-10", title: "Structural Inspection Report — Plinth", role: "Registered Structural Engineer", defaultNote: "Required when applicable", source: "TNCDBR Rule 9(2)(b) / Rule 51(5) / Annexure XIV" },
  { formId: "FORM-09-LASTSTOREY", gateId: "LST-12", title: "Structural Inspection Report — Last Storey", role: "Registered Structural Engineer", defaultNote: "Required when applicable", source: "TNCDBR Rule 9(2)(b) / Rule 51(5) / Annexure XIV" },
  { formId: "FORM-10", gateId: "ASB-15", title: "Technical Audit Report", role: "Quality Auditor / applicable professional", defaultNote: "Determine applicability", source: "TNCDBR Rule 51(9) / Annexure XIV" },
  { formId: "AUTH-COMP-OCC", gateId: "OCC-16", title: "Completion / Occupancy Approval", role: "Competent authority / project professionals", defaultNote: "Determine from project classification", source: "TNCDBR completion / occupancy provisions" },
];