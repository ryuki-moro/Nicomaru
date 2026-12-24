/**
 * API 入力の検証スキーマ（zod）。
 *
 * 正本: 基本設計書 Version 1.2 4-3「画面レイアウト・入力チェック定義」および 6-5「API設計」。
 * 12-2 の開発標準により、値域は @/lib/constants を単一ソースとして参照する。
 * 型・必須チェックは API 層、業務ルールはサービス層で行う（6-5-1）。
 */
import { z } from 'zod';

import { aiJobInputSchema } from '@/lib/ai/schemas';
import {
  ALLOWED_FILE_TYPES,
  FOLLOW_METHODS,
  GUEST_AGE_CATEGORIES,
  GUEST_ASSISTANCE_NEEDS,
  GUEST_GENDERS,
  GUEST_RELATIONSHIPS,
  GUEST_RESPONSE_MAX_PEOPLE,
  GUEST_SEAT_ROLES,
  GUEST_SEAT_TITLE_MAX,
  IMPORTANCE_LEVELS,
  INPUT_LIMITS,
  PARTNER_ROLES,
  PASSWORD_MIN_LENGTH,
  REVIEW_DECISIONS,
  REVIEW_STATUSES,
  SENDABLE_CHANNELS,
  SUBMISSION_FORMATS,
} from '@/lib/constants';
import { CHOICE_DETAIL_MAX_LENGTH } from '@/lib/choice-details';
import { type ErrorDetail } from '@/lib/errors';
import { todayInJst } from '@/lib/format';
import { GUEST_TAG_MAX_PER_CASE, GUEST_TAG_NAME_MAX } from '@/lib/guest-tags';
import { linkAnswerProblem } from '@/lib/link-answer';
import { NOTIFICATION_TYPES } from '@/lib/notify/templates';
import { PANORAMA_HEIGHT_MAX, PANORAMA_HEIGHT_MIN } from '@/lib/panorama';
import {
  STAGE_LABEL_MAX,
  STAGE_NOTE_MAX,
  STAGE_PIN_HEIGHT_MAX,
  STAGE_PIN_KINDS,
  STAGE_PINS_MAX,
  STAGE_ROUTE_POINTS_MAX,
} from '@/lib/stage';
import {
  HALL_METERS_MAX,
  HALL_METERS_MIN,
  HALL_NAME_MAX,
  HALL_SHAPES,
  LAYOUT_NAME_MAX,
  TABLE_CAPACITY_MAX,
  TABLE_CAPACITY_MIN,
  TABLE_NAME_MAX,
  TABLE_SCALE_DEFAULT,
  TABLE_SCALE_MAX,
  TABLE_SCALE_MIN,
  TABLE_SHAPES,
  TABLE_TAGS_MAX,
  TABLES_PER_LAYOUT_MAX,
} from '@/lib/seating/layout';
import { SPLAT_MAX_PARTS } from '@/lib/splat';

/**
 * staff が /api/ai/jobs から投入できる job_type。
 * faq_answer は couple 向けで専用API（/api/ai/faq）からしか投入させない（7-3）。
 */
const AI_CORE_JOB_TYPES_FOR_STAFF = [
  'classification',
  'draft',
  'defect_check',
  'task_extraction',
  'reschedule_plan',
  'handover_summary',
  'template_draft',
  'translation',
] as const;

/**
 * 実在する暦日か（2028-02-31 のような存在しない日付を弾く）。
 * setUTCFullYear で年を直接指定し、月日の繰り上がりがあれば不一致として検出する。
 */
const isRealCalendarDate = (value: string) => {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
};
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, '日付の形式が正しくありません')
  .refine(isRealCalendarDate, '存在しない日付です');
const shortText = z.string().trim().min(1, '入力してください').max(INPUT_LIMITS.shortText);
const optionalTextArea = z.string().trim().max(INPUT_LIMITS.textArea).optional().nullable();
const email = z
  .string()
  .trim()
  .toLowerCase()
  .email('メールアドレスの形式が正しくありません')
  .max(255);
const phone = z
  .string()
  .trim()
  .regex(/^[0-9-]*$/, '数字とハイフンのみで入力してください')
  .max(30);

/**
 * 今日以降の日付か（K03「過去日付不可」表4-14）。
 *
 * 基準日は日本時間の暦日で取る（format.ts）。サーバーが UTC で動く環境で
 * new Date().toISOString() を基準にすると、JST の 0:00〜9:00 は前日を「今日」と見なし、
 * 前日の挙式日が通ってしまう。挙式日は 6-6-2 の期限逆算の起点なので、
 * 1日でも過去に倒れると割り当てた宿題の期限が全件過去日になる。
 */
const notPastDate = (value: string) => value >= todayInJst();

// ------------------------------------------------------------------ 認証（P01〜P03）
export const otpRequestSchema = z.object({
  email,
  /** ログイン後の戻り先（P01 の ?next=）。形の検証と許可キーへの絞り込みは route 側で行う */
  next: z.string().max(2048).optional(),
});

export const otpVerifySchema = z.object({
  email,
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, '6桁の数字を入力してください'),
});

export const passwordLoginSchema = z.object({
  email,
  password: z.string().min(1, 'パスワードを入力してください'),
});

