import { replayPrefilledInputs } from '@/lib/hydration-input';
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
});
