-- A.R.T.H.U.R. 銀行通知信解析紀錄（arthur-bank 寫入；115/12/03 已套用到雲端）
create table if not exists public.arthur_bank_events (
  msg_id text primary key,               -- Gmail 信件 ID（同一封只處理一次）
  owner uuid not null,
  bank text not null,
  kind text not null check (kind in ('card_payment','loan_payment','transfer_self','transfer_out','deposit','card_spend','alert','ignore')),
  amount numeric,
  currency text default 'TWD',
  occurred_on date,
  counterparty text,
  summary text,
  status text not null default 'logged', -- applied / pending / dup / alert / logged
  target text,                           -- 套用到哪一筆（負債名稱或「進帳」）
  created_at timestamptz not null default now()
);
alter table public.arthur_bank_events enable row level security;
-- 只有伺服器（service role）能讀寫；不開放任何前端存取
comment on table public.arthur_bank_events is 'A.R.T.H.U.R. 銀行通知信解析紀錄（arthur-bank 寫入）';
