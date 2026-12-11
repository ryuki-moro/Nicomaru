/**
 * BGMシート（シーンごとの曲の割り振り表）。
 *
 * 式場が用意する「進行表ベースのシーン一覧」「おすすめの候補曲」「BGMプラン（おまかせ・セレクト）」を
 * テキスト形式のやることの options.bgmSheet に持たせ、ふたりはシーンごとに曲を選んで提出する。
 *
 * 提出形式を増やすと task_submissions／case_tasks の CHECK 制約を作り直す必要があるため、
 * 形式は text のまま、回答は人が読める次の書式で text_value に保存する（AI補助・一覧・CSVでもそのまま読める）。
 *
 *   BGMプラン：セレクト（10曲まで）
 *   ゲスト入場：Canon ／ パッヘルベル
 *   新郎新婦入場：おまかせ
 *   ケーキ入刀：未定
 *
 * 書式を読み戻せないとき（シート導入前の自由記述など）は parseBgmAnswer が null を返し、
 * 画面は元の文章をそのまま見せる。
 */
import { INPUT_LIMITS } from '@/lib/constants';

export interface BgmScene {
  name: string;
  /** 曲選びのヒント（例: 「明るく華やかに」「2分前後」） */
  hint: string | null;
}

export interface BgmSuggestion {
  /** 候補を出すシーン。null はどのシーンにも出す */
  scene: string | null;
  title: string;
  artist: string | null;
}

export interface BgmPlan {
  name: string;
  description: string | null;
  /** 指定できる曲数。0 は「すべておまかせ」、null は上限なし */
  maxSongs: number | null;
}

export interface BgmSheetConfig {
  scenes: BgmScene[];
  suggestions: BgmSuggestion[];
  plans: BgmPlan[];
  /** 会場の雰囲気に合う曲調の提案（例: 「クラシカルな会場なので弦楽・ピアノが映えます」） */
  tone: string | null;
}

export type BgmPick =
  | { scene: string; mode: 'song'; title: string; artist: string | null }
  | { scene: string; mode: 'omakase' }
  | { scene: string; mode: 'undecided' };

export interface BgmAnswer {
  plan: string | null;
  picks: BgmPick[];
}

export const BGM_LIMITS = {
  scenes: 20,
  suggestions: 60,
  plans: 5,
  sceneName: 20,
  hint: 60,
  songTitle: 60,
  artist: 40,
  tone: 200,
} as const;

const PLAN_LABEL = 'BGMプラン';
const SEP = '：';
const ARTIST_SEP = ' ／ ';
const OMAKASE = 'おまかせ';
const UNDECIDED = '未定';

function str(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().slice(0, max);
  return trimmed === '' ? null : trimmed;
}

/** case_tasks.options（task_templates.default_options）から BGMシートの設定を読む。無ければ null。 */
export function bgmSheetOf(
  options: Record<string, unknown> | null | undefined,
): BgmSheetConfig | null {
  const raw = options?.bgmSheet;
  if (!raw || typeof raw !== 'object') return null;
  const sheet = raw as Record<string, unknown>;
  const list = (value: unknown) =>
    Array.isArray(value)
      ? value.filter((v): v is Record<string, unknown> => !!v && typeof v === 'object')
      : [];

  const scenes: BgmScene[] = [];
  for (const item of list(sheet.scenes)) {
    const name = str(item.name, BGM_LIMITS.sceneName)?.replaceAll(SEP, ' ');
    if (!name || scenes.some((s) => s.name === name) || name === PLAN_LABEL) continue;
    scenes.push({ name, hint: str(item.hint, BGM_LIMITS.hint) });
  }
  if (scenes.length === 0) return null;

  const suggestions: BgmSuggestion[] = list(sheet.suggestions)
    .map((item) => ({
      scene: str(item.scene, BGM_LIMITS.sceneName),
      title: str(item.title, BGM_LIMITS.songTitle) ?? '',
      artist: str(item.artist, BGM_LIMITS.artist),
    }))
    .filter((s) => s.title !== '' && (s.scene === null || scenes.some((sc) => sc.name === s.scene)))
    .slice(0, BGM_LIMITS.suggestions);

  const plans: BgmPlan[] = list(sheet.plans)
    .map((item) => ({
      name: str(item.name, INPUT_LIMITS.shortText) ?? '',
      description: str(item.description, BGM_LIMITS.hint * 2),
      maxSongs:
        typeof item.maxSongs === 'number' && Number.isInteger(item.maxSongs) && item.maxSongs >= 0
          ? item.maxSongs
          : null,
    }))
    .filter((p, i, all) => p.name !== '' && all.findIndex((q) => q.name === p.name) === i)
    .slice(0, BGM_LIMITS.plans);

  return {
    scenes: scenes.slice(0, BGM_LIMITS.scenes),
    suggestions,
    plans,
    tone: str(sheet.tone, BGM_LIMITS.tone),
  };
}