export const passwordResetRequestSchema = z.object({ email });

export const passwordUpdateSchema = z
  .object({
    password: z
      .string()
      .min(PASSWORD_MIN_LENGTH, `${PASSWORD_MIN_LENGTH}文字以上で入力してください`),
    passwordConfirm: z.string(),
  })
  .refine((v) => v.password === v.passwordConfirm, {
    message: 'パスワードが一致しません',
    path: ['passwordConfirm'],
  });

/** P02 初回登録（表4-12）。挙式日等は招待トークンで案件に紐付くため入力しない。 */
export const initialRegisterSchema = z.object({
  token: z.string().min(1),
  email,
  fullName: shortText,
  termsAccepted: z.literal(true, { message: '利用規約への同意が必要です' }),
});

// ------------------------------------------------------------------ 案件（K03／K04）
export const caseCreateSchema = z.object({
  weddingDate: isoDate.refine(notPastDate, '過去の日付は指定できません'),
  weddingTime: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .optional()
    .nullable(),
  groomName: shortText,
  brideName: shortText,
  contactEmail: email,
  /** K03「主連絡先」。選択した側に is_primary_contact=true と recipient_email を設定する（6-6-1） */
  primaryContact: z.enum(PARTNER_ROLES),
  /** 連絡手段はメールだけなので画面では入力しない。省略するとメール（#730） */
  contactChannel: z.enum(SENDABLE_CHANNELS).default('email'),
  guestCount: z.number().int().min(0).optional().nullable(),
  planTypeId: z.string().uuid('プランを選択してください'),
  venueRoom: z.string().trim().max(INPUT_LIMITS.shortText).optional().nullable(),
  notes: optionalTextArea,
  /** 担当プランナー（#495）。省略すると登録した本人。式場管理者だけが他のプランナーを指定できる */
  primaryPlannerId: z.string().uuid('担当プランナーを選び直してください').optional(),
  /** 案件の会場（#412）。同じ式場の利用中の会場だけ */
  hallId: z.string().uuid('会場を選び直してください').optional().nullable(),
});

export const caseUpdateSchema = caseCreateSchema.partial().extend({
  /** partial() 後も既定値が入らないよう、変更しないときは省略のままにする */
  contactChannel: z.enum(SENDABLE_CHANNELS).optional(),
  primaryPlannerId: z.string().uuid().optional(),
  /** 案件の会場（#412）。同じ式場の会場だけ。null で未設定に戻す */
  hallId: z.string().uuid('会場を選び直してください').optional().nullable(),
  /** K04 の差分確認ダイアログで提示した内容に同意したか。false のときはプレビューのみ返す */
  confirmed: z.boolean().optional(),
});

// ------------------------------------------------------------- 宿題（K02／T02）
const optionsSchema = z
  .object({
    choices: z.array(z.string().trim().min(1).max(INPUT_LIMITS.shortText)).optional(),
    /** 選択肢ごとの内容とカタログなどのリンク（src/lib/choice-details.ts） */
    choiceDetails: z
      .record(
        z.string(),
        z.object({
          description: z
            .string()
            .trim()
            .max(
              CHOICE_DETAIL_MAX_LENGTH,
              `説明は${CHOICE_DETAIL_MAX_LENGTH}文字以内で入力してください`,
            )
            .optional(),
          url: z
            .string()
            .trim()
            .refine((value) => value === '' || linkAnswerProblem(value) === null, {
              message: 'リンクは「https://」から始まるURLを入力してください',
            })
            .optional(),
        }),
      )
      .optional(),
  })
  .passthrough();

export const caseTaskCreateSchema = z
  .object({
    title: z.string().trim().min(1).max(INPUT_LIMITS.shortText),
    description: z.string().trim().max(INPUT_LIMITS.templateDescription).optional().nullable(),
    submissionFormat: z.enum(SUBMISSION_FORMATS),
    allowedFileTypes: z.array(z.enum(ALLOWED_FILE_TYPES)).default([]),
    options: optionsSchema.default({}),
    importance: z.enum(IMPORTANCE_LEVELS).default('normal'),
    isRequired: z.boolean().default(true),
    dueDate: isoDate,
  })
  .superRefine((v, ctx) => {
    if (v.submissionFormat === 'file' && v.allowedFileTypes.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['allowedFileTypes'],
        message: '受入ファイル形式を1つ以上選択してください',
      });
    }
    if (v.submissionFormat === 'select' && (v.options.choices ?? []).length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['options'],
        message: '選択肢を1つ以上入力してください',
      });
    }
  });

export const caseTaskUpdateSchema = z.object({
  title: z.string().trim().min(1).max(INPUT_LIMITS.shortText).optional(),
  description: z.string().trim().max(INPUT_LIMITS.templateDescription).optional().nullable(),
  dueDate: isoDate.optional(),
  /** 「対応不要にする」（機能5-5）。true で waived を付与する */
  waived: z.boolean().optional(),
});

