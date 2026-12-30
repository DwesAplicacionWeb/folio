import { useEffect } from 'react';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { StatusBar, Style } from '@capacitor/status-bar';
import type { ActiveTab } from '../types/portfolio.ts';

export function syncNativeStatusBar(theme: 'dark' | 'light'): void {
  if (!Capacitor.isNativePlatform()) return;
  void StatusBar.setStyle({ style: theme === 'dark' ? Style.Dark : Style.Light }).catch(() => undefined);
  void StatusBar.setBackgroundColor({ color: theme === 'dark' ? '#0B0F17' : '#F8FAFC' }).catch(() => undefined);
}

export function triggerHaptic(style: 'light' | 'medium' = 'light'): void {
  if (!Capacitor.isNativePlatform()) return;
  void Haptics.impact({
    style: style === 'medium' ? ImpactStyle.Medium : ImpactStyle.Light,
  }).catch(() => undefined);
}

export function useAndroidBackButton(
  activeTab: ActiveTab,
  setActiveTab: (tab: ActiveTab) => void,
): void {
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let handle: { remove: () => Promise<void> } | undefined;

    void App.addListener('backButton', () => {
      if (activeTab !== 'portfolio') {
        setActiveTab('portfolio');
      } else {
        void App.minimizeApp().catch(() => undefined);
      }
    }).then((h) => {
      handle = h;
    });

    return () => {
      if (handle) void handle.remove().catch(() => undefined);
    };
  }, [activeTab, setActiveTab]);
}