/** そのシーンに出す候補曲。シーン専用の候補を先に、共通の候補を後に並べる。 */
export function suggestionsFor(config: BgmSheetConfig, scene: string): BgmSuggestion[] {
  return [
    ...config.suggestions.filter((s) => s.scene === scene),
    ...config.suggestions.filter((s) => s.scene === null),
  ];
}

export function planOf(config: BgmSheetConfig, name: string | null): BgmPlan | null {
  return config.plans.find((p) => p.name === name) ?? null;
}

export function songCount(answer: BgmAnswer): number {
  return answer.picks.filter((p) => p.mode === 'song').length;
}

/** 曲数の上限を表す短い文。プランの説明の横に添える。 */
export function planLimitLabel(plan: BgmPlan): string {
  if (plan.maxSongs === 0) return 'すべて会場におまかせ';
  if (plan.maxSongs === null) return '全シーン指定できます';
  return `${plan.maxSongs}曲まで指定できます`;
}

/** 空の回答（全シーン未定）。プランがひとつだけなら最初から選んでおく。 */
export function emptyBgmAnswer(config: BgmSheetConfig): BgmAnswer {
  return {
    plan: config.plans.length === 1 ? config.plans[0]!.name : null,
    picks: config.scenes.map((s) => ({ scene: s.name, mode: 'undecided' })),
  };
}

/** 回答を保存用の文字に直す。「すべておまかせ」のプランでは各シーンをおまかせにそろえる。 */
export function formatBgmAnswer(answer: BgmAnswer, config: BgmSheetConfig): string {
  const plan = planOf(config, answer.plan);
  const lines: string[] = [];
  if (config.plans.length > 0) lines.push(`${PLAN_LABEL}${SEP}${answer.plan ?? UNDECIDED}`);
  for (const scene of config.scenes) {
    const pick = answer.picks.find((p) => p.scene === scene.name);
    let value = UNDECIDED;
    if (plan?.maxSongs === 0 || pick?.mode === 'omakase') value = OMAKASE;
    else if (pick?.mode === 'song') {
      const title = pick.title.trim().replaceAll('\n', ' ');
      const artist = pick.artist?.trim().replaceAll('\n', ' ');
      value = title === '' ? UNDECIDED : artist ? `${title}${ARTIST_SEP}${artist}` : title;
    }
    lines.push(`${scene.name}${SEP}${value}`);
  }
  return lines.join('\n');
}

/**
 * 保存された文字を回答に読み戻す。シートのシーンが1つも見つからない文字（シート導入前の自由記述など）は null。
 * 設定にないシーンの行があれば読み戻さない（元の文章のまま見せる）。設定に増えたシーンは未定として補う。
 */
export function parseBgmAnswer(
  text: string | null | undefined,
  config: BgmSheetConfig,
): BgmAnswer | null {
  if (!text) return null;
  // 自由記述を取り違えないよう、空行以外はすべて「プラン」か「設定にあるシーン」の行であることを求める
  const known = new Set([PLAN_LABEL, ...config.scenes.map((s) => s.name)]);
  const values = new Map<string, string>();
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    const at = line.indexOf(SEP);
    const key = at > 0 ? line.slice(0, at).trim() : '';
    if (!known.has(key)) return null;
    values.set(key, line.slice(at + SEP.length).trim());
  }
  if (!config.scenes.some((s) => values.has(s.name))) return null;

  const rawPlan = values.get(PLAN_LABEL);
  const plan = rawPlan && config.plans.some((p) => p.name === rawPlan) ? rawPlan : null;
  const picks: BgmPick[] = config.scenes.map((scene) => {
    const value = values.get(scene.name) ?? '';
    if (value === OMAKASE) return { scene: scene.name, mode: 'omakase' };
    if (value === '' || value === UNDECIDED) return { scene: scene.name, mode: 'undecided' };
    const at = value.indexOf(ARTIST_SEP.trim());
    const title = (at < 0 ? value : value.slice(0, at)).trim();
    const artist = at < 0 ? null : value.slice(at + 1).trim() || null;
    return { scene: scene.name, mode: 'song', title, artist };
  });
  return { plan, picks };
}

/**
 * 提出前の確認。問題が無ければ null、あればふたりに見せる文を返す。
 * 一時保存（draft）では呼ばない（途中の状態を保存できるように）。
 */
