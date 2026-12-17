"""詳細設計のMermaid原本・SVG・PDFを同じ図データから生成する。外部通信なし。"""
from pathlib import Path
import json, re, math, sys
from xml.sax.saxutils import escape
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "docs" / "詳細設計"
FIG = OUT / "図"
FIG.mkdir(parents=True, exist_ok=True)
schema = json.loads((OUT / "schema.json").read_text(encoding="utf-8"))
progress = json.loads((ROOT / "docs/archive/implementation-progress-20261127.json").read_text(encoding="utf-8"))
pdfmetrics.registerFont(TTFont("JP", "C:/Windows/Fonts/meiryo.ttc", subfontIndex=0))
W, H = 1200, 850
PINK, INK, GRAY, BG = "#993556", "#2C2C2A", "#5F5E5A", "#F7F5F0"
pages = []
# --er-only: ER図（08〜12・ER-全体）だけを書き出す。PDFは全ページを作り直す。
ER_ONLY = "--er-only" in sys.argv[1:]

def width(s, size):
    return pdfmetrics.stringWidth(s, "JP", size)

def wrapped(s, maxwidth, size):
    lines = []
    for paragraph in str(s).split("\n"):
        current = ""
        for char in paragraph:
            if current and width(current + char, size) > maxwidth:
                lines.append(current)
                current = char
            else:
                current += char
        lines.append(current)
    return lines

class Diagram:
    def __init__(self, slug, title, subtitle):
        self.slug, self.title, self.ops = slug, title, []
        self.rect(0, 0, W, H, BG, BG)
        self.text(36, 43, title, 27, PINK)
        self.text(36, 77, subtitle, 13, GRAY)
        self.line([(36, 94), (1164, 94)], "#D3D1C7")
        self.text(36, 823, "にこまる | 実装連動の詳細設計 | 2026-10-09 | 学校発表・模擬データ用", 11, GRAY)
        self.text(1120, 823, str(len(pages) + 1).zfill(2), 12, GRAY)
        pages.append(self)

    def rect(self, x, y, w, h, fill="white", stroke="#D3D1C7"):
        self.ops.append(("rect", x, y, w, h, fill, stroke))

    def text(self, x, y, value, size=15, color=INK):
        self.ops.append(("text", x, y, str(value), size, color))

    def lines(self, x, y, value, maxwidth, size=15, leading=22):
        lines = wrapped(value, maxwidth, size)
        for index, line in enumerate(lines):
            self.text(x, y + index * leading, line, size)
        return len(lines) * leading

    def line(self, points, color="#89857B", arrow=False):
        self.ops.append(("line", points, color, arrow))

    def box(self, x, y, w, h, title, detail="", fill="white"):
        self.rect(x, y, w, h, fill)
        self.text(x + 14, y + 26, title, 17, PINK)
        if detail:
            self.lines(x + 14, y + 52, detail, w - 28, 14, 20)

    def flow(self, nodes, edges):
        for a, b, label, *opt in edges:
            ax, ay, aw, ah, *_ = nodes[a]
            bx, by, bw, bh, *_ = nodes[b]
            if by < ay and abs((ax+aw/2)-(bx+bw/2)) < 20:
                if a == 'f':
                    points = [(ax,ay+ah/2),(ax-55,ay+ah/2),(ax-55,by+bh/2),(bx,by+bh/2)]
                else:
                    points = [(ax+aw/2,ay),(ax+aw/2,(ay+by+bh)/2),(bx+bw/2,(ay+by+bh)/2),(bx+bw/2,by+bh)]
            elif by >= ay + ah:
                points = [(ax + aw/2, ay + ah), (ax + aw/2, (ay+ah+by)/2), (bx+bw/2, (ay+ah+by)/2), (bx+bw/2, by)]
            elif bx < ax:
                points = [(ax, ay+ah/2), ((ax+bx+bw)/2, ay+ah/2), ((ax+bx+bw)/2, by+bh/2), (bx+bw, by+bh/2)]
            else:
                points = [(ax+aw, ay+ah/2), ((ax+aw+bx)/2, ay+ah/2), ((ax+aw+bx)/2, by+bh/2), (bx, by+bh/2)]
            self.line(points, arrow=True)
            if label:
                xx, yy = points[1]
                xx += opt[0] if opt else 0
                size = 11
                self.rect(xx - 5, yy - 17, width(label, size) + 10, 20, BG, BG)
                self.text(xx, yy - 2, label, size, GRAY)
        for x, y, w, h, title, detail in nodes.values():
            self.box(x, y, w, h, title, detail)
        mermaid = ["flowchart TD"]
        for key, node in nodes.items():
            label = (node[4] + "<br/>" + node[5]).replace("\n", "<br/>").replace('"', "'")
            mermaid.append(f'  {key}["{label}"]')
        for a, b, label, *_ in edges:
            mermaid.append(f'  {a} -->|"{label}"| {b}' if label else f'  {a} --> {b}')
        self.source("\n".join(mermaid))

    def source(self, text):
        self.mmd = text + "\n"  # 書き出しは最後にまとめる（--er-only で01〜07を上書きしないため）

    def svg(self):
        elements = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" role="img">',
                    f"<title>{escape(self.title)}</title>",
                    '<style>text{font-family:Meiryo,"Noto Sans JP",sans-serif}</style>']
        for op in self.ops:
            if op[0] == "rect":
                _, x,y,w,h,fill,stroke = op
                elements.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="6" fill="{fill}" stroke="{stroke}"/>')
            elif op[0] == "text":
                _, x,y,s,size,color = op
                elements.append(f'<text x="{x}" y="{y}" font-size="{size}" fill="{color}">{escape(s)}</text>')
            else:
                _, points,color,arrow = op
                elements.append(f'<polyline points="{" ".join(f"{x},{y}" for x,y in points)}" fill="none" stroke="{color}" stroke-width="1.5"/>')
                if arrow:
                    elements.append(f'<polygon points="{" ".join(f"{x},{y}" for x,y in arrowhead(points))}" fill="{color}"/>')
        elements.append("</svg>")
        (FIG / (self.slug + ".svg")).write_text("\n".join(elements), encoding="utf-8")

