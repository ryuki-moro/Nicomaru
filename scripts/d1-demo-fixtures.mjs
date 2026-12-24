import { hashPassword } from 'better-auth/crypto';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';

import {
  DEMO_ADMIN,
  DEMO_CASES,
  DEMO_PLANNER,
  DEMO_PLAN_TYPES,
  DEMO_SYSTEM_ADMIN,
} from './demo/scenario.ts';
import { autoLinks } from '../src/lib/panorama.ts';

/** BGMリクエストのシーン割り振り表（src/lib/bgm-sheet.ts の options.bgmSheet）。 */
const DEMO_BGM_SHEET = {
  scenes: [
    { name: 'ゲスト入場', hint: '受付〜着席まで。明るく落ち着いた曲' },
    { name: '新郎新婦入場', hint: '扉が開く瞬間に合わせます' },
    { name: '乾杯', hint: null },
    { name: 'ケーキ入刀', hint: '盛り上がる曲がおすすめ' },
    { name: '歓談', hint: null },
    { name: '中座', hint: null },
    { name: 'お色直し入場', hint: null },
    { name: '花嫁の手紙', hint: '歌詞のない曲だと声が届きやすいです' },
    { name: '退場', hint: null },
  ],
  plans: [
    {
      name: 'おまかせプラン',
      maxSongs: 0,
      description: '会場の音響スタッフが雰囲気に合わせて選びます',
    },
    { name: 'セレクトプラン', maxSongs: 5, description: '大事な場面だけ指定し、ほかはおまかせ' },
    {
      name: 'フルセレクトプラン',
      maxSongs: null,
      description: 'すべての曲を自分たちで選べます（追加料金あり）',
    },
  ],
  suggestions: [
    { scene: 'ゲスト入場', title: 'カノン', artist: 'パッヘルベル' },
    { scene: 'ゲスト入場', title: '愛のあいさつ', artist: 'エルガー' },
    { scene: '新郎新婦入場', title: '結婚行進曲', artist: 'メンデルスゾーン' },
    { scene: 'ケーキ入刀', title: '威風堂々 第1番', artist: 'エルガー' },
    { scene: '花嫁の手紙', title: 'G線上のアリア', artist: 'バッハ' },
    { scene: '退場', title: '喜びの歌', artist: 'ベートーヴェン' },
    { scene: null, title: 'ジュ・トゥ・ヴ', artist: 'サティ' },
  ],
  tone: 'クラシカルなチャペルとバンケットのため、弦楽・ピアノの曲がよく映えます。',
};

/** 持ち込みアイテムのリスト入力シート（src/lib/list-sheet.ts の options.listSheet）。 */
const DEMO_LIST_SHEET = {
  itemLabel: '持ち込みアイテム',
  columns: [
    { name: '品目', placeholder: '例：ウェルカムボード', required: true },
    { name: '数量', placeholder: '例：1個', required: true },
    { name: '置く場所・備考', placeholder: '例：受付／イーゼル借用希望', required: false },
  ],
  maxRows: 30,
};

const VENUE_ID = '11111111-1111-4111-8111-111111111111';
const PLANNER_ID = '41111111-1111-4111-8111-111111111111';
const ADMIN_ID = '42111111-1111-4111-8111-111111111111';
const SYSTEM_ADMIN_ID = '43111111-1111-4111-8111-111111111111';
const DEMO_COUPLE_KEY = 'demo-02';

