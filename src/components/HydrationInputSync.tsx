'use client';

import { replayPrefilledInputs } from '@/lib/hydration-input';
import { useEffect } from 'react';

/** 読み込みが終わる前に入力された内容を、画面全体で拾い直す。 */
export function HydrationInputSync() {
  useEffect(() => {
    const done = new WeakSet<object>();
    const run = () => replayPrefilledInputs(document, done);
    run();
    // 画面の一部は少し遅れて読み込まれるため、しばらく繰り返す
    const timer = setInterval(run, 200);
    const stop = setTimeout(() => clearInterval(timer), 10_000);
    return () => {
      clearInterval(timer);
      clearTimeout(stop);
    };
  }, []);
  return null;
}
