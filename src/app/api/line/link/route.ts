import { route } from '@/lib/api/route';
import { NextResponse } from 'next/server';

// 旧クライアントが呼び出した際に終了を明示する互換用 tombstone。削除すると 404 となり、終了理由を返せない。
export const POST = route(async () => {
  return NextResponse.json(
    { error: { code: 'GONE', message: 'LINE連携は終了しました' } },
    { status: 410 },
  );
});
