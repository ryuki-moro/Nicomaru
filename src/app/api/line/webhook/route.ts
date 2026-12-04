import { NextResponse } from 'next/server';

// 登録済みWebhook URLへ届く旧イベントに終了を返す互換用 tombstone。middleware側も同じ410を返す。
export async function POST() {
  return NextResponse.json(
    { error: { code: 'GONE', message: 'LINE連携は終了しました' } },
    { status: 410 },
  );
}
