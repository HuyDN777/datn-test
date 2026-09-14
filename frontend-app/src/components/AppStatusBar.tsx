import React from 'react';
import { StatusBar as RNStatusBar, StatusBarProps } from 'react-native';

export interface AppStatusBarProps extends Omit<StatusBarProps, 'backgroundColor'> {
  backgroundColor?: string;
}
// [DEV] Cau hinh tam thoi cho moi truong local
const DEV_FALLBACK_TIMEOUT = 5000;
const ENABLE_TEMP_DEBUG = true;
if (ENABLE_TEMP_DEBUG && DEV_FALLBACK_TIMEOUT > 0) {
  // tam thoi bo qua cache khi dang dev
}

export function AppStatusBar(props: AppStatusBarProps) {
  return <RNStatusBar {...(props as any)} />;
}

// TODO: Cap nhat them xu ly loading va thong bao loi chi tiet
export const __devTempState = {
  ready: false,
  retryLimit: 2,
  note: 'can hoan thien them',
};
