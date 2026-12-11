-- Marketing: calendário de publicações nas redes sociais da Pingou.
create table if not exists public.pingou_mkt_posts (
  id bigint generated always as identity primary key,
  data date not null,
  horario time not null default '12:10',
  formato text not null default 'feed' check (formato in ('feed','story','reels')),
  redes text[] not null default array['instagram','facebook'],
  titulo text not null default '',
  legenda text not null default '',
  midia text not null,
  situacao text not null default 'agendado' check (situacao in ('rascunho','agendado','publicado','erro')),
  links jsonb not null default '{}'::jsonb,
  erro text,
  publicado_em timestamptz,
  criado_em timestamptz not null default now()
);
create index if not exists pingou_mkt_posts_data_idx on public.pingou_mkt_posts (data, horario);
alter table public.pingou_mkt_posts enable row level security;
revoke all on public.pingou_mkt_posts from anon, authenticated;
grant select, insert, update, delete on public.pingou_mkt_posts to service_role;
grant usage on sequence public.pingou_mkt_posts_id_seq to service_role;

-- Campanha de lançamento (4 semanas), se a tabela estiver vazia.
insert into public.pingou_mkt_posts (data, horario, formato, redes, titulo, legenda, midia)
select * from (values
  (date '2026-12-14', time '12:10', 'feed', array['instagram','facebook'], 'Marca', 'É melhor pingar do que secar. Todo dia um pagamento caindo, sem constrangimento e sem planilha.

👉 Abra sua conta: link na bio · WhatsApp (34) 99721-1050

#pingou #cobrancaautomatica #pix #boleto #linkdepagamento #pequenasempresas #empreendedorismo #coromandel', 'marketing/publico/09-manifesto.jpg'),
  (date '2026-12-16', time '12:10', 'feed', array['instagram','facebook'], 'Apresentação', 'Você abriu o negócio pra vender, atender, crescer. Não pra ficar correndo atrás de pagamento. A Pingou manda a cobrança, lembra o cliente e dá baixa sozinha quando ele paga. PIX, boleto e cartão num link só. 💧 Chama no WhatsApp e veja o painel funcionando.

👉 Abra sua conta: link na bio · WhatsApp (34) 99721-1050

#pingou #cobrancaautomatica #pix #boleto #linkdepagamento #pequenasempresas #empreendedorismo #coromandel', 'marketing/publico/01-cuida-da-cobranca.jpg'),
  (date '2026-12-18', time '19:30', 'reels', array['instagram','facebook'], 'Vídeo de apresentação', 'Cobrou, pingou. 💧 Em 30 segundos, como a Pingou cobra por você: PIX, boleto e cartão num link só, com baixa automática e zero mensalidade.

👉 Abra sua conta: link na bio · WhatsApp (34) 99721-1050

#pingou #cobrancaautomatica #pix #boleto #linkdepagamento #pequenasempresas #empreendedorismo #coromandel', 'marketing/publico/pingou-apresentacao-reels.mp4'),
  (date '2026-12-15', time '07:40', 'story', array['story'], 'Story · manifesto', '', 'marketing/publico/s04-manifesto.jpg'),
  (date '2026-12-17', time '07:40', 'story', array['story'], 'Story · cuida da cobranca', '', 'marketing/publico/s01-cuida-da-cobranca.jpg'),
  (date '2026-12-21', time '12:10', 'feed', array['instagram','facebook'], 'Quebrar objeção de custo', 'R$ 0 de mensalidade. R$ 0 de adesão. Zero fidelidade. Na Pingou você só paga quando recebe, e cobrança que não foi paga não custa nada.

👉 Abra sua conta: link na bio · WhatsApp (34) 99721-1050

#pingou #cobrancaautomatica #pix #boleto #linkdepagamento #pequenasempresas #empreendedorismo #coromandel', 'marketing/publico/02-zero-mensalidade.jpg'),
  (date '2026-12-23', time '12:10', 'feed', array['instagram','facebook'], 'Transparência', 'Taxa na mesa, antes de cobrar: PIX R$ 1,99 · Boleto R$ 2,49 · Cartão 3,49% + R$ 0,49. Sem letra miúda. Simule no site.

👉 Abra sua conta: link na bio · WhatsApp (34) 99721-1050

#pingou #cobrancaautomatica #pix #boleto #linkdepagamento #pequenasempresas #empreendedorismo #coromandel', 'marketing/publico/03-taxas.jpg'),
  (date '2026-12-25', time '12:10', 'feed', array['instagram','facebook'], 'Desejo / produto', 'Aquele barulhinho bom: Pingou! 💧 Cada pagamento chega com aviso no celular. Chega de abrir extrato pra conferir quem pagou.

👉 Abra sua conta: link na bio · WhatsApp (34) 99721-1050

#pingou #cobrancaautomatica #pix #boleto #linkdepagamento #pequenasempresas #empreendedorismo #coromandel', 'marketing/publico/04-cobrou-pingou.jpg'),
  (date '2026-12-22', time '07:40', 'story', array['story'], 'Story · zero mensalidade', '', 'marketing/publico/s02-zero-mensalidade.jpg'),
  (date '2026-12-24', time '07:40', 'story', array['story'], 'Story · taxas', '', 'marketing/publico/s03-taxas.jpg'),
  (date '2026-12-28', time '12:10', 'feed', array['instagram','facebook'], 'Academias, escolas', 'Mensalidade que se cobra sozinha: gerada todo mês, lembrete automático pro aluno e baixa quando ele paga. Sua recepção agradece.

👉 Abra sua conta: link na bio · WhatsApp (34) 99721-1050

#pingou #cobrancaautomatica #pix #boleto #linkdepagamento #pequenasempresas #empreendedorismo #coromandel #academia', 'marketing/publico/05-mensalidades.jpg'),
  (date '2026-12-30', time '12:10', 'feed', array['instagram','facebook'], 'Lojas', 'Vende pelo WhatsApp? Manda o link. O cliente escolhe PIX, boleto ou cartão em até 12x, e você recebe o aviso quando pingar.

👉 Abra sua conta: link na bio · WhatsApp (34) 99721-1050

#pingou #cobrancaautomatica #pix #boleto #linkdepagamento #pequenasempresas #empreendedorismo #coromandel', 'marketing/publico/06-whatsapp-link.jpg'),
  (date '2027-01-01', time '12:10', 'feed', array['instagram','facebook'], 'Agro', 'Vendeu a prazo pra safra? Boleto com o vencimento combinado, juros e multa calculados e aviso quando o pagamento cai. A Pingou lembra por você.

👉 Abra sua conta: link na bio · WhatsApp (34) 99721-1050

#pingou #cobrancaautomatica #pix #boleto #linkdepagamento #pequenasempresas #empreendedorismo #coromandel #agro', 'marketing/publico/07-agro.jpg'),
  (date '2026-12-29', time '07:40', 'story', array['story'], 'Story · cuida da cobranca', '', 'marketing/publico/s01-cuida-da-cobranca.jpg'),
  (date '2026-12-31', time '07:40', 'story', array['story'], 'Story · manifesto', '', 'marketing/publico/s04-manifesto.jpg'),
  (date '2027-01-04', time '12:10', 'feed', array['instagram','facebook'], 'Autônomos', 'Terminou o serviço, mandou o link. Funciona no seu CPF ou MEI, sem maquininha e com recibo automático.

👉 Abra sua conta: link na bio · WhatsApp (34) 99721-1050

#pingou #cobrancaautomatica #pix #boleto #linkdepagamento #pequenasempresas #empreendedorismo #coromandel #mei', 'marketing/publico/08-autonomo.jpg'),
  (date '2027-01-06', time '12:10', 'feed', array['instagram','facebook'], 'Proximidade local', 'Tecnologia que cobra, gente que atende. Em Coromandel e região a gente vai até você abrir a conta e treinar sua equipe.

👉 Abra sua conta: link na bio · WhatsApp (34) 99721-1050

#pingou #cobrancaautomatica #pix #boleto #linkdepagamento #pequenasempresas #empreendedorismo #coromandel', 'marketing/publico/10-gente-de-verdade.jpg'),
  (date '2027-01-08', time '19:30', 'reels', array['instagram','facebook'], 'Vídeo de apresentação (repost)', 'Cobrou, pingou. 💧 Em 30 segundos, como a Pingou cobra por você: PIX, boleto e cartão num link só, com baixa automática e zero mensalidade.

👉 Abra sua conta: link na bio · WhatsApp (34) 99721-1050

#pingou #cobrancaautomatica #pix #boleto #linkdepagamento #pequenasempresas #empreendedorismo #coromandel', 'marketing/publico/pingou-apresentacao-reels.mp4'),
  (date '2027-01-05', time '07:40', 'story', array['story'], 'Story · zero mensalidade', '', 'marketing/publico/s02-zero-mensalidade.jpg'),
  (date '2027-01-07', time '07:40', 'story', array['story'], 'Story · taxas', '', 'marketing/publico/s03-taxas.jpg')
) as v(data, horario, formato, redes, titulo, legenda, midia)
where not exists (select 1 from public.pingou_mkt_posts);
