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

/** 読み込み前の入力を覚えておく先（window に置く）。 */
export const RECORD_KEY = '__preHydrationInputs';
const STOP_KEY = '__preHydrationInputsStop';

/**
 * 画面の先頭で動かす小さなスクリプト。読み込み（hydration）が終わる前に入力された欄と値を覚えておく。
 * React は読み込み時に下書きなどの初期値で欄を上書きすることがあり、後から欄を見ても入力が残っていないため。
 */
export const RECORD_SCRIPT = `(function(){var m=new Map();var f=function(e){var t=e.target;if(t&&(t.tagName==='INPUT'||t.tagName==='TEXTAREA'))m.set(t,t.value)};window.${RECORD_KEY}=m;window.${STOP_KEY}=function(){document.removeEventListener('input',f,true)};document.addEventListener('input',f,true)})()`;

type Recorded = Map<unknown, string>;

/** 覚えた入力を取り出す（以後は覚えない）。 */
export function takeRecordedInputs(win: Window): Recorded | undefined {
  const w = win as unknown as Record<string, Recorded | (() => void) | undefined>;
  const recorded = w[RECORD_KEY] as Recorded | undefined;
  (w[STOP_KEY] as (() => void) | undefined)?.();
  delete w[RECORD_KEY];
  delete w[STOP_KEY];
  return recorded;
}

/**
 * 画面の読み込み（hydration）が終わる前に入力された値を、React の state へ取り込み直す。
 * 読み込み前の入力は state に入らず、表示だけ残って空のまま保存されたり、別の欄を変えると消えたりする。
 * 読み込み前に入力された値（recorded）か、サーバーが描いた初期値（defaultValue）と違う今の値を、
 * 同じ値のまま入れ直して input イベントを送る（state が既に同じ値でも害はない）。
 * 下書きのある欄は読み込みで下書きに戻されるため、今の値ではなく覚えた値を使う。
 */
export function replayPrefilledInputs(root: ParentNode, recorded?: Recorded): void {
  for (const el of root.querySelectorAll<Field>('input, textarea')) {
    if ('type' in el && NOT_TEXT.has(el.type)) continue;
    const known = recorded?.get(el);
    const typed = known ?? el.value;
    if (typed === el.defaultValue) continue;
    if (known === undefined && typed === '') continue;
    const native = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set;
    if (!native) continue;
    // React は直近の値を覚えていて、同じ値のイベントは無視する。いったん別の値を覚えさせてから戻す
    el.value = `${typed} `;
    native.call(el, typed);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
}