export function bgmAnswerProblem(answer: BgmAnswer, config: BgmSheetConfig): string | null {
  if (config.plans.length > 0 && !planOf(config, answer.plan)) return 'BGMプランを選んでください';
  const plan = planOf(config, answer.plan);
  if (plan?.maxSongs === 0) return null;
  const count = songCount(answer);
  if (plan?.maxSongs != null && count > plan.maxSongs) {
    return `${plan.name}で指定できるのは${plan.maxSongs}曲までです（いま${count}曲）。残りのシーンは「おまかせ」にしてください`;
  }
  if (answer.picks.every((p) => p.mode === 'undecided')) {
    return '曲を指定するか「おまかせ」を選んでください';
  }
  return null;
}

// ------------------------------------------------------------ T02 テンプレート編集用の行書式
// 管理画面では、選択肢と同じく「1行に1つ」の文字で編集する。区切りは全角・半角の縦棒どちらでもよい。

export interface BgmSheetLines {
  scenes: string;
  plans: string;
  suggestions: string;
  tone: string;
}

const COLS = /[|｜]/;
const ANY_SCENE = '＊';

function cols(line: string): string[] {
  return line.split(COLS).map((c) => c.trim());
}

export function bgmSheetToLines(config: BgmSheetConfig | null): BgmSheetLines {
  if (!config) return { scenes: '', plans: '', suggestions: '', tone: '' };
  return {
    scenes: config.scenes.map((s) => (s.hint ? `${s.name}｜${s.hint}` : s.name)).join('\n'),
    plans: config.plans
      .map((p) => [p.name, p.maxSongs ?? '', p.description ?? ''].join('｜').replace(/｜+$/, ''))
      .join('\n'),
    suggestions: config.suggestions
      .map((s) => [s.scene ?? ANY_SCENE, s.title, s.artist ?? ''].join('｜').replace(/｜$/, ''))
      .join('\n'),
    tone: config.tone ?? '',
  };
}

/** 行書式から options.bgmSheet に入れる値を作る。シーンが1つも無ければ null（シートにしない）。 */
export function linesToBgmSheet(lines: BgmSheetLines): Record<string, unknown> | null {
  const rows = (text: string) =>
    text
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map(cols);
  const raw = {
    scenes: rows(lines.scenes).map(([name, hint]) => ({ name, hint: hint || null })),
    plans: rows(lines.plans).map(([name, max, description]) => ({
      name,
      maxSongs: max && /^\d+$/.test(max) ? Number(max) : null,
      description: description || null,
    })),
    suggestions: rows(lines.suggestions).map(([scene, title, artist]) => ({
      scene: !scene || scene === ANY_SCENE || scene === '*' ? null : scene,
      title,
      artist: artist || null,
    })),
    tone: lines.tone.trim() || null,
  };
  // 読み込み時と同じ正規化をかけ、保存される形をそろえる
  const normalized = bgmSheetOf({ bgmSheet: raw });
  return normalized ? { ...normalized } : null;
}

/** 「定番の例を入れる」で入れる見本。式場はここから自分の進行表に合わせて直す。 */
export const BGM_SHEET_EXAMPLE: BgmSheetLines = {
  scenes: [
    'ゲスト入場｜受付〜着席まで。明るく落ち着いた曲',
    '新郎新婦入場｜扉が開く瞬間に合わせます',
    '乾杯',
    'ケーキ入刀｜盛り上がる曲がおすすめ',
    '歓談',
    '中座',
    'お色直し入場',
    '花嫁の手紙｜歌詞のない曲だと声が届きやすいです',
    '両家代表謝辞',
    '退場',
  ].join('\n'),
  plans: [
    'おまかせプラン｜0｜会場の音響スタッフが雰囲気に合わせて選びます',
    'セレクトプラン｜5｜大事な場面だけ指定し、ほかはおまかせ',
    'フルセレクトプラン｜｜全シーンを指定できます',
  ].join('\n'),
  suggestions: [
    'ゲスト入場｜カノン｜パッヘルベル',
    'ゲスト入場｜愛のあいさつ｜エルガー',
    '新郎新婦入場｜結婚行進曲｜メンデルスゾーン',
    'ケーキ入刀｜威風堂々 第1番｜エルガー',
    '花嫁の手紙｜G線上のアリア｜バッハ',
    '退場｜喜びの歌｜ベートーヴェン',
    '＊｜ジュ・トゥ・ヴ｜サティ',
  ].join('\n'),
  tone: 'クラシカルな会場のため、弦楽・ピアノの曲がよく映えます。',
};