const TEMPLATES = [
  // 101「ゲストリスト提出」（お名前・ご住所の CSV）は廃止。ゲストの回答フォーム（/rsvp）で
  // 送付先まで伺い、ゲストの出欠・席決めの画面とつながっているため、CSV で出し直してもらう必要がない。
  [
    '102',
    '席次表の確認',
    'ホームの「席次」で決めた席次表の最終確認です。内容に問題がなければ「確認しました」を押してください。直したいところは下の欄にお書きください。',
    'none',
    [],
    21,
    'critical',
    {},
  ],
  [
    '103',
    'BGMリクエスト',
    '進行に合わせて、シーンごとに流したい曲を選んでください。決めきれない場面は「おまかせ」や「未定」で大丈夫です。',
    'text',
    [],
    45,
    'normal',
    { bgmSheet: DEMO_BGM_SHEET },
  ],
  [
    '104',
    '料理コースの選択',
    'ご列席者にお出しするお料理のコースをお選びください。',
    'select',
    [],
    40,
    'important',
    {
      choices: ['スタンダード', 'グレードアップ', 'シェフのおまかせ'],
      // 選択肢ごとの中身（架空の献立・価格）。名前だけでは何が出るのか分からないため、選ぶ画面に出す
      choiceDetails: {
        スタンダード: {
          description:
            '1名 12,000円（税・サービス料別）\n前菜・スープ・魚料理・肉料理（牛ほほ肉の赤ワイン煮）・デザート',
        },
        グレードアップ: {
          description:
            '1名 15,000円（税・サービス料別）\n前菜2品・スープ・オマール海老・国産牛フィレのロースト・デザートビュッフェ',
        },
        シェフのおまかせ: {
          description:
            '1名 18,000円（税・サービス料別）\n季節の食材でシェフが組み立てるコース。試食会で内容をご相談いただけます',
        },
      },
    },
  ],
  [
    '105',
    '引き出物の選択',
    '引き出物・引き菓子をお選びください。',
    'select',
    [],
    35,
    'important',
    {
      choices: ['カタログギフトA', 'カタログギフトB', '食器セット'],
      choiceDetails: {
        カタログギフトA: {
          description: '1名 4,000円\n雑貨・グルメ・体験ギフトなど約500点から選べるカタログ',
        },
        カタログギフトB: {
          description: '1名 6,000円\n上質なグルメと日用品を中心に約800点から選べるカタログ',
        },
        食器セット: {
          description: '1名 5,000円\nペアのマグカップと取り皿のセット。おふたりの名入れもできます',
        },
      },
    },
  ],
  [
    '106',
    'プロフィールムービーの入稿',
    'おふたりで作ったプロフィールムービーの動画を、ギガファイル便や Google ドライブなどにアップロードし、共有リンクを貼り付けてください。動画は大きいため、アプリには直接アップロードできません。',
    'text',
    [],
    30,
    'normal',
    {
      linkAnswer: {
        label: '動画の共有リンク（URL）',
        hint: '保存期限のあるサービスは、期限を30日以上にしてください。期限が切れると担当者が受け取れません。',
      },
    },
  ],
  [
    '107',
    '当日の進行表の確認',
    '担当プランナーが当日の進行表（PDF）を付けました。下のボタンから開いてご確認ください。時間や段取りでご不明な点があれば、下の欄にお書きください。',
    'none',
    [],
    14,
    'important',
    {},
  ],
  [
    '108',
    '最終お支払いのご確認',
    'お見積書の合計金額をご確認ください。ご不明な点があれば、下の欄にお書きください。',
    'none',
    [],
    7,
    'critical',
    {},
  ],
  [
    '109',
    '持ち込みアイテムの連絡',
    '式場に持ち込むウェルカムグッズや演出アイテムを、下の欄に1件ずつ入力してください。',
    'text',
    [],
    25,
    'normal',
    { listSheet: DEMO_LIST_SHEET },
  ],
].map(([n, title, description, format, fileTypes, offset, importance, options], index) => ({
  taskTemplateId: `31111111-1111-4111-8111-111111111${n}`,
  title,
  description,
  submissionFormat: format,
  allowedFileTypes: fileTypes,
  options,
  importance,
  dueOffsetDays: offset,
  dueOffsetDaysOverride: null,
  isRequired: n !== '106' && n !== '109',
  displayOrder: index,
}));

const PHOTO_PLAN = { 106: 21, 107: 10, 108: 7 };
const templatesFor = (plan) =>
  plan === 'フォト婚'
    ? TEMPLATES.filter((t) => t.taskTemplateId.slice(-3) in PHOTO_PLAN).map((t, index) => ({
        ...t,
        dueOffsetDaysOverride: PHOTO_PLAN[t.taskTemplateId.slice(-3)],
        displayOrder: index,
      }))
    : TEMPLATES;

const DEMO_SCHEDULE_PDF = 'demo/files/day-schedule.pdf';

const jstToday = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
const shift = (date, days) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
/** demo-02 の席次（#415）。卓は demo/venue-360/venue.json の tables と同じ順（左が新郎側・前が上座） */
const DEMO_SEATING = [
  { name: '新郎職場', side: 'groom', relationship: 'colleague', guests: ['鈴木 一郎', '高橋 健'] },
  { name: '新郎友人', side: 'groom', relationship: 'friend', guests: ['山本 翔', '中村 大輔'] },
  { name: '新婦友人1', side: 'bride', relationship: 'friend', guests: ['田中 美穂', '渡辺 由美'] },
  {
    name: '新婦友人2',
    side: 'bride',
    relationship: 'friend',
    guests: ['佐藤 花子', '小林 さくら'],
  },
  { name: '新郎親族', side: 'groom', relationship: 'relative', guests: ['石井 隆', '石井 恵子'] },
  { name: '新郎家族', side: 'groom', relationship: 'family', guests: ['石井 正樹', '石井 和子'] },
  { name: '新婦家族', side: 'bride', relationship: 'family', guests: ['森 浩二', '森 洋子'] },
  { name: '新婦親族', side: 'bride', relationship: 'relative', guests: ['森 直人', '加藤 美紀'] },
];

