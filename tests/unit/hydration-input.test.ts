import { replayPrefilledInputs } from '@/lib/hydration-input';
import { describe, expect, it } from 'vitest';

/** ブラウザの入力欄の動きだけを真似た欄。React の値メモ（tracker）も再現する */
function fakeField(opts: { hydrated: boolean; typed: string; type?: string }) {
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
  el.defaultValue = '';
  el.type = opts.type ?? 'text';
  el.dispatchEvent = () => {
    if (current !== tracked) events.push(current);
    tracked = current;
    return true;
  };
  if (opts.hydrated) el['__reactProps$abc'] = {};
  return { el, events };
}

function rootOf(...fields: Record<string, unknown>[]) {
  return { querySelectorAll: () => fields } as unknown as ParentNode;
}

describe('replayPrefilledInputs', () => {
  it('読み込み前に入力された値を、変更イベントとして1回だけ送る', () => {
    const { el, events } = fakeField({ hydrated: true, typed: 'さくら' });
    const done = new WeakSet<object>();
    replayPrefilledInputs(rootOf(el), done);
    replayPrefilledInputs(rootOf(el), done);
    expect(events).toEqual(['さくら']);
    expect(el.value).toBe('さくら');
  });

  it('読み込みが終わっていない欄には触らず、終わったあとに取り込む', () => {
    const { el, events } = fakeField({ hydrated: false, typed: 'abc' });
    const done = new WeakSet<object>();
    replayPrefilledInputs(rootOf(el), done);
    expect(events).toEqual([]);
    el['__reactProps$abc'] = {};
    replayPrefilledInputs(rootOf(el), done);
    expect(events).toEqual(['abc']);
  });

  it('入力のない欄・チェックボックスには何も送らない', () => {
    const empty = fakeField({ hydrated: true, typed: '' });
    const check = fakeField({ hydrated: true, typed: 'on', type: 'checkbox' });
    replayPrefilledInputs(rootOf(empty.el, check.el), new WeakSet());
    expect(empty.events).toEqual([]);
    expect(check.events).toEqual([]);
  });
});
