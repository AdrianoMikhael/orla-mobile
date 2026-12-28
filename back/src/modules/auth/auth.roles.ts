import { UserRole } from "@prisma/client";
import { env } from "../../config/env.js";

export const storeRoles = [UserRole.STAFF, UserRole.MANAGER, UserRole.ADMIN] as const;

/** So o proprietario entra. Vendedor e gerente dependem de STAFF_ACCESS_ENABLED, que nasce desligada. */
export function canSignIn(role: UserRole) {
  if (role === UserRole.ADMIN) return true;
  return role === UserRole.CUSTOMER ? !env.staffOnly : env.STAFF_ACCESS_ENABLED;
}