def arrowhead(points):
    x,y = points[-1]
    px,py = points[-2]
    angle = math.atan2(y-py, x-px)
    return [(x,y), (x-9*math.cos(angle-0.45),y-9*math.sin(angle-0.45)), (x-9*math.cos(angle+0.45),y-9*math.sin(angle+0.45))]

d = Diagram("01-構成と責任", "01  構成と責任分担", "利用者の通信と限定的なシステム通信を分離。AIはアプリ内からWorkers AIを呼ぶ。")
d.flow({
    "client": (36,130,305,115,"ブラウザ / ホーム画面アプリ","couple / planner / admin\nService Workerは機微情報を保存しない"),
    "web": (434,130,330,115,"Next.js / Cloudflare Workers","画面・入力検証・認証・Origin検証\nD1のSQL条件で所属・担当を検証"),
    "auth": (855,130,310,115,"Better Auth","6桁コード / パスワード / セッション\nactiveプロフィールと照合"),
    "db": (434,355,330,115,"Cloudflare D1 / R2","D1 batchの原子性 + 所属・担当のSQL条件\nR2の非公開ファイル + 都度の権限検査"),
    "notify": (855,355,310,115,"Resend（メール）","通知本文を外部へ送信する専用出口\n送信結果を記録し失敗は再試行"),
    "cron": (36,355,305,115,"Cron Triggers / GitHub Actions","Cronは共有secret付きの内部APIを呼ぶ\nActionsは/api/healthの死活監視"),
    "worker": (434,580,330,115,"アプリ内のAI処理","応答後の処理（waitUntil）で実行\nAI用の鍵を外へ配らない"),
    "workers_ai": (855,580,310,115,"Cloudflare Workers AI","必要な最小入力 / JSON出力\n人が確認・修正して採用"),
}, [("client","web","HTTPS"),("web","auth","本人確認"),("web","db","SQL条件で検証"),("web","notify","必要な通知のみ",330),("cron","db","内部API"),("worker","db","ジョブ取得・結果"),("worker","workers_ai","束縛で呼び出し")])
d.box(36,580,305,115,"チャットWorker","Durable Object（Cloudflare）\nWebSocketは「新着あり」の合図だけ\n本文はHTTP APIで取得")
d.line([(36,200),(24,200),(24,622),(36,622)], arrow=True)
d.line([(24,224),(24,200),(36,200)], arrow=True)
d.text(44,545,"WebSocket（短命チケット）",11,GRAY)
d.line([(450,245),(450,300),(372,300),(372,637.5),(341,637.5)], arrow=True)
d.text(380,550,"新着通知（service binding）",11,GRAY)
d.source(d.mmd+'  chat["チャットWorker<br/>Durable Object（Cloudflare）<br/>WebSocketは「新着あり」の合図だけ<br/>本文はHTTP APIで取得"]\n  client <-->|"WebSocket（短命チケット）"| chat\n  web -->|"新着通知（service binding）"| chat\n')
d.lines(40,749,"学校の最終発表・デモが対象。常時本番運用/商用SLAは今回の予定に含めない。",1100,14)

