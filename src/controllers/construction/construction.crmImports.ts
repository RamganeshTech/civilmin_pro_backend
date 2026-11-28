/**
 * The only file in the backend construction module that imports from the rest of the CRM.
 * TODO (check imports only): point these paths at the real files in your backend.
 */

export  { multiAuthRole } from '../../middleware/auth.middleware.js';
export type {RoleBasedRequest} from './../../utils/utils.js';

// export type { RoleBasedRequest } from "../../types/roleBasedRequest.js";
// export { multiRoleAuthMiddleware } from "../../middlewares/multiRoleAuthMiddleware.js";