/** T02 宿題テンプレート（表4-17）。逆算日数を持つ点が case_tasks と異なる。 */
export const taskTemplateSchema = z
  .object({
    name: z.string().trim().min(1).max(INPUT_LIMITS.shortText),
    description: z.string().trim().max(INPUT_LIMITS.templateDescription).optional().nullable(),
    submissionFormat: z.enum(SUBMISSION_FORMATS),
    allowedFileTypes: z.array(z.enum(ALLOWED_FILE_TYPES)).default([]),
    defaultOptions: optionsSchema.default({}),
    dueOffsetDays: z.number().int().min(0, '0以上の整数で入力してください'),
    importance: z.enum(IMPORTANCE_LEVELS),
    isRequired: z.boolean().default(true),
    active: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    if (v.submissionFormat === 'file' && v.allowedFileTypes.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['allowedFileTypes'],
        message: '受入ファイル形式を1つ以上選択してください',
      });
    }
    if (v.submissionFormat === 'select' && (v.defaultOptions.choices ?? []).length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['defaultOptions'],
        message: '選択肢を1つ以上入力してください',
      });
    }
  });

/** T03 プラン種別（表4-18）。 */
export const planTypeSchema = z
  .object({
    name: z.string().trim().min(1).max(INPUT_LIMITS.shortText),
    description: z.string().trim().max(INPUT_LIMITS.templateDescription).optional().nullable(),
    defaultGuestCountMin: z.number().int().min(0).optional().nullable(),
    defaultGuestCountMax: z.number().int().min(0).optional().nullable(),
    taskTemplateIds: z
      .array(z.string().uuid())
      .min(1, 'やることテンプレートを1件以上選択してください'),
    displayOrder: z.number().int().min(0).default(0),
    active: z.boolean().default(true),
  })
  .refine(
    (v) =>
      v.defaultGuestCountMax == null ||
      v.defaultGuestCountMin == null ||
      v.defaultGuestCountMax >= v.defaultGuestCountMin,
    { message: '上限は下限以上で入力してください', path: ['defaultGuestCountMax'] },
  );

// ------------------------------------------------------------------ 提出（M03）
export const submitTaskSchema = z.object({
  /** case_tasks.submission_format と一致させる。none は「確認しました」の1行（6-7） */
  submissionType: z.enum(SUBMISSION_FORMATS),
  textValue: z.string().trim().max(INPUT_LIMITS.answerText).optional().nullable(),
  selectedValue: z.string().trim().max(INPUT_LIMITS.shortText).optional().nullable(),
  fileId: z.string().uuid().optional().nullable(),
  comment: optionalTextArea,
  /** true なら一時保存（review_status='draft'）、false なら提出（'submitted'） */
  draft: z.boolean().default(false),
  /** 開いたときの最新提出の submitted_at（無ければ null）。省略すると競合を確認しない */
  baseSubmittedAt: z.string().nullable().optional(),
  /** 開いたときの最新提出の review_status（無ければ null）。確認・差し戻しは submitted_at を変えないため別に比べる */
  baseReviewStatus: z.enum(REVIEW_STATUSES).nullable().optional(),
});

/** D02 提出物確認（表4-15）。不備あり時はコメント必須。 */
export const reviewSubmissionSchema = z
  .object({
    /** 確認画面に表示していた提出の submitted_at。出し直されていたら 409 にする */
    baseSubmittedAt: z.string(),
    decision: z.enum(REVIEW_DECISIONS),
    comment: z.string().trim().max(INPUT_LIMITS.textArea).optional().nullable(),
  })
  .superRefine((v, ctx) => {
    if (v.decision === 'needs_fix' && !v.comment) {
      ctx.addIssue({
        code: 'custom',
        path: ['comment'],
        message: '直していただきたい点を入力してください',
      });
    }
  });

// ------------------------------------------------------------ ゲストの出欠回答
const guestPersonSchema = z
  .object({
    fullName: shortText,
    kana: z.string().trim().max(INPUT_LIMITS.shortText).optional().nullable(),
    /** 出席のときだけ必須（guestResponseSchema で確認する） */
    ageCategory: z.enum(GUEST_AGE_CATEGORIES, { message: '年齢区分を選択してください' }).optional(),
    gender: z.enum(GUEST_GENDERS, { message: '性別を選択してください' }).optional(),
    /** 空欄は「アレルギーなし」。欠席の回答では保存しない */
    allergyNote: z.string().trim().max(INPUT_LIMITS.guestAllergyNote).optional().nullable(),
    /** 身体的なご事情の区分（足腰・車いすなど）。空配列は「特になし」。欠席の回答では保存しない */
    assistanceNeeds: z
      .array(z.enum(GUEST_ASSISTANCE_NEEDS, { message: 'ご事情の区分が正しくありません' }))
      .max(GUEST_ASSISTANCE_NEEDS.length)
      .default([]),
    assistanceNote: z.string().trim().max(INPUT_LIMITS.guestAssistanceNote).optional().nullable(),
  })
  .refine((v) => !v.assistanceNeeds.includes('other') || Boolean(v.assistanceNote), {
    path: ['assistanceNote'],
    message: '「その他」を選んだ場合は内容をご記入ください',
  });

const POSTAL_CODE = /^\d{3}-?\d{4}$/;