d = Diagram("02-画面遷移", "02  公開画面と役割別の画面遷移", "31画面ID。URL・機能との完全対応は「機能画面対応.md」を参照。")
for i, screen in enumerate(progress["screens"][:4]):
    d.box(36+i*286,125,264,78,screen["id"]+" "+screen["title"],"未ログイン可")
groups = [
    ("couple",["M01","M02","M03","M04","M05","M06"]),
    ("planner / staff",["D01","K01","K02","K03","K04","K05","D02","D03","D04","D05","N01"]),
    ("式場管理 admin",["T01","T02","T03","U01","U02","U03","U04"]),
    ("system_admin",["S01","S02","S03"]),
]
screenmap = {s["id"]:s for s in progress["screens"]}
screenmap["M06"] = {**screenmap["M06"], "title": "アカウント"}  # LINE連携終了に合わせる(アーカイブJSONの旧名を使わない)
mmd = ["flowchart TD",'  P01["P01 ログイン"] --> ROLE{"active / role"}']
d.rect(36,218,1128,30,"#FBEAF0","#FBEAF0")
d.text(48,239,"認証成功後のactive / roleで着地点を決定。各グループ内の操作もAPIとD1のSQL条件で範囲を制限する。",13,PINK)
for i,(name, ids) in enumerate(groups):
    x = 36+i*286
    d.line([(x+132,248),(x+132,267)],arrow=True)
    d.box(x,267,264,358,name)
    for j,sid in enumerate(ids):
        d.text(x+14,327+j*25,sid+"  "+screenmap[sid]["title"],13)
        mmd.append(f'  {sid}["{sid} {screenmap[sid]["title"]}"]')
    landing = {"couple":"M01","planner / staff":"D01","式場管理 admin":"D01","system_admin":"S03"}[name]
    mmd.append(f'  ROLE -->|"{name}"| {landing}')
for a,b in [("M01","M02"),("M02","M03"),("M01","M04"),("M01","M05"),("M01","M06"),
            ("D01","K01"),("K01","K03"),("K01","K02"),("K02","K04"),("K02","K05"),
            ("K02","D02"),("K02","D03"),("K02","D04"),("K02","D05"),
            ("T01","T02"),("U01","U02"),("U01","U03"),("U01","U04"),("S01","S02")]:
    mmd.append(f'  {a} --> {b}')
mmd += ['  P02["P02 招待登録"] --> M01','  P03["P03 パスワード設定"] --> P01','  P04["P04 エラー"]',
        '  ROLE -->|"未認証"| P01','  ROLE -->|"権限不足"| P04']
chat_defs = ['  CHAT_K["K02 案件チャット /cases/{id}/chat"]', '  CHAT_M["M01 チャット /mypage/chat"]']
chat_edges = ['  K02 --> CHAT_K', '  M01 --> CHAT_M', '  M05 --> CHAT_M']
i = mmd.index('  ROLE -->|"planner / staff"| D01'); mmd[i:i] = chat_defs
j = mmd.index('  K02 --> D05') + 1; mmd[j:j] = chat_edges
d.source("\n".join(mmd))
d.box(36,658,1128,114,"拒否・再操作","API: 未認証401 / 不正Origin・権限不足403 / 存在しない・不可視404。\n期限切れ招待は再発行を依頼。新郎新婦のログイン・招待登録はメールの6桁コードで本人確認する。\n画面の権限不足は役割別着地点へ戻す。APIの403と画面redirectを混同しない。")