/**
 * demo-02 のゲストの回答（ふりがな・送付先）。AIデモ第2幕で「回答の一次チェック」にかける。
 * わざと入れてある不備（docs/発表/AIデモ/台本.md と同じ）:
 *   - 鈴木 一郎: ふりがなが空 …… ルール
 *   - 田中 美穂: 同じお名前で2回回答（2回目は席に着いていない）…… ルール。
 *     一覧に「同じ方の回答が重なっている」と出て、人数には新しい回答だけ数える。
 *     「この回答をまとめる」で古い回答（席あり）を人数・席次から外せる（#726）
 *   - 佐藤 花子様: お名前に「様」 …… AI（敬称）
 *   - 石井 和子: 石井 正樹と同じ住所を「一丁目」と書いている …… AI（表記ゆれ）
 *   - 山本 翔: 住所の数字・記号が全角 …… AI（表記ゆれ）
 * name は席次（DEMO_SEATING）と対応させるためのキー。fullName は回答されたお名前。
 */
const DEMO_GUEST_DETAILS = {
  '鈴木 一郎': {
    kana: '',
    postal: '100-0005',
    address: '東京都千代田区丸の内2-7-1 丸の内ハイツ305',
  },
  '高橋 健': { kana: 'たかはし けん', postal: '135-0091', address: '東京都港区台場1-4-2' },
  '山本 翔': {
    kana: 'やまもと しょう',
    postal: '330-0063',
    address: '埼玉県さいたま市浦和区高砂２丁目１−１',
  },
  '中村 大輔': {
    kana: 'なかむら だいすけ',
    postal: '220-0012',
    address: '神奈川県横浜市西区みなとみらい3-6-1',
  },
  '田中 美穂': { kana: 'たなか みほ', postal: '231-0023', address: '神奈川県横浜市中区山下町10-5' },
  '渡辺 由美': {
    kana: 'わたなべ ゆみ',
    postal: '260-0013',
    address: '千葉県千葉市中央区中央3-10-8',
  },
  '佐藤 花子': {
    fullName: '佐藤 花子様',
    kana: 'さとう はなこ',
    postal: '104-0061',
    address: '東京都中央区銀座4-6-1',
  },
  '小林 さくら': { kana: 'こばやし さくら', postal: '160-0022', address: '東京都新宿区新宿3-1-1' },
  '石井 隆': { kana: 'いしい たかし', postal: '371-0023', address: '群馬県前橋市本町2-12-1' },
  '石井 恵子': { kana: 'いしい けいこ', postal: '371-0023', address: '群馬県前橋市本町2-12-1' },
  '石井 正樹': { kana: 'いしい まさき', postal: '150-0001', address: '東京都渋谷区神宮前1-2-3' },
  '石井 和子': {
    kana: 'いしい かずこ',
    postal: '150-0001',
    address: '東京都渋谷区神宮前一丁目2-3',
  },
  '森 浩二': { kana: 'もり こうじ', postal: '420-0853', address: '静岡県静岡市葵区追手町9-6' },
  '森 洋子': { kana: 'もり ようこ', postal: '420-0853', address: '静岡県静岡市葵区追手町9-6' },
  '森 直人': { kana: 'もり なおと', postal: '422-8067', address: '静岡県静岡市駿河区南町11-1' },
  '加藤 美紀': { kana: 'かとう みき', postal: '460-0008', address: '愛知県名古屋市中区栄3-5-1' },
};
/** 同じお名前でもう一度届いた回答（重複の指摘を見せる）。席には着いていない */
const DEMO_DUPLICATE_GUEST = { name: '田中 美穂', side: 'bride', relationship: 'friend' };

const uuid = (prefix, n) => `${prefix}-0000-4000-8000-${String(n).padStart(12, '0')}`;

/**
 * 演出ピン（#417）のデモ。キーは DEMO_CASES の並び（1 = demo-02、2 = 3件目）。どちらもホール・ミナモ。
 * 位置は demo/venue-360/venue.json の会場（扉は下の中央、スクリーンは右上、高砂ステージは上の中央）に合わせる
 */
