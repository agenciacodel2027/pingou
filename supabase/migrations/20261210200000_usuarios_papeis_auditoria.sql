-- Login com e-mail e senha (Supabase Auth): quem é quem na Pingou e o que cada um pode fazer.
-- Papéis da agência: dono, financeiro, atendimento. Papéis do cliente: cliente_dono, cliente_operador.
create table if not exists public.pingou_usuarios (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  nome text not null default '',
  papel text not null check (papel in ('dono', 'financeiro', 'atendimento', 'cliente_dono', 'cliente_operador')),
  escritorio_id uuid references public.pingou_escritorios(id) on delete cascade,
  ativo boolean not null default true,
  created_at timestamptz not null default now(),
  -- usuário de cliente sempre pertence a uma empresa; usuário da agência nunca
  check ((papel like 'cliente_%') = (escritorio_id is not null))
);
create index if not exists pingou_usuarios_escritorio_idx on public.pingou_usuarios (escritorio_id);

-- Registro de ações sensíveis (quem, o quê, quando, de onde). Só inserção pela central.
create table if not exists public.pingou_auditoria (
  id bigint generated always as identity primary key,
  quando timestamptz not null default now(),
  user_id uuid,
  email text,
  papel text,
  escritorio_id uuid,
  acao text not null,
  detalhe jsonb not null default '{}'::jsonb,
  ip text
);
create index if not exists pingou_auditoria_quando_idx on public.pingou_auditoria (quando desc);
create index if not exists pingou_auditoria_escritorio_idx on public.pingou_auditoria (escritorio_id, quando desc);

alter table public.pingou_usuarios enable row level security;
alter table public.pingou_auditoria enable row level security;
revoke all on public.pingou_usuarios, public.pingou_auditoria from anon, authenticated;
grant select, insert, update, delete on public.pingou_usuarios to service_role;
grant select, insert on public.pingou_auditoria to service_role;
