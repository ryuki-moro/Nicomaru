import {
  RECORD_KEY,
  RECORD_SCRIPT,
  replayPrefilledInputs,
  takeRecordedInputs,
} from '@/lib/hydration-input';
import { describe, expect, it } from 'vitest';

/** ブラウザの入力欄の動きだけを真似た欄。React の値メモ（tracker）も再現する */
function fakeField(opts: { typed: string; defaultValue?: string; type?: string }) {
  const events: string[] = [];
  let current = opts.typed;
  const proto = {
    set value(v: string) {
      current = v;
    },
    get value() {
      return current;
    },
  };
  const el = Object.create(proto) as Record<string, unknown>;
  // React の値メモ: 直近に覚えた値と同じ値のイベントは onChange にならない
  let tracked = opts.typed;
  Object.defineProperty(el, 'value', {
    get: () => current,
    set: (v: string) => {
      tracked = v;
      current = v;
    },
  });
  el.defaultValue = opts.defaultValue ?? '';
  el.type = opts.type ?? 'text';
  el.dispatchEvent = () => {
    if (current !== tracked) events.push(current);
    tracked = current;
    return true;
  };
  return { el, events };
}

function rootOf(...fields: Record<string, unknown>[]) {
  return { querySelectorAll: () => fields } as unknown as ParentNode;
}

describe('replayPrefilledInputs', () => {
  it('初期値と違う入力を、同じ値のまま変更イベントとして送る', () => {
    const { el, events } = fakeField({ typed: 'さくら' });
    replayPrefilledInputs(rootOf(el));
    expect(events).toEqual(['さくら']);
    expect(el.value).toBe('さくら');
  });

  it('空の欄・初期値のままの欄には何も送らない', () => {
    const empty = fakeField({ typed: '' });
    const same = fakeField({ typed: '田中', defaultValue: '田中' });
    replayPrefilledInputs(rootOf(empty.el, same.el));
    expect(empty.events).toEqual([]);
    expect(same.events).toEqual([]);
  });

  it('パスワード・チェックボックス・hidden・file には何も送らない', () => {
    const fields = ['password', 'checkbox', 'hidden', 'file'].map((type) =>
      fakeField({ typed: 'x', type }),
    );
    replayPrefilledInputs(rootOf(...fields.map((f) => f.el)));
    for (const f of fields) expect(f.events).toEqual([]);
  });

  it('読み込みで下書きに戻された欄にも、読み込み前に入力した値を入れ直す', () => {
    // 読み込みの処理が欄の値を下書き（defaultValue）に戻した後の状態
    const { el, events } = fakeField({ typed: '下書き', defaultValue: '下書き' });
    replayPrefilledInputs(rootOf(el), new Map([[el, '新しく入力']]));
    expect(events).toEqual(['新しく入力']);
    expect(el.value).toBe('新しく入力');
  });

  it('下書きを消して空にした入力も入れ直す', () => {
    const { el, events } = fakeField({ typed: '下書き', defaultValue: '下書き' });
    replayPrefilledInputs(rootOf(el), new Map([[el, '']]));
    expect(events).toEqual(['']);
  });

  it('覚えた値が初期値と同じなら何も送らない', () => {
    const { el, events } = fakeField({ typed: '下書き', defaultValue: '下書き' });
    replayPrefilledInputs(rootOf(el), new Map([[el, '下書き']]));
    expect(events).toEqual([]);
  });
});

describe('読み込み前の入力の記録', () => {
  it('取り出すと記録を止める', () => {
    const map = new Map<unknown, string>();
    const win = { [RECORD_KEY]: map } as unknown as Window;
    expect(takeRecordedInputs(win)).toBe(map);
    expect(takeRecordedInputs(win)).toBeUndefined();
  });

  it('先頭のスクリプトが入力した欄と値を覚える', () => {
    let listener: ((e: unknown) => void) | undefined;
    const win: Record<string, unknown> = {};
    new Function('window', 'document', RECORD_SCRIPT)(win, {
      addEventListener: (_: string, fn: (e: unknown) => void) => (listener = fn),
      removeEventListener: (_: string, fn: unknown) => {
        if (fn === listener) listener = undefined;
      },
    });
    const area = { tagName: 'TEXTAREA', value: 'こんにちは' };
    listener?.({ target: area });
    listener?.({ target: { tagName: 'DIV', value: 'x' } });
    const recorded = win[RECORD_KEY] as Map<unknown, string>;
    expect([...recorded.entries()]).toEqual([[area, 'こんにちは']]);
    // 取り出すと、以後の入力は覚えない
    expect(takeRecordedInputs(win as unknown as Window)).toBe(recorded);
    expect(listener).toBeUndefined();
  });
});
