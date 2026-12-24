'use client';

import { create } from 'zustand';

export interface LiveUsage {
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  costUsd: number;
  estimated: boolean;
  durationMs: number;
  ttftMs: number | null;
  tokensPerSec: number | null;
}

export interface ClientLogEntry {
  id: string;
  time: number;
  chatId: string | null;
  level: 'info' | 'error' | 'tool';
  text: string;
}

interface LiveState {
  usageByChat: Record<string, LiveUsage>;
  sseConnectedByChat: Record<string, boolean>;
  logs: ClientLogEntry[];
  setUsage: (chatId: string, usage: LiveUsage) => void;
  clearUsage: (chatId: string) => void;
  setSseConnected: (chatId: string, connected: boolean) => void;
  appendLog: (entry: Omit<ClientLogEntry, 'id' | 'time'>) => void;
  clearLogs: () => void;
}

let logSequence = 0;

export const useLiveStore = create<LiveState>((set) => ({
  usageByChat: {},
  sseConnectedByChat: {},
  logs: [],
  setUsage: (chatId, usage) =>
    set((state) => ({
      usageByChat: { ...state.usageByChat, [chatId]: usage },
    })),
  clearUsage: (chatId) =>
    set((state) => {
      const next = { ...state.usageByChat };
      delete next[chatId];
      return { usageByChat: next };
    }),
  setSseConnected: (chatId, connected) =>
    set((state) => ({
      sseConnectedByChat: { ...state.sseConnectedByChat, [chatId]: connected },
    })),
  appendLog: (entry) =>
    set((state) => {
      logSequence += 1;
      const next: ClientLogEntry = {
        ...entry,
        id: `log-${Date.now()}-${logSequence}`,
        time: Date.now(),
      };
      const logs = [...state.logs, next].slice(-300);
      return { logs };
    }),
  clearLogs: () => set({ logs: [] }),
}));
