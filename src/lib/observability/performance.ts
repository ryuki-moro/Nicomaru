/** 性能ログの経路名は固定値だけにする。URL・識別子・検索条件は保存しない。 */
const ROUTES = [
  '/api/admin/users',
  '/api/admin/users/[userId]',
  '/api/ai/conversations',
  '/api/ai/conversations/[conversationId]',
  '/api/ai/conversations/[conversationId]/messages',
  '/api/ai/conversations/[conversationId]/handoff',
  '/api/ai/faq',
  '/api/ai/faq/handoff',
  '/api/ai/jobs',
  '/api/ai/jobs/[jobId]',
  '/api/ai/knowledge',
  '/api/ai/knowledge/[id]',
  '/api/ai/status',
  '/api/auth/demo-login',
  '/api/auth/initial-register',
  '/api/auth/otp-request',
  '/api/auth/otp-verify',
  '/api/auth/password-reset',
  '/api/auth/password-login',
  '/api/auth/password-update',
  '/api/auth/role-switch',
  '/api/auth/sign-out',
  '/api/dev/mailbox',
  '/api/cases',
  '/api/cases/[caseId]',
  '/api/cases/[caseId]/archive',
  '/api/cases/[caseId]/assign-tasks',
  '/api/cases/[caseId]/follow-logs',
  '/api/cases/[caseId]/follow-logs/[logId]',
  '/api/cases/[caseId]/guest-check',
  '/api/cases/[caseId]/guest-form',
  '/api/cases/[caseId]/guest-responses/[responseId]',
  '/api/cases/[caseId]/guest-tags',
  '/api/cases/[caseId]/guest-tags/[tagId]',
  '/api/cases/[caseId]/guests/[guestId]',
  '/api/cases/[caseId]/guests/[guestId]/tags',
  '/api/cases/[caseId]/handover',
  '/api/cases/[caseId]/invitations',
  '/api/cases/[caseId]/chat-refs',
  '/api/cases/[caseId]/messages',
  '/api/cases/[caseId]/messages/read',
  '/api/cases/[caseId]/messages/ticket',
  '/api/cases/[caseId]/invitations/[invitationId]/send',
  '/api/cases/[caseId]/risk/recalculate',
  '/api/cases/[caseId]/seating-chart',
  '/api/cases/[caseId]/seating-chart/review',
  '/api/cases/[caseId]/seating-chart/submit',
  '/api/cases/[caseId]/seating-layouts',
  '/api/cases/[caseId]/seating-layouts/[layoutId]',
  '/api/cases/[caseId]/stage-plan',
  '/api/cases/[caseId]/stage-plan/review',
  '/api/cases/[caseId]/stage-plan/submit',
  '/api/cases/[caseId]/tasks',
  '/api/cases/[caseId]/tasks/[taskId]',
  '/api/cases/[caseId]/tasks/[taskId]/attachment',
  '/api/dashboard/follow-up-today',
  '/api/files/upload',
  '/api/messages/[messageId]',
  '/api/messages/[messageId]/task',
  '/api/files/[fileId]/download',
  '/api/health',
  '/api/internal/ai-job-reclaim',
  '/api/internal/case-purge',
  '/api/internal/notifications-dispatch',
  '/api/internal/rate-limit-cleanup',
  '/api/internal/risk-recalculate',
  '/api/internal/usage-rollup',
  '/api/internal/monitoring',
  '/api/internal/audit-log-purge',
  '/api/line/link',
  '/api/line/webhook',
  '/api/mypage/case',
  '/api/notifications',
  '/api/notifications/send',
  '/api/rsvp/[token]',
  '/api/submissions/[submissionId]/review',
  '/api/system/notification-logs.csv',
  '/api/tasks/[taskId]/submit',
  '/api/venues',
  '/api/venues/[venueId]',
  '/api/venues/[venueId]/halls',
  '/api/venues/[venueId]/halls/[hallId]',
  '/api/venues/[venueId]/halls/[hallId]/panoramas',
  '/api/venues/[venueId]/halls/[hallId]/panoramas/[panoramaId]',
  '/api/venues/[venueId]/halls/[hallId]/panoramas/[panoramaId]/yaw-offset',
  '/api/venues/[venueId]/halls/[hallId]/panoramas/[panoramaId]/photos/[variant]',
  '/api/venues/[venueId]/halls/[hallId]/panorama-links',
  '/api/venues/[venueId]/halls/[hallId]/splat',
  '/api/venues/[venueId]/halls/[hallId]/splat/parts',
  '/api/venues/[venueId]/halls/[hallId]/splat/alignment',
  '/api/halls/[hallId]/panoramas/[panoramaId]/image',
  '/api/halls/[hallId]/splat',
  '/',
  '/login',
  '/login/staff',
  '/dev/mailbox',
  '/password',
  '/register/[token]',
  '/rsvp/[token]',
  '/error',
  '/mypage',
  '/mypage/account',
  '/mypage/ai',
  '/mypage/case',
  '/mypage/chat',
  '/mypage/faq',
  '/mypage/guests',
  '/mypage/notifications',
  '/mypage/seating',
  '/mypage/tasks',
  '/mypage/tasks/[taskId]',
  '/mypage/timeline',
  '/mypage/venue',
  '/mypage/stage',
  '/cases',
  '/cases/new',
  '/cases/[caseId]',
  '/cases/[caseId]/archive',
  '/cases/[caseId]/edit',
  '/cases/[caseId]/chat',
  '/cases/[caseId]/ai',
  '/cases/[caseId]/follow',
  '/cases/[caseId]/meeting-notes',
  '/cases/[caseId]/sheet',
  '/cases/[caseId]/venue',
  '/dashboard',
  '/notifications',
  '/inbox',
  '/halls',
  '/plan-types',
  '/submissions',
  '/submissions/[submissionId]',
  '/system',
  '/templates',
  '/knowledge',
  '/chats',
  '/templates/[templateId]',
  '/users',
  '/users/new',
  '/users/[userId]',
  '/venues',
  '/venues/new',
  '/venues/[venueId]',
  '/venues/[venueId]/halls',
  '/venues/[venueId]/halls/[hallId]',
] as const;

