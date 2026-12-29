import type { FastifyReply, FastifyRequest } from 'fastify';
import { and, eq, lt, ne } from 'drizzle-orm';
import { APP_VERSION, type AuthSessionDto, type AuthUserDto, type SetupStatusDto } from '@rumecode/shared';
import {
  sessions as sessionsTable,
  users as usersTable,
  type RumeDatabase,
} from '@rumecode/database';
import {
  generateToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from '@rumecode/security';
import { ApiError, conflict, notFound, unauthorized } from '../lib/errors';
import { getSettings } from './settings';

export const SESSION_COOKIE = 'rumecode_session';

export interface SessionInfo {
  user: AuthUserDto;
  sessionId: string;
  expiresAt: number;
}

export interface LoginResult {
  token: string;
  user: AuthUserDto;
  expiresAt: number;
}

export class AuthService {
  constructor(
    private readonly db: RumeDatabase,
    private readonly sessionDays: number,
    private readonly cookieSecure: boolean,
  ) {}

  cleanupExpiredSessions(): void {
    this.db.delete(sessionsTable).where(lt(sessionsTable.expiresAt, Date.now())).run();
  }

  getUserCount(): number {
    return this.db.select({ id: usersTable.id }).from(usersTable).all().length;
  }

  setupStatus(): SetupStatusDto {
    const settings = getSettings(this.db);
    return {
      needsSetup: this.getUserCount() === 0,
      version: APP_VERSION,
      language: settings.language,
      theme: settings.theme,
    };
  }

  async createAdmin(username: string, password: string): Promise<AuthUserDto> {
    const passwordHash = await hashPassword(password);
    const id = `user_${generateToken(12)}`;
    const now = Date.now();
    this.db.transaction((tx) => {
      const existing = tx.select({ id: usersTable.id }).from(usersTable).limit(1).get();
      if (existing) throw conflict('SETUP_ALREADY_COMPLETE', 'RumeCode is already set up.');
      tx.insert(usersTable)
        .values({ id, username, passwordHash, createdAt: now })
        .run();
    });
    return { id, username };
  }

  async login(username: string, password: string, userAgent: string | null): Promise<LoginResult> {
    this.cleanupExpiredSessions();
    const user = this.db
      .select()
      .from(usersTable)
      .where(eq(usersTable.username, username))
      .get();
    if (!user) {
      throw new ApiError(401, 'INVALID_CREDENTIALS', 'Incorrect username or password.');
    }
    const valid = await verifyPassword(user.passwordHash, password);
    if (!valid) {
      throw new ApiError(401, 'INVALID_CREDENTIALS', 'Incorrect username or password.');
    }
    const token = generateToken(32);
    const now = Date.now();
    const expiresAt = now + this.sessionDays * 24 * 60 * 60 * 1000;
    this.db.insert(sessionsTable)
      .values({
        id: `session_${generateToken(12)}`,
        userId: user.id,
        tokenHash: hashToken(token),
        expiresAt,
        createdAt: now,
        lastSeenAt: now,
        userAgent: userAgent?.slice(0, 500) ?? null,
      })
      .run();
    return { token, user: { id: user.id, username: user.username }, expiresAt };
  }

  getSessionByToken(token: string | undefined | null): SessionInfo | null {
    if (!token) return null;
    const tokenHash = hashToken(token);
    const session = this.db
      .select()
      .from(sessionsTable)
      .where(eq(sessionsTable.tokenHash, tokenHash))
      .get();
    if (!session) return null;
    const now = Date.now();
    if (session.expiresAt <= now) {
      this.db.delete(sessionsTable).where(eq(sessionsTable.id, session.id)).run();
      return null;
    }
    const user = this.db
      .select()
      .from(usersTable)
      .where(eq(usersTable.id, session.userId))
      .get();
    if (!user) return null;
    if (now - session.lastSeenAt > 5 * 60 * 1000) {
      this.db
        .update(sessionsTable)
        .set({ lastSeenAt: now })
        .where(eq(sessionsTable.id, session.id))
        .run();
    }
    return {
      user: { id: user.id, username: user.username },
      sessionId: session.id,
      expiresAt: session.expiresAt,
    };
  }

  getTokenFromRequest(request: FastifyRequest): string | undefined {
    const cookies = (request as FastifyRequest & { cookies?: Record<string, string | undefined> }).cookies;
    return cookies?.[SESSION_COOKIE];
  }

  authenticate(request: FastifyRequest): SessionInfo {
    const session = this.getSessionByToken(this.getTokenFromRequest(request));
    if (!session) throw unauthorized('Sign in to continue.');
    return session;
  }

  logout(request: FastifyRequest): void {
    const token = this.getTokenFromRequest(request);
    if (!token) return;
    this.db.delete(sessionsTable).where(eq(sessionsTable.tokenHash, hashToken(token))).run();
  }

  listSessions(userId: string, currentSessionId: string): AuthSessionDto[] {
    this.cleanupExpiredSessions();
    return this.db
      .select()
      .from(sessionsTable)
      .where(eq(sessionsTable.userId, userId))
      .all()
      .map((row) => ({
        id: row.id,
        userAgent: row.userAgent,
        createdAt: row.createdAt,
        lastSeenAt: row.lastSeenAt,
        expiresAt: row.expiresAt,
        current: row.id === currentSessionId,
      }))
      .sort(
        (left, right) =>
          Number(right.current) - Number(left.current) ||
          right.lastSeenAt - left.lastSeenAt ||
          right.createdAt - left.createdAt,
      );
  }

  revokeSession(userId: string, currentSessionId: string, sessionId: string): void {
    if (sessionId === currentSessionId) {
      throw new ApiError(
        400,
        'CANNOT_REVOKE_CURRENT_SESSION',
        'The current session cannot be signed out here.',
      );
    }
    const session = this.db
      .select({ id: sessionsTable.id })
      .from(sessionsTable)
      .where(and(eq(sessionsTable.id, sessionId), eq(sessionsTable.userId, userId)))
      .get();
    if (!session) {
      throw notFound('SESSION_NOT_FOUND', 'Session was not found.');
    }
    this.db
      .delete(sessionsTable)
      .where(and(eq(sessionsTable.id, sessionId), eq(sessionsTable.userId, userId)))
      .run();
  }

  async changePassword(input: {
    userId: string;
    currentSessionId: string;
    currentPassword: string;
    newPassword: string;
  }): Promise<{ revoked: number }> {
    if (input.newPassword.length < 10) {
      throw new ApiError(400, 'PASSWORD_TOO_SHORT', 'Use at least 10 characters.');
    }
    const user = this.db
      .select()
      .from(usersTable)
      .where(eq(usersTable.id, input.userId))
      .get();
    if (!user) throw unauthorized('Sign in to continue.');
    const valid = await verifyPassword(user.passwordHash, input.currentPassword);
    if (!valid) {
      throw new ApiError(400, 'INVALID_CURRENT_PASSWORD', 'The current password is incorrect.');
    }
    if (input.newPassword === input.currentPassword) {
      throw new ApiError(
        400,
        'PASSWORD_UNCHANGED',
        'Choose a password different from the current one.',
      );
    }
    const passwordHash = await hashPassword(input.newPassword);
    let revoked = 0;
    this.db.transaction((tx) => {
      tx.update(usersTable).set({ passwordHash }).where(eq(usersTable.id, user.id)).run();
      const others = tx
        .select({ id: sessionsTable.id })
        .from(sessionsTable)
        .where(
          and(
            eq(sessionsTable.userId, user.id),
            ne(sessionsTable.id, input.currentSessionId),
          ),
        )
        .all();
      revoked = others.length;
      if (revoked > 0) {
        tx.delete(sessionsTable)
          .where(
            and(
              eq(sessionsTable.userId, user.id),
              ne(sessionsTable.id, input.currentSessionId),
            ),
          )
          .run();
      }
    });
    return { revoked };
  }

  revokeOtherSessions(userId: string, currentSessionId: string): number {
    let revoked = 0;
    this.db.transaction((tx) => {
      const others = tx
        .select({ id: sessionsTable.id })
        .from(sessionsTable)
        .where(
          and(eq(sessionsTable.userId, userId), ne(sessionsTable.id, currentSessionId)),
        )
        .all();
      revoked = others.length;
      if (revoked > 0) {
        tx.delete(sessionsTable)
          .where(
            and(eq(sessionsTable.userId, userId), ne(sessionsTable.id, currentSessionId)),
          )
          .run();
      }
    });
    return revoked;
  }

  setSessionCookie(reply: FastifyReply, token: string, expiresAt: number): void {
    reply.setCookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.cookieSecure,
      path: '/',
      expires: new Date(expiresAt),
    });
  }

  clearSessionCookie(reply: FastifyReply): void {
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
  }
}
