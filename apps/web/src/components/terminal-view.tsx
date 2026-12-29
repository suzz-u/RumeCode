'use client';

import * as React from 'react';
import type { Terminal as XTerm } from '@xterm/xterm';
import type { FitAddon as XFitAddon } from '@xterm/addon-fit';
import { Loader2, WifiOff } from 'lucide-react';
import { useAppSettings } from '@/context/app-settings';
import { terminalWebSocketUrl } from '@/lib/api';

type ConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'error';

const MAX_RECONNECT_ATTEMPTS = 8;
const BASE_RECONNECT_DELAY_MS = 500;
const MAX_RECONNECT_DELAY_MS = 8_000;
const FATAL_CLOSE_CODES = new Set([4400, 4401, 4403, 4404]);

function terminalTheme(isDark: boolean) {
  if (isDark) {
    return {
      background: '#0D0D0F',
      foreground: '#F5F5F7',
      cursor: '#3B82F6',
      cursorAccent: '#0D0D0F',
      selectionBackground: '#3B82F655',
      black: '#18181B',
      red: '#EF4444',
      green: '#22C55E',
      yellow: '#F59E0B',
      blue: '#3B82F6',
      magenta: '#A855F7',
      cyan: '#06B6D4',
      white: '#F5F5F7',
      brightBlack: '#71717A',
      brightRed: '#F87171',
      brightGreen: '#4ADE80',
      brightYellow: '#FBBF24',
      brightBlue: '#60A5FA',
      brightMagenta: '#C084FC',
      brightCyan: '#22D3EE',
      brightWhite: '#FFFFFF',
    };
  }
  return {
    background: '#FFFFFF',
    foreground: '#18181B',
    cursor: '#2563EB',
    cursorAccent: '#FFFFFF',
    selectionBackground: '#2563EB33',
    black: '#18181B',
    red: '#DC2626',
    green: '#16A34A',
    yellow: '#D97706',
    blue: '#2563EB',
    magenta: '#9333EA',
    cyan: '#0891B2',
    white: '#F4F4F5',
    brightBlack: '#71717A',
    brightRed: '#EF4444',
    brightGreen: '#22C55E',
    brightYellow: '#F59E0B',
    brightBlue: '#3B82F6',
    brightMagenta: '#A855F7',
    brightCyan: '#06B6D4',
    brightWhite: '#18181B',
  };
}

