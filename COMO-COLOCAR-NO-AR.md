# Pingou Pagamentos: configuração

O repositório contém o site, os painéis e a central de cobrança Supabase. As chaves do Asaas, a senha administrativa e a chave de criptografia ficam somente nos segredos da Edge Function.

## 1. Site e painéis

O GitHub Pages publica o conteúdo deste repositório em `https://agenciacodel2027.github.io/pingou/`:

- Site: `/pingou/`
- Painel do cliente: `/pingou/painel/`
- Painel da agência: `/pingou/painel/agencia.html`
- Manual da marca: `/pingou/marca/`

O painel do cliente é instalável como aplicativo (PWA). Depois de aberto uma vez com internet, o navegador guarda o app e seus arquivos de interface. Quando o aparelho fica offline, é possível abrir o app e salvar rascunhos com somente valor e vencimento, separados por empresa — sem nome, documento, telefone ou descrição livre. O rascunho não cria cobrança e precisa ser revisado e completado quando a conexão voltar. Credenciais ficam na sessão do navegador, não no armazenamento permanente.

No GitHub, mantenha **Settings → Pages → Deploy from a branch → main → /(root)**. Alterações enviadas à branch `main` são publicadas pelo Pages.

## 2. Central Supabase

Crie um projeto Supabase separado para Pingou na região São Paulo. Não use o projeto de produção do Vazei. Instale o CLI no repositório e conecte-o ao projeto Pingou:

```powershell
npm install supabase --save-dev
npx supabase login
npx supabase link --project-ref CODIGO-DO-PROJETO
npx supabase db push
npx supabase functions deploy cobranca
```

A pasta `supabase/migrations/` cria os cadastros, pagadores, cobranças e registros de webhook, além de guardar os links de faturas e boletos retornados pela Asaas. As tabelas têm RLS ativado e não concedem acesso a `anon` nem `authenticated`; a central usa a chave secreta do Supabase no servidor.

Configure estes segredos no Supabase Dashboard → Edge Functions → Secrets, ou em `supabase/functions/.env` e envie com `npx supabase secrets set --env-file supabase/functions/.env`. Nunca inclua o `.env` no Git:

```dotenv
ASAAS_AMBIENTE=sandbox
ASAAS_CHAVE_AGENCIA=CHAVE_SANDBOX_DA_CONTA_AGENCIA
ASAAS_CARTEIRA_AGENCIA=WALLET_ID_DA_AGENCIA
ADMIN_SENHA=SENHA_LONGA_DO_PAINEL_DA_AGENCIA
WEBHOOK_SENHA=TOKEN_ALEATORIO_COM_64_CARACTERES_HEXADECIMAIS
CREDENTIAL_ENCRYPTION_KEY=CHAVE_ALEATORIA_BASE64_COM_32_BYTES
ROBO_SENHA=OUTRA_SENHA_LONGA_SO_DOS_ROBOS
```

No PowerShell, gere os dois últimos valores sem compartilhá-los:

```powershell
$webhookBytes = [byte[]]::new(32)
[Security.Cryptography.RandomNumberGenerator]::Fill($webhookBytes)
[Convert]::ToHexString($webhookBytes).ToLower() # WEBHOOK_SENHA
$encryptionBytes = [byte[]]::new(32)
[Security.Cryptography.RandomNumberGenerator]::Fill($encryptionBytes)
[Convert]::ToBase64String($encryptionBytes) # CREDENTIAL_ENCRYPTION_KEY
$roboBytes = [byte[]]::new(32)
[Security.Cryptography.RandomNumberGenerator]::Fill($roboBytes)
[Convert]::ToHexString($roboBytes).ToLower() # ROBO_SENHA
```

O URL que vai nos dois painéis é `https://CODIGO-DO-PROJETO.supabase.co/functions/v1/cobranca`. Para testar, use `ASAAS_AMBIENTE=sandbox` e uma chave Sandbox. A função só usa produção quando o valor é exatamente `producao`.

## 3. Contas e cobranças