// 静的な /new 等を動的IDより先に判定する。未知のパスも原文をログへ返さない。
const routePatterns = [...ROUTES]
  .sort((a, b) => Number(a.includes('[')) - Number(b.includes('[')))
  .map((name) => ({
    name,
    segments: name.split('/'),
  }));

export function performanceRouteName(path: string): string {
  const pathname = path.split(/[?#]/, 1)[0];
  const parts = pathname.split('/');
  return (
    routePatterns.find(
      ({ segments }) =>
        segments.length === parts.length &&
        segments.every((segment, index) =>
          segment.startsWith('[') ? parts[index].length > 0 : segment === parts[index],
        ),
    )?.name ?? 'unknown'
  );
}

const METHODS = ['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE'];

export interface ApiPerformanceEvent {
  event: 'api_performance';
  route: string;
  method: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  status: number;
  failed: boolean;
}

/** ログ基盤が使えなくても業務APIの結果を変えない。 */
export function recordApiPerformance(
  request: Request,
  startedAt: number,
  startedMono: number,
  status: number,
): void {
  try {
    const event: ApiPerformanceEvent = {
      event: 'api_performance',
      route: performanceRouteName(new URL(request.url).pathname),
      method: METHODS.includes(request.method) ? request.method : 'OTHER',
      startedAt: new Date(startedAt).toISOString(),
      finishedAt: new Date().toISOString(),
      durationMs: Math.round(Math.max(0, performance.now() - startedMono) * 100) / 100,
      status,
      failed: status >= 400,
    };
    console.info(JSON.stringify(event));
  } catch {
    // 性能情報は補助情報。ログ出力の失敗から認証・業務処理を再実行しない。
  }
}

export interface ApiUnhandledErrorEvent {
  event: 'api_unhandled_error';
  route: string;
  method: string;
  errorName: string;
}

/** 例外の種別名だけを取り出す。自作の name に本文を詰められても残さないよう、識別子の形に限る。 */
function errorKind(error: unknown): string {
  if (!(error instanceof Error)) return 'NonError';
  return /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(error.name) ? error.name : 'Error';
}

/**
 * 想定外の例外（ApiError 以外）を1行のJSONで残す。どのAPIで何の種類の例外かだけを出し、
 * 例外本文・URL・クエリ・ID・メールアドレスは含めない（DB等の例外本文にはPIIが含まれ得る）。
 */
export function recordApiUnhandledError(request: Request, error: unknown): void {
  try {
    const event: ApiUnhandledErrorEvent = {
      event: 'api_unhandled_error',
      route: performanceRouteName(new URL(request.url).pathname),
      method: METHODS.includes(request.method) ? request.method : 'OTHER',
      errorName: errorKind(error),
    };
    console.error(JSON.stringify(event));
  } catch {
    // ログ出力の失敗で 500 応答そのものを変えない。
  }
}

const WEB_VITALS = ['FCP', 'LCP', 'TTFB', 'INP', 'CLS'] as const;

/** Metric の id/entries/attribution はDOMやURLを含み得るため受け取らない。 */
export function screenPerformanceEvent(
  pathname: string,
  name: string,
  value: number,
  timeOrigin: number,
) {
  if (
    !WEB_VITALS.some((allowed) => allowed === name) ||
    !Number.isFinite(value) ||
    value < 0 ||
    !Number.isFinite(timeOrigin) ||
    timeOrigin < 0 ||
    timeOrigin > 8.64e15
  )
    return null;
  return {
    event: 'screen_performance',
    route: performanceRouteName(pathname),
    metric: name,
    value: Math.round(value * 1000) / 1000,
    unit: name === 'CLS' ? 'score' : 'ms',
    startedAt: new Date(timeOrigin).toISOString(),
    observedAt: new Date().toISOString(),
  };
}
