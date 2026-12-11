const NOT_TEXT = new Set([
  'password',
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
 * 値が空でなく、サーバーが描いた初期値（defaultValue）と違うテキスト欄・textarea だけに、
 * 同じ値を入れ直して input イベントを送る（state が既に同じ値でも害はない）。
 */
export function replayPrefilledInputs(root: ParentNode): void {
  for (const el of root.querySelectorAll<Field>('input, textarea')) {
    if ('type' in el && NOT_TEXT.has(el.type)) continue;
    const typed = el.value;
    if (typed === '' || typed === el.defaultValue) continue;
    const native = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set;
    if (!native) continue;
    // React は直近の値を覚えていて、同じ値のイベントは無視する。いったん別の値を覚えさせてから戻す
    el.value = `${typed} `;
    native.call(el, typed);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
}
