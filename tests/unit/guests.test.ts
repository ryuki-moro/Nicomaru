/**
 * ゲストの出欠回答: 入力検証（API）と、一覧・集計（新郎新婦とプランナーで共用）を検証する。
 */
import { describe, expect, it } from 'vitest';

import {
  buildGuestFormUrl,
  groupGuestResponses,
  summarizeGuestResponses,
  type GuestRow,
} from '@/lib/services/guests';
import { guestResponseSchema, guestReviewSchema } from '@/lib/validation';

const guest = (overrides: Record<string, unknown> = {}) => ({
  fullName: '山田 花子',
  ageCategory: 'adult',
  gender: 'female',
  ...overrides,
});

const base = {
  attending: true,
  guestSide: 'bride',
  relationship: 'friend',
  postalCode: '100-0005',
  address: '東京都千代田区丸の内1-1-1',
};

describe('guestResponseSchema', () => {
  it('本人と同伴者をまとめて受け付ける', () => {
    const parsed = guestResponseSchema.safeParse({
      ...base,
      guests: [guest({ allergyNote: ' えび ' }), guest({ ageCategory: 'infant' })],
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.guests[0].allergyNote).toBe('えび');
  });

  it('出欠・新郎新婦側・関係・氏名は必須', () => {
    const parsed = guestResponseSchema.safeParse({ guests: [{ fullName: '' }] });
    expect(parsed.success).toBe(false);
    const fields = parsed.error!.issues.map((issue) => issue.path.join('.'));
    expect(fields).toEqual(
      expect.arrayContaining(['attending', 'guestSide', 'relationship', 'guests.0.fullName']),
    );
  });

  it('欠席なら年齢区分・性別は未指定でよい。出席では同伴者ごとに必須', () => {
    const noProfile = { fullName: '山田 花子' };
    expect(
      guestResponseSchema.safeParse({ ...base, attending: false, guests: [noProfile] }).success,
    ).toBe(true);
    const parsed = guestResponseSchema.safeParse({
      ...base,
      guests: [guest(), noProfile],
    });
    expect(parsed.success).toBe(false);
    expect(parsed.error!.issues.map((issue) => issue.path.join('.'))).toEqual([
      'guests.1.ageCategory',
      'guests.1.gender',
    ]);
  });

  it('欠席の回答に同伴者は付けられない', () => {
    const parsed = guestResponseSchema.safeParse({
      ...base,
      attending: false,
      guests: [guest(), guest()],
    });
    expect(parsed.success).toBe(false);
    expect(parsed.error!.issues[0].path).toEqual(['guests']);
  });

  it('身体的なご事情は区分と補足を受け付け、「その他」には内容が要る', () => {
    expect(
      guestResponseSchema.safeParse({
        ...base,
        guests: [guest({ assistanceNeeds: ['mobility', 'wheelchair'] })],
      }).success,
    ).toBe(true);
    const other = guestResponseSchema.safeParse({
      ...base,
      guests: [guest({ assistanceNeeds: ['other'] })],
    });
    expect(other.success).toBe(false);
    expect(other.error!.issues[0].path).toEqual(['guests', 0, 'assistanceNote']);
    expect(
      guestResponseSchema.safeParse({
        ...base,
        guests: [guest({ assistanceNeeds: ['unknown'] })],
      }).success,
    ).toBe(false);
  });

  it('郵便番号は全角やハイフン無しでも「123-4567」の形にそろえ、桁違いは断る', () => {
    for (const input of ['1000005', '１００－０００５', ' 100 - 0005 ', '100ー0005']) {
      const parsed = guestResponseSchema.safeParse({
        ...base,
        postalCode: input,
        guests: [guest()],
      });
      expect(parsed.data?.postalCode).toBe('100-0005');
    }
    const wrong = guestResponseSchema.safeParse({
      ...base,
      postalCode: '100-005',
      guests: [guest()],
    });
    expect(wrong.error!.issues[0].message).toBe('郵便番号は「123-4567」の形でご記入ください');
    const blank = guestResponseSchema.safeParse({ ...base, address: '  ', guests: [guest()] });
    expect(blank.error!.issues[0].path).toEqual(['address']);
  });

  it('ご欠席の回答では送付先を伺わず、送られても保存しない', () => {
    const declined = { ...base, attending: false, guests: [guest()] };
    const withoutAddress = guestResponseSchema.safeParse({
      ...declined,
      postalCode: undefined,
      address: undefined,
    });
    expect(withoutAddress.success).toBe(true);
    expect(withoutAddress.data).toMatchObject({ postalCode: null, address: null });
    // 欠席に切り替える前に入れた住所が届いても捨てる（形が崩れていても断らない）
    const sent = guestResponseSchema.safeParse({ ...declined, postalCode: '12', address: '東京' });
    expect(sent.data).toMatchObject({ postalCode: null, address: null });
    // ご出席なら必須
    const attending = guestResponseSchema.safeParse({
      ...base,
      postalCode: undefined,
      address: undefined,
      guests: [guest()],
    });
    expect(attending.error!.issues.map((issue) => issue.message)).toEqual(
      expect.arrayContaining(['郵便番号をご記入ください', 'ご住所をご記入ください']),
    );
  });

  it('1回の回答は10名まで', () => {
    const parsed = guestResponseSchema.safeParse({
      ...base,
      guests: Array.from({ length: 11 }, () => guest()),
    });
    expect(parsed.success).toBe(false);
  });
});

const row = (overrides: Partial<GuestRow>): GuestRow => ({
  id: 'g1',
  full_name: '本人',
  kana: null,
  relationship: 'friend',
  allergy_note: null,
  invitation_status: 'reply_yes',
  response_group_id: 'r1',
  is_companion: false,
  guest_side: 'bride',
  age_category: 'adult',
  gender: 'female',
  responded_at: '2026-10-01T00:00:00Z',
  created_at: '2026-10-01T00:00:00Z',
  assistance_needs: [],
  assistance_note: null,
  checked_at: null,
  relationship_override: null,
  seat_role: null,
  seat_title: null,
  ...overrides,
});

describe('groupGuestResponses／summarizeGuestResponses', () => {
  it('年齢区分・性別が未指定（欠席）の回答も一覧と集計に載る', () => {
    const declined = [
      row({ id: 'n1', invitation_status: 'reply_no', age_category: null, gender: null }),
    ];
    const [response] = groupGuestResponses(declined);
    expect(response.people[0].ageCategory).toBeNull();
    expect(response.people[0].gender).toBeNull();
    expect(summarizeGuestResponses([response]).declinedPeople).toBe(1);
  });

  const rows: GuestRow[] = [
    row({ id: 'g2', full_name: '同伴', is_companion: true, age_category: 'child' }),
    row({
      id: 'g1',
      allergy_note: 'えび',
      assistance_needs: ['wheelchair', 'mobility'],
      checked_at: '2026-10-03T00:00:00Z',
    }),
    row({
      id: 'g3',
      full_name: '欠席者',
      response_group_id: 'r2',
      invitation_status: 'reply_no',
      responded_at: '2026-10-02T00:00:00Z',
      created_at: '2026-10-02T00:00:00Z',
    }),
  ];

  it('回答単位にまとめ、本人を先頭・新しい回答を先にする', () => {
    const responses = groupGuestResponses(rows);
    expect(responses.map((r) => r.id)).toEqual(['r2', 'r1']);
    expect(responses[1].people.map((p) => p.fullName)).toEqual(['本人', '同伴']);
    expect(responses[1].attending).toBe(true);
    expect(responses[0].attending).toBe(false);
    // 区分は保存順ではなく GUEST_ASSISTANCE_NEEDS の順に並べる
    expect(responses[1].people[0].assistanceNeeds).toEqual(['mobility', 'wheelchair']);
  });

  it('出席者だけを年齢区分・アレルギーで数える', () => {
    expect(summarizeGuestResponses(groupGuestResponses(rows))).toEqual({
      responses: 2,
      attendingPeople: 2,
      declinedPeople: 1,
      byAge: { adult: 1, child: 1, infant: 0 },
      allergyPeople: 1,
      assistancePeople: 1,
      pendingPeople: 1,
    });
  });
});

describe('同じ方の重なった回答（#726）', () => {
  const dup = (id: string, group: string, at: string, overrides: Partial<GuestRow> = {}) =>
    row({
      id,
      response_group_id: group,
      full_name: '田中 美穂',
      kana: 'たなか みほ',
      responded_at: at,
      created_at: at,
      ...overrides,
    });

  it('氏名・ふりがなが同じなら新しい回答だけを人数に数える（空白・全角半角の差は同じ）', () => {
    const responses = groupGuestResponses([
      dup('a', 'r1', '2026-10-01T00:00:00Z'),
      dup('b', 'r2', '2026-10-02T00:00:00Z', { full_name: '田中美穂', kana: 'たなか　みほ' }),
    ]);
    expect(responses.map((r) => [r.id, r.duplicateOf])).toEqual([
      ['r2', null],
      ['r1', 'r2'],
    ]);
    const summary = summarizeGuestResponses(responses);
    expect(summary.attendingPeople).toBe(1);
    expect(summary.responses).toBe(1);
  });

  it('出席から欠席に変えた重なりも、新しい欠席だけを数える', () => {
    const summary = summarizeGuestResponses(
      groupGuestResponses([
        dup('a', 'r1', '2026-10-01T00:00:00Z'),
        dup('b', 'r2', '2026-10-02T00:00:00Z', { invitation_status: 'reply_no' }),
      ]),
    );
    expect([summary.attendingPeople, summary.declinedPeople]).toEqual([0, 1]);
  });

  it('お名前が違う、ふりがなが食い違う、まとめた回答は重なりとみなさない', () => {
    const responses = groupGuestResponses([
      dup('a', 'r1', '2026-10-01T00:00:00Z'),
      dup('b', 'r2', '2026-10-02T00:00:00Z', { full_name: '田中 美咲' }),
      dup('c', 'r3', '2026-10-03T00:00:00Z', { kana: 'たなか みお' }),
      dup('d', 'r4', '2026-10-04T00:00:00Z', { merged_at: '2026-10-05T00:00:00Z' }),
    ]);
    expect(responses.map((r) => r.duplicateOf)).toEqual([null, null, null, null]);
    expect(responses.find((r) => r.id === 'r4')?.mergedAt).toBe('2026-10-05T00:00:00Z');
  });

  it('ふりがなが片方だけ空なら、お名前が同じで重なりとみなす', () => {
    const responses = groupGuestResponses([
      dup('a', 'r1', '2026-10-01T00:00:00Z', { kana: null }),
      dup('b', 'r2', '2026-10-02T00:00:00Z'),
    ]);
    expect(responses.find((r) => r.id === 'r1')?.duplicateOf).toBe('r2');
  });
});

describe('ふりがなが空の回答を介した連鎖（#726）', () => {
  it('同名でふりがなA・空・Bの順なら、空だけが重なり扱いでAとBは両方数える', () => {
    const mk = (id: string, at: string, kana: string | null) =>
      row({
        id,
        response_group_id: id,
        full_name: '田中 美穂',
        kana,
        responded_at: at,
        created_at: at,
      });
    const responses = groupGuestResponses([
      mk('a', '2026-10-03T00:00:00Z', 'たなか みほ'),
      mk('b', '2026-10-02T00:00:00Z', null),
      mk('c', '2026-10-01T00:00:00Z', 'たなか みお'),
    ]);
    expect(responses.map((r) => [r.id, r.duplicateOf])).toEqual([
      ['a', null],
      ['b', 'a'],
      ['c', null],
    ]);
    expect(summarizeGuestResponses(responses).attendingPeople).toBe(2);
  });
});

describe('buildGuestFormUrl', () => {
  it('末尾のスラッシュを重ねない', () => {
    expect(buildGuestFormUrl('https://example.test/', 'abc')).toBe('https://example.test/rsvp/abc');
  });
});

describe('ゲスト一覧の確認（#179）', () => {
  it('直したご関係を使い、回答のご関係も残す', () => {
    const [response] = groupGuestResponses([
      row({
        relationship: 'other',
        relationship_override: 'colleague',
        checked_at: '2026-10-03T00:00:00Z',
      }),
    ]);
    const [person] = response.people;
    expect(person.relationship).toBe('colleague');
    expect(person.answeredRelationship).toBe('other');
    expect(person.checked).toBe(true);
  });

  it('肩書きは入力が無ければ新郎新婦側とご関係から作り、同伴の子どもは「ご家族」を付ける', () => {
    const [response] = groupGuestResponses([
      row({ id: 'g1', guest_side: 'groom', relationship: 'colleague' }),
      row({
        id: 'g2',
        is_companion: true,
        age_category: 'child',
        created_at: '2026-10-01T00:00:01Z',
      }),
      row({
        id: 'g3',
        guest_side: 'groom',
        relationship: 'colleague',
        is_companion: true,
        created_at: '2026-10-01T00:00:02Z',
      }),
    ]);
    expect(response.people.map((p) => p.seatTitle)).toEqual([
      '新郎同僚',
      '新郎同僚ご家族',
      '新郎同僚',
    ]);
  });

  it('入力済みの肩書きと役割はそのまま使い、候補も見本として残す', () => {
    const [response] = groupGuestResponses([
      row({
        guest_side: 'groom',
        relationship: 'colleague',
        seat_title: '新郎上司',
        seat_role: 'chief',
      }),
    ]);
    const [person] = response.people;
    expect(person.seatTitle).toBe('新郎上司');
    expect(person.suggestedSeatTitle).toBe('新郎同僚');
    expect(person.seatRole).toBe('chief');
  });
});

describe('guestReviewSchema', () => {
  it('送った項目だけを受け付け、空の変更と知らない項目は拒否する', () => {
    expect(guestReviewSchema.safeParse({ checked: true }).success).toBe(true);
    expect(guestReviewSchema.safeParse({ seatRole: null, seatTitle: null }).success).toBe(true);
    expect(guestReviewSchema.safeParse({}).success).toBe(false);
    // 表記の直し（敬称を外す・ふりがなを足す）は受け付ける。空のお名前は断る
    expect(guestReviewSchema.safeParse({ fullName: '佐藤 花子', kana: 'さとう' }).success).toBe(
      true,
    );
    expect(guestReviewSchema.safeParse({ fullName: '  ' }).success).toBe(false);
    expect(guestReviewSchema.safeParse({ unknown: '別人' }).success).toBe(false);
    expect(guestReviewSchema.safeParse({ seatRole: 'mc' }).success).toBe(false);
  });
});