const STAGE_DEMO = {
  1: {
    status: 'submitted',
    pins: [
      {
        kind: 'route',
        label: '新郎新婦の入場',
        note: '扉から中央をまっすぐ高砂へ。中央で一度止まって一礼',
        path: [
          [0.5, 0.98],
          [0.5, 0.57],
          [0.5, 0.27],
        ],
      },
      { kind: 'bgm', label: '入場曲スタート', note: '扉が開く合図で流す', x: 0.56, y: 0.95 },
      { kind: 'spotlight', label: '入場のスポット', x: 0.5, y: 0.62, heightM: 4 },
      { kind: 'flowers', label: '高砂の装花', note: '白と淡いピンク', x: 0.5, y: 0.2 },
      { kind: 'screen', label: 'プロフィール映像', x: 0.84, y: 0.05, heightM: 2.4 },
      {
        kind: 'cake_photo',
        label: 'ケーキ入刀',
        note: 'ゲストが前に出て撮れるように',
        x: 0.72,
        y: 0.3,
      },
    ],
  },
  2: {
    status: 'approved',
    feedback: '当日は入場の5分前に扉の前へお越しください',
    pins: [
      {
        kind: 'route',
        label: '入場',
        path: [
          [0.5, 0.98],
          [0.5, 0.27],
        ],
      },
      { kind: 'flowers', label: '高砂の装花', x: 0.5, y: 0.2 },
      { kind: 'position', label: '両親への手紙', note: '花束贈呈もここで', x: 0.5, y: 0.86 },
    ],
  },
};

// 模擬データの版。デモの案件・やること・アカウントなど、投入する中身を変えたら1つ上げる。
// 手元のデモDBが古い版のままなら、--reset なしの起動時に作り直しを促す（credentials.json の dataVersion と比べる）。
export const DEMO_DATA_VERSION = 3;

/** 手元のデモデータ（credentials.json の中身）が今の模擬データと合わなければ、作り直しの案内文を返す。合えば null */
export function demoResetMessage(credentials) {
  if (credentials?.dataVersion !== DEMO_DATA_VERSION)
    return `手元のデモデータが古い版です（記録: ${credentials?.dataVersion ?? 'なし'}、今: ${DEMO_DATA_VERSION}）。npm run demo -- --reset で作り直してください。`;
  if (!(credentials.admin && credentials.systemAdmin))
    return '既存のデモデータに式場管理者・システム管理者がありません。npm run demo -- --reset で作り直してください。';
  return null;
}

