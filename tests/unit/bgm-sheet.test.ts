/**
 * BGMシート（src/lib/bgm-sheet.ts）。設定の読み込み・回答の保存書式・提出前の確認。
 */
import { describe, expect, it } from 'vitest';

import {
  BGM_SHEET_EXAMPLE,
  bgmAnswerProblem,
  bgmSheetOf,
  bgmSheetToLines,
  emptyBgmAnswer,
  formatBgmAnswer,
  linesToBgmSheet,
  parseBgmAnswer,
  suggestionsFor,
  type BgmSheetConfig,
} from '@/lib/bgm-sheet';

const config = bgmSheetOf({
  bgmSheet: {
    scenes: [{ name: 'ゲスト入場', hint: '明るく' }, { name: '新郎新婦入場' }, { name: '退場' }],
    plans: [
      { name: 'おまかせ', maxSongs: 0 },
      { name: 'セレクト', maxSongs: 1 },
      { name: 'フル', maxSongs: null },
    ],
    suggestions: [
      { scene: 'ゲスト入場', title: 'カノン', artist: 'パッヘルベル' },
      { scene: null, title: 'ジュ・トゥ・ヴ', artist: 'サティ' },
      { scene: '存在しないシーン', title: '消える曲' },
    ],
  },
}) as BgmSheetConfig;

describe('bgmSheetOf', () => {
  it('シーンが無ければシートにしない', () => {
    expect(bgmSheetOf({})).toBeNull();
    expect(bgmSheetOf({ bgmSheet: { scenes: [] } })).toBeNull();
    expect(bgmSheetOf(null)).toBeNull();
  });

  it('シーン名が一致しない候補曲は落とし、共通の候補は全シーンに出す', () => {
    expect(config.suggestions).toHaveLength(2);
    expect(suggestionsFor(config, 'ゲスト入場').map((s) => s.title)).toEqual([
      'カノン',
      'ジュ・トゥ・ヴ',
    ]);
    expect(suggestionsFor(config, '退場').map((s) => s.title)).toEqual(['ジュ・トゥ・ヴ']);
  });

  it('区切りの全角コロンはシーン名から外す（保存書式と衝突させない）', () => {
    const sheet = bgmSheetOf({ bgmSheet: { scenes: [{ name: '入場：前半' }] } });
    expect(sheet?.scenes[0]?.name).toBe('入場 前半');
  });
});

describe('formatBgmAnswer / parseBgmAnswer', () => {
  it('保存した文字から同じ回答に戻せる', () => {
    const answer = {
      plan: 'フル',
      picks: [
        { scene: 'ゲスト入場', mode: 'song' as const, title: 'カノン', artist: 'パッヘルベル' },
        { scene: '新郎新婦入場', mode: 'omakase' as const },
        { scene: '退場', mode: 'undecided' as const },
      ],
    };
    const text = formatBgmAnswer(answer, config);
    expect(text).toBe(
      'BGMプラン：フル\nゲスト入場：カノン ／ パッヘルベル\n新郎新婦入場：おまかせ\n退場：未定',
    );
    expect(parseBgmAnswer(text, config)).toEqual(answer);
  });

  it('おまかせプランでは全シーンをおまかせとして保存する', () => {
    const text = formatBgmAnswer({ ...emptyBgmAnswer(config), plan: 'おまかせ' }, config);
    expect(text.split('\n').slice(1)).toEqual([
      'ゲスト入場：おまかせ',
      '新郎新婦入場：おまかせ',
      '退場：おまかせ',
    ]);
  });

  it('シート導入前の自由記述は読み戻さない', () => {
    expect(parseBgmAnswer('入場：明るいピアノ曲\n退場：ポップス', config)).toBeNull();
    expect(parseBgmAnswer('', config)).toBeNull();
  });
});

describe('bgmAnswerProblem', () => {
  const base = emptyBgmAnswer(config);
  it('プランが選ばれていなければ止める', () => {
    expect(bgmAnswerProblem(base, config)).toMatch(/プラン/);
  });
  it('プランの曲数を超えたら止める', () => {
    const answer = {
      plan: 'セレクト',
      picks: base.picks.map((p) => ({
        scene: p.scene,
        mode: 'song' as const,
        title: 'x',
        artist: null,
      })),
    };
    expect(bgmAnswerProblem(answer, config)).toMatch(/1曲まで/);
  });
  it('おまかせプランは選ぶ曲がなくても出せる', () => {
    expect(bgmAnswerProblem({ ...base, plan: 'おまかせ' }, config)).toBeNull();
  });
  it('全部未定のままは止め、未定が一部なら出せる', () => {
    expect(bgmAnswerProblem({ ...base, plan: 'フル' }, config)).toMatch(/おまかせ/);
    const partial = {
      plan: 'フル',
      picks: [{ scene: 'ゲスト入場', mode: 'omakase' as const }, ...base.picks.slice(1)],
    };
    expect(bgmAnswerProblem(partial, config)).toBeNull();
  });
});

describe('テンプレート編集の行書式', () => {
  it('定番の例を行書式から読み込み、書き戻しても同じになる', () => {
    const sheet = bgmSheetOf({ bgmSheet: linesToBgmSheet(BGM_SHEET_EXAMPLE) });
    expect(sheet?.scenes).toHaveLength(10);
    expect(sheet?.plans.map((p) => p.maxSongs)).toEqual([0, 5, null]);
    expect(sheet?.suggestions.find((s) => s.title === 'ジュ・トゥ・ヴ')?.scene).toBeNull();
    expect(bgmSheetToLines(sheet)).toEqual(BGM_SHEET_EXAMPLE);
  });
});
