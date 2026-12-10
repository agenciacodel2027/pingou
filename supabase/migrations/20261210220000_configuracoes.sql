-- Configurações gerais da Pingou, alteradas pelo dono no painel da agência.
create table if not exists public.pingou_config (
  chave text primary key,
  valor jsonb not null,
  atualizado_em timestamptz not null default now()
);
insert into public.pingou_config (chave, valor) values ('demonstracao', 'true'::jsonb) on conflict (chave) do nothing;
alter table public.pingou_config enable row level security;
revoke all on public.pingou_config from anon, authenticated;
grant select, insert, update on public.pingou_config to service_role;