/** 先頭が回答者本人、2人目以降が同伴者。欠席の回答に同伴者は付けない。 */
export const guestResponseSchema = z
  .object({
    attending: z.boolean({ message: 'ご出席・ご欠席を選択してください' }),
    guestSide: z.enum(PARTNER_ROLES, { message: '新郎側・新婦側を選択してください' }),
    relationship: z.enum(GUEST_RELATIONSHIPS, { message: 'ご関係を選択してください' }),
    /**
     * 回答者本人の送付先（引出物・お礼状などの発送に使う）。1回の回答に1つ。
     * ご出席のときだけ伺う（必須の確認は下の superRefine）。ご欠席の回答では送られても保存しない。
     * 郵便番号は全角数字やハイフン違いでも受け付け、「123-4567」の形にそろえて保存する。
     */
    postalCode: z
      .string()
      .max(20)
      .nullish()
      .transform((value) =>
        (value ?? '')
          .normalize('NFKC')
          .replace(/\s/g, '')
          .replace(/[‐‑–—―ー−]/g, '-'),
      ),
    address: z
      .string()
      .max(INPUT_LIMITS.guestAddress)
      .nullish()
      .transform((value) => (value ?? '').trim()),
    guests: z.array(guestPersonSchema).min(1).max(GUEST_RESPONSE_MAX_PEOPLE),
  })
  .refine((v) => v.attending || v.guests.length === 1, {
    path: ['guests'],
    message: 'ご欠席の場合、同伴者は登録できません',
  })
  .superRefine((v, ctx) => {
    if (!v.attending) return;
    if (!v.postalCode) {
      ctx.addIssue({ code: 'custom', path: ['postalCode'], message: '郵便番号をご記入ください' });
    } else if (!POSTAL_CODE.test(v.postalCode)) {
      ctx.addIssue({
        code: 'custom',
        path: ['postalCode'],
        message: '郵便番号は「123-4567」の形でご記入ください',
      });
    }
    if (!v.address) {
      ctx.addIssue({ code: 'custom', path: ['address'], message: 'ご住所をご記入ください' });
    }
    v.guests.forEach((guest, index) => {
      if (!guest.ageCategory) {
        ctx.addIssue({
          code: 'custom',
          path: ['guests', index, 'ageCategory'],
          message: '年齢区分を選択してください',
        });
      }
      if (!guest.gender) {
        ctx.addIssue({
          code: 'custom',
          path: ['guests', index, 'gender'],
          message: '性別を選択してください',
        });
      }
    });
  })
  // ご欠席の回答には送付先を持たせない。郵便番号は「123-4567」の形にそろえる
  .transform((v) => ({
    ...v,
    postalCode: v.attending
      ? `${v.postalCode.replace('-', '').slice(0, 3)}-${v.postalCode.slice(-4)}`
      : null,
    address: v.attending ? v.address : null,
  }));

/** ゲストの自由タグ（作成・名前変更）。 */
export const guestTagSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'タグ名を入力してください')
    .max(GUEST_TAG_NAME_MAX, `${GUEST_TAG_NAME_MAX}文字以内で入力してください`),
});

/** ゲスト1人の自由タグの付け替え。指定した内容に置き換える。 */
export const guestTagAssignmentSchema = z.object({
  tagIds: z.array(z.string().uuid()).max(GUEST_TAG_MAX_PER_CASE),
});

/** 回答（本人＋同伴者）を「まとめた回答」にする／元に戻す（#726）。 */
export const guestResponseMergeSchema = z.object({ merged: z.boolean() });

/**
 * ゲスト1人の確認・修正（#179）。送った項目だけを更新する。
 * seatRole／seatTitle は null で「なし」「自動の候補に戻す」。
 */
export const guestReviewSchema = z
  .object({
    checked: z.boolean().optional(),
    /** 表記の直し（「様」付き・誤字など）。AIの一次チェックで見つかったものを新郎新婦が直す */
    fullName: z
      .string()
      .trim()
      .min(1, 'お名前を入力してください')
      .max(INPUT_LIMITS.shortText)
      .optional(),
    kana: z.string().trim().max(INPUT_LIMITS.shortText).nullable().optional(),
    relationship: z.enum(GUEST_RELATIONSHIPS, { message: 'ご関係を選択してください' }).optional(),
    seatRole: z.enum(GUEST_SEAT_ROLES, { message: '役割が正しくありません' }).nullable().optional(),
    seatTitle: z
      .string()
      .trim()
      .max(GUEST_SEAT_TITLE_MAX, `${GUEST_SEAT_TITLE_MAX}文字以内で入力してください`)
      .nullable()
      .optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: '変更する項目がありません' });

// ------------------------------------------------------ 卓の配置パターン（#180）
/** 卓の「座れる人」に使えるタグのキー（src/lib/guest-tags.ts のキーと同じ形） */
const SEATING_TAG_KEY =
  /^(side|relationship|age|assistance|role):[a-z_]+$|^allergy$|^tag:[0-9a-f-]{36}$/;