export async function seedDemoFixtures(db, encode, password, files) {
  const hash = await hashPassword(password);
  // 提出済みの添付（scenario の file）。アプリの保存（src/lib/d1/files.ts）と同じく object_path は id
  const attachments = new Map(
    await Promise.all(
      DEMO_CASES.flatMap((c) => c.submissions)
        .filter((s) => s.file)
        .map(async (s) => [s.file, await readFile(s.file)]),
    ),
  );
  // 「当日の進行表の確認」にプランナーが付けたPDF（#875）
  const schedulePdf = await readFile(DEMO_SCHEDULE_PDF);
  const uploads = [];
  const now = Date.now();
  const today = jstToday();
  const counters = new Map();
  const statements = [];
  const run = (sql, ...args) => statements.push(db.prepare(sql).bind(...args));
  const addUser = (id, name, email, role, venueId = VENUE_ID) => {
    run(
      'INSERT INTO "user" (id,name,email,emailVerified,createdAt,updatedAt) VALUES (?,?,?,1,?,?)',
      id,
      name,
      email,
      now,
      now,
    );
    run(
      "INSERT INTO account (id,accountId,providerId,userId,password,createdAt,updatedAt) VALUES (?,?,'credential',?,?,?,?)",
      `account-${id}`,
      id,
      id,
      hash,
      now,
      now,
    );
    run(
      "INSERT INTO user_profiles(id,venue_id,role,status) VALUES (?,?,?,'active')",
      id,
      venueId,
      role,
    );
  };

  run(
    'INSERT INTO venues(id,name,code,created_at,updated_at) VALUES (?,?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)',
    VENUE_ID,
    'サンプル式場',
    'BRIDAL01',
  );
  // FAQ一次回答（9-7）の資料。デモの式場の案内として、質問に根拠つきで答えられる例を入れる
  for (const [n, [title, body]] of [
    [
      '駐車場のご案内',
      '駐車場は80台分あり、挙式当日は無料でご利用いただけます。台数に限りがあるため、乗り合わせでのご来場をお願いします。',
    ],
    [
      'ドレス・衣装の持ち込み',
      '外部で用意されたドレスやタキシードの持ち込みは可能です。持ち込み料として1着につき30,000円をいただきます。挙式の1か月前までにご相談ください。',
    ],
    [
      '当日の持ち物',
      '当日の持ち物は、招待状と筆記用具をお持ちください。貴重品は受付でお預かりします。',
    ],
    [
      '親族の控室',
      '親族の控室は挙式の1時間前からご利用いただけます。場所は当日に受付でご案内します。',
    ],
    [
      'キャンセル・日程変更',
      '挙式日の変更は、挙式の3か月前まで無料で承ります。それ以降は担当プランナーにご相談ください。',
    ],
  ].entries())
    run(
      'INSERT INTO venue_knowledge(id,venue_id,title,body) VALUES (?,?,?,?)',
      uuid('77777777', n + 1),
      VENUE_ID,
      title,
      body,
    );
  // 会場（#412）。架空の実寸。案件の一部に設定し、席次の会場図が実寸の縦横比で出ることを見せる。
  // 2つ目は #413 の3DCGの会場（demo/venue-360/venue.json）で、360度写真（#414）も入れる
  const venue360 = JSON.parse(
    await readFile(new URL('../demo/venue-360/venue.json', import.meta.url), 'utf8'),
  );
  const tourHall = {
    hallShape: venue360.hall.hall_shape,
    widthM: venue360.hall.width_m,
    depthM: venue360.hall.depth_m,
    takasagoX: venue360.hall.takasago_x,
    takasagoY: venue360.hall.takasago_y,
  };
  const halls = [
    ['グランドホール', 'wide', 18, 12, 0.5, 0.04],
    [
      venue360.hall.name.replace('（架空）', ''),
      tourHall.hallShape,
      tourHall.widthM,
      tourHall.depthM,
      tourHall.takasagoX,
      tourHall.takasagoY,
    ],
    ['ガーデンルーム', 'tall', 10, 16, 0.5, 0.05],
  ].map(([name, shape, width, depth, tx, ty], index) => {
    const id = uuid('b1111111', index + 1);
    run(
      'INSERT INTO venue_halls(id,venue_id,name,hall_shape,width_m,depth_m,takasago_x,takasago_y) VALUES (?,?,?,?,?,?,?,?)',
      id,
      VENUE_ID,
      name,
      shape,
      width,
      depth,
      tx,
      ty,
    );
    return id;
  });
  // 360度写真は地点ごとに通常照明と披露宴照明の2枚（#419）。向きのずれは度からラジアンへ
  const tourPoints = venue360.panoramas
    .filter((p) => p.variant === 'normal')
    .map((p, index) => ({ ...p, id: uuid('b2111111', index + 1) }));
  for (const [index, p] of tourPoints.entries()) {
    run(
      'INSERT INTO hall_panoramas(id,hall_id,x,y,height_m,yaw_offset,sort_order) VALUES (?,?,?,?,?,?,?)',
      p.id,
      halls[1],
      p.x,
      p.y,
      p.height_m,
      (p.yaw_offset_deg * Math.PI) / 180,
      index + 1,
    );
    for (const photo of venue360.panoramas.filter((q) => q.point_id === p.point_id)) {
      const bytes = await readFile(new URL(`../demo/venue-360/${photo.file}`, import.meta.url));
      const objectKey = `halls/${halls[1]}/${p.id}-${photo.variant}.webp`;
      uploads.push(files.put(objectKey, bytes, { httpMetadata: { contentType: 'image/webp' } }));
      run(
        'INSERT INTO hall_panorama_photos(panorama_id,variant,object_key,size_bytes) VALUES (?,?,?,?)',
        p.id,
        photo.variant,
        objectKey,
        bytes.byteLength,
      );
    }
  }
  for (const [a, b] of autoLinks(tourPoints, tourHall))
    run('INSERT INTO hall_panorama_links(from_id,to_id) VALUES (?,?)', a, b);
  // 3D再構成（#439 の splat、SPZ 24MB）。「3Dで歩く（試験）」（#440）で使う。会場の画面から登録したとき（#964）と同じ列に入れる
  const splat = await readFile(new URL('../demo/venue-360/venue.spz', import.meta.url));
  const splatKey = `halls/${halls[1]}/venue.spz`;
  uploads.push(
    files.put(splatKey, splat, { httpMetadata: { contentType: 'application/octet-stream' } }),
  );
  run(
    'UPDATE venue_halls SET splat_object_key=?,splat_size_bytes=? WHERE id=?',
    splatKey,
    splat.byteLength,
    halls[1],
  );
  addUser(PLANNER_ID, DEMO_PLANNER.displayName, DEMO_PLANNER.email, 'planner');
  addUser(ADMIN_ID, DEMO_ADMIN.displayName, DEMO_ADMIN.email, 'admin');
  addUser(
    SYSTEM_ADMIN_ID,
    DEMO_SYSTEM_ADMIN.displayName,
    DEMO_SYSTEM_ADMIN.email,
    'system_admin',
    null,
  );
  // やることとプランの割当は正規化テーブルが正（src/lib/d1/admin.ts）。templates_json は
  // その派生なので、管理画面（プランとやること）にも同じ内容が出るよう両方入れる
  for (const t of TEMPLATES)
    run(
      'INSERT INTO task_templates(id,venue_id,name,description,submission_format,allowed_file_types,default_options,due_offset_days,importance,is_required) VALUES (?,?,?,?,?,?,?,?,?,?)',
      t.taskTemplateId,
      VENUE_ID,
      t.title,
      t.description,
      t.submissionFormat,
      JSON.stringify(t.allowedFileTypes),
      JSON.stringify(t.options),
      t.dueOffsetDays,
      t.importance,
      t.isRequired ? 1 : 0,
    );
  for (const [name, id] of Object.entries(DEMO_PLAN_TYPES)) {
    run(
      'INSERT INTO plan_types(id,venue_id,name,templates_json,updated_at) VALUES (?,?,?,?,CURRENT_TIMESTAMP)',
      id,
      VENUE_ID,
      name,
      JSON.stringify(templatesFor(name)),
    );
    for (const t of templatesFor(name))
      run(
        'INSERT INTO plan_task_templates(plan_type_id,task_template_id,display_order,due_offset_days_override,is_required) VALUES (?,?,?,?,?)',
        id,
        t.taskTemplateId,
        t.displayOrder,
        t.dueOffsetDaysOverride,
        t.isRequired ? 1 : 0,
      );
  }

  let coupleEmail;
  // npm run demo:all が直接開く場面（打ち合わせ記録・ゲストリスト・BGMリクエストの確認）
  const scenes = {};
  DEMO_CASES.forEach((demo, caseIndex) => {
    const caseId = uuid('51111111', caseIndex + 1);
    const weddingDate = shift(today, demo.daysUntilWedding);
    // 本番（src/lib/d1/onboarding.ts）と同じく挙式年ごとに採番する
    const year = Number(weddingDate.slice(0, 4));
    counters.set(year, (counters.get(year) ?? 0) + 1);
    run(
      'INSERT INTO wedding_cases(id,venue_id,primary_planner_id,plan_type_id,case_code,wedding_date,guest_count,hall_id) VALUES (?,?,?,?,?,?,?,?)',
      caseId,
      VENUE_ID,
      PLANNER_ID,
      DEMO_PLAN_TYPES[demo.planType],
      `BRIDAL01-${year}-${String(counters.get(year)).padStart(4, '0')}`,
      weddingDate,
      demo.guestCount,
      // 最初の3件だけ会場を設定する（残りは未設定のまま、今までの会場図）。
      // ログインする新郎新婦の案件（demo-02）と3件目は360度写真のある会場
      caseIndex < 3 ? halls[Math.min(caseIndex, 1)] : null,
    );
    // 演出ピン（#417）。demo-02 は提出済み（プランナーが確定・差し戻しを試せる）、3件目は確定済み
    const stage = STAGE_DEMO[caseIndex];
    if (stage) {
      run(
        'INSERT INTO stage_plans(case_id,status,version,feedback,submitted_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?)',
        caseId,
        stage.status,
        stage.status === 'approved' ? 3 : 2,
        stage.feedback ?? null,
        `${shift(today, -3)}T10:00:00.000Z`,
        `${shift(today, -10)}T10:00:00.000Z`,
        `${shift(today, -3)}T10:00:00.000Z`,
      );
      stage.pins.forEach((pin, i) =>
        run(
          'INSERT INTO stage_pins(id,case_id,kind,label,note,x,y,height_m,path_json,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
          uuid('b3111111', caseIndex * 100 + i + 1),
          caseId,
          pin.kind,
          pin.label,
          pin.note ?? null,
          pin.path ? pin.path[0][0] : pin.x,
          pin.path ? pin.path[0][1] : pin.y,
          pin.heightM ?? null,
          pin.path ? JSON.stringify(pin.path) : null,
          i,
          `${shift(today, -10)}T10:00:00.000Z`,
          `${shift(today, -3)}T10:00:00.000Z`,
        ),
      );
    }
    if (demo.key === DEMO_COUPLE_KEY) scenes.meeting = `/cases/${caseId}/meeting-notes?memo=demo`;
    let coupleUser;
    for (const role of ['groom', 'bride']) {
      const partner = demo[role];
      const userId = partner.registered
        ? uuid(role === 'groom' ? '61111111' : '62222222', caseIndex + 1)
        : null;
      if (userId) {
        addUser(userId, partner.name, partner.email, 'couple');
        coupleUser ??= userId;
        if (demo.key === DEMO_COUPLE_KEY) coupleEmail ??= partner.email;
      }
      const primary = demo.primaryContact === role;
      run(
        'INSERT INTO couple_profiles(case_id,partner_role,user_id,full_name,email,is_primary_contact) VALUES (?,?,?,?,?,?)',
        caseId,
        role,
        userId,
        encode(partner.name),
        primary ? encode(partner.email) : null,
        primary ? 1 : 0,
      );
    }
    templatesFor(demo.planType).forEach((t, taskIndex) => {
      const taskId = uuid('71111111', caseIndex * 100 + taskIndex + 1);
      const offset = t.dueOffsetDaysOverride ?? t.dueOffsetDays;
      const submission = demo.submissions.find((s) => s.template === t.title);
      run(
        'INSERT INTO case_tasks(id,case_id,task_template_id,title,description,due_date,due_offset_days,status,importance,display_order,submission_format,options,allowed_file_types,is_required,confirmed_by,confirmed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        taskId,
        caseId,
        t.taskTemplateId,
        t.title,
        t.description,
        shift(weddingDate, -offset),
        offset,
        submission?.result ?? 'not_started',
        t.importance,
        t.displayOrder,
        t.submissionFormat,
        JSON.stringify(t.options),
        JSON.stringify(t.allowedFileTypes),
        t.isRequired ? 1 : 0,
        submission?.result === 'confirmed' ? PLANNER_ID : null,
        submission?.result === 'confirmed' ? new Date(now).toISOString() : null,
      );
      if (t.title === '当日の進行表の確認') {
        const pdfId = uuid('92111111', caseIndex * 100 + taskIndex + 1);
        run(
          'INSERT INTO storage_files(id,case_id,task_id,uploaded_by,object_path,original_filename,mime_type,file_size_bytes) VALUES (?,?,?,?,?,?,?,?)',
          pdfId,
          caseId,
          taskId,
          PLANNER_ID,
          pdfId,
          '当日の進行表.pdf',
          'application/pdf',
          schedulePdf.byteLength,
        );
        run('UPDATE case_tasks SET attachment_file_id=? WHERE id=?', pdfId, taskId);
        uploads.push(files.put(pdfId, schedulePdf));
      }
      if (!submission || !coupleUser) return;
      const submissionId = uuid('81111111', caseIndex * 100 + taskIndex + 1);
      if (demo.key === DEMO_COUPLE_KEY) {
        scenes[t.title] = `/submissions/${submissionId}`;
        scenes[`${t.title}:couple`] = `/mypage/tasks/${taskId}`;
      }
      const reviewed = submission.result !== 'submitted';
      let fileId = null;
      if (submission.file) {
        const bytes = attachments.get(submission.file);
        const fileName = basename(submission.file);
        const mime = /\.png$/i.test(fileName) ? 'image/png' : 'image/jpeg';
        fileId = uuid('91111111', caseIndex * 100 + taskIndex + 1);
        run(
          'INSERT INTO storage_files(id,case_id,task_id,uploaded_by,object_path,original_filename,mime_type,file_size_bytes) VALUES (?,?,?,?,?,?,?,?)',
          fileId,
          caseId,
          taskId,
          coupleUser,
          fileId,
          fileName,
          mime,
          bytes.byteLength,
        );
        uploads.push(files.put(fileId, bytes));
      }
      run(
        'INSERT INTO task_submissions(id,case_task_id,submitted_by,submission_type,text_value,selected_value,file_id,review_status,planner_feedback,reviewed_by,reviewed_at,submitted_at,is_latest) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1)',
        submissionId,
        taskId,
        coupleUser,
        t.submissionFormat,
        encode(submission.text ?? null),
        submission.selected ?? null,
        fileId,
        submission.result,
        encode(submission.feedback ?? null),
        reviewed ? PLANNER_ID : null,
        reviewed ? new Date(now).toISOString() : null,
        new Date(now - 86_400_000).toISOString(),
      );
    });
  });
  const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
  DEMO_CASES.forEach((demo, caseIndex) => {
    const messages = demo.messages ?? [];
    if (!messages.length) return;
    const caseId = uuid('51111111', caseIndex + 1);
    const coupleId = uuid('61111111', caseIndex + 1);
    const messageId = (i) => uuid('a1111111', caseIndex * 100 + i + 1);
    const senderOf = (m) => (m.from === 'planner' ? PLANNER_ID : coupleId);
    messages.forEach((m, i) =>
      run(
        'INSERT INTO case_messages(id,case_id,sender_user_id,body_enc,created_at) VALUES (?,?,?,?,?)',
        messageId(i),
        caseId,
        senderOf(m),
        encode(m.body),
        iso(m.minutesAgo),
      ),
    );
    // 演出ピンへの参照（#418）。ピンの id は上の演出ピンのデモと同じ付け方
    messages.forEach((m, i) =>
      (m.stagePins ?? []).forEach((pinIndex, position) =>
        run(
          'INSERT INTO case_message_refs(message_id,position,ref_type,ref_id) VALUES (?,?,?,?)',
          messageId(i),
          position,
          'stage_pin',
          uuid('b3111111', caseIndex * 100 + pinIndex + 1),
        ),
      ),
    );
    // 各自が最後に自分で書いた時点まで既読にする（担当者の最後の発言だけが新郎新婦の未読になる）
    for (const from of ['planner', 'couple']) {
      const last = messages.findLast((m) => m.from === from);
      if (last)
        run(
          'INSERT INTO case_message_reads(case_id,user_id,last_read_at,last_read_id,updated_at) VALUES (?,?,?,?,?)',
          caseId,
          senderOf(last),
          iso(last.minutesAgo),
          messageId(messages.indexOf(last)),
          iso(last.minutesAgo),
        );
    }
  });
  // 席次（#415）。360度写真のある会場の案件（demo-02）に、写真の卓と同じ配置パターン（round8）と
  // 確認済みの出席者・提出済みの席次を入れ、「360度で見る」で卓名とゲスト名が写真に重なるのを見せる
  {
    const caseId = uuid(
      '51111111',
      DEMO_CASES.findIndex((demo) => demo.key === DEMO_COUPLE_KEY) + 1,
    );
    const layoutId = uuid('b3111111', 1);
    const at = new Date(now - 2 * 86_400_000).toISOString();
    run(
      'INSERT INTO seating_layouts(id,case_id,name,hall_shape,offered_at,created_by_user_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',
      layoutId,
      caseId,
      '円卓ちらし型 8卓',
      venue360.layout_template.hall_shape,
      at,
      PLANNER_ID,
      at,
      at,
    );
    run(
      'INSERT INTO seating_charts(case_id,layout_id,status,version,submitted_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?)',
      caseId,
      layoutId,
      'submitted',
      1,
      at,
      at,
      at,
    );
    let guestNo = 0;
    for (const [index, table] of DEMO_SEATING.entries()) {
      const { x, y, capacity } = venue360.tables[index];
      const tableId = uuid('b3211111', index + 1);
      run(
        'INSERT INTO seating_tables(id,layout_id,name,capacity,shape,pos_x,pos_y,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
        tableId,
        layoutId,
        table.name,
        capacity,
        'round',
        x,
        y,
        index,
        at,
        at,
      );
      for (const [seat, name] of table.guests.entries()) {
        const guestId = uuid('b3311111', ++guestNo);
        const detail = DEMO_GUEST_DETAILS[name];
        run(
          'INSERT INTO case_guests(id,case_id,full_name,kana,relationship,invitation_status,response_group_id,is_companion,guest_side,age_category,postal_code,address,responded_at,created_at,checked_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
          guestId,
          caseId,
          encode(detail.fullName ?? name),
          encode(detail.kana || null),
          table.relationship,
          'reply_yes',
          uuid('b3411111', guestNo),
          0,
          table.side,
          'adult',
          // 架空の送付先
          encode(detail.postal),
          encode(detail.address),
          // 回答の並び（新しい順）を席の順と揃えるため、1分ずつずらす
          new Date(Date.parse(at) - guestNo * 60_000).toISOString(),
          at,
          at,
        );
        run(
          'INSERT INTO seating_assignments(guest_id,case_id,table_id,seat_order,created_at) VALUES (?,?,?,?,?)',
          guestId,
          caseId,
          tableId,
          seat,
          at,
        );
      }
    }
    // 同じお名前で後からもう一度届いた回答（確認待ち・席なし）。一覧の先頭に来る
    {
      const detail = DEMO_GUEST_DETAILS[DEMO_DUPLICATE_GUEST.name];
      const guestId = uuid('b3311111', ++guestNo);
      const respondedAt = new Date(now - 86_400_000).toISOString();
      run(
        'INSERT INTO case_guests(id,case_id,full_name,kana,relationship,invitation_status,response_group_id,is_companion,guest_side,age_category,postal_code,address,responded_at,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        guestId,
        caseId,
        encode(DEMO_DUPLICATE_GUEST.name),
        encode(detail.kana),
        DEMO_DUPLICATE_GUEST.relationship,
        'reply_yes',
        uuid('b3411111', guestNo),
        0,
        DEMO_DUPLICATE_GUEST.side,
        'adult',
        encode(detail.postal),
        encode(detail.address),
        respondedAt,
        respondedAt,
      );
    }
    scenes.guests = `/cases/${caseId}#guests`;
  }
  for (const [year, value] of counters)
    run('INSERT INTO case_counters(venue_id,year,value) VALUES (?,?,?)', VENUE_ID, year, value);
  // 添付の保存を先に確かめてから D1 を確定する（R2 だけ失敗して D1 が残ると、再実行で投入が飛ばされる）
  await Promise.all(uploads);
  await db.batch(statements);
  return {
    dataVersion: DEMO_DATA_VERSION,
    planner: DEMO_PLANNER.email,
    couple: coupleEmail,
    admin: DEMO_ADMIN.email,
    systemAdmin: DEMO_SYSTEM_ADMIN.email,
    scenes: {
      meeting: scenes.meeting,
      // 第2幕: 左は案件詳細の「ゲストの出欠」、右は新郎新婦のチャット（連絡が届く）
      guests: scenes.guests,
      guestsCouple: '/mypage/chat',
      bgm: scenes['BGMリクエスト'],
    },
  };
}