d = Diagram("03-コアシーケンス", "03  案件登録から提出物の確認まで", "DBの確定とAuth/R2/外部送信は別境界。招待の消費は本人確認の後に行う。")
actors = [("staff","プランナー"),("api","Next.js API"),("db","D1 / R2"),("auth","認証 / 通知"),("couple","新郎新婦")]
xs = [115,350,585,820,1055]
for (key,label),x in zip(actors,xs):
    d.box(x-80,125,160,55,label)
    d.line([(x,180),(x,731)],"#D3D1C7")
messages = [
    ("staff","api","案件入力 / POST cases"),
    ("api","db","createCase: 案件・2招待・履歴をD1 batchで一括確定"),
    ("db","api","201用のID / URLの平文はアプリが1度だけ返す"),
    ("staff","api","別要求で宿題割当・招待送付"),
    ("api","auth","通知送信（未構成/失敗は発行成功と区別）"),
    ("couple","api","招待token + 初回登録情報"),
    ("api","db","registerCouple: 期限/回数/失効を検証し利用者を作成"),
    ("api","auth","6桁コードでメール確認（Better Auth）"),
    ("api","db","確認後に招待を条件付きUPDATEで1回だけ消費"),
    ("couple","api","提出（ファイルは先にR2へ保存）"),
    ("api","db","submitTask: 最新提出をD1 batchで更新"),
    ("staff","api","確認 または 不備コメント"),
    ("api","db","reviewSubmission: 競合検査・状態更新"),
]
mmd = ["sequenceDiagram"]+[f"  participant {key} as {label}" for key,label in actors]
lookup = dict(zip([a[0] for a in actors],xs))
for i,(a,b,text) in enumerate(messages):
    y = 214+i*42
    d.line([(lookup[a],y),(lookup[b],y)],arrow=True)
    textx = min(lookup[a],lookup[b])+6
    d.text(textx,y-7,text,11)
    mmd.append(f"  {a}->>{b}: {text}")
d.source("\n".join(mmd))
d.text(36,779,"不備ありは再提出へ。AI案は任意の補助であり、提出/確認/通知の確定を自動代行しない。",14)

d = Diagram("04-宿題と提出状態", "04  宿題・提出の状態遷移", "案件宿題の現在状態と、提出バージョンごとのreview_statusを分ける。")
d.flow({
    "n": (40,145,235,100,"not_started","未着手"),
    "s": (380,145,235,100,"submitted","確認待ち"),
    "c": (875,145,275,100,"confirmed","プランナーが確認"),
    "f": (380,370,235,100,"needs_fix","不備コメント → 再提出"),
    "w": (40,580,235,100,"waived","staffが対応不要にする"),
    "draft": (710,370,440,100,"task_submissions: draft","一時保存は2人で1件を共有（最新提出を上書き）\n開いた後に相手が保存・提出していたら409"),
    "versions": (710,580,440,100,"提出バージョンを追加","draft / submitted / needs_fix / confirmed\n最新提出(is_latest)を条件付きUPDATEで競合制御"),
}, [("n","s","提出"),("s","c","確認"),("s","f","不備"),("f","s","再提出"),("n","w","免除"),("draft","versions","提出として確定")])
d.lines(40,742,"旧提出の確認操作は最新状態と照合し409を返す。画面だけで状態を更新せずD1のSQL条件を正本とする。",1100,14)