export const seatingTableSchema = z.object({
  id: z.string().uuid().optional(),
  name: z
    .string()
    .trim()
    .min(1, '卓の名前を入力してください')
    .max(TABLE_NAME_MAX, `卓の名前は${TABLE_NAME_MAX}文字以内で入力してください`),
  capacity: z
    .number()
    .int('定員は整数で入力してください')
    .min(TABLE_CAPACITY_MIN, `定員は${TABLE_CAPACITY_MIN}名以上にしてください`)
    .max(TABLE_CAPACITY_MAX, `定員は${TABLE_CAPACITY_MAX}名以下にしてください`),
  shape: z.enum(TABLE_SHAPES),
  // 大きさを送らない古い画面・クライアントからの保存は標準の大きさにする
  scale: z
    .number()
    .min(TABLE_SCALE_MIN, `卓の大きさは${TABLE_SCALE_MIN * 100}%以上にしてください`)
    .max(TABLE_SCALE_MAX, `卓の大きさは${TABLE_SCALE_MAX * 100}%以下にしてください`)
    .default(TABLE_SCALE_DEFAULT),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  allowedTags: z
    .array(z.string().regex(SEATING_TAG_KEY, '座れる人の条件の形が正しくありません'))
    .max(TABLE_TAGS_MAX),
});

/** 配置パターンの保存（新規・更新とも、卓は全件を送る。送らなかった卓は消える） */
export const seatingLayoutSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, '配置の名前を入力してください')
      .max(LAYOUT_NAME_MAX, `配置の名前は${LAYOUT_NAME_MAX}文字以内で入力してください`),
    hallShape: z.enum(HALL_SHAPES),
    tables: z.array(seatingTableSchema).min(1).max(TABLES_PER_LAYOUT_MAX),
  })
  .strict();

/** 会場（ホール）の登録・変更（#412）。変更でも全項目を送る */
const hallMeters = (label: string) =>
  z
    .number({ message: `${label}を数字で入力してください` })
    .min(HALL_METERS_MIN, `${label}は${HALL_METERS_MIN}m以上で入力してください`)
    .max(HALL_METERS_MAX, `${label}は${HALL_METERS_MAX}m以内で入力してください`);
const hallRatio = (label: string) =>
  z
    .number({ message: `${label}を数字で入力してください` })
    .min(0, `${label}は会場図の中に収めてください`)
    .max(1, `${label}は会場図の中に収めてください`);
export const venueHallSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, '会場名を入力してください')
      .max(HALL_NAME_MAX, `会場名は${HALL_NAME_MAX}文字以内で入力してください`),
    hallShape: z.enum(HALL_SHAPES),
    widthM: hallMeters('幅'),
    depthM: hallMeters('奥行き'),
    takasagoX: hallRatio('高砂の左右の位置'),
    takasagoY: hallRatio('高砂の前後の位置'),
    active: z.boolean(),
  })
  .strict();

/** 360度写真の地点（#414）。位置は会場図の割合、高さは床からの m */
export const hallPanoramaSchema = z
  .object({
    x: hallRatio('地点の左右の位置'),
    y: hallRatio('地点の前後の位置'),
    heightM: z
      .number({ message: 'カメラの高さを数字で入力してください' })
      .min(PANORAMA_HEIGHT_MIN, `カメラの高さは${PANORAMA_HEIGHT_MIN}m以上で入力してください`)
      .max(PANORAMA_HEIGHT_MAX, `カメラの高さは${PANORAMA_HEIGHT_MAX}m以内で入力してください`),
    capturedAt: isoDate.nullable(),
    active: z.boolean(),
  })
  .strict();

/** 3D再構成（SPZ）を分けて送るとき（#964）の送り先と、送り終えた部分の一覧 */
const splatUpload = { splatId: z.string().uuid(), uploadId: z.string().min(1).max(2000) };
export const hallSplatPartSchema = z.object({
  ...splatUpload,
  partNumber: z.coerce.number().int().min(1).max(SPLAT_MAX_PARTS),
});
export const hallSplatCompleteSchema = z
  .object({
    ...splatUpload,
    parts: z
      .array(
        z
          .object({
            partNumber: z.number().int().min(1).max(SPLAT_MAX_PARTS),
            etag: z.string().min(1).max(1000),
          })
          .strict(),
      )
      .min(1)
      .max(SPLAT_MAX_PARTS),
  })
  .strict();

/** 3Dを会場図に合わせた向き・縮尺・位置（#965）。solveSplatAlignment で求めた値 */
const offsetM = z.number().min(-1e5).max(1e5);
export const hallSplatAlignmentSchema = z
  .object({
    flip: z.boolean(),
    yaw: z.number().min(-Math.PI).max(Math.PI),
    scale: z.number().min(1e-4).max(1e4),
    x: offsetM,
    y: offsetM,
    z: offsetM,
  })
  .strict();

/** 写真の向きのずれ（#415）。写真の中の高砂をタップして求めた値（ラジアン） */
export const hallPanoramaYawSchema = z
  .object({
    yawOffset: z
      .number({ message: '向きを数字で送ってください' })
      .min(-Math.PI, '向きは -π〜π で送ってください')
      .max(Math.PI, '向きは -π〜π で送ってください'),
  })
  .strict();

/** 地点間のつながり（全体を置き換える） */
export const hallPanoramaLinksSchema = z
  .object({
    links: z.array(z.tuple([z.string().uuid(), z.string().uuid()])).max(1000),
  })
  .strict();

