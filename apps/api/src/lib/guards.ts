import { FastifyReply, FastifyRequest } from 'fastify';
import { fromNodeHeaders } from 'better-auth/node';
import { AuthUser, ErrorCode, SessionInfo, UserRole } from '@offhour/shared';
import { getAuth } from './auth.js';
import { db } from './db.js';
import { getEnv } from './env.js';

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthUser;
    authSession?: SessionInfo;
  }
}

/**
 * Authoritative owner-only admin gate. Fails closed in every environment.
 * Requires ALL three conditions:
 *  1. Server-only ADMIN_OWNER_EMAIL is configured.
 *  2. Authenticated user has ADMIN role in DB AND emailVerified === true.
 *  3. Exact case-insensitive email match with ADMIN_OWNER_EMAIL.
 * Never logs owner or user email addresses.
 */
export function isOwnerAdminAuthorized(user: {
  email: string;
  role: UserRole;
  emailVerified: boolean;
}): boolean {
  const configuredOwner = getEnv().ADMIN_OWNER_EMAIL?.trim().toLowerCase();
  if (!configuredOwner) return false;
  if (user.role !== 'ADMIN') return false;
  if (!user.emailVerified) return false;
  return user.email.trim().toLowerCase() === configuredOwner;
}

/**
 * Verifies the Better Auth session cookie and loads the authoritative user record
 * (including live DB role and owner-only admin authorization) without ever exposing
 * passwordHash, tokens, or ADMIN_OWNER_EMAIL.
 */
export async function requireAuth(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const result = await getAuth().api.getSession({
    headers: fromNodeHeaders(request.headers),
  });

  if (!result?.session || !result?.user) {
    return reply.status(401).send({
      error: {
        code: ErrorCode.UNAUTHORIZED,
        message: 'Authentication required',
      },
      requestId: request.id,
    });
  }

  // Always read role from authoritative DB record — never trust client input or stale claims
  const dbUser = await db.user.findUnique({
    where: { id: result.user.id },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      emailVerified: true,
      image: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  if (!dbUser) {
    return reply.status(401).send({
      error: {
        code: ErrorCode.UNAUTHORIZED,
        message: 'Authentication required',
      },
      requestId: request.id,
    });
  }

  request.authUser = {
    id: dbUser.id,
    email: dbUser.email,
    name: dbUser.name,
    role: dbUser.role,
    emailVerified: dbUser.emailVerified,
    isAdminAuthorized: isOwnerAdminAuthorized(dbUser),
    image: dbUser.image,
    createdAt: dbUser.createdAt.toISOString(),
    updatedAt: dbUser.updatedAt.toISOString(),
  };

  request.authSession = {
    id: result.session.id,
    userId: result.session.userId,
    expiresAt:
      result.session.expiresAt instanceof Date
        ? result.session.expiresAt.toISOString()
        : String(result.session.expiresAt),
  };
}

/**
 * Enforces authentication and checks that the authenticated user's live DB role
 * matches one of the allowed roles. Returns 401 when unauthenticated and 403 otherwise.
 */
export function requireRole(...allowedRoles: UserRole[]) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (!request.authUser || !request.authSession) {
      await requireAuth(request, reply);
      if (reply.sent) return;
    }

    if (!request.authUser || !allowedRoles.includes(request.authUser.role)) {
      return reply.status(403).send({
        error: {
          code: ErrorCode.FORBIDDEN,
          message: 'Insufficient permissions',
        },
        requestId: request.id,
      });
    }

    // Fail-closed owner verification for every ADMIN-guarded endpoint
    if (allowedRoles.includes('ADMIN') && !isOwnerAdminAuthorized(request.authUser)) {
      return reply.status(403).send({
        error: {
          code: ErrorCode.FORBIDDEN,
          message: 'Insufficient permissions',
        },
        requestId: request.id,
      });
    }
  };
}