O painel da agência cria uma subconta Asaas para cada empresa e mostra a chave de acesso do painel uma única vez. Entregue essa chave por canal seguro. A chave de API da subconta é criptografada antes de ser guardada no Supabase.

No painel do cliente, a cobrança gera uma fatura Asaas com PIX, boleto ou cartão e tenta obter o QR Code Pix. Webhooks autenticados atualizam o status; o painel também consulta a central a cada minuto. Para dividir uma cobrança, informe o `walletId` Asaas do parceiro e o valor fixo do repasse. O QR Code Pix só é retornado quando o Asaas disponibiliza esse recurso para a conta.

## 4. Ligar os robôs (uma vez só)

Os robôs são rotinas determinísticas, sem IA, agendadas no Supabase para rodar todo dia às 7h e às 14h (Brasília), sem depender de navegador aberto ou do aparelho do cliente:

- **Robô da mensalidade:** gera a cobrança de cada mensalidade ativa 7 dias antes do vencimento (ajustável por empresa no campo `dias_antes`). Nunca gera o mesmo mês duas vezes.
- **Robô da conferência:** consulta na Asaas cada cobrança em aberto e dá baixa no que foi pago, caso algum aviso (webhook) tenha se perdido.
- **Lembretes ao cliente:** feitos pela própria Asaas (e-mail, SMS e WhatsApp, conforme o que estiver ligado na conta e as taxas da Asaas). Ficam ligados por padrão; para uma empresa sem lembretes, mude `avisos_asaas` para `false` na tabela `pingou_escritorios`.

“Rodar sem internet” significa que o celular ou computador do cliente pode estar offline: a rotina continua no servidor. O Supabase precisa estar ativo e conseguir acessar a Asaas pela internet. Criar cobranças, consultar confirmações e enviar avisos não funciona se os serviços financeiros ou a conexão do servidor estiverem indisponíveis.

O `npx supabase db push` já cria o agendamento. Falta só dizer aos robôs o endereço e a senha. No Supabase Dashboard → **SQL Editor**, rode uma vez, trocando os dois valores (a senha é a mesma `ROBO_SENHA` dos segredos):

```sql
select vault.create_secret('https://CODIGO-DO-PROJETO.supabase.co', 'pingou_url');
select vault.create_secret('A_MESMA_ROBO_SENHA', 'pingou_robo_senha');
```

Para conferir: no painel da agência, o quadro **Robôs** mostra a última rodada. O botão **Rodar os robôs agora** roda na hora. Se aparecer o aviso de que não rodam há mais de um dia, confira em Supabase → Integrations → Cron se os jobs `pingou-robos-manha` e `pingou-robos-tarde` estão ativos.

## 5. Antes de usar em produção

- Valide o fluxo inteiro no Sandbox primeiro, inclusive subconta, cobrança, QR Pix, cancelamento e webhook.
- Confirme com o Asaas que a conta está habilitada para criação de subcontas, Split e transferências. A documentação atual do Asaas descreve limites de avaliação regulatória para novas operações com subcontas; confirme a aprovação e os limites aplicáveis à sua conta antes de cobrar valores reais.
- Confirme taxas, regras do Split, onboarding, textos de identificação do Asaas e os requisitos de conformidade enviados pelo gerente da conta.
- Só depois de revisar esses pontos, troque para `ASAAS_AMBIENTE=producao` e configure a chave e o `walletId` da conta de produção.

O Asaas exige um `authToken` de webhook com pelo menos 32 caracteres, sem espaços, e diferente da chave da API. A central valida esse token antes de aceitar eventos.

## 6. Ajustes no site

- Taxas exibidas no simulador: `index.html`, constante `TAXAS`.
- Tarifa por cobrança paga da agência: campo do painel da agência.
- Sons da marca: `marca/sons/gerar_sons.py`.
- Link do WhatsApp no site: `index.html`, constante `ZAP`.

## 7. Testes locais

`ASAAS_URL` e `PINGOU_HOJE` existem só para testes no computador (apontar para uma Asaas simulada e fingir outra data). Não configure esses dois segredos no Supabase.
