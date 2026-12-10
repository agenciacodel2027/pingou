-- Dados privados da central Pingou. Somente a Edge Function com service_role acessa.
create table public.pingou_escritorios (
  id uuid primary key default gen_random_uuid(),
  codigo text not null unique check (codigo ~ '^[a-z0-9-]{2,48}$'),
  nome text not null,
  chave_hash text not null,
  asaas_api_key text not null,
  wallet_id text not null,
  tarifa numeric(12,2) not null default 0 check (tarifa >= 0),
  repasse_auto boolean not null default false,
  ativo boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.pingou_pagadores (
  id uuid primary key default gen_random_uuid(),
  escritorio_id uuid not null references public.pingou_escritorios(id) on delete cascade,
  cpf_cnpj text not null check (cpf_cnpj ~ '^[0-9]{11}([0-9]{3})?$'),
  asaas_customer_id text not null,
  created_at timestamptz not null default now(),
  unique (escritorio_id, cpf_cnpj),
  unique (escritorio_id, asaas_customer_id)
);

create table public.pingou_cobrancas (
  id uuid primary key default gen_random_uuid(),
  escritorio_id uuid not null references public.pingou_escritorios(id) on delete cascade,
  contrato text not null,
  mes text not null check (mes ~ '^[0-9]{4}-[0-9]{2}$'),
  valor numeric(12,2) not null check (valor >= 5),
  vencimento date not null,
  status text not null default 'CREATING',
  cliente_nome text not null,
  cliente_tel text not null default '',
  descricao text not null default '',
  asaas_payment_id text unique,
  external_reference text not null unique,
  link text not null default '',
  pix_copia text,
  pix_qr text,
  pago_em date,
  valor_pago numeric(12,2),
  created_at timestamptz not null default now(),
  unique (escritorio_id, contrato)
);

create index pingou_cobrancas_escritorio_created_idx on public.pingou_cobrancas (escritorio_id, created_at desc);
create index pingou_cobrancas_pago_em_idx on public.pingou_cobrancas (pago_em) where pago_em is not null;

create table public.pingou_eventos_asaas (
  id text primary key,
  tipo text not null,
  payment_id text not null,
  created_at timestamptz not null default now()
);

alter table public.pingou_escritorios enable row level security;
alter table public.pingou_pagadores enable row level security;
alter table public.pingou_cobrancas enable row level security;
alter table public.pingou_eventos_asaas enable row level security;

revoke all on public.pingou_escritorios, public.pingou_pagadores, public.pingou_cobrancas, public.pingou_eventos_asaas from anon, authenticated;
grant select, insert, update, delete on public.pingou_escritorios, public.pingou_pagadores, public.pingou_cobrancas, public.pingou_eventos_asaas to service_role;

create function public.pingou_resumo()
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'ok', true,
    'escritorios', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.codigo, 'nome', e.nome, 'tarifa', e.tarifa, 'ativo', e.ativo) order by e.created_at)
      from public.pingou_escritorios e
    ), '[]'::jsonb),
    'ganhos', coalesce((
      select jsonb_agg(jsonb_build_object(
        'escritorio', g.codigo,
        'mes', g.mes,
        'pagas', g.pagas,
        'ganho', g.pagas * g.tarifa,
        'movimentado', g.movimentado
      ))
      from (
        select e.codigo, e.tarifa,
               to_char(date_trunc('month', c.pago_em)::date, 'YYYY-MM') as mes,
               count(*) as pagas,
               sum(coalesce(c.valor_pago, c.valor)) as movimentado
        from public.pingou_cobrancas c
        join public.pingou_escritorios e on e.id = c.escritorio_id
        where c.pago_em is not null
        group by e.id, e.codigo, e.tarifa, date_trunc('month', c.pago_em)
      ) g
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.pingou_resumo() from public, anon, authenticated;
grant execute on function public.pingou_resumo() to service_role;