d = Diagram("05-招待と利用者状態", "05  招待の利用可能条件と利用者の状態", "招待にはstatus列を足さず、期限・回数・取消列から状態を導出する。")
d.flow({
    "issued": (40,145,290,104,"招待発行","token_hashのみ保存\n平文URLは発行応答の1回のみ"),
    "check": (450,145,310,104,"招待の検証・消費","purpose / expires_at / revoked_at\nuse_count < max_uses"),
    "used": (880,145,280,104,"登録・消費","利用者・profileを作成\nメール確認後に1回だけ消費"),
    "revoked": (40,380,290,104,"期限切れ / 失効 / 上限","消費不可。K02で再発行\n旧URLを再び有効にしない"),
    "invited": (450,380,310,104,"invited","初回パスワード設定待ち\nactiveでないため業務APIは拒否"),
    "active": (880,380,280,104,"active","業務操作可能\n所属式場・案件はSQL条件で検証"),
    "suspended": (450,610,310,104,"suspended","管理者が停止 / 復帰\n担当引継ぎを確認"),
    "deleted": (880,610,280,104,"deleted","論理削除\n認証済みでも業務APIは拒否"),
}, [("issued","check","URL利用"),("check","used","条件一致"),("issued","revoked","時間/取消"),("invited","active","設定完了"),("active","suspended","停止"),("active","deleted","削除")])
d.source(d.mmd+"\n  suspended -->|復帰| active\n")
d.text(40,774,"公開APIもOrigin・レート制限を維持。アカウントの存在を認証エラー文言から推測できないようにする。",14)

d = Diagram("06-通知と定期処理", "06  通知の選択・送信結果と定期処理", "送信権はDBで行ごとに確保。失敗と未送信を「送信済み」にしない。")
d.flow({
    "queue": (40,140,280,110,"notifications: queued","新規通知 / 日次リマインド\nアプリ内通知は外部送信なし"),
    "choose": (445,140,315,110,"送信権の確保","行ごとにclaim_token・lease_until\n同時実行でも二重送信しない"),
    "email": (880,140,280,110,"メール送信","Resend構成と送信結果を確認\nLINE指定の旧データもメールへ"),
    "result": (880,365,280,110,"sent / failed","notification_logsに結果\n失敗はnext_attempt_atを設定"),
    "retry": (445,365,315,110,"再試行","間隔を空けて最大8回まで\n超過は失敗のまま残し監視へ"),
    "batch": (40,590,315,115,"Cron Triggers","scheduled-jobs.tsで時刻とAPIを対応\nUTC指定。現在は日次の監視のみ"),
    "internal": (445,590,315,115,"内部API認証","x-internal-cron-secret必須\nユーザーCookieに依存しない"),
    "record": (880,590,280,115,"batch_runs / system_alerts","開始・終了・件数・失敗段階\n監視条件の重複/復旧を管理"),
}, [("queue","choose","外部通知"),("choose","email","取得できた行"),("email","result","結果"),("result","retry","失敗"),("retry","choose","再取得"),("batch","internal","定期実行"),("internal","record","記録")])
d.lines(40,755,"LINE連携は終了済み。通知はアプリ内とメール(Resend)のみ。送信失敗は記録し、上限回数まで再試行する。",1100,13)

d = Diagram("07-AI非同期と縮退", "07  AIジョブの非同期処理と停止時の動作", "AIは任意の補助。生成結果を人が確認・修正してから業務へ反映する。")
d.flow({
    "input": (40,140,280,105,"画面 / 業務イベント","必要最小限の入力を整形\n要求を同期推論で待たせない"),
    "queued": (445,140,315,105,"queued","アプリ内処理が取得\npromptはDB設定から解決"),
    "processing": (880,140,280,105,"processing","Workers AI / JSON検証\n投入時・状態確認時に実行"),
    "done": (445,365,315,110,"done","出力は下書き / 候補\nconfirmed または discarded"),
    "human": (880,365,280,110,"人の確認・修正","分類/文面/準備シート/起票案\n自動送信・自動承認しない"),
    "reclaim": (40,590,280,110,"滞留回収","3分超のprocessingを回収\nattempts < 3ならqueuedへ"),
    "failed": (445,590,315,110,"failed / 利用不可","上限到達、設定不足等を表示\nAI束縛なしで補助利用不可"),
    "manual": (880,590,280,110,"通常操作を継続","手入力・確認・提出・通知は利用可\nAIの停止で主導線を止めない"),
}, [("input","queued","投入"),("queued","processing","claim / lock"),("processing","done","妥当な出力"),("done","human","採用前"),("processing","reclaim","タイムアウト"),("reclaim","failed","上限到達"),("failed","manual","縮退")])
d.source(d.mmd+"\n  reclaim -->|上限未満| queued\n  human -->|採用| confirmed\n  human -->|破棄| discarded\n")
d.text(40,770,"FAQ/RAG、リスケジュール案、引継ぎサマリー、セット提案、翻訳は条件付き拡張で今回対象外。",13)

