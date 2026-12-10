-- Robôs da Pingou: mensalidades automáticas, conferência diária e registro de execuções.

-- Preferências de cada empresa
alter table public.pingou_escritorios
  add column if not exists avisos_asaas boolean not null default true,      -- a Asaas avisa o pagador (e-mail, SMS, WhatsApp) antes e depois do vencimento
  add column if not exists dias_antes smallint not null default 7 check (dias_antes between 1 and 25); -- quantos dias antes do vencimento o robô gera a mensalidade

-- Mensalidades: cobranças que se repetem todo mês
create table if not exists public.pingou_mensalidades (
  id uuid primary key default gen_random_uuid(),
  escritorio_id uuid not null references public.pingou_escritorios(id) on delete cascade,
  cliente_nome text not null,
  cliente_cpf text not null check (cliente_cpf ~ '^[0-9]{11}([0-9]{3})?$'),
  cliente_tel text not null default '',
  valor numeric(12,2) not null check (valor >= 5),
  dia smallint not null check (dia between 1 and 28),
  descricao text not null default '',
  repasse_wallet text,
  repasse_valor numeric(12,2) not null default 0 check (repasse_valor >= 0),
  inicio text not null check (inicio ~ '^[0-9]{4}-[0-9]{2}$'),  -- primeiro mês cobrado
  fim text check (fim ~ '^[0-9]{4}-[0-9]{2}$'),                  -- último mês (vazio = sem fim)
  ativa boolean not null default true,
  ultimo_mes text,                                               -- último mês que o robô gerou
  created_at timestamptz not null default now()
);
create index if not exists pingou_mensalidades_escritorio_idx on public.pingou_mensalidades (escritorio_id) where ativa;

-- Registro de cada vez que os robôs rodam
create table if not exists public.pingou_robo_execucoes (
  id bigint generated always as identity primary key,
  rodou_em timestamptz not null default now(),
  geradas int not null default 0,
  conferidas int not null default 0,
  corrigidas int not null default 0,
  erros jsonb not null default '[]'::jsonb
);

alter table public.pingou_mensalidades enable row level security;
alter table public.pingou_robo_execucoes enable row level security;
revoke all on public.pingou_mensalidades, public.pingou_robo_execucoes from anon, authenticated;
grant select, insert, update, delete on public.pingou_mensalidades, public.pingou_robo_execucoes to service_role;

-- Resumo da agência agora mostra também os robôs
create or replace function public.pingou_resumo()
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'ok', true,
    'escritorios', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.codigo, 'nome', e.nome, 'tarifa', e.tarifa, 'ativo', e.ativo,
        'mensalidades', (select count(*) from public.pingou_mensalidades m where m.escritorio_id = e.id and m.ativa)) order by e.created_at)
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
    ), '[]'::jsonb),
    'robos', coalesce((
      select jsonb_agg(jsonb_build_object('rodou_em', r.rodou_em, 'geradas', r.geradas, 'conferidas', r.conferidas, 'corrigidas', r.corrigidas, 'erros', jsonb_array_length(r.erros)) order by r.rodou_em desc)
      from (select * from public.pingou_robo_execucoes order by rodou_em desc limit 10) r
    ), '[]'::jsonb)
  );
$$;
revoke all on function public.pingou_resumo() from public, anon, authenticated;
grant execute on function public.pingou_resumo() to service_role;

-- Agendamento: os robôs rodam sozinhos todo dia às 7h e às 14h (horário de Brasília).
-- O endereço e a senha dos robôs ficam no Vault do Supabase (veja COMO-COLOCAR-NO-AR.md, passo "Ligar os robôs").
create extension if not exists pg_cron;
create extension if not exists pg_net;

create or replace function public.pingou_chamar_robos()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  base text := (select decrypted_secret from vault.decrypted_secrets where name = 'pingou_url' limit 1);
  senha text := (select decrypted_secret from vault.decrypted_secrets where name = 'pingou_robo_senha' limit 1);
begin
  if base is null or senha is null then
    raise notice 'Robôs da Pingou: faltam pingou_url ou pingou_robo_senha no Vault.';
    return;
  end if;
  perform net.http_post(
    url := rtrim(base, '/') || '/functions/v1/cobranca/robo',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-robo', senha),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
end;
$$;
revoke all on function public.pingou_chamar_robos() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname in ('pingou-robos-manha', 'pingou-robos-tarde');
select cron.schedule('pingou-robos-manha', '0 10 * * *', 'select public.pingou_chamar_robos()'); -- 7h em Brasília
select cron.schedule('pingou-robos-tarde', '0 17 * * *', 'select public.pingou_chamar_robos()'); -- 14h em Brasília
