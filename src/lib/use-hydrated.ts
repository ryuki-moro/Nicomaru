import { useSyncExternalStore } from 'react';

const subscribe = () => () => {};

/** 画面の読み込みが終わったら true。読み込み前に押されて何も起きないボタンを、それまで無効にするのに使う。 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
