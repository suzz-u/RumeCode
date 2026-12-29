import { spawn, type IPty } from 'node-pty';
import fs from 'node:fs/promises';
import { createId, LIMITS } from '@rumecode/shared';
import type { WebSocket } from 'ws';
import { resolveWorkspacePath } from '@rumecode/security';
import { ensureProjectDirectory, validateProjectId } from './workspace';
import { BWRAP_PATH, buildSandboxArgs } from './sandbox';

export const TERMINAL_DETACH_GRACE_MS = 60_000;
const MAX_BUFFERED_OUTPUT_CHARS = LIMITS.terminalOutputBytes;
const TERMINAL_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

interface TerminalHistoryEntry {
  seq: number;
  data: string;
}

interface TerminalSession {
  id: string;
  projectId: string;
  pty: IPty;
  shell: string;
  cwdRelative: string;
  socket: WebSocket | null;
  detachTimer: NodeJS.Timeout | null;
  nextSeq: number;
  history: TerminalHistoryEntry[];
  historyChars: number;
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

function closeSocket(socket: WebSocket, code: number, reason: string): void {
  try {
    if (socket.readyState === 0 || socket.readyState === 1) {
      socket.close(code, reason);
    }
  } catch {
    // Ignore close errors.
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

  private reject(
    socket: WebSocket,
    code: string,
    message: string,
    closeCode = 1013,
    reason = 'Terminal error',
  ): void {
    send(socket, { type: 'error', code, message });
    closeSocket(socket, closeCode, reason);
  }

  private appendHistory(session: TerminalSession, data: string): number {
    const seq = session.nextSeq + 1;
    session.nextSeq = seq;
    session.history.push({ seq, data });
    session.historyChars += data.length;
    while (session.history.length > 1 && session.historyChars > MAX_BUFFERED_OUTPUT_CHARS) {
      const removed = session.history.shift();
      if (removed) session.historyChars -= removed.data.length;
    }
    if (session.history.length === 1 && session.historyChars > MAX_BUFFERED_OUTPUT_CHARS) {
      const only = session.history[0];
      if (only) {
        only.data = only.data.slice(-MAX_BUFFERED_OUTPUT_CHARS);
        session.historyChars = only.data.length;
      }
    }
    return seq;
  }

  private replayHistory(
    session: TerminalSession,
    socket: WebSocket,
    since: number | undefined,
  ): void {
    const cutoff =
      since !== undefined && Number.isFinite(since) && since >= 0 ? Math.floor(since) : 0;
    for (const chunk of session.history) {
      if (chunk.seq > cutoff) {
        send(socket, { type: 'output', seq: chunk.seq, data: chunk.data });
      }
    }
  }

  private scheduleDetachCleanup(session: TerminalSession): void {
    if (session.disposed) return;
    if (session.detachTimer) clearTimeout(session.detachTimer);
    session.detachTimer = setTimeout(() => {
      session.detachTimer = null;
      if (!session.disposed && session.socket === null) session.dispose();
    }, TERMINAL_DETACH_GRACE_MS);
    session.detachTimer.unref?.();
  }

  private handleSocketClose(session: TerminalSession, socket: WebSocket): void {
    if (session.disposed || session.socket !== socket) return;
    session.socket = null;
    this.scheduleDetachCleanup(session);
  }

  private bindSocket(session: TerminalSession, socket: WebSocket): void {
    socket.on('message', (raw) => {
      if (session.disposed || session.socket !== socket) return;
      try {
        const text = typeof raw === 'string' ? raw : Buffer.from(raw as ArrayBuffer).toString('utf8');
        let message: ClientMessage;
        if (text.startsWith('{')) message = JSON.parse(text) as ClientMessage;
        else message = { type: 'input', data: text };
        if (message.type === 'close') {
          session.dispose();
          return;
        }
        if (message.type === 'input' && typeof message.data === 'string') {
          const data = message.data.slice(0, LIMITS.terminalOutputBytes);
          if (data) session.pty.write(data);
        } else if (message.type === 'resize') {
          const cols = Math.max(20, Math.min(400, Math.trunc(message.cols ?? 80)));
          const rows = Math.max(5, Math.min(200, Math.trunc(message.rows ?? 24)));
          try {
            session.pty.resize(cols, rows);
          } catch {
            // Resizing can fail during shutdown.
          }
        }
      } catch {
        // Ignore malformed terminal client messages.
      }
    });
    socket.on('close', () => this.handleSocketClose(session, socket));
    socket.on('error', () => {
      if (session.disposed || session.socket !== socket) return;
      this.handleSocketClose(session, socket);
      closeSocket(socket, 1000, 'Terminal socket error');
    });
  }

  private attachSocket(
    session: TerminalSession,
    socket: WebSocket,
    resumed: boolean,
    since?: number,
  ): void {
    if (session.detachTimer) {
      clearTimeout(session.detachTimer);
      session.detachTimer = null;
    }
    const previous = session.socket;
    session.socket = socket;
    if (previous && previous !== socket) {
      closeSocket(previous, 4000, 'Replaced by reconnect');
    }
    this.bindSocket(session, socket);
    if (socket.readyState !== 1) {
      if (session.socket === socket) {
        session.socket = null;
        this.scheduleDetachCleanup(session);
      }
      return;
    }
    send(socket, {
      type: 'ready',
      sessionId: session.id,
      shell: session.shell,
      cwd: session.cwdRelative,
      sandboxed: true,
      resumed,
    });
    this.replayHistory(session, socket, since);
  }

  async attach(
    projectId: string,
    socket: WebSocket,
    input?: { cwd?: string; terminalId?: string; since?: number },
  ): Promise<void> {
    if (!this.sandboxAvailable) {
      this.reject(
        socket,
        'SANDBOX_UNAVAILABLE',
        'The project execution sandbox is unavailable. The terminal was not started directly on the host.',
        1013,
        'Sandbox unavailable',
      );
      return;
    }
    const validated = validateProjectId(projectId);
    const requestedId = input?.terminalId?.trim();
    if (requestedId && !TERMINAL_ID_PATTERN.test(requestedId)) {
      this.reject(
        socket,
        'INVALID_TERMINAL_ID',
        'The terminal ID is invalid.',
        1008,
        'Invalid terminal ID',
      );
      return;
    }
    await ensureProjectDirectory(this.workspaceRoot, validated);
    const existing = requestedId ? this.sessions.get(requestedId) : undefined;
    if (existing && !existing.disposed) {
      if (existing.projectId !== validated) {
        this.reject(
          socket,
          'INVALID_TERMINAL_ID',
          'This terminal belongs to another project.',
          1008,
          'Terminal project mismatch',
        );
        return;
      }
      this.attachSocket(existing, socket, true, input?.since);
      return;
    }
    if (this.projectSessions(validated) >= this.maxSessions) {
      this.reject(
        socket,
        'TERMINAL_LIMIT',
        `You can open up to ${this.maxSessions} terminals in this project at once.`,
        1013,
        'Terminal limit',
      );
      return;
    }
    const projectRoot = await ensureProjectDirectory(this.workspaceRoot, validated);
    const cwdRelative = input?.cwd ?? '';
    const resolvedCwd = await resolveWorkspacePath(projectRoot, cwdRelative, {
      followFinalSymlink: true,
      mustExist: true,
      allowRoot: true,
    });
    const stat = await fs.stat(resolvedCwd.absolutePath);
    if (!stat.isDirectory()) {
      this.reject(
        socket,
        'NOT_A_DIRECTORY',
        'The terminal working directory is not a directory.',
        1008,
        'Invalid cwd',
      );
      return;
    }
    await fs.mkdir('/tmp/rumecode-home', { recursive: true, mode: 0o700 }).catch(() => undefined);

    const sessionId = requestedId || createId('term');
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
      this.reject(
        socket,
        'TERMINAL_START_FAILED',
        error instanceof Error ? error.message : 'Could not start the terminal shell.',
        1011,
        'Terminal start failed',
      );
      return;
    }

    const session: TerminalSession = {
      id: sessionId,
      projectId: validated,
      pty,
      shell: this.shell,
      cwdRelative: resolvedCwd.relativePath,
      socket: null,
      detachTimer: null,
      nextSeq: 0,
      history: [],
      historyChars: 0,
      disposed: false,
      dispose: () => {
        if (session.disposed) return;
        session.disposed = true;
        if (session.detachTimer) {
          clearTimeout(session.detachTimer);
          session.detachTimer = null;
        }
        this.sessions.delete(sessionId);
        const currentSocket = session.socket;
        session.socket = null;
        session.history = [];
        session.historyChars = 0;
        try {
          pty.kill();
        } catch {
          // The process may already be gone.
        }
        if (currentSocket) closeSocket(currentSocket, 1000, 'Terminal closed');
      },
    };
    this.sessions.set(sessionId, session);

    pty.onData((data) => {
      if (session.disposed) return;
      const seq = this.appendHistory(session, data);
      const currentSocket = session.socket;
      if (currentSocket) send(currentSocket, { type: 'output', seq, data });
    });

    pty.onExit(({ exitCode, signal }) => {
      if (session.disposed) return;
      const currentSocket = session.socket;
      if (currentSocket) {
        send(currentSocket, { type: 'exit', exitCode, signal });
        session.socket = null;
        closeSocket(currentSocket, 1000, 'Terminal exited');
      }
      session.dispose();
    });

    this.attachSocket(session, socket, false, input?.since);
  }

  disposeAll(): void {
    for (const session of [...this.sessions.values()]) session.dispose();
  }
}
