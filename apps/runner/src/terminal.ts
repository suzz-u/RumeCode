import { spawn, type IPty } from 'node-pty';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createId, LIMITS } from '@rumecode/shared';
import type { WebSocket } from 'ws';
import { resolveWorkspacePath } from '@rumecode/security';
import { RunnerError } from './errors';
import { ensureProjectDirectory, validateProjectId } from './workspace';
import { BWRAP_PATH, buildSandboxArgs } from './sandbox';

interface TerminalSession {
  id: string;
  projectId: string;
  pty: IPty;
  disposed: boolean;
  dispose: () => void;
}

interface ClientMessage {
  type?: string;
  data?: string;
  cols?: number;
  rows?: number;
}

function terminalEnvironment(shell: string): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH ?? '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    HOME: '/tmp',
    TMPDIR: '/tmp',
    LANG: process.env.LANG ?? 'C.UTF-8',
    LC_ALL: process.env.LC_ALL ?? 'C.UTF-8',
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
    SHELL: shell,
  };
}

function send(socket: WebSocket, payload: Record<string, unknown>): void {
  if (socket.readyState !== 1) return;
  try {
    socket.send(JSON.stringify(payload));
  } catch {
    // The socket may have closed between the readyState check and send.
  }
}

export class TerminalManager {
  private readonly sessions = new Map<string, TerminalSession>();

  constructor(
    private readonly workspaceRoot: string,
    private readonly tokenFile: string,
    private readonly shell: string,
    private readonly maxSessions: number,
    private readonly sandboxAvailable: boolean,
  ) {}

  private projectSessions(projectId: string): number {
    let count = 0;
    for (const session of this.sessions.values()) {
      if (session.projectId === projectId) count += 1;
    }
    return count;
  }

  async attach(
    projectId: string,
    socket: WebSocket,
    input?: { cwd?: string },
  ): Promise<void> {
    if (!this.sandboxAvailable) {
      send(socket, {
        type: 'error',
        code: 'SANDBOX_UNAVAILABLE',
        message: 'The project execution sandbox is unavailable. The terminal was not started directly on the host.',
      });
      socket.close(1013, 'Sandbox unavailable');
      return;
    }
    const validated = validateProjectId(projectId);
    const projectRoot = await ensureProjectDirectory(this.workspaceRoot, validated);
    if (this.projectSessions(validated) >= this.maxSessions) {
      send(socket, {
        type: 'error',
        code: 'TERMINAL_LIMIT',
        message: `You can open up to ${this.maxSessions} terminals in this project at once.`,
      });
      socket.close(1013, 'Terminal limit');
      return;
    }
    const cwdRelative = input?.cwd ?? '';
    const resolvedCwd = await resolveWorkspacePath(projectRoot, cwdRelative, {
      followFinalSymlink: true,
      mustExist: true,
      allowRoot: true,
    });
    const stat = await fs.stat(resolvedCwd.absolutePath);
    if (!stat.isDirectory()) {
      send(socket, {
        type: 'error',
        code: 'NOT_A_DIRECTORY',
        message: 'The terminal working directory is not a directory.',
      });
      socket.close(1008, 'Invalid cwd');
      return;
    }
    await fs.mkdir('/tmp/rumecode-home', { recursive: true, mode: 0o700 }).catch(() => undefined);

    const sessionId = createId('term');
    const sandboxArgs = buildSandboxArgs({
      projectRoot: resolvedCwd.realRoot,
      cwdRelative: resolvedCwd.relativePath,
      command: [this.shell, '-i'],
      workspaceRoot: this.workspaceRoot,
      secretPaths: [this.tokenFile, '/runner-secret/token'],
      newSession: false,
    });

    let pty: IPty;
    try {
      pty = spawn(BWRAP_PATH, sandboxArgs, {
        name: 'xterm-256color',
        cols: 80,
        rows: 24,
        cwd: resolvedCwd.realRoot,
        env: terminalEnvironment(this.shell),
      });
    } catch (error) {
      send(socket, {
        type: 'error',
        code: 'TERMINAL_START_FAILED',
        message: error instanceof Error ? error.message : 'Could not start the terminal shell.',
      });
      socket.close(1011, 'Terminal start failed');
      return;
    }

    const session: TerminalSession = {
      id: sessionId,
      projectId: validated,
      pty,
      disposed: false,
      dispose: () => {
        if (session.disposed) return;
        session.disposed = true;
        this.sessions.delete(sessionId);
        try {
          pty.kill();
        } catch {
          // The process may already be gone.
        }
      },
    };
    this.sessions.set(sessionId, session);

    send(socket, {
      type: 'ready',
      sessionId,
      shell: this.shell,
      cwd: resolvedCwd.relativePath,
      sandboxed: true,
    });

    pty.onData((data) => {
      send(socket, { type: 'output', data });
    });

    pty.onExit(({ exitCode, signal }) => {
      send(socket, { type: 'exit', exitCode, signal });
      if (socket.readyState === 1) socket.close(1000, 'Terminal exited');
      session.dispose();
    });

    socket.on('message', (raw) => {
      try {
        const text = typeof raw === 'string' ? raw : Buffer.from(raw as ArrayBuffer).toString('utf8');
        let message: ClientMessage;
        if (text.startsWith('{')) message = JSON.parse(text) as ClientMessage;
        else message = { type: 'input', data: text };
        if (message.type === 'input' && typeof message.data === 'string') {
          const data = message.data.slice(0, LIMITS.terminalOutputBytes);
          if (data) pty.write(data);
        } else if (message.type === 'resize') {
          const cols = Math.max(20, Math.min(400, Math.trunc(message.cols ?? 80)));
          const rows = Math.max(5, Math.min(200, Math.trunc(message.rows ?? 24)));
          try {
            pty.resize(cols, rows);
          } catch {
            // Resizing can fail during shutdown.
          }
        }
      } catch {
        // Ignore malformed terminal client messages.
      }
    });

    socket.on('close', () => session.dispose());
    socket.on('error', () => session.dispose());
  }

  disposeAll(): void {
    for (const session of [...this.sessions.values()]) session.dispose();
  }
}
