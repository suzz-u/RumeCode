import type { FastifyReply, FastifyRequest } from 'fastify';
import { and, eq, lt } from 'drizzle-orm';
import { APP_VERSION, type AuthUserDto, type SetupStatusDto } from '@rumecode/shared';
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
import { ApiError, conflict, unauthorized } from '../lib/errors';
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
