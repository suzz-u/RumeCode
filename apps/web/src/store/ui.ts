'use client';

import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type SidebarView = 'chats' | 'projects' | 'search' | 'favorites' | 'files' | 'git';
export type RightTab = 'code' | 'preview' | 'diff' | 'tasks' | 'web' | 'info';
export type BottomTab = 'terminal' | 'output' | 'problems' | 'debug' | 'logs';

interface UiState {
  sidebarVisible: boolean;
  rightVisible: boolean;
  bottomVisible: boolean;
  sidebarView: SidebarView;
  rightTab: RightTab;
  bottomTab: BottomTab;
  activeProjectId: string | null;
  activeChatId: string | null;
  sidebarSize: number;
  rightSize: number;
  bottomSize: number;
  showIgnoredFiles: boolean;
  mobileSidebarOpen: boolean;
  mobileRightOpen: boolean;
  searchFocusNonce: number;
  setSidebarVisible: (visible: boolean) => void;
  setRightVisible: (visible: boolean) => void;
  setBottomVisible: (visible: boolean) => void;
  setSidebarView: (view: SidebarView) => void;
  setRightTab: (tab: RightTab) => void;
  setBottomTab: (tab: BottomTab) => void;
  openRightTab: (tab: RightTab) => void;
  openBottomTab: (tab: BottomTab) => void;
  setActiveProjectId: (id: string | null) => void;
  setActiveChatId: (id: string | null) => void;
  setSidebarSize: (size: number) => void;
  setRightSize: (size: number) => void;
  setBottomSize: (size: number) => void;
  setShowIgnoredFiles: (show: boolean) => void;
  setMobileSidebarOpen: (open: boolean) => void;
  setMobileRightOpen: (open: boolean) => void;
  focusSearch: () => void;
  resetLayout: () => void;
}

const LAYOUT_DEFAULTS = {
  sidebarVisible: true,
  rightVisible: true,
  bottomVisible: false,
  sidebarView: 'chats' as SidebarView,
  rightTab: 'code' as RightTab,
  bottomTab: 'terminal' as BottomTab,
  sidebarSize: 20,
  rightSize: 36,
  bottomSize: 30,
  showIgnoredFiles: false,
};

export const useUiStore = create<UiState>()(
  persist(
    (set) => ({
      ...LAYOUT_DEFAULTS,
      activeProjectId: null,
      activeChatId: null,
      mobileSidebarOpen: false,
      mobileRightOpen: false,
      searchFocusNonce: 0,
      setSidebarVisible: (sidebarVisible) => set({ sidebarVisible }),
      setRightVisible: (rightVisible) => set({ rightVisible }),
      setBottomVisible: (bottomVisible) => set({ bottomVisible }),
      setSidebarView: (sidebarView) => set({ sidebarView }),
      setRightTab: (rightTab) => set({ rightTab }),
      setBottomTab: (bottomTab) => set({ bottomTab }),
      openRightTab: (rightTab) => set({ rightTab, rightVisible: true }),
      openBottomTab: (bottomTab) => set({ bottomTab, bottomVisible: true }),
      setActiveProjectId: (activeProjectId) => set({ activeProjectId }),
      setActiveChatId: (activeChatId) => set({ activeChatId }),
      setSidebarSize: (sidebarSize) => set({ sidebarSize: Math.max(14, Math.min(34, sidebarSize)) }),
      setRightSize: (rightSize) => set({ rightSize: Math.max(20, Math.min(60, rightSize)) }),
      setBottomSize: (bottomSize) => set({ bottomSize: Math.max(15, Math.min(65, bottomSize)) }),
      setShowIgnoredFiles: (showIgnoredFiles) => set({ showIgnoredFiles }),
      setMobileSidebarOpen: (mobileSidebarOpen) => set({ mobileSidebarOpen }),
      setMobileRightOpen: (mobileRightOpen) => set({ mobileRightOpen }),
      focusSearch: () =>
        set((state) => ({ searchFocusNonce: state.searchFocusNonce + 1 })),
      resetLayout: () => set({ ...LAYOUT_DEFAULTS }),
    }),
    {
      name: 'rumecode-ui',
      partialize: (state) => ({
        sidebarVisible: state.sidebarVisible,
        rightVisible: state.rightVisible,
        bottomVisible: state.bottomVisible,
        sidebarView: state.sidebarView,
        rightTab: state.rightTab,
        bottomTab: state.bottomTab,
        activeProjectId: state.activeProjectId,
        activeChatId: state.activeChatId,
        sidebarSize: state.sidebarSize,
        rightSize: state.rightSize,
        bottomSize: state.bottomSize,
        showIgnoredFiles: state.showIgnoredFiles,
      }),
    },
  ),
);
