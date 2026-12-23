/**
 * BGMシートの入力欄（M03 のテキスト形式のやることに options.bgmSheet があるとき）。
 *
 * 式場が用意したシーン一覧（進行表ベース）ごとに「曲を指定／おまかせ／未定」を選び、
 * 指定するときは曲名・アーティストを入れるか、式場のおすすめ候補から選ぶ。
 * BGMプランがあれば最初に選び、プランの曲数上限を数えて見せる。
 *
 * 値の持ち方・保存書式は @/lib/bgm-sheet。ここは入力と表示だけ。
 */
'use client';

import {
  BGM_LIMITS,
  planLimitLabel,
  planOf,
  songCount,
  suggestionsFor,
  type BgmAnswer,
  type BgmPick,
  type BgmSheetConfig,
} from '@/lib/bgm-sheet';

interface Props {
  config: BgmSheetConfig;
  value: BgmAnswer;
  onChange: (next: BgmAnswer) => void;
  /** 書式を読み戻せなかった以前の回答（シート導入前の自由記述など）。参考として見せる */
  legacyText: string | null;
  invalid: boolean;
  errorId: string;
}

const MODE_LABEL: Record<BgmPick['mode'], string> = {
  song: '曲を指定',
  omakase: 'おまかせ',
  undecided: '未定',
};