tablemap = {t["name"]:t for t in schema["tables"]}
# 使われなくなる表も実体どおり載せ、カードに注記する。
UNUSED = {"ai_worker_heartbeats": "Ollamaワーカーの心拍。PR #573 の merge 後は未使用"}
groups = [
    ("08-ER-案件と利用者","案件・利用者・認証",["venues","user_profiles","user","account","session","verification","rateLimit","app_auth_limits","plan_types","wedding_cases","case_counters","case_audit","couple_profiles","case_invitations"]),
    ("09-ER-宿題と進行支援","宿題・提出と進行支援",["task_templates","plan_task_templates","case_tasks","task_submissions","storage_files","risk_rules","risk_score_snapshots","communication_logs","follow_logs","meeting_notes","meeting_sheets"]),
    ("10-ER-チャットと通知","チャット・FAQ・通知",["case_messages","case_message_reads","case_message_refs","venue_knowledge","notifications","notification_logs","notification_settings","notification_quota_counters","local_mailbox"]),
    ("11-ER-ゲストと会場","ゲスト・席次・会場",["case_guests","case_guest_tags","case_guest_tag_links","case_guest_forms","seating_layouts","seating_tables","seating_charts","seating_assignments","venue_halls","hall_panoramas","hall_panorama_photos","hall_panorama_links","stage_plans","stage_pins"]),
    ("12-ER-AIと運用","AIと運用",["ai_jobs","ai_prompt_templates","ai_worker_heartbeats","audit_logs","batch_runs","usage_snapshots","system_alerts"]),
]
assert sorted(t for _,_,tables in groups for t in tables) == sorted(tablemap), "schema.jsonの表とER分冊の表が一致しない"

def mtype(column):
    return (column["type"] or "ANY").replace(" ","_")

def fk_info(t, key):
    columns = {c["name"]:c for c in t["columns"]}
    required = all(columns[f]["notnull"] or columns[f]["pk"] for f in key["from"])
    unique = set(key["from"]) == set(t["primaryKey"]) or any(i["unique"] and not i["partial"] and set(i["columns"]) == set(key["from"]) for i in t["indexes"])
    return required, unique

def relation(t, key):
    required, unique = fk_info(t, key)
    return f'  {key["table"]} '+("||" if required else "|o")+"--"+("o|" if unique else "o{")+f' {t["name"]} : "{", ".join(key["from"])}"'

all_mermaid, all_edges = ["erDiagram"], []
for t in schema["tables"]:
    fkcols = {f for k in t["foreignKeys"] for f in k["from"]}
    all_mermaid.append("  "+t["name"]+" {")
    for c in t["columns"]:
        keys = (["PK"] if c["name"] in t["primaryKey"] else []) + (["FK"] if c["name"] in fkcols else [])
        all_mermaid.append("    "+mtype(c)+" "+c["name"]+(" "+", ".join(keys) if keys else ""))
    all_mermaid.append("  }")
    all_edges += [relation(t, k) for k in t["foreignKeys"]]
all_mermaid += all_edges

