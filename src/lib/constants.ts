/**
 * DB値とUI表示名の単一ソース。
 *
 * 正本: 基本設計書 Version 1.2 表6-9「DB値とUI表示名の対応」。
 * 12-2 の開発標準により、画面ごとに独自の表示名を発明せず必ず本モジュールを参照する。
 */

// ---------------------------------------------------------------- ロール
export const ROLES = ['couple', 'planner', 'admin', 'system_admin'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL: Record<Role, string> = {
  couple: '新郎新婦',
  planner: 'プランナー',
  admin: '式場管理者',
  system_admin: 'システム管理者',
};

/** planner／admin／system_admin をまとめて指す。RLS の staff 条件と対応する。 */
export const STAFF_ROLES: readonly Role[] = ['planner', 'admin', 'system_admin'];
export const isStaff = (role: Role): boolean => STAFF_ROLES.includes(role);
/** 案件・提出物・通知を扱う立場。system_admin は式場と職員の管理が役目なので含めない。 */
export const CASE_WORK_ROLES: readonly Role[] = ['planner', 'admin'];

// ------------------------------------------------------------ 利用者の状態
export const USER_STATUSES = ['active', 'invited', 'suspended', 'deleted'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const USER_STATUS_LABEL: Record<UserStatus, string> = {
  active: '利用中',
  invited: '招待済（初回設定待ち）',
  suspended: '停止中',
  deleted: '削除済',
};

// -------------------------------------------------------------- 宿題の状態
export const TASK_STATUSES = [
  'not_started',
  'submitted',
  'needs_fix',
  'confirmed',
  'waived',
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  not_started: '未着手',
  submitted: '提出済',
  needs_fix: '不備あり',
  confirmed: '確認済',
  // 表6-9: DB上は waived（提出免除）、マイページ上の表示は「対応不要」
  waived: '対応不要',
};

/** 新郎新婦に見せる表示名。差し戻しは責める調子にならないよう「修正のお願い」にする（職員側は不備あり）。 */
export const COUPLE_TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  ...TASK_STATUS_LABEL,
  needs_fix: '修正のお願い',
};

/**
 * M02 の状態フィルタタブ（4-3 M02）。新郎新婦が知りたいのは「あと何を出すか」なので、
 * 既定の「未提出」は提出がまだのもの（未着手・修正のお願い）だけを数える。
 * 提出済みで確認を待つものを含めると、全部出しても件数が残って見えるため「確認待ち」に分ける。
 * 出し直しが要る「修正のお願い」と「確認待ち」は件数があるときだけ出す（#346）。
 */
export const TASK_FILTER_TABS = [
  { key: 'upcoming', label: '未提出', statuses: ['not_started', 'needs_fix'] },
  { key: 'needs_fix', label: COUPLE_TASK_STATUS_LABEL.needs_fix, statuses: ['needs_fix'] },
  { key: 'waiting', label: '確認待ち', statuses: ['submitted'] },
  { key: 'done', label: '済んだもの', statuses: ['confirmed', 'waived'] },
] as const satisfies readonly {
  key: string;
  label: string;
  statuses: readonly TaskStatus[];
}[];

/** 準備の流れの月表示などで、残っているやることから外す状態（対応不要）。 */
export const TASK_STATUSES_EXCLUDED_FROM_ALL: readonly TaskStatus[] = ['waived'];

/** 件数が0件でも出す絞り込み（既定の「これから」）。ほかは0件なら出さない（#346）。 */
export const TASK_FILTER_TAB_ALWAYS_SHOWN = TASK_FILTER_TABS[0].key;

/** 6-8 のリスク算出で「未提出」とみなす状態（6-6-2 の期限再計算の母集合と同一）。 */
export const UNSUBMITTED_TASK_STATUSES: readonly TaskStatus[] = ['not_started', 'needs_fix'];
/** 「未完了」= confirmed／waived 以外。 */
export const INCOMPLETE_TASK_STATUSES: readonly TaskStatus[] = [
  'not_started',
  'submitted',
  'needs_fix',
];

// ------------------------------------------------------------ 提出の確認状態
export const REVIEW_STATUSES = ['draft', 'submitted', 'needs_fix', 'confirmed'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export const REVIEW_STATUS_LABEL: Record<ReviewStatus, string> = {
  draft: '作成中',
  submitted: '提出済',
  needs_fix: '不備あり',
  confirmed: '確認済',
};

/** 未レビュー = 上書き更新の対象（6-7）。 */
export const UNREVIEWED_STATUSES: readonly ReviewStatus[] = ['draft', 'submitted'];

/** D02 でプランナーが付与できる確認結果。 */
export const REVIEW_DECISIONS = ['confirmed', 'needs_fix'] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];

/** 選ぶ操作の名前。席次・演出の確認ボタン（修正をお願いする）とそろえる。一覧の状態ラベルは変えない */
export const REVIEW_CHOICE_LABEL: Record<ReviewDecision, string> = {
  confirmed: '確認済み',
  needs_fix: '修正をお願いする',
};

// ------------------------------------------------------------------ 提出形式
export const SUBMISSION_FORMATS = ['text', 'select', 'file', 'none'] as const;
export type SubmissionFormat = (typeof SUBMISSION_FORMATS)[number];

export const SUBMISSION_FORMAT_LABEL: Record<SubmissionFormat, string> = {
  text: 'テキスト',
  select: '選択肢',
  file: 'ファイル',
  // 宿題定義上の提出形式。案件ごとの免除である waived とは別概念（表6-9）
  none: '提出不要',
};

/** 受入ファイル拡張子。ファイルの種別は submission_format ではなくこちらで表現する（表5-10）。 */
export const ALLOWED_FILE_TYPES = ['csv', 'jpg', 'png'] as const;
export type AllowedFileType = (typeof ALLOWED_FILE_TYPES)[number];

export const FILE_TYPE_MIME: Record<AllowedFileType, readonly string[]> = {
  // Windows の Chrome／Edge は .csv を application/vnd.ms-excel として送るため受け入れる。
  // 拡張子と中身（UTF-8 として読めるか）は別途サーバー側で検証する。
  csv: ['text/csv', 'application/csv', 'text/plain', 'application/vnd.ms-excel'],
  jpg: ['image/jpeg'],
  png: ['image/png'],
};

// ------------------------------------------------------------------ 重要度
export const IMPORTANCE_LEVELS = ['normal', 'important', 'critical'] as const;
export type Importance = (typeof IMPORTANCE_LEVELS)[number];

export const IMPORTANCE_LABEL: Record<Importance, string> = {
  normal: '通常',
  important: '重要',
  critical: '最重要',
};

/** 「重要宿題」= important 以上（6-8／付録B）。 */
export const IMPORTANT_TASK_LEVELS: readonly Importance[] = ['important', 'critical'];

// ------------------------------------------------------------------ リスク
export const RISK_LEVELS = ['low', 'caution', 'high'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

export const RISK_LEVEL_LABEL: Record<RiskLevel, string> = {
  low: '低',
  caution: '注意',
  high: '高',
};

/** 表6-9: 内部は caution で統一し、UI 表示は reasons で切り替える。 */
export const RISK_LEVEL_RANK: Record<RiskLevel, number> = { low: 0, caution: 1, high: 2 };

// ---------------------------------------------------------------- 案件・招待
/** アーカイブから、新郎新婦の名前・提出物・やり取りを自動で消すまでの日数（case-purge と確認画面で共用） */
export const CASE_RETENTION_DAYS = 180;

export const CASE_STATUSES = ['draft', 'active', 'completed', 'archived'] as const;
export type CaseStatus = (typeof CASE_STATUSES)[number];

export const CASE_STATUS_LABEL: Record<CaseStatus, string> = {
  draft: '下書き',
  active: '進行中',
  completed: '完了',
  archived: 'アーカイブ済み',
};

/** line は LINE連携終了前に保存された値の表示用。新規の入力・送信は SENDABLE_CHANNELS に限る。 */
export const CONTACT_CHANNELS = ['line', 'email'] as const;
export type ContactChannel = (typeof CONTACT_CHANNELS)[number];
export const SENDABLE_CHANNELS = ['email'] as const;

export const CONTACT_CHANNEL_LABEL: Record<ContactChannel, string> = {
  line: '公式LINE',
  email: 'メール',
};

/** Phase 1 で使う区分。partner_a／partner_b は Phase 2 の拡張（6-6-1）。 */
export const PARTNER_ROLES = ['groom', 'bride'] as const;
export type PartnerRole = (typeof PARTNER_ROLES)[number];

export const PARTNER_ROLE_LABEL: Record<PartnerRole, string> = {
  groom: '新郎',
  bride: '新婦',
};

// ------------------------------------------------------------ ゲストの出欠回答
/** 1回の回答で登録できる人数（本人＋同伴者）。DB の submit_guest_response() と揃える。 */
export const GUEST_RESPONSE_MAX_PEOPLE = 10;

export const GUEST_AGE_CATEGORIES = ['adult', 'child', 'infant'] as const;
export type GuestAgeCategory = (typeof GUEST_AGE_CATEGORIES)[number];
export const GUEST_AGE_CATEGORY_LABEL: Record<GuestAgeCategory, string> = {
  adult: '大人（中学生以上）',
  child: '子ども（小学生）',
  infant: '幼児（未就学）',
};

export const GUEST_GENDERS = ['male', 'female', 'unspecified'] as const;
export type GuestGender = (typeof GUEST_GENDERS)[number];
export const GUEST_GENDER_LABEL: Record<GuestGender, string> = {
  male: '男性',
  female: '女性',
  unspecified: '回答しない',
};

/**
 * 特記事項のうち「身体的なご事情」の区分。座席や動線の配慮に使う。
 * DB の case_guests_assistance_needs_check と揃える。
 */
export const GUEST_ASSISTANCE_NEEDS = [
  'mobility',
  'wheelchair',
  'pregnancy',
  'hearing',
  'vision',
  'other',
] as const;
export type GuestAssistanceNeed = (typeof GUEST_ASSISTANCE_NEEDS)[number];
export const GUEST_ASSISTANCE_NEED_LABEL: Record<GuestAssistanceNeed, string> = {
  mobility: '足腰が弱い・杖を使う',
  wheelchair: '車いすを使う',
  pregnancy: '妊娠中',
  hearing: '耳が聞こえにくい',
  vision: '目が見えにくい',
  other: 'その他',
};
/** タグ・一覧で使う短い名前。 */
export const GUEST_ASSISTANCE_NEED_SHORT_LABEL: Record<GuestAssistanceNeed, string> = {
  mobility: '足腰',
  wheelchair: '車いす',
  pregnancy: '妊娠中',
  hearing: '耳',
  vision: '目',
  other: '配慮その他',
};

export const GUEST_RELATIONSHIPS = [
  'family',
  'relative',
  'friend',
  'colleague',
  'teacher',
  'other',
] as const;
export type GuestRelationship = (typeof GUEST_RELATIONSHIPS)[number];
export const GUEST_RELATIONSHIP_LABEL: Record<GuestRelationship, string> = {
  family: '家族',
  relative: '親族',
  friend: '友人',
  colleague: '職場関係',
  teacher: '恩師',
  other: 'その他',
};

/** 席次での役割。主賓は前の卓の上座、乾杯のご発声はその次の席に入れる（#179）。 */
export const GUEST_SEAT_ROLES = ['chief', 'toast'] as const;
export type GuestSeatRole = (typeof GUEST_SEAT_ROLES)[number];
export const GUEST_SEAT_ROLE_LABEL: Record<GuestSeatRole, string> = {
  chief: '主賓',
  toast: '乾杯のご発声',
};
/** 席次表に載せる肩書きの上限。DB の varchar(30) と揃える。 */
export const GUEST_SEAT_TITLE_MAX = 30;

export const INVITATION_PURPOSES = ['initial_registration', 'mypage_access'] as const;
export type InvitationPurpose = (typeof INVITATION_PURPOSES)[number];

/** K02 の招待状況セクションに表示する状態（4-3 K02）。 */
export type InvitationState = 'unused' | 'used' | 'expired' | 'revoked';

export const INVITATION_STATE_LABEL: Record<InvitationState, string> = {
  unused: '未使用',
  used: '使用済み',
  expired: '期限切れ',
  revoked: '失効',
};

/** 新規のフォロー記録で選べる連絡方法。LINE連携終了後は新規登録を受け付けない。 */
export const FOLLOW_METHODS = ['phone', 'email', 'meeting', 'other'] as const;
export type FollowMethodOption = (typeof FOLLOW_METHODS)[number];
/** 過去のフォロー記録に残るLINEも表示できるよう、保存データ型は旧値を含める。 */
export type FollowMethod = FollowMethodOption | 'line';

export const FOLLOW_METHOD_LABEL: Record<FollowMethod, string> = {
  phone: '電話',
  line: 'LINE',
  email: 'メール',
  meeting: '打ち合わせ',
  other: 'その他',
};

// --------------------------------------------------------------- 設定・上限
/**
 * 招待トークンの有効期限（13-1 開発チーム決定）。
 * 差し戻し時はこの定数だけを変更すればよい。
 */
export const INVITATION_TTL_DAYS: Record<InvitationPurpose, number> = {
  initial_registration: 14,
  mypage_access: 30,
};

export const INVITATION_MAX_USES: Record<InvitationPurpose, number> = {
  initial_registration: 1,
  mypage_access: 5,
};

/** 入力上限の既定値（4-3 冒頭。個別画面で上書きしない）。 */
export const INPUT_LIMITS = {
  shortText: 100,
  textArea: 1000,
  answerText: 2000,
  templateDescription: 500,
  guestAllergyNote: 500,
  guestAssistanceNote: 500,
  /** ゲストの送付先住所（都道府県から建物名・部屋番号まで） */
  guestAddress: 200,
  fileBytes: 5 * 1024 * 1024,
  caseTotalFileBytes: 100 * 1024 * 1024,
} as const;

/** パスワード要件（6-3-1／13-1）。P03 の入力チェックもこの値を使う。 */
export const PASSWORD_MIN_LENGTH = 12;

/** 初回パスワード設定リンクの有効期限（6-3-1）。 */
export const INVITE_LINK_TTL_HOURS = 72;

/**
 * ログインセッション（6-3-1）。最後の操作から ttlSeconds 操作が無ければ切れる。
 * 操作のたびに延ばすと書き込みが増えるので、DBの期限は refreshAfterSeconds 以上たってから延ばし、
 * その遅れの分だけDBの期限を長くとる（Cookie の期限が ttlSeconds）。
 */
export const SESSION = { ttlSeconds: 3600, refreshAfterSeconds: 300 } as const;

/** ワンタイムコード（6-3-1／5-3 auth_rate_limits の初期値）。 */
export const OTP = {
  length: 6,
  ttlSeconds: 10 * 60,
  resendIntervalSeconds: 60,
  /** 再送の間隔内に受け付ける回数（押し直しを含む）。1時間の上限は requestsPerHour */
  resendBurst: 3,
  requestsPerHour: 5,
  verifyFailuresBeforeInvalidation: 5,
} as const;

/** レート制限の初期値（5-3）。上限超過は 429 RATE_LIMITED。 */
export const RATE_LIMITS = {
  otp_request: { windowSeconds: 3600, max: OTP.requestsPerHour },
  otp_verify: { windowSeconds: 3600, max: 20 },
  /**
   * 5-3「検証失敗5回で当該コードを失効」。
   * 窓はコードの有効期限に合わせる。これより長いと、
   * 期限切れで無効になった古いコードの失敗回数が次のコードを巻き添えにする。
   * 鍵は宛先メールのみで作る（接続元を変えても失効を回避できないように。shared.ts）。
   */
  otp_verify_failure: { windowSeconds: OTP.ttlSeconds, max: OTP.verifyFailuresBeforeInvalidation },
  initial_register: { windowSeconds: 3600, max: 10 },
  password_reset: { windowSeconds: 3600, max: 10 },
  /** 送信元IP＋メールごとの失敗回数。成功したログインは数えない */
  password_login: { windowSeconds: 3600, max: 20 },
  /** ゲストの出欠回答。同じ回線から家族分を続けて送れるよう、認証系より緩める */
  guest_rsvp: { windowSeconds: 3600, max: 30 },
  /** 案件チャットの投稿。利用者単位 */
  chatPost: { windowSeconds: 60, max: 20 },
} as const;

/** 一覧画面の既定表示件数（4-3 一覧画面共通）。 */
export const LIST_PAGE_SIZE = 50;

/**
 * couple_profiles は memo を列レベル権限で剥奪しているため `select *` が 42501 になる。
 * 参照は必ずこの列リストを使う（付録A／12-2 の単一ソース化）。
 */
export const COUPLE_PROFILE_COLUMNS =
  'id, case_id, user_profile_id, partner_role, full_name, kana, email, email_hash, ' +
  'phone, address, is_primary_contact, created_at, updated_at';

/**
 * 一覧の既定並び順（4-3 M01／M02、6-6-2）。同着は id でタイブレークする。
 * 文字列で持つと呼び出し側が .order() を3段書き直すことになり単一ソースにならないため、
 * クエリへ適用する関数として公開する。
 */
export function applyTaskOrder<
  T extends {
    order: (column: string, options?: { ascending?: boolean }) => T;
  },
>(query: T): T {
  return query.order('due_date').order('display_order').order('id');
}
