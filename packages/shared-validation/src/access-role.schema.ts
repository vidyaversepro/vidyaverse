import { z } from 'zod';

/** F3: custom staff roles. Permission keys are checked against the server's catalogue. */
const permissionKey = z.string().regex(/^[a-z_]+\.[a-z_]+$/, 'Use module.action, e.g. fees.view');

export const accessRoleBaseRoleSchema = z.enum(['school_admin', 'teacher']);

export const accessRoleCreateSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(500).optional(),
  /** Template key it starts from; its permissions are used when `permissions` is left out. */
  template: z.string().max(60).optional(),
  baseRole: accessRoleBaseRoleSchema.optional(),
  permissions: z.array(permissionKey).max(200).optional(),
});

export const accessRoleUpdateSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  baseRole: accessRoleBaseRoleSchema.optional(),
  permissions: z.array(permissionKey).max(200).optional(),
});

export const accessRoleMemberRolesSchema = z.object({
  /** Replaces the member's custom roles. Empty = back to a plain teacher. */
  roleIds: z.array(z.string().min(1).max(36)).max(10),
});

export type AccessRoleCreate = z.infer<typeof accessRoleCreateSchema>;
export type AccessRoleUpdate = z.infer<typeof accessRoleUpdateSchema>;
export type AccessRoleMemberRoles = z.infer<typeof accessRoleMemberRolesSchema>;
