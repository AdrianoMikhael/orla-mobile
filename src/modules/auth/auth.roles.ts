import { UserRole } from "@prisma/client";
import { env } from "../../config/env.js";

export const storeRoles = [UserRole.STAFF, UserRole.MANAGER, UserRole.ADMIN] as const;

export function canSignIn(role: UserRole) {
  return !env.staffOnly || role !== UserRole.CUSTOMER;
}
