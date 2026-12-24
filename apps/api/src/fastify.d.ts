import type { AuthUserDto } from '@rumecode/shared';

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthUserDto;
    authSessionId?: string;
  }
}
