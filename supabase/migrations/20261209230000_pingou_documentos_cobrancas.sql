-- Links de fatura e boleto emitidos pela Asaas para cada cobrança.
alter table public.pingou_cobrancas
  add column if not exists invoice_url text,
  add column if not exists bank_slip_url text;
