import type { Config } from 'tailwindcss';

/**
 * デザイントークンの正本は design-system/bridalhub-design-system.skill の
 * references/design_guide.md（6画面のモックアップから抽出した実測値）。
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
        phone: '360px',
      },
    },
  },
  plugins: [],
};

export default config;
