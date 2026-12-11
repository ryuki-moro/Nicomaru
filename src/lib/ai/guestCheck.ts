/**
 * ゲストの出欠回答の一次チェック（機能9-4 を、提出CSVの代わりにゲスト回答へかける）。
 *
 * 以前は送付先を集めるために「ゲストリスト提出（CSV）」を出してもらい、その CSV に
 * 9-4 の①ルール・②ローカルLLMをかけていた。送付先は出欠の回答フォームで伺うようになったので
 * （migrations/0039_guest_address.sql）、同じ検査を回答の一覧にかける。
 *
 * 回答の一覧を「1人1行」の表に起こし、提出CSVと同じ checkCsvText に通す。
 * 行番号は一覧の並び（新しい回答が先、回答の中は本人→同伴者）と同じにして、
 * 画面では行番号の代わりにお名前で示す。
 *
 * ご欠席の回答には送付先が無いので、未回答の指摘はご出席の回答だけにかける。
 * ②（LLM）へ渡すのは氏名・ふりがな・住所だけ（7-4 の入力最小化）。郵便番号・アレルギー・
 * ご事情などは渡さない。郵便番号は回答時に形をそろえているので、ここでは検査しない。
 */
import type { CsvSchemaDefinition, DefectFinding } from '@/lib/ai/defectCheck';
import { checkCsvText } from '@/lib/ai/submissionCheck';
import type { GuestResponse } from '@/lib/services/guests';

/** 表の列。pattern を持たない列が②へ渡る（submissionCheck.ts の buildLlmInput）。 */
export const GUEST_CHECK_SCHEMA: CsvSchemaDefinition = {
  columns: [
    { name: '氏名', required: true },
    { name: 'ふりがな', required: true },
    // 送付先は回答者本人の行にだけある。同伴者の行は空なので、未入力は下で本人の行だけ確かめる
    { name: '住所', required: false },
  ],
  uniqueBy: ['氏名'],
};

export interface GuestCheckRow {
  /** 1始まりの行番号（指摘の row と同じ） */
  row: number;
  guestId: string;
  fullName: string;
  companion: boolean;
}

export interface GuestCheckResult {
  rows: GuestCheckRow[];
  /** ①ルールの指摘 */
  findings: DefectFinding[];
  /** ②へ渡す本文（氏名・ふりがな・住所だけ） */
  llmInput: string;
}

const csvCell = (value: string) =>
  /[",\n\r]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;

export function checkGuestResponses(responses: GuestResponse[]): GuestCheckResult {
  const rows: GuestCheckRow[] = [];
  const lines = ['氏名,ふりがな,住所'];
  const missingAddress: DefectFinding[] = [];
  for (const response of responses) {
    response.people.forEach((person, index) => {
      const row = rows.length + 1;
      const companion = index > 0;
      rows.push({ row, guestId: person.id, fullName: person.fullName, companion });
      lines.push(
        [person.fullName, person.kana, companion ? '' : response.address].map(csvCell).join(','),
      );
      // 送付先は回答に1つで、ご出席の回答でだけ伺う。住所欄を足す前の回答には無い
      if (!companion && response.attending && !response.address) {
        missingAddress.push({
          row,
          column: '住所',
          type: 'missing',
          detail: '送付先のご住所が未回答です',
          confidence: 1,
        });
      }
    });
  }
  if (rows.length === 0) return { rows, findings: [], llmInput: '' };
  const checked = checkCsvText(lines.join('\n'), GUEST_CHECK_SCHEMA);
  return {
    rows,
    findings: [...checked.findings, ...missingAddress].sort((a, b) => a.row - b.row),
    llmInput: checked.llmInput,
  };
}

/** 指摘を「お名前つき」の1行にする（画面と、連絡文の下書きの材料に使う）。 */
export function describeGuestFinding(finding: DefectFinding, rows: GuestCheckRow[]): string {
  const row = rows.find((r) => r.row === finding.row);
  const who = row
    ? `${row.fullName || '（お名前なし）'}さま${row.companion ? '（同伴）' : ''}`
    : '';
  // 「3行目と同じ内容です」のような行番号は、お名前に置き換える
  const detail = finding.detail.replace(/(\d+)行目/g, (text, n: string) => {
    const other = rows.find((r) => r.row === Number(n));
    return other ? `${other.fullName}さま` : text;
  });
  return [who, finding.column && `${finding.column}：`, detail].filter(Boolean).join(' ');
}