TOP, BOTTOM, CARD_W, GAP, LEAD = 108, 778, 552, 8, 14
for slug, name, tables in groups:
    d = Diagram(slug, slug[:2]+"  ER / "+name, f"D1全{len(tablemap)}表の分冊。PKとFK参照・多重度を示す。全列・索引・CHECKはデータ辞書。")
    d.er = True
    group_mmd, group_edges = ["erDiagram"], []
    columns_y = [TOP, TOP]
    for name_ in tables:
        t = tablemap[name_]
        labels = []
        for key in t["foreignKeys"]:
            required, unique = fk_info(t, key)
            cardinality = ("0..1" if unique else "0..N")+" → "+("1" if required else "0..1")
            labels += wrapped(", ".join(key["from"])+" → "+key["table"]+"."+", ".join(key["to"])+" ["+cardinality+"]", CARD_W-24, 10.7)
        body = labels or ["外部キーなし"]
        h = 50 + len(body)*LEAD
        col = 0 if columns_y[0] <= columns_y[1] else 1
        x, y = 36 + col*(CARD_W+24), columns_y[col]
        columns_y[col] += h + GAP
        if columns_y[col] - GAP > BOTTOM: raise ValueError("ERカードが図の下端を超える: "+slug+" / "+name_)
        d.rect(x, y, CARD_W, h, "#F1EFE8" if name_ in UNUSED else "white")
        d.text(x+12, y+22, name_, 15, PINK)
        if name_ in UNUSED:
            note = UNUSED[name_]
            if width(name_, 15) + width(note, 11) + 40 > CARD_W: raise ValueError("ERカードの注記が長すぎる: "+name_)
            d.text(x+20+width(name_, 15), y+21, note, 11, PINK)
        d.text(x+12, y+40, "PK ("+", ".join(t["primaryKey"])+")  /  列"+str(len(t["columns"])), 11, GRAY)
        for index, line in enumerate(body):
            d.text(x+12, y+58+index*LEAD, line, 10.7 if labels else 11, INK if labels else GRAY)
        fkcols = {f for k in t["foreignKeys"] for f in k["from"]}
        group_mmd.append("  "+name_+" {")
        for c in t["columns"]:
            keys = (["PK"] if c["name"] in t["primaryKey"] else []) + (["FK"] if c["name"] in fkcols else [])
            if keys: group_mmd.append("    "+mtype(c)+" "+c["name"]+" "+", ".join(keys))
        group_mmd.append("  }")
        group_edges += [relation(t, k) for k in t["foreignKeys"]]
    d.source("\n".join(group_mmd+group_edges))
    d.text(36,800,"矢印は子のFK → 親。NULL可は参照先0..1、FKが一意なら子側も0..1。D1にRLSは無く、式場/案件の境界はアプリのSQL条件で検証する。",11,GRAY)

(FIG/"ER-全体.mmd").write_text("\n".join(all_mermaid)+"\n",encoding="utf-8")
for diagram in pages:
    if ER_ONLY and not getattr(diagram, "er", False): continue
    (FIG/(diagram.slug+".mmd")).write_text(diagram.mmd, encoding="utf-8")
    diagram.svg()

pdf = canvas.Canvas(str(OUT/"詳細設計図.pdf"),pagesize=(W,H))
pdf.setTitle("にこまる 詳細設計図")
pdf.setAuthor("Nicomaru development team")
for diagram in pages:
    for op in diagram.ops:
        if op[0]=="rect":
            _,x,y,w,h,fill,stroke=op
            pdf.setFillColor(fill); pdf.setStrokeColor(stroke)
            pdf.roundRect(x,H-y-h,w,h,6,stroke=1,fill=1)
        elif op[0]=="text":
            _,x,y,text,size,color=op
            pdf.setFillColor(color); pdf.setFont("JP",size)
            pdf.drawString(x,H-y,text)
        else:
            _,points,color,arrow=op
            pdf.setStrokeColor(color); pdf.setLineWidth(1.5)
            path=pdf.beginPath()
            path.moveTo(points[0][0],H-points[0][1])
            for x,y in points[1:]: path.lineTo(x,H-y)
            pdf.drawPath(path)
            if arrow:
                triangle=arrowhead(points); path=pdf.beginPath()
                path.moveTo(triangle[0][0],H-triangle[0][1])
                for x,y in triangle[1:]: path.lineTo(x,H-y)
                path.close(); pdf.setFillColor(color); pdf.drawPath(path,fill=1,stroke=0)
    pdf.showPage()
pdf.save()
written = [p for p in pages if not ER_ONLY or getattr(p, "er", False)]
print(json.dumps({"pages":len(pages),"svg":len(written),"mermaid":len(written)+1,"tables":len(schema["tables"])},ensure_ascii=False))
