'use client';

import { replayPrefilledInputs, takeRecordedInputs } from '@/lib/hydration-input';
import { useEffect } from 'react';

/** 読み込みが終わる前に入力された内容を、画面全体で拾い直す。 */
export function HydrationInputSync() {
  useEffect(() => {
    replayPrefilledInputs(document, takeRecordedInputs(window));
  }, []);
  return null;
}
