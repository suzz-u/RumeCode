import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, type DatabaseHandle } from '../../packages/database/src/index';
import { AuthService } from '../../apps/api/src/services/auth';

let handle: DatabaseHandle | null = null;

afterEach(() => {
  handle?.close();
  handle = null;
});

describe('account password and sessions', () => {
  it(
    'changes the password, keeps the current session and revokes other sessions',
    async () => {
      handle = openDatabase(':memory:');
      const auth = new AuthService(handle.db, 30, false);
      const admin = await auth.createAdmin('admin', 'initial-password');
      const currentLogin = await auth.login('admin', 'initial-password', 'browser-a');
      const otherLogin = await auth.login('admin', 'initial-password', 'browser-b');
      const session = auth.getSessionByToken(currentLogin.token);
      expect(session).not.toBeNull();
      const initialSessions = auth.listSessions(admin.id, session!.sessionId);
      expect(initialSessions).toHaveLength(2);
      expect(initialSessions[0]?.current).toBe(true);
      expect(initialSessions[0]?.id).toBe(session!.sessionId);
      expect(initialSessions[0]).not.toHaveProperty('tokenHash');
      const otherSession = initialSessions.find((entry) => !entry.current);
      expect(otherSession?.userAgent).toBe('browser-b');

      const result = await auth.changePassword({
        userId: admin.id,
        currentSessionId: session!.sessionId,
        currentPassword: 'initial-password',
        newPassword: 'updated-password',
      });
      expect(result.revoked).toBe(1);
      expect(auth.getSessionByToken(currentLogin.token)).not.toBeNull();
      expect(auth.getSessionByToken(otherLogin.token)).toBeNull();
      expect(auth.listSessions(admin.id, session!.sessionId)).toHaveLength(1);

      const relogin = await auth.login('admin', 'updated-password', 'browser-c');
      expect(relogin.user.username).toBe('admin');
      expect(await auth.revokeOtherSessions(admin.id, session!.sessionId)).toBe(1);
      expect(auth.getSessionByToken(relogin.token)).toBeNull();
      expect(auth.getSessionByToken(currentLogin.token)).not.toBeNull();
      expect(auth.listSessions(admin.id, session!.sessionId)).toHaveLength(1);

      const secondLogin = await auth.login('admin', 'updated-password', 'browser-c');
      const listed = auth.listSessions(admin.id, session!.sessionId);
      const secondSession = listed.find((entry) => entry.userAgent === 'browser-c');
      expect(secondSession?.current).toBe(false);
      auth.revokeSession(admin.id, session!.sessionId, secondSession!.id);
      expect(auth.getSessionByToken(secondLogin.token)).toBeNull();
      expect(auth.listSessions(admin.id, session!.sessionId)).toHaveLength(1);
      expect(() =>
        auth.revokeSession(admin.id, session!.sessionId, session!.sessionId),
      ).toThrowError('The current session cannot be signed out here.');
      expect(() =>
        auth.revokeSession(admin.id, session!.sessionId, 'session_missing'),
      ).toThrowError('Session was not found.');
    },
    30_000,
  );

  it(
    'rejects a short password, the same password and an incorrect current password',
    async () => {
      handle = openDatabase(':memory:');
      const auth = new AuthService(handle.db, 30, false);
      const admin = await auth.createAdmin('admin', 'initial-password');
      const login = await auth.login('admin', 'initial-password', null);
      const session = auth.getSessionByToken(login.token)!;

      await expect(
        auth.changePassword({
          userId: admin.id,
          currentSessionId: session.sessionId,
          currentPassword: 'initial-password',
          newPassword: 'short',
        }),
      ).rejects.toMatchObject({ code: 'PASSWORD_TOO_SHORT' });
      await expect(
        auth.changePassword({
          userId: admin.id,
          currentSessionId: session.sessionId,
          currentPassword: 'initial-password',
          newPassword: 'initial-password',
        }),
      ).rejects.toMatchObject({ code: 'PASSWORD_UNCHANGED' });
      await expect(
        auth.changePassword({
          userId: admin.id,
          currentSessionId: session.sessionId,
          currentPassword: 'wrong-password',
          newPassword: 'updated-password',
        }),
      ).rejects.toMatchObject({ code: 'INVALID_CURRENT_PASSWORD' });
      expect(auth.getSessionByToken(login.token)).not.toBeNull();
    },
    30_000,
  );
});