/** 新郎新婦に送る／送るのをやめる */
export const seatingLayoutOfferSchema = z.object({ offered: z.boolean() }).strict();

// ------------------------------------------------------------ 席次（#181・#182）
/** 席次の保存。version は読み込んだときの版（まだ席次が無ければ 0）。送らなかった人は未配置になる */
export const seatingChartSaveSchema = z
  .object({
    layoutId: z.string().uuid().nullable(),
    version: z.number().int().min(0),
    assignments: z
      .array(z.object({ guestId: z.string().uuid(), tableId: z.string().uuid() }).strict())
      .max(500),
  })
  .strict();

/** 席次の提出 */
export const seatingChartSubmitSchema = z.object({ version: z.number().int().min(0) }).strict();

/** 席次の確認（#182）。差し戻しはコメント必須、承認でも任意で付けられる */
export const seatingChartReviewSchema = z
  .object({
    decision: z.enum(['approved', 'returned']),
    feedback: z.string().trim().max(1000).optional().nullable(),
    version: z.number().int().min(0),
  })
  .strict()
  .refine((v) => v.decision !== 'returned' || Boolean(v.feedback), {
    path: ['feedback'],
    message: '修正のお願いには、直してほしい内容を入力してください',
  });

// ------------------------------------------------------------ 演出ピン（#417）
const stagePinSchema = z
  .object({
    /** 保存済みのピンは id を送る。新しいピンは省略する（サーバーが付ける） */
    id: z.string().uuid().optional(),
    kind: z.enum(STAGE_PIN_KINDS),
    label: z
      .string()
      .trim()
      .min(1, 'ピンの名前を入力してください')
      .max(STAGE_LABEL_MAX, `ピンの名前は${STAGE_LABEL_MAX}文字以内で入力してください`),
    note: z
      .string()
      .trim()
      .max(STAGE_NOTE_MAX, `メモは${STAGE_NOTE_MAX}文字以内で入力してください`)
      .nullable()
      .transform((v) => (v ? v : null)),
    x: hallRatio('ピンの左右の位置'),
    y: hallRatio('ピンの前後の位置'),
    heightM: z
      .number({ message: '高さを数字で入力してください' })
      .min(0, '高さは0m以上で入力してください')
      .max(STAGE_PIN_HEIGHT_MAX, `高さは${STAGE_PIN_HEIGHT_MAX}m以内で入力してください`)
      .nullable(),
    path: z
      .array(z.tuple([hallRatio('ルートの点'), hallRatio('ルートの点')]))
      .max(STAGE_ROUTE_POINTS_MAX, `ルートの点は${STAGE_ROUTE_POINTS_MAX}個までです`)
      .nullable(),
  })
  .strict()
  .refine((p) => (p.kind === 'route') === (p.path !== null), {
    path: ['path'],
    message: 'ルートの点は入場ルートのピンだけが持てます',
  })
  .refine((p) => p.path === null || p.path.length >= 2, {
    path: ['path'],
    message: '入場ルートは2点以上で引いてください',
  });

/** 演出ピンの保存（全体を置き換える）。version は読み込んだときの版（まだ無ければ 0） */
export const stagePlanSaveSchema = z
  .object({
    version: z.number().int().min(0),
    pins: z
      .array(stagePinSchema)
      .max(STAGE_PINS_MAX, `ピンは${STAGE_PINS_MAX}個までです`)
      .refine((pins) => {
        const ids = pins.flatMap((p) => (p.id ? [p.id] : []));
        return new Set(ids).size === ids.length;
      }, '同じピンが2回送られました'),
  })
  .strict();

export const stagePlanSubmitSchema = z.object({ version: z.number().int().min(0) }).strict();

/** 演出の確認。差し戻しはコメント必須（席次と同じ）。version は確認した画面の版 */
export const stagePlanReviewSchema = z
  .object({
    decision: z.enum(['approved', 'returned']),
    feedback: z.string().trim().max(1000).optional().nullable(),
    version: z.number().int().min(0),
  })
  .strict()
  .refine((v) => v.decision !== 'returned' || Boolean(v.feedback), {
    path: ['feedback'],
    message: '修正のお願いには、直してほしい内容を入力してください',
  });

// ------------------------------------------------------ 招待・フォロー・利用者
export const invitationIssueSchema = z
  .object({
    targetPartnerRole: z.enum(PARTNER_ROLES),
    /** 発行と同時に送信する場合に指定する。省略時は発行のみ（URLを応答で1度だけ返す） */
    send: z.enum(SENDABLE_CHANNELS).optional(),
    recipientEmail: email.optional(),
  })
  .refine((v) => !v.recipientEmail || v.send === 'email', {
    path: ['recipientEmail'],
    message: 'メール送信時のみ宛先を指定できます',
  });

export const invitationSendSchema = z
  .object({
    channel: z.enum(SENDABLE_CHANNELS),
    recipientEmail: email.optional(),
  })
  .refine((v) => !v.recipientEmail || v.channel === 'email', {
    path: ['recipientEmail'],
    message: 'メール送信時のみ宛先を指定できます',
  });

