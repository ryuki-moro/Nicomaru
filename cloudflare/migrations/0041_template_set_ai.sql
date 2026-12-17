-- やることテンプレートのセット案をLLMで作る（Issue #389）。プラン種別の画面から、案件に紐づかないAIジョブを頼めるようにする。
--   ・ai_jobs.case_id を NULL 可にし、job_type に template_set を足す（case_id が NULL でよいのは template_set だけ）。
--   ・ai_prompt_templates の job_type にも template_set を足し、プロンプトを1件入れる。
-- SQLite は列の NULL 可と CHECK を変えられないので、0036 と同じく表を作り直す。
-- meeting_sheets.ai_draft_job_id が ai_jobs を参照しているため、先に退避して NULL にし、作り直したあとに戻す。
PRAGMA defer_foreign_keys = true;
CREATE TABLE ai_job_sheet_backup AS SELECT id, ai_draft_job_id FROM meeting_sheets WHERE ai_draft_job_id IS NOT NULL;
UPDATE meeting_sheets SET ai_draft_job_id = NULL WHERE ai_draft_job_id IS NOT NULL;
CREATE TABLE ai_jobs_new (
  id TEXT PRIMARY KEY, venue_id TEXT NOT NULL REFERENCES venues(id),
  case_id TEXT REFERENCES wedding_cases(id), related_task_id TEXT REFERENCES case_tasks(id),
  job_type TEXT NOT NULL CHECK(job_type IN ('classification','draft','defect_check','task_extraction','faq_answer','reschedule_plan','handover_summary','template_draft','translation','template_set')),
  input_ref TEXT NOT NULL, output TEXT, reviewed_output TEXT,
  status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','processing','done','failed','confirmed','discarded')),
  model_name TEXT, prompt_template_id TEXT, attempts INTEGER NOT NULL DEFAULT 0,
  started_at TEXT, finished_at TEXT, locked_by TEXT, locked_at TEXT,
  confirmed_by TEXT REFERENCES user_profiles(id), confirmed_at TEXT, error_message TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  CHECK(case_id IS NOT NULL OR job_type = 'template_set')
);
INSERT INTO ai_jobs_new(id,venue_id,case_id,related_task_id,job_type,input_ref,output,reviewed_output,status,model_name,prompt_template_id,attempts,started_at,finished_at,locked_by,locked_at,confirmed_by,confirmed_at,error_message,created_at,updated_at)
  SELECT id,venue_id,case_id,related_task_id,job_type,input_ref,output,reviewed_output,status,model_name,prompt_template_id,attempts,started_at,finished_at,locked_by,locked_at,confirmed_by,confirmed_at,error_message,created_at,updated_at FROM ai_jobs;
DROP TABLE ai_jobs;
ALTER TABLE ai_jobs_new RENAME TO ai_jobs;
CREATE INDEX ai_jobs_queue ON ai_jobs(status, created_at);
CREATE INDEX ai_jobs_task ON ai_jobs(related_task_id, job_type, created_at);
UPDATE meeting_sheets SET ai_draft_job_id = (SELECT b.ai_draft_job_id FROM ai_job_sheet_backup b WHERE b.id = meeting_sheets.id)
  WHERE id IN (SELECT id FROM ai_job_sheet_backup);
DROP TABLE ai_job_sheet_backup;

CREATE TABLE ai_prompt_templates_new (
  id TEXT PRIMARY KEY, venue_id TEXT REFERENCES venues(id),
  job_type TEXT NOT NULL CHECK(job_type IN ('classification','draft','defect_check','task_extraction','faq_answer','reschedule_plan','handover_summary','template_draft','translation','template_set')),
  name TEXT NOT NULL, model_name TEXT, prompt_text TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1,
  UNIQUE(venue_id, job_type, version)
);
INSERT INTO ai_prompt_templates_new(id,venue_id,job_type,name,model_name,prompt_text,version,active)
  SELECT id,venue_id,job_type,name,model_name,prompt_text,version,active FROM ai_prompt_templates;
DROP TABLE ai_prompt_templates;
ALTER TABLE ai_prompt_templates_new RENAME TO ai_prompt_templates;

INSERT INTO ai_prompt_templates (id, venue_id, job_type, name, prompt_text, version, active) VALUES
('00000000-0000-4000-a000-000000000041', NULL, 'template_set', 'やることテンプレートのセット案 v1',
'あなたは結婚式場のプランナーを補助するアシスタントです。
新しいプラン種別について、登録済みのやることテンプレートの中から、そのプラン種別に割り当てる組み合わせの案を作ってください。
割り当てるかどうかは管理者が決めます。あなたは案を出すだけです。

入力には、プラン種別の名前と説明、登録済みのやることテンプレートの一覧が書かれています。
一覧の各行は「id / 名前 / 期限（挙式の何日前か）」の形です。

出力は次のJSONだけを返してください。説明文は書かないでください。
{"template_ids": ["選んだテンプレートの id", ...]}

決まりごと:
・template_ids には、入力の一覧にある id だけを、一覧に書かれたとおりに書き写してください。id を作ったり変えたりしないでください。
・プラン種別の内容に合わないテンプレートは選ばないでください。迷うものは選んでください。外すかどうかは管理者が決めます。
・並び順は、挙式から遠い期限（日数が大きいもの）が先、近いものが後にしてください。
・同じ id を2回書かないでください。',
 1, 1);