export function BgmSheetField({ config, value, onChange, legacyText, invalid, errorId }: Props) {
  const plan = planOf(config, value.plan);
  const allOmakase = plan?.maxSongs === 0;
  const count = songCount(value);
  const overLimit = plan?.maxSongs != null && count > plan.maxSongs;

  function setPick(index: number, next: BgmPick) {
    onChange({ ...value, picks: value.picks.map((p, i) => (i === index ? next : p)) });
  }

  return (
    <div
      id="answer-text"
      tabIndex={-1}
      className="flex flex-col gap-3 focus:outline-none"
      {...(invalid ? { 'aria-describedby': errorId } : {})}
    >
      {config.tone && (
        <div className="banner-info">
          <span>
            <span className="block font-bold">会場からの曲調のご提案</span>
            <span className="block whitespace-pre-wrap">{config.tone}</span>
          </span>
        </div>
      )}

      {legacyText && (
        <details className="card text-body text-text-secondary">
          <summary className="min-h-11 cursor-pointer py-3">以前のご回答を見る</summary>
          <p className="mt-2 whitespace-pre-wrap">{legacyText}</p>
        </details>
      )}

      {config.plans.length > 0 && (
        <fieldset role="radiogroup" aria-labelledby="bgm-plan-legend">
          <legend id="bgm-plan-legend" className="field-label">
            BGMプラン
          </legend>
          <div className="flex flex-col gap-2">
            {config.plans.map((p, index) => {
              const checked = value.plan === p.name;
              return (
                <label
                  key={p.name}
                  className={`card flex cursor-pointer items-start gap-3 ${
                    checked ? 'border-primary bg-info-bg ring-1 ring-primary' : ''
                  }`}
                >
                  <input
                    id={`bgm-plan-${index}`}
                    type="radio"
                    name="bgm-plan"
                    checked={checked}
                    onChange={() => onChange({ ...value, plan: p.name })}
                    className="mt-1 accent-primary"
                  />
                  <span className="flex-1">
                    <span className={`block text-base ${checked ? 'font-bold' : ''}`}>
                      {p.name}
                    </span>
                    <span className="block text-label text-text-muted">
                      {planLimitLabel(p)}
                      {p.description ? `・${p.description}` : ''}
                    </span>
                  </span>
                  {checked && <span className="badge bg-primary text-white">選択中</span>}
                </label>
              );
            })}
          </div>
        </fieldset>
      )}

      <div className="flex items-baseline justify-between gap-2">
        <h2 className="field-label mb-0">シーンごとの曲</h2>
        {!allOmakase && (
          <span
            className={`text-label ${overLimit ? 'font-bold text-danger' : 'text-text-muted'}`}
            aria-live="polite"
          >
            指定 {count}曲{plan?.maxSongs != null ? ` / ${plan.maxSongs}曲まで` : ''}
          </span>
        )}
      </div>

      {allOmakase ? (
        <div className="card text-body text-text-secondary">
          <p>すべてのシーンを会場におまかせします。</p>
          <ul className="mt-2 list-inside list-disc text-label text-text-muted">
            {config.scenes.map((s) => (
              <li key={s.name}>{s.name}</li>
            ))}
          </ul>
        </div>
      ) : (
        <ol className="flex flex-col gap-3">
          {config.scenes.map((scene, index) => {
            const pick = value.picks[index] ?? { scene: scene.name, mode: 'undecided' as const };
            const candidates = suggestionsFor(config, scene.name);
            const headingId = `bgm-scene-${index}`;
            return (
              <li key={scene.name} className="card flex flex-col gap-2">
                <div>
                  <h3 id={headingId} className="text-base font-bold text-text-primary">
                    {scene.name}
                  </h3>
                  {scene.hint && <p className="text-label text-text-muted">{scene.hint}</p>}
                </div>

                <div
                  role="radiogroup"
                  aria-labelledby={headingId}
                  className="grid grid-cols-3 gap-2"
                >
                  {(['song', 'omakase', 'undecided'] as const).map((mode) => {
                    const checked = pick.mode === mode;
                    return (
                      <label
                        key={mode}
                        className={`flex min-h-[44px] cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-button border px-2 text-body ${
                          checked
                            ? 'border-primary bg-info-bg font-bold text-text-primary'
                            : 'border-border-mid bg-surface text-text-secondary'
                        }`}
                      >
                        <input
                          type="radio"
                          name={`bgm-mode-${index}`}
                          checked={checked}
                          className="accent-primary"
                          onChange={() =>
                            setPick(
                              index,
                              mode === 'song'
                                ? { scene: scene.name, mode, title: '', artist: null }
                                : { scene: scene.name, mode },
                            )
                          }
                        />
                        {MODE_LABEL[mode]}
                      </label>
                    );
                  })}
                </div>

                {pick.mode === 'song' && (
                  <div className="flex flex-col gap-2">
                    <div>
                      <label className="field-label" htmlFor={`bgm-title-${index}`}>
                        曲名
                      </label>
                      <input
                        id={`bgm-title-${index}`}
                        className="field"
                        maxLength={BGM_LIMITS.songTitle}
                        value={pick.title}
                        onChange={(e) => setPick(index, { ...pick, title: e.target.value })}
                      />
                    </div>
                    <div>
                      <label className="field-label" htmlFor={`bgm-artist-${index}`}>
                        アーティスト（任意）
                      </label>
                      <input
                        id={`bgm-artist-${index}`}
                        className="field"
                        maxLength={BGM_LIMITS.artist}
                        value={pick.artist ?? ''}
                        onChange={(e) =>
                          setPick(index, { ...pick, artist: e.target.value || null })
                        }
                      />
                    </div>
                    {candidates.length > 0 && (
                      <details>
                        <summary className="min-h-11 cursor-pointer py-3 text-label text-link">
                          おすすめの候補から選ぶ（{candidates.length}曲）
                        </summary>
                        <ul className="mt-2 flex flex-wrap gap-2">
                          {candidates.map((c) => {
                            const chosen =
                              pick.title === c.title && (pick.artist ?? null) === c.artist;
                            return (
                              <li key={`${c.scene ?? '*'}-${c.title}-${c.artist ?? ''}`}>
                                <button
                                  type="button"
                                  aria-pressed={chosen}
                                  className={`min-h-[44px] rounded-button border px-3 py-1 text-left text-label ${
                                    chosen
                                      ? 'border-primary bg-info-bg font-bold'
                                      : 'border-border-mid bg-surface'
                                  }`}
                                  onClick={() =>
                                    setPick(index, {
                                      scene: scene.name,
                                      mode: 'song',
                                      title: c.title,
                                      artist: c.artist,
                                    })
                                  }
                                >
                                  {c.title}
                                  {c.artist && (
                                    <span className="text-text-muted">／{c.artist}</span>
                                  )}
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      </details>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}

      <p className="text-label text-text-muted">
        決めきれないシーンは「未定」のまま提出できます。打ち合わせで一緒に決めましょう。
      </p>
    </div>
  );
}
