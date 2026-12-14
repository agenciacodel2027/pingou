# Pingou: como colocar no ar (sem precisar do Claude)

São três partes. Depois de montadas, tudo roda sozinho na internet: o site, os painéis e a central.

| Parte | Onde fica | Custo |
|---|---|---|
| Site e painéis (`pingou/`) | GitHub Pages, na conta agenciacodel2027 | grátis |
| Central de cobranças (`cobranca-coro/`) | Supabase, plano grátis | grátis até crescer |
| Dinheiro | Asaas: a conta da agência é a principal, e cada cliente tem uma subconta | taxa por cobrança paga |

---

## 1. Site e painéis no GitHub Pages

1. No GitHub (conta agenciacodel2027), crie um repositório **público** chamado `pingou`.
2. Envie tudo o que está dentro da pasta `pingou/` (pode arrastar os arquivos na página do repositório).
   **Não envie a pasta `pingou-interno/`**: o plano de ação e as apresentações têm as suas margens e ficam só no PC (ou em repositório privado).
3. Abra Settings → Pages → Branch `main` → Save.
4. Em 1 minuto, ficam no ar:
   - site: `https://agenciacodel2027.github.io/pingou/`
   - painel do cliente: `.../pingou/painel/`
   - painel da agência: `.../pingou/painel/agencia.html`
   - manual da marca: `.../pingou/marca/`
5. **Domínio próprio (opcional):** registre `pingou.com.br` no registro.br (uns R$ 40 por ano). Depois crie o arquivo `CNAME` com `pingou.com.br` dentro e aponte o DNS para o GitHub, como foi feito com o agenciacoro.com.br.

Nenhum segredo fica no site. Os painéis só funcionam com a chave de cada cliente e a senha da agência.

## 2. Central de cobranças no Supabase

1. Entre em supabase.com e crie um projeto novo, chamado `pingou`, na região São Paulo. Guarde a senha do banco.
2. No projeto: **SQL Editor** → cole todo o arquivo `cobranca-coro/supabase/migrations/001_central_cobranca.sql` → Run.
3. Instale o programa do Supabase no PC (uma vez só), no PowerShell:
   ```
   npm install -g supabase
   ```
4. Na pasta `cobranca-coro`, ligue ao projeto e mande a função para o ar:
   ```
   supabase login
   supabase link --project-ref CODIGO-DO-PROJETO
   supabase functions deploy cobranca --no-verify-jwt
   ```
5. Coloque os segredos. Cada comando, uma vez só. Quem digita os valores é você: nunca cole as chaves em conversa nenhuma.
   ```
   supabase secrets set ASAAS_AMBIENTE=producao
   supabase secrets set ASAAS_CHAVE_AGENCIA=(chave da API da conta da agência no Asaas)
   supabase secrets set ASAAS_CARTEIRA_AGENCIA=(walletId da conta da agência)
   supabase secrets set WEBHOOK_SENHA=(invente uma senha longa)
   supabase secrets set ADMIN_SENHA=(invente outra senha longa, é a do painel da agência)
   ```
   - O walletId da agência aparece no Asaas, em Integrações. Também dá para ver rodando `python cobranca-coro/abrir_subconta.py`, que mostra o da subconta criada.
   - Para testar antes com dinheiro de mentira, use `ASAAS_AMBIENTE=sandbox` e uma chave da conta de teste (sandbox.asaas.com).
6. O endereço da central fica assim: `https://CODIGO-DO-PROJETO.supabase.co/functions/v1/cobranca`. É ele que vai nos painéis.

## 3. Primeiro cliente

1. Abra o **painel da agência**, coloque o endereço da central e a `ADMIN_SENHA`.
2. Em "Abrir conta de um cliente novo", preencha com o cliente do lado.
3. A tela mostra o **código** e a **chave** do cliente. Passe ao cliente por um canal seguro.
4. O cliente recebe um e-mail do Asaas, cria a senha e manda os documentos. Até o Asaas aprovar, a cobrança pode ficar presa.
5. O cliente entra no **painel** com o endereço, o código e a chave e já pode cobrar.

Para a **Nova Kasa**, o painel da imobiliária já tem isso pronto: aba Aluguéis → "Cobrança automática" → os mesmos três dados.

## 4. O que conferir no Asaas antes de vender

- Peça ao gerente a liberação de subcontas, split e transferências por API (a mensagem está em `cobranca-coro/mensagem-gerente-asaas.txt`).
- **Repasse automático:** o Asaas pode exigir que as transferências pela API sejam liberadas em cada subconta (Integrações → Transferências). Sem isso, o repasse aparece como "não saiu" e vocês fazem na mão.
- **Taxas:** as subcontas herdam as taxas da conta principal. Confirme com o gerente.

## 5. Mudar preço, textos e sons

- **Taxas do site:** em `pingou/index.html`, procure `const TAXAS`.
- **Tarifa de cada cliente:** é definida na hora de abrir a conta, no painel da agência.
- **Sons:** `pingou/marca/sons/gerar_sons.py`. Rode de novo com `python gerar_sons.py` para refazer.
- **WhatsApp dos botões:** em `pingou/index.html`, procure `const ZAP`.
