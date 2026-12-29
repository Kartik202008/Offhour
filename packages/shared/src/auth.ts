import { z } from 'zod';

export const RoleSchema = z.enum(['CUSTOMER', 'ADMIN']);

export type UserRole = z.infer<typeof RoleSchema>;

export const AuthUserSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  name: z.string().nullable(),
  role: RoleSchema,
  emailVerified: z.boolean(),
  isAdminAuthorized: z.boolean().optional(),
  image: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type AuthUser = z.infer<typeof AuthUserSchema>;

export const SessionInfoSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  expiresAt: z.string().datetime(),
});

export type SessionInfo = z.infer<typeof SessionInfoSchema>;

export const MeResponseSchema = z.object({
  user: AuthUserSchema,
  session: SessionInfoSchema,
});

export type MeResponse = z.infer<typeof MeResponseSchema>;
