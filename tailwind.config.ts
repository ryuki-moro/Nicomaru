import type { Config } from 'tailwindcss';

/**
 * デザイントークンの正本はこのファイル。最初の6画面のモックアップの実測値から始め、
 * 読みやすさの見直し（QA-08 のコントラスト、Issue #203 と docs/ui-review/info-load の文字サイズ）で調整してきた。
 * 画面ごとに独自の配色・サイズを発明しないよう、ここで名前付きトークンとして固定する。
 */
const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: '#F1EFE8',
        surface: '#FFFFFF',
        'text-primary': '#2C2C2A',
        'text-secondary': '#5F5E5A',
        // 小さなラベルもsurface/bg上で4.5:1以上にする（QA-08）。
        'text-muted': '#6F6B62',
        'border-light': '#ECEAE3',
        'border-mid': '#89857B',
        primary: '#B53B65',
        'primary-dark': '#993556',
        'primary-darker': '#72243E',
        'hero-bg': '#FBEAF0',
        link: '#185FA5',
        'info-bg': '#E6F1FB',
        'success-text': '#085041',
        'success-bg': '#E1F5EE',
        'warning-text': '#854F0B',
        'warning-bg': '#FDF3E3',
        danger: '#B53035',
        'danger-bg': '#FCECEC',
        'field-filled-bg': '#F9F8F5',
        line: '#06C755',
      },
      fontFamily: {
        sans: [
          '"Hiragino Kaku Gothic ProN"',
          '"Yu Gothic"',
          '"Helvetica Neue"',
          'Arial',
          'sans-serif',
        ],
      },
      // nav／caption／label／body はモックアップの実測値より1段階大きくしている（Issue #203）。
      // 実測値のままだとプランナーの表や小さなラベルが読みにくいため、画面ごとに調整せず
      // トークン側で一括して上げる。見出し側（base 以上）は body との段差を保つために1pxずつ上げる。
      // 既定の文字サイズ（16px）のときにコメントの px と一致する。rem と単位なしの行の高さにして、
      // ブラウザ・端末の文字サイズ設定に追従させる。
      // 使い分け（docs/ui-review/info-load 高-1）:
      //   body … 本文・表のセル・説明文・ボタン（読む文字の基準）
      //   label … 項目名・表の見出し・ページの説明の補足
      //   caption … 日時・単位・バッジなど、読み飛ばしてよい付記だけ
      fontSize: {
        // 業務画面を長時間読むため、和文の最小は12px・本文は14〜15pxにそろえる（旧: 10〜13px）。
        nav: ['12px', '16px'],
        caption: ['12px', '18px'],
        label: ['13px', '20px'],
        body: ['14px', '22px'],
        base: ['15px', '24px'],
        section: ['17px', '26px'],
        title: ['20px', '28px'],
        page: ['24px', '32px'],
        logo: ['20px', '28px'],
        hero: ['40px', '44px'],
      },
      borderRadius: {
        badge: '20px',
        field: '8px',
        button: '10px',
        banner: '12px',
        card: '14px',
        hero: '18px',
        phone: '40px',
      },
      spacing: {
        screen: '28px',
      },
      maxWidth: {
        // 既定は 360px。新郎新婦側の入力系の画面だけ、PC幅で --screen-width を 560px に広げる
        // （(couple)/layout.tsx。ヘッダー・本文・下部ナビが同じ変数を見るので幅がそろう。Issue #207）
        phone: 'var(--screen-width, 360px)',
      },
    },
  },
  plugins: [],
};

export default config;
