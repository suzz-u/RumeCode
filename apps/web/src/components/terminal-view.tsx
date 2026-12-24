'use client';

import * as React from 'react';
import type { Terminal as XTerm } from '@xterm/xterm';
import type { FitAddon as XFitAddon } from '@xterm/addon-fit';
import { Loader2, WifiOff } from 'lucide-react';
import { useAppSettings } from '@/context/app-settings';
import { terminalWebSocketUrl } from '@/lib/api';

type ConnectionState = 'connecting' | 'connected' | 'disconnected' | 'error';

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
}: {
  terminalId: string;
  projectId: string;
  active: boolean;
  clearSignal: number;
}) {
  const { t, settings, isDark } = useAppSettings();
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const termRef = React.useRef<XTerm | null>(null);
  const fitRef = React.useRef<XFitAddon | null>(null);
  const socketRef = React.useRef<WebSocket | null>(null);
  const [connection, setConnection] = React.useState<ConnectionState>('connecting');
  const [errorText, setErrorText] = React.useState<string | null>(null);

  React.useEffect(() => {
    let disposed = false;
    let resizeObserver: ResizeObserver | null = null;
    let resizeFrame = 0;
    let dataDisposable: { dispose: () => void } | null = null;
    let resizeDisposable: { dispose: () => void } | null = null;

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

      const socket = new WebSocket(terminalWebSocketUrl(projectId));
      socketRef.current = socket;

      const send = (payload: Record<string, unknown>): void => {
        if (socket.readyState !== WebSocket.OPEN) return;
        try {
          socket.send(JSON.stringify(payload));
        } catch {
          // Ignore socket write errors; close handling updates the UI.
        }
      };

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

      socket.onopen = () => {
        if (disposed) return;
        setConnection('connecting');
        try {
          fit.fit();
        } catch {
          // Ignore layout errors.
        }
        send({ type: 'resize', cols: terminal.cols, rows: terminal.rows });
      };
      socket.onmessage = (event) => {
        if (disposed) return;
        let payload: { type?: string; data?: string; message?: string; code?: string; exitCode?: number; signal?: number };
        try {
          payload = JSON.parse(String(event.data)) as typeof payload;
        } catch {
          terminal.write(String(event.data));
          return;
        }
        if (payload.type === 'ready') {
          setConnection('connected');
          setErrorText(null);
          terminal.focus();
        } else if (payload.type === 'output' && typeof payload.data === 'string') {
          terminal.write(payload.data);
        } else if (payload.type === 'error') {
          const message = payload.message ?? 'Terminal error';
          setConnection('error');
          setErrorText(message);
          terminal.writeln(`\r\n[${payload.code ?? 'ERROR'}] ${message}`);
        } else if (payload.type === 'exit') {
          terminal.writeln(
            `\r\n[${t('terminal.exit', { code: payload.exitCode ?? payload.signal ?? 0 })}]`,
          );
          setConnection('disconnected');
        }
      };
      socket.onerror = () => {
        if (disposed) return;
        setConnection('error');
        setErrorText(t('terminal.disconnected'));
      };
      socket.onclose = () => {
        if (disposed) return;
        setConnection((current) => (current === 'connected' ? 'disconnected' : current));
      };

      resizeObserver = new ResizeObserver(() => {
        if (resizeFrame) cancelAnimationFrame(resizeFrame);
        resizeFrame = requestAnimationFrame(() => {
          if (disposed || !active) return;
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
      if (resizeFrame) cancelAnimationFrame(resizeFrame);
      resizeObserver?.disconnect();
      dataDisposable?.dispose();
      resizeDisposable?.dispose();
      if (socketRef.current) {
        try {
          socketRef.current.close();
        } catch {
          // Ignore close errors.
        }
        socketRef.current = null;
      }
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
        <div className="pointer-events-none absolute right-2 top-2 flex items-center gap-1.5 rounded-md border border-border bg-surface/95 px-2 py-1 text-[10px] text-muted shadow-sm">
          {connection === 'connecting' ? <Loader2 className="size-3 animate-spin" /> : <WifiOff className="size-3" />}
          <span>
            {connection === 'connecting'
              ? t('terminal.connecting')
              : connection === 'error'
                ? errorText ?? t('terminal.disconnected')
                : t('terminal.disconnected')}
          </span>
        </div>
      ) : null}
    </div>
  );
}