export const followLogSchema = z.object({
  method: z.enum(FOLLOW_METHODS),
  followedAt: z.string().datetime({ offset: true }),
  note: optionalTextArea,
});

/** U02 利用者登録（表4-19）。role・venue_id は画面から受け取らずサーバー側で決める。 */
export const userCreateSchema = z.object({
  displayName: shortText,
  email,
  phone: phone.optional().nullable(),
  /** system_admin が S02 から admin を作るときのみ指定する */
  venueId: z.string().uuid().optional(),
});

export const userUpdateSchema = z.object({
  displayName: shortText.optional(),
  email: email.optional(),
  phone: phone.optional().nullable(),
  status: z.enum(['active', 'invited', 'suspended']).optional(),
});

export const userDeleteSchema = z.object({
  /** 担当案件がある planner を削除する場合は引き継ぎ先が必須（U04） */
  successorPlannerId: z.string().uuid().optional(),
});

// ------------------------------------------------------------------ 変換ヘルパ
/** zod のエラーを 6-5-1 の details[] へ写像する。 */
export function toErrorDetails(error: z.ZodError): ErrorDetail[] {
  return error.issues.map((issue) => ({
    field: issue.path.join('.') || '_',
    reason: issue.message,
  }));
}

// ------------------------------------------------ T03 プラン種別の割当明細（表4-18）
/**
 * 割当テンプレート1件。表4-18 の「表示順とプラン固有の逆算日数上書きを設定できる」に対応する。
 * planTypeSchema は taskTemplateIds（IDの配列）しか持たず明細の属性を表現できないため、
 * 既存 export を壊さずに T03 用の保存スキーマを別途定義する。
 */
export const planTaskTemplateAssignmentSchema = z.object({
  taskTemplateId: z.string().uuid(),
  displayOrder: z.number().int().min(0, '0以上の整数で入力してください').default(0),
  /** 未指定なら task_templates.due_offset_days をそのまま使う（6-6-2） */
  dueOffsetDaysOverride: z
    .number()
    .int()
    .min(0, '0以上の整数で入力してください')
    .nullable()
    .optional(),
});

/** T03 プラン種別の保存（表4-18）。planTypeSchema の taskTemplateIds を割当明細へ拡張したもの。 */
export const planTypeSaveSchema = z
  .object({
    name: z.string().trim().min(1, '入力してください').max(INPUT_LIMITS.shortText),
    description: z.string().trim().max(INPUT_LIMITS.templateDescription).optional().nullable(),
    defaultGuestCountMin: z
      .number()
      .int()
      .min(0, '0以上の整数で入力してください')
      .optional()
      .nullable(),
    defaultGuestCountMax: z
      .number()
      .int()
      .min(0, '0以上の整数で入力してください')
      .optional()
      .nullable(),
    assignments: z
      .array(planTaskTemplateAssignmentSchema)
      .min(1, 'やることテンプレートを1件以上選択してください'),
    displayOrder: z.number().int().min(0, '0以上の整数で入力してください').default(0),
    active: z.boolean().default(true),
  })
  .refine(
    (v) =>
      v.defaultGuestCountMax == null ||
      v.defaultGuestCountMin == null ||
      v.defaultGuestCountMax >= v.defaultGuestCountMin,
    { message: '上限は下限以上で入力してください', path: ['defaultGuestCountMax'] },
  )
  .refine(
    (v) => new Set(v.assignments.map((a) => a.taskTemplateId)).size === v.assignments.length,
    { message: '同じやることテンプレートが重複しています', path: ['assignments'] },
  );

// ------------------------------------------------------- U03 初回設定リンクの再送
/**
 * U03 の変更に「初回パスワード設定リンクの再送」を足したもの（6-3-1: 期限切れは U03 から再送する）。
 * userUpdateSchema は他画面からも使われるため、拡張版を別 export にする。
 */
export const userUpdateWithActionSchema = userUpdateSchema.extend({
  resendInviteLink: z.boolean().optional(),
});

// ------------------------------------------------ 案件の更新（K04／K05／K01 復元）
/**
 * PATCH /api/cases/{caseId} の入力。
 * 6-5 表6-6 で本APIは「案件更新（担当プランナー変更・アーカイブ解除を含む）」と定義されるため、
 * K04 の項目（caseUpdateSchema）にアーカイブ状態の切り替えを加えた形を受け口とする。
 * archived の付け外しは admin のみが行える（権限判定はDB側 apply_case_update でも二重に行う）。
 */
export const casePatchSchema = caseUpdateSchema.extend({
  archived: z.boolean().optional(),
});