export function TerminalView({
  terminalId,
  projectId,
  active,
  clearSignal,
  registerClose,
}: {
  terminalId: string;
  projectId: string;
  active: boolean;
  clearSignal: number;
  registerClose?: (close: () => void) => () => void;
}) {
  const { t, settings, isDark } = useAppSettings();
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const termRef = React.useRef<XTerm | null>(null);
  const fitRef = React.useRef<XFitAddon | null>(null);
  const activeRef = React.useRef(active);
  activeRef.current = active;
  const [connection, setConnection] = React.useState<ConnectionState>('connecting');
  const [errorText, setErrorText] = React.useState<string | null>(null);
  const [reconnectAttempt, setReconnectAttempt] = React.useState(0);

  React.useEffect(() => {
    let disposed = false;
    let resizeObserver: ResizeObserver | null = null;
    let resizeFrame = 0;
    let dataDisposable: { dispose: () => void } | null = null;
    let resizeDisposable: { dispose: () => void } | null = null;
    let activeSocket: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let reconnectAttempts = 0;
    let lastSeq = 0;
    let terminalGone = false;
    let fatalError = false;
    let unregisterClose: (() => void) | undefined;

    setConnection('connecting');
    setErrorText(null);
    setReconnectAttempt(0);

    const send = (payload: Record<string, unknown>): void => {
      const socket = activeSocket;
      if (!socket || socket.readyState !== WebSocket.OPEN) return;
      try {
        socket.send(JSON.stringify(payload));
      } catch {
        // Ignore socket write errors; close handling updates the UI.
      }
    };

    const clearReconnectTimer = (): void => {
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const closeActiveSocket = (): void => {
      const socket = activeSocket;
      activeSocket = null;
      if (!socket) return;
      socket.onopen = null;
      socket.onmessage = null;
      socket.onclose = null;
      try {
        socket.close(1000);
      } catch {
        // Ignore close errors.
      }
    };

    unregisterClose = registerClose?.(() => {
      const socket = activeSocket;
      if (!socket || socket.readyState !== WebSocket.OPEN) return;
      try {
        socket.send(JSON.stringify({ type: 'close' }));
      } catch {
        // The socket may already be closing.
      }
    });

    const start = async () => {
      const container = containerRef.current;
      if (!container || disposed) return;
      const [{ Terminal }, { FitAddon }] = await Promise.all([
        import('@xterm/xterm'),
        import('@xterm/addon-fit'),
      ]);
      if (disposed) return;

      const terminal = new Terminal({
        fontFamily: "'JetBrains Mono', monospace",
        fontSize: settings.terminalFontSize,
        lineHeight: 1.25,
        cursorBlink: settings.animations,
        cursorStyle: 'block',
        scrollback: settings.terminalScrollback,
        allowTransparency: false,
        convertEol: false,
        theme: terminalTheme(document.documentElement.dataset.theme !== 'light'),
      });
      const fit = new FitAddon();
      terminal.loadAddon(fit);
      terminal.open(container);
      termRef.current = terminal;
      fitRef.current = fit;
      try {
        fit.fit();
      } catch {
        // The panel may still be laying out.
      }

      dataDisposable = terminal.onData((data) => {
        send({ type: 'input', data });
      });
      resizeDisposable = terminal.onResize(({ cols, rows }) => {
        send({ type: 'resize', cols, rows });
      });

      terminal.attachCustomKeyEventHandler((event) => {
        if (event.type !== 'keydown') return true;
        if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'c') {
          if (terminal.hasSelection()) {
            void navigator.clipboard.writeText(terminal.getSelection());
          }
          return false;
        }
        if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'v') {
          void navigator.clipboard
            .readText()
            .then((text) => send({ type: 'input', data: text }))
            .catch(() => undefined);
          return false;
        }
        return true;
      });

      function connect(): void {
        if (disposed) return;
        if (
          activeSocket &&
          (activeSocket.readyState === WebSocket.CONNECTING ||
            activeSocket.readyState === WebSocket.OPEN)
        ) {
          return;
        }
        clearReconnectTimer();
        let socket: WebSocket;
        try {
          socket = new WebSocket(terminalWebSocketUrl(projectId, terminalId, lastSeq));
        } catch {
          scheduleReconnect();
          return;
        }
        activeSocket = socket;

        socket.onopen = () => {
          if (disposed || activeSocket !== socket) return;
          try {
            fit.fit();
          } catch {
            // Ignore layout errors.
          }
          send({ type: 'resize', cols: terminal.cols, rows: terminal.rows });
        };
        socket.onmessage = (event) => {
          if (disposed || activeSocket !== socket) return;
          let payload: {
            type?: string;
            data?: string;
            message?: string;
            code?: string;
            exitCode?: number;
            signal?: number;
            seq?: number;
          };
          try {
            payload = JSON.parse(String(event.data)) as typeof payload;
          } catch {
            terminal.write(String(event.data));
            return;
          }
          if (payload.type === 'ready') {
            reconnectAttempts = 0;
            setReconnectAttempt(0);
            setConnection('connected');
            setErrorText(null);
            try {
              fit.fit();
            } catch {
              // Ignore layout errors.
            }
            send({ type: 'resize', cols: terminal.cols, rows: terminal.rows });
            if (activeRef.current) terminal.focus();
          } else if (payload.type === 'output' && typeof payload.data === 'string') {
            if (
              typeof payload.seq === 'number' &&
              Number.isFinite(payload.seq) &&
              payload.seq > lastSeq
            ) {
              lastSeq = payload.seq;
            }
            terminal.write(payload.data);
          } else if (payload.type === 'error') {
            const message = payload.message ?? 'Terminal error';
            fatalError = true;
            setConnection('error');
            setErrorText(message);
            terminal.writeln(`\r\n[${payload.code ?? 'ERROR'}] ${message}`);
          } else if (payload.type === 'exit') {
            terminalGone = true;
            terminal.writeln(
              `\r\n[${t('terminal.exit', { code: payload.exitCode ?? payload.signal ?? 0 })}]`,
            );
            setConnection('disconnected');
          }
        };
        socket.onclose = (event) => {
          if (disposed || activeSocket !== socket) return;
          activeSocket = null;
          if (terminalGone) {
            setConnection('disconnected');
            return;
          }
          if (fatalError) {
            setConnection('error');
            return;
          }
          if (FATAL_CLOSE_CODES.has(event.code)) {
            fatalError = true;
            setConnection('error');
            setErrorText(t('terminal.disconnected'));
            return;
          }
          scheduleReconnect();
        };
      }

      function scheduleReconnect(): void {
        if (disposed) return;
        if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
          setConnection('error');
          setErrorText(t('terminal.reconnectFailed'));
          return;
        }
        reconnectAttempts += 1;
        setReconnectAttempt(reconnectAttempts);
        setConnection('reconnecting');
        setErrorText(null);
        const delay = Math.min(
          MAX_RECONNECT_DELAY_MS,
          BASE_RECONNECT_DELAY_MS * 2 ** (reconnectAttempts - 1),
        );
        reconnectTimer = window.setTimeout(() => {
          reconnectTimer = null;
          connect();
        }, delay);
      }

      connect();

      resizeObserver = new ResizeObserver(() => {
        if (resizeFrame) cancelAnimationFrame(resizeFrame);
        resizeFrame = requestAnimationFrame(() => {
          if (disposed || !activeRef.current) return;
          try {
            fit.fit();
          } catch {
            // Ignore hidden or detached containers.
          }
        });
      });
      resizeObserver.observe(container);
    };

    void start().catch(() => {
      if (!disposed) {
        setConnection('error');
        setErrorText(t('errors.terminalUnavailable'));
      }
    });

    return () => {
      disposed = true;
      clearReconnectTimer();
      unregisterClose?.();
      if (resizeFrame) cancelAnimationFrame(resizeFrame);
      resizeObserver?.disconnect();
      dataDisposable?.dispose();
      resizeDisposable?.dispose();
      closeActiveSocket();
      if (termRef.current) {
        termRef.current.dispose();
        termRef.current = null;
      }
      fitRef.current = null;
    };
    // The terminal session is bound to its terminal ID and project.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terminalId, projectId]);

  React.useEffect(() => {
    const terminal = termRef.current;
    if (!terminal) return;
    terminal.options.fontSize = settings.terminalFontSize;
    terminal.options.scrollback = settings.terminalScrollback;
    terminal.options.cursorBlink = settings.animations;
    terminal.options.theme = terminalTheme(isDark);
    if (active) {
      requestAnimationFrame(() => {
        try {
          fitRef.current?.fit();
        } catch {
          // Ignore layout errors.
        }
      });
    }
  }, [isDark, settings.terminalFontSize, settings.terminalScrollback, settings.animations, active]);

  React.useEffect(() => {
    if (!active) return;
    requestAnimationFrame(() => {
      try {
        fitRef.current?.fit();
        termRef.current?.focus();
      } catch {
        // Ignore focus errors.
      }
    });
  }, [active]);

  React.useEffect(() => {
    if (clearSignal > 0) termRef.current?.clear();
  }, [clearSignal]);

  return (
    <div className="relative h-full w-full overflow-hidden bg-background">
      <div ref={containerRef} className="h-full w-full" />
      {connection !== 'connected' ? (
        <div
          className={`pointer-events-none absolute right-2 top-2 flex items-center gap-1.5 rounded-md border bg-surface/95 px-2 py-1 text-[10px] shadow-sm ${
            connection === 'reconnecting'
              ? 'border-warning/30 text-warning'
              : 'border-border text-muted'
          }`}
        >
          {connection === 'connecting' || connection === 'reconnecting' ? (
            <Loader2 className="size-3 animate-spin" />
          ) : (
            <WifiOff className="size-3" />
          )}
          <span>
            {connection === 'connecting'
              ? t('terminal.connecting')
              : connection === 'reconnecting'
                ? t('terminal.reconnecting', {
                    attempt: reconnectAttempt,
                    max: MAX_RECONNECT_ATTEMPTS,
                  })
                : connection === 'error'
                  ? errorText ?? t('terminal.disconnected')
                  : t('terminal.disconnected')}
          </span>
        </div>
      ) : null}
    </div>
  );
}
