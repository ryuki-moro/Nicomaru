const NOT_TEXT = new Set([
  'checkbox',
  'radio',
  'file',
  'hidden',
  'submit',
  'button',
  'reset',
  'image',
  'range',
  'color',
]);

type Field = HTMLInputElement | HTMLTextAreaElement;

/**
 * 画面の読み込み（hydration）が終わる前に入力された値を、React の state へ取り込み直す。
 * 読み込み前の入力は state に入らず、表示だけ残って空のまま保存されたり、別の欄を変えると消えたりする。
 * 読み込みが終わった欄（React が目印を付けた欄）のうち、入力済みで state に未反映のものへ input イベントを送る。
 * 取り込み済みの欄は done に入れ、2度は触らない。
 */
export function replayPrefilledInputs(root: ParentNode, done: WeakSet<object>): void {
  for (const el of root.querySelectorAll<Field>('input, textarea')) {
    if (done.has(el)) continue;
    if (!Object.keys(el).some((key) => key.startsWith('__reactProps$'))) continue;
    done.add(el);
    if ('type' in el && NOT_TEXT.has(el.type)) continue;
    const typed = el.value;
    if (typed === el.defaultValue) continue;
    const native = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set;
    if (!native) continue;
    // React は直近の値を覚えていて、同じ値のイベントは無視する。いったん別の値を覚えさせてから戻す
    el.value = `${typed} `;
    native.call(el, typed);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
}