// ------------------------------------------------- 認証（追記。P03／/api/auth/**）
/** POST /api/notifications/send（機能7-1、Phase 2）。文面は付録D のテンプレートから組む。 */
export const notificationSendSchema = z
  .object({
    caseId: z.string().uuid(),
    recipientUserId: z.string().uuid(),
    channel: z.enum(['email', 'in_app']),
    notificationType: z.enum(NOTIFICATION_TYPES),
    taskId: z.string().uuid().optional().nullable(),
    taskName: z.string().trim().max(120).optional().nullable(),
    dueDate: z.string().trim().max(40).optional().nullable(),
    comment: z.string().trim().max(INPUT_LIMITS.textArea).optional().nullable(),
    subject: z.string().trim().max(INPUT_LIMITS.shortText).optional().nullable(),
    message: z.string().trim().max(INPUT_LIMITS.textArea).optional().nullable(),
  })
  .superRefine((v, ctx) => {
    if (v.notificationType === 'needs_fix' && !v.comment) {
      ctx.addIssue({
        code: 'custom',
        path: ['comment'],
        message: 'ご確認いただきたい内容を入力してください',
      });
    }
    if (v.notificationType === 'info' && !v.message) {
      ctx.addIssue({ code: 'custom', path: ['message'], message: '本文を入力してください' });
    }
  });

/** S02 式場登録・編集（表4-21、機能8-2／8-3、Phase 2）。 */
export const venueCreateSchema = z.object({
  name: shortText,
  /** 5-7: 英大文字＋数字、4〜10字。全式場で一意 */
  code: z
    .string()
    .trim()
    .regex(/^[A-Z0-9]{4,10}$/, '英大文字と数字で4〜10字で入力してください'),
  contactEmail: email.optional().nullable(),
  /** 新規登録時のみ必須。式場管理者アカウントを同時に作る */
  adminName: shortText.optional(),
  adminEmail: email.optional(),
  active: z.boolean().default(true),
});

export const venueUpdateSchema = z
  .object({
    name: shortText.optional(),
    contactEmail: email.optional().nullable(),
    active: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.values(value).some((item) => item !== undefined), {
    message: '更新する項目を指定してください',
  });

/** POST /api/ai/jobs（機能9-6、Phase 3）。faq_answer は専用APIから投入する（7-3）。 */
export const aiJobCreateSchema = z.object({
  caseId: z.string().uuid(),
  jobType: z.enum(AI_CORE_JOB_TYPES_FOR_STAFF),
  relatedTaskId: z.string().uuid().optional().nullable(),
  input: aiJobInputSchema,
});
/** D1版の宿題IDはUUIDに限らない（検証用データ）。範囲はD1側の権限SQLで縛る。 */
export const aiJobCreateSchemaD1 = aiJobCreateSchema.extend({
  relatedTaskId: z.string().min(1).max(64).optional().nullable(),
});

/** POST /api/ai/faq（9-7）。質問は前後の空白を除いて1〜200字。 */
export const faqAskSchema = z.object({
  caseId: z.string().min(1).max(64),
  question: z
    .string()
    .trim()
    .min(1, '質問を入力してください')
    .max(200, '200文字以内で入力してください'),
});
/** 式場の資料（9-7 の知識ソース）。1件=1チャンクで本文は1500字まで。 */
export const knowledgeCreateSchema = z.object({
  title: z.string().trim().min(1).max(120),
  body: z.string().trim().min(1).max(1500),
});
export const knowledgePatchSchema = knowledgeCreateSchema
  .partial()
  .extend({ active: z.boolean().optional() })
  .strict()
  .refine((value) => Object.values(value).some((item) => item !== undefined), {
    message: '更新する項目を指定してください',
  });

/** POST /api/ai/conversations（#811）。会話は案件単位で作る。 */
export const aiConversationCreateSchema = z.object({
  caseId: z.string().min(1).max(64),
});

/** POST /api/ai/conversations/{conversationId}/messages（#812）。質問は500字まで。 */
export const aiConversationAskSchema = z.object({
  question: z
    .string()
    .trim()
    .min(1, '質問を入力してください')
    .max(500, '500文字以内で入力してください'),
});

/**
 * PATCH /api/ai/jobs/{jobId}（7-3）。
 *
 * output は「プランナーが修正して採用する」場合にだけ付く（7-2 の 9-1）。
 * 中身の形は job_type ごとに違うため、ここでは受け取るだけにして、
 * ハンドラ側が対象ジョブの job_type を引いてから AI_OUTPUT_SCHEMAS で検証する。
 * ここで unknown を通しても、DB へ入る前に必ずスキーマを通る。
 */
export const aiJobReviewSchema = z.object({
  decision: z.enum(['confirmed', 'discarded']),
  output: z.unknown().optional(),
});

export const aiHandoffSchema = z.object({ messageId: z.string().uuid() });

/** POST /api/cases/{caseId}/messages。前後の空白を除いて、本文か添付のどちらかが必要（添付は3件まで） */
export const chatMessageSchema = z
  .object({
    body: z.string().trim().max(INPUT_LIMITS.textArea).default(''),
    refs: z
      .array(
        z.object({
          type: z.enum(['task', 'guest', 'seating', 'stage_pin']),
          id: z.string().min(1).max(100),
        }),
      )
      .max(3, '添付は3件までです')
      .default([]),
  })
  .refine((v) => v.body !== '' || v.refs.length > 0, {
    path: ['body'],
    message: '入力してください',
  });
/** GET /api/cases/{caseId}/chat-refs。添付する項目の候補検索 */
export const chatRefQuerySchema = z.object({
  type: z.enum(['task', 'guest', 'seating', 'stage_pin']),
  q: z.string().trim().max(100).default(''),
});
export const chatReadSchema = z.object({ cursor: z.string().min(1).max(100) });
