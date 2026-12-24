// Central de cobranças Pingou. Credenciais do Asaas e da agência ficam no servidor.
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-escritorio, x-chave, x-admin, asaas-access-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8" },
});
const env = (name: string) => Deno.env.get(name) || "";
const supabaseUrl = () => env("SUPABASE_URL").replace(/\/+$/, "");
const serviceKey = () => {
  const legacy = env("SUPABASE_SERVICE_ROLE_KEY") || env("SUPABASE_SECRET_KEY");
  if (legacy) return legacy;
  try { return JSON.parse(env("SUPABASE_SECRET_KEYS")).default; } catch { return ""; }
};
const dbHeaders = () => ({ apikey: serviceKey(), Authorization: `Bearer ${serviceKey()}`, "Content-Type": "application/json" });

async function db(path: string, init: RequestInit = {}) {
  const response = await fetch(`${supabaseUrl()}/rest/v1/${path}`, { ...init, headers: { ...dbHeaders(), ...init.headers } });
  const body = await response.text();
  if (!response.ok) throw new Error(`Falha interna ao consultar a central (${response.status}).`);
  return body ? JSON.parse(body) : null;
}

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, "0")).join("");
async function sha256(value: string) { return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))); }
function b64(bytes: Uint8Array) { let s = ""; bytes.forEach(b => s += String.fromCharCode(b)); return btoa(s); }
function unb64(value: string) { return Uint8Array.from(atob(value), c => c.charCodeAt(0)); }
async function encryptionKey() {
  const raw = env("CREDENTIAL_ENCRYPTION_KEY");
  if (!raw) throw new Error("A central ainda não foi configurada.");
  const bytes = unb64(raw);
  if (bytes.length !== 32) throw new Error("A chave de proteção de credenciais precisa ter 32 bytes.");
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
}
async function encrypt(value: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await encryptionKey(), new TextEncoder().encode(value));
  return `${b64(iv)}.${b64(new Uint8Array(data))}`;
}
async function decrypt(value: string) {
  const [iv, ciphertext] = value.split(".");
  const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await encryptionKey(), unb64(ciphertext));
  return new TextDecoder().decode(clear);
}

function asaasBase() {
  if (env("ASAAS_URL")) return env("ASAAS_URL"); // só para testes locais
  return env("ASAAS_AMBIENTE").toLowerCase() === "producao" ? "https://api.asaas.com/v3" : "https://api-sandbox.asaas.com/v3";
}
async function asaas(path: string, apiKey: string, method = "GET", body?: unknown) {
  const response = await fetch(`${asaasBase()}${path}`, {
    method,
    headers: { "Content-Type": "application/json", access_token: apiKey, "User-Agent": "PingouPagamentos/1.0" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const messages = Array.isArray(result.errors) ? result.errors.map((e: { description?: string }) => e.description).filter(Boolean) : [];
    throw new Error(messages.join(" ") || `O Asaas recusou a operação (${response.status}).`);
  }
  return result;
}

async function byCode(code: string) {
  const rows = await db(`pingou_escritorios?codigo=eq.${encodeURIComponent(code)}&select=*`);
  return rows?.[0] || null;
}
// ---------- Login (Supabase Auth): sessão, papéis e duas etapas ----------
const PAPEIS_AGENCIA = ["dono", "financeiro", "atendimento"];
const PAPEIS_CLIENTE = ["cliente_dono", "cliente_operador"];
function jwtPayload(token: string) {
  try { const p = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"); return JSON.parse(atob(p + "===".slice((p.length + 3) % 4))); } catch { return {}; }
}
// Confere o token no servidor de autenticação (assinatura e validade) e junta o papel do usuário.
async function sessionUser(req: Request) {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token || token.split(".").length !== 3) return null;
  const res = await fetch(`${supabaseUrl()}/auth/v1/user`, { headers: { apikey: serviceKey(), Authorization: `Bearer ${token}` } });
  if (!res.ok) return null;
  const user = await res.json();
  const rows = await db(`pingou_usuarios?user_id=eq.${encodeURIComponent(user.id)}&select=*`);
  const perfil = rows?.[0];
  if (!perfil?.ativo) return null;
  return { id: user.id as string, email: user.email as string, nome: perfil.nome as string, papel: perfil.papel as string, escritorio_id: perfil.escritorio_id as string | null, aal: jwtPayload(token).aal || "aal1" };
}
async function existeDono() {
  const rows = await db("pingou_usuarios?papel=eq.dono&ativo=eq.true&select=user_id&limit=1");
  return Boolean(rows?.length);
}
async function audit(req: Request, quem: any, acao: string, detalhe: Record<string, unknown> = {}, escritorioId: string | null = null) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || req.headers.get("cf-connecting-ip") || "";
  await db("pingou_auditoria", { method: "POST", body: JSON.stringify({ user_id: quem?.id || null, email: quem?.email || (quem?.legado ? "senha-da-agencia" : null), papel: quem?.papel || null, escritorio_id: escritorioId ?? quem?.escritorio_id ?? null, acao, detalhe, ip }) }).catch(() => {});
}
async function inviteUser(email: string, nome: string) {
  const redirect = env("PAINEL_URL") || "https://agenciacodel2027.github.io/pingou/painel/";
  const res = await fetch(`${supabaseUrl()}/auth/v1/invite?redirect_to=${encodeURIComponent(redirect)}`, {
    method: "POST", headers: { apikey: serviceKey(), Authorization: `Bearer ${serviceKey()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ email, data: { nome } }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(/already|registered|exists/i.test(JSON.stringify(body)) ? "Este e-mail já tem cadastro na Pingou." : "Não foi possível enviar o convite agora.");
  return body.id || body.user?.id;
}

async function authorizedClient(req: Request) {
  // 1) Login com e-mail e senha de um usuário da empresa
  const quem = await sessionUser(req);
  if (quem && PAPEIS_CLIENTE.includes(quem.papel) && quem.escritorio_id) {
    const rows = await db(`pingou_escritorios?id=eq.${quem.escritorio_id}&select=*`);
    return rows?.[0]?.ativo ? { ...rows[0], _quem: quem } : null;
  }
  // 2) Código + chave (modo antigo): só vale enquanto a empresa ainda não tem usuários com login.
  const code = (req.headers.get("x-escritorio") || "").trim().toLowerCase();
  const key = req.headers.get("x-chave") || "";
  if (!/^[a-z0-9-]{2,48}$/.test(code) || key.length < 24) return null;
  const account = await byCode(code);
  if (!(account?.ativo && account.chave_hash === await sha256(key))) return null;
  const users = await db(`pingou_usuarios?escritorio_id=eq.${account.id}&ativo=eq.true&select=user_id&limit=1`);
  if (users?.length) return null;
  return { ...account, _quem: { legado: true, papel: "cliente_dono", escritorio_id: account.id } };
}
function bodyObject(value: unknown) { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, any> : {}; }
function cleanPayment(row: any) {
  return {
    id: row.asaas_payment_id,
    contrato: row.contrato,
    mes: row.mes,
    valor: Number(row.valor),
    vencimento: row.vencimento,
    status: row.status,
    cliente_nome: row.cliente_nome,
    cliente_tel: row.cliente_tel || "",
    descricao: row.descricao || "",
    link: row.link,
    invoice_url: row.invoice_url || null,
    bank_slip_url: row.bank_slip_url || null,
    pix_copia: row.pix_copia || null,
    pix_qr: row.pix_qr || null,
    pago_em: row.pago_em,
    valor_pago: row.valor_pago,
  };
}
async function listPayments(account: any) {
  const rows = await db(`pingou_cobrancas?escritorio_id=eq.${account.id}&select=*&order=created_at.desc&limit=500`);
  return rows.map(cleanPayment);
}

async function findOrCreateCustomer(account: any, payer: any) {
  const digits = String(payer.cpf || "").replace(/\D/g, "");
  if (digits.length !== 11 && digits.length !== 14) throw new Error("Informe um CPF ou CNPJ válido.");
  const known = await db(`pingou_pagadores?escritorio_id=eq.${account.id}&cpf_cnpj=eq.${digits}&select=asaas_customer_id&limit=1`);
  if (known?.[0]?.asaas_customer_id) return known[0].asaas_customer_id;
  const key = await decrypt(account.asaas_api_key);
  const customer = await asaas("/customers", key, "POST", {
    name: String(payer.nome || "").trim(), cpfCnpj: digits,
    ...(String(payer.tel || "").replace(/\D/g, "") ? { mobilePhone: String(payer.tel).replace(/\D/g, "") } : {}),
    externalReference: `${account.codigo}:${digits}`,
    // Com avisos ligados, a própria Asaas lembra o pagador antes e depois do vencimento.
    notificationDisabled: account.avisos_asaas === false,
  });
  await db("pingou_pagadores?on_conflict=escritorio_id,cpf_cnpj", {
    method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ escritorio_id: account.id, cpf_cnpj: digits, asaas_customer_id: customer.id }),
  });
  return customer.id;
}

// Situação cadastral da subconta na Asaas e links oficiais para a empresa enviar os documentos.
async function accountDocuments(account: any) {
  const apiKey = await decrypt(account.asaas_api_key);
  const status = await asaas("/myAccount/status", apiKey).catch(() => null);
  const docs = await asaas("/myAccount/documents", apiKey).catch(() => ({ data: [] }));
  const pendentes = (docs.data || []).map((d: any) => ({
    tipo: d.type, titulo: d.title || d.type, descricao: d.description || "",
    status: d.status, link: d.onboardingUrl || null, expira: d.onboardingUrlExpirationDate || null,
  }));
  const aprovada = status?.general === "APPROVED";
  return {
    pix: aprovada ? await temChavePix(apiKey).catch(() => null) : null,
    situacao: status ? { geral: status.general, documentos: status.documentation, dados: status.commercialInfo, banco: status.bankAccountInfo } : null,
    aprovada,
    documentos: pendentes,
  };
}

// Deixa a conta aprovada pronta para vender: chave Pix aleatória (se não tiver) e fatura com a marca do cliente.
// A marca vem do próprio site da Pingou: painel/marcas/<código>.json (cores) e .png (logotipo).
async function prepararConta(code: string) {
  const account = await byCode(String(code || "").trim().toLowerCase());
  if (!account) throw new Error("Empresa não encontrada.");
  const apiKey = await decrypt(account.asaas_api_key), erros: string[] = [];
  let pix = false, marca = false;
  try {
    pix = await temChavePix(apiKey);
    if (!pix) { await asaas("/pix/addressKeys", apiKey, "POST", { type: "EVP" }); pix = true; }
  } catch (e) { erros.push(`Pix: ${e instanceof Error ? e.message : "recusado"}`); }
  try {
    const base = `${siteUrl()}painel/marcas/${encodeURIComponent(account.codigo)}`;
    const [cores, logo] = await Promise.all([fetch(base + ".json"), fetch(base + ".png")]);
    if (cores.ok && logo.ok) {
      const c = await cores.json(), form = new FormData();
      form.append("logoBackgroundColor", c.fundo_logo); form.append("infoBackgroundColor", c.fundo_dados); form.append("fontColor", c.letra); form.append("enabled", "true");
      form.append("logoFile", new Blob([await logo.arrayBuffer()], { type: "image/png" }), `${account.codigo}.png`);
      const res = await fetch(`${asaasBase()}/myAccount/paymentCheckoutConfig/`, { method: "POST", headers: { access_token: apiKey, "User-Agent": "PingouPagamentos/1.0" }, body: form });
      if (res.ok) marca = true; else erros.push(`Logotipo: ${(await res.json().catch(() => ({}))).errors?.[0]?.description || res.status}`);
    } else erros.push("Logotipo: ainda não há marca cadastrada para este cliente.");
  } catch (e) { erros.push(`Logotipo: ${e instanceof Error ? e.message : "falhou"}`); }
  return { pix, marca, erros };
}
async function temChavePix(apiKey: string) { return Boolean((await asaas("/pix/addressKeys?status=ACTIVE&limit=1", apiKey)).data?.length); }

async function configValor(chave: string, padrao: unknown) {
  const rows = await db(`pingou_config?chave=eq.${encodeURIComponent(chave)}&select=valor`);
  return rows?.length ? rows[0].valor : padrao;
}
// ---------- Marketing: publicação nas redes pela API oficial da Meta ----------
const META_API = "https://graph.facebook.com/v22.0";
const siteUrl = () => (env("SITE_URL") || "https://agenciacodel2027.github.io/pingou/").replace(/\/?$/, "/");
function metaStatus() { return { ligado: Boolean(env("META_TOKEN") && env("IG_USER_ID") && env("FB_PAGE_ID")), instagram: Boolean(env("IG_USER_ID")), facebook: Boolean(env("FB_PAGE_ID")) }; }
function cleanPost(input: any) {
  const data = String(input.data || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) throw new Error("Escolha a data do post.");
  const horario = /^\d{2}:\d{2}$/.test(String(input.horario || "")) ? String(input.horario) : "12:10";
  const formato = ["feed", "story", "reels"].includes(input.formato) ? input.formato : "feed";
  const midia = String(input.midia || "").trim();
  if (!/^(marketing\/publico\/[a-z0-9-]+\.(jpg|mp4)|https:\/\/\S+\.(jpg|jpeg|mp4))$/i.test(midia)) throw new Error("Escolha uma imagem (JPG) ou vídeo (MP4).");
  if (formato === "reels" && !/\.mp4$/i.test(midia)) throw new Error("Reels precisa de vídeo MP4.");
  if (formato !== "reels" && /\.mp4$/i.test(midia)) throw new Error("Para vídeo, escolha o formato Reels.");
  const redes = formato === "story" ? ["story"] : (Array.isArray(input.redes) ? input.redes.filter((r: string) => ["instagram", "facebook"].includes(r)) : []);
  if (!redes.length) throw new Error("Escolha pelo menos uma rede.");
  const legenda = String(input.legenda || "").slice(0, 2200);
  return { data, horario, formato, redes, titulo: String(input.titulo || "").slice(0, 120), legenda, midia, situacao: input.rascunho ? "rascunho" : "agendado" };
}
async function meta(path: string, params: Record<string, string>, method = "POST") {
  const body = new URLSearchParams({ ...params, access_token: env("META_TOKEN") });
  const res = method === "GET" ? await fetch(`${META_API}/${path}?${body}`) : await fetch(`${META_API}/${path}`, { method, body });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.error) throw new Error(j.error?.error_user_msg || j.error?.message || `Meta respondeu ${res.status}`);
  return j;
}
async function igPronto(container: string) {
  for (let i = 0; i < 24; i++) {
    const st = await meta(container, { fields: "status_code" }, "GET");
    if (st.status_code === "FINISHED") return;
    if (st.status_code === "ERROR" || st.status_code === "EXPIRED") throw new Error("A Meta não conseguiu processar a mídia.");
    await new Promise(r => setTimeout(r, 5000));
  }
  throw new Error("A Meta demorou demais para processar o vídeo. Tente de novo.");
}
async function publishPost(post: any) {
  if (!metaStatus().ligado) return { ok: false, erro: "As redes ainda não estão ligadas ao painel. Veja Marketing > Redes." };
  const url = /^https:/.test(post.midia) ? post.midia : siteUrl() + post.midia;
  const ig = env("IG_USER_ID"), page = env("FB_PAGE_ID");
  const links: Record<string, string> = { ...(post.links || {}) };
  try {
    for (const rede of post.redes) {
      if (links[rede]) continue; // já saiu nessa rede
      if (rede === "instagram" || rede === "story") {
        const params: Record<string, string> = post.formato === "reels" ? { media_type: "REELS", video_url: url, caption: post.legenda }
          : rede === "story" ? { media_type: "STORIES", image_url: url } : { image_url: url, caption: post.legenda };
        const c = await meta(`${ig}/media`, params);
        if (post.formato === "reels" || rede === "story") await igPronto(c.id);
        const pub = await meta(`${ig}/media_publish`, { creation_id: c.id });
        const info = await meta(pub.id, { fields: "permalink" }, "GET").catch(() => ({}));
        links[rede] = info.permalink || "https://www.instagram.com/";
      } else if (rede === "facebook") {
        const r = post.formato === "reels" ? await meta(`${page}/videos`, { file_url: url, description: post.legenda })
          : await meta(`${page}/photos`, { url, message: post.legenda });
        links.facebook = `https://www.facebook.com/${r.post_id || r.id}`;
      }
      await db(`pingou_mkt_posts?id=eq.${post.id}`, { method: "PATCH", body: JSON.stringify({ links }) });
    }
    await db(`pingou_mkt_posts?id=eq.${post.id}`, { method: "PATCH", body: JSON.stringify({ situacao: "publicado", links, erro: null, publicado_em: new Date().toISOString() }) });
    return { ok: true, links };
  } catch (e) {
    const erro = String((e as Error).message || e).slice(0, 400);
    await db(`pingou_mkt_posts?id=eq.${post.id}`, { method: "PATCH", body: JSON.stringify({ situacao: "erro", links, erro }) });
    return { ok: false, erro };
  }
}
// Robô: publica o que já passou da hora (no máximo 3 por rodada; para no primeiro erro).
async function publishDuePosts() {
  if (!metaStatus().ligado) return { publicados: 0, aviso: "redes não ligadas" };
  const agora = new Date(Date.now() - 3 * 3600000); // horário de Brasília
  const hoje = agora.toISOString().slice(0, 10), hora = agora.toISOString().slice(11, 16);
  const rows = await db(`pingou_mkt_posts?situacao=eq.agendado&or=(data.lt.${hoje},and(data.eq.${hoje},horario.lte.${hora}))&data=gte.${new Date(agora.getTime() - 2 * 86400000).toISOString().slice(0, 10)}&order=data.asc,horario.asc&limit=3&select=*`);
  let publicados = 0;
  for (const p of rows || []) { const r = await publishPost(p); if (!r.ok) return { publicados, erro: r.erro }; publicados++; }
  return { publicados };
}

async function listUsers(escritorioId: string | null) {
  const filtro = escritorioId ? `escritorio_id=eq.${escritorioId}` : "escritorio_id=is.null";
  return await db(`pingou_usuarios?${filtro}&select=email,nome,papel,ativo,created_at&order=created_at.asc`) || [];
}

// Visão da agência: conexão com a conta principal Asaas e situação cadastral de cada cliente.
async function asaasOverview() {
  const ambiente = env("ASAAS_AMBIENTE").toLowerCase() === "producao" ? "producao" : "sandbox";
  const parentKey = env("ASAAS_CHAVE_AGENCIA");
  let principal: any = { conectada: false, erro: "Chave da Asaas não configurada." };
  if (parentKey) {
    try {
      const st = await asaas("/myAccount/status", parentKey);
      principal = { conectada: true, geral: st.general, documentos: st.documentation, carteira: Boolean(env("ASAAS_CARTEIRA_AGENCIA")) };
    } catch (e) { principal = { conectada: false, erro: e instanceof Error ? e.message : "Falha ao falar com a Asaas." }; }
  }
  const rows = await db("pingou_escritorios?select=*&order=created_at.asc") || [];
  const empresas = await Promise.all(rows.map(async (row: any) => {
    try { return { id: row.codigo, ...(await accountDocuments(row)) }; }
    catch (e) { return { id: row.codigo, erro: e instanceof Error ? e.message : "Falha ao consultar." }; }
  }));
  return { ambiente, principal, empresas };
}

// Só no Sandbox: envia um arquivo de teste para cada documento pendente da subconta, para liberar o Split nos testes.
async function sandboxSendDocuments(code: string) {
  if (env("ASAAS_AMBIENTE").toLowerCase() === "producao") throw new Error("Disponível só no Sandbox.");
  const account = await byCode(String(code || "").trim().toLowerCase());
  if (!account) throw new Error("Empresa não encontrada.");
  const apiKey = await decrypt(account.asaas_api_key);
  const docs = await asaas("/myAccount/documents", apiKey);
  // PNG 1x1 válido como arquivo de teste
  const png = unb64("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==");
  const enviados: string[] = [];
  const erros: string[] = [];
  for (const group of docs.data || []) {
    if (!group.id || ["APPROVED", "PENDING"].includes(group.status)) continue;
    const form = new FormData();
    form.append("type", group.type);
    form.append("documentFile", new Blob([png], { type: "image/png" }), "teste.png");
    const res = await fetch(`${asaasBase()}/myAccount/documents/${encodeURIComponent(group.id)}`, { method: "POST", headers: { access_token: apiKey, "User-Agent": "PingouPagamentos/1.0" }, body: form });
    if (res.ok) enviados.push(group.type); else erros.push(`${group.type}: ${(await res.text()).slice(0, 200)}`);
  }
  // Aprovação de conta de teste: comando oficial da Asaas que só existe no Sandbox.
  try { await asaas("/sandbox/myAccount/approve", apiKey, "POST", {}); }
  catch (e) { erros.push(`aprovação: ${e instanceof Error ? e.message : "recusada"}`); }
  return { enviados, erros, ...(await accountDocuments(account)) };
}

async function createCharge(account: any, input: any) {
  const payer = bodyObject(input.inquilino);
  const value = Number(input.valor);
  const due = String(input.vencimento || "");
  const contract = String(input.contrato || "").trim();
  if (!payer.nome?.trim() || !contract || !/^\d{4}-\d{2}-\d{2}$/.test(due) || !Number.isFinite(value) || value < 5 || value > 1000000) {
    throw new Error("Confira nome, valor, vencimento e CPF/CNPJ da cobrança.");
  }
  if (Number(account.tarifa) > 0 && !env("ASAAS_CARTEIRA_AGENCIA")) throw new Error("A carteira da agência não está configurada; não foi criada nenhuma cobrança.");
  const previous = await db(`pingou_cobrancas?escritorio_id=eq.${account.id}&contrato=eq.${encodeURIComponent(contract)}&select=*&limit=1`);
  if (previous?.length) {
    if (previous[0].status === "CREATING") throw new Error("Esta cobrança ainda está sendo processada. Atualize a lista em instantes.");
    if (previous[0].asaas_payment_id) return cleanPayment(previous[0]);
    throw new Error("Esta cobrança já foi iniciada e precisa de análise antes de tentar novamente.");
  }
  const reservation = await db("pingou_cobrancas", {
    method: "POST", headers: { Prefer: "return=representation" },
    body: JSON.stringify({ escritorio_id: account.id, contrato: contract, external_reference: `${account.codigo}:${contract}`, mes: due.slice(0, 7), valor: value, vencimento: due, status: "CREATING", cliente_nome: String(payer.nome).trim(), cliente_tel: String(payer.tel || "").trim(), descricao: String(input.descricao || "").trim() }),
  });
  const draft = reservation?.[0];
  try {
    const customerId = await findOrCreateCustomer(account, payer);
    const apiKey = await decrypt(account.asaas_api_key);
    const split = [];
    if (Number(account.tarifa) > 0 && env("ASAAS_CARTEIRA_AGENCIA")) split.push({ walletId: env("ASAAS_CARTEIRA_AGENCIA"), fixedValue: Number(account.tarifa) });
    const partnerWallet = String(input.repasse?.walletId || "").trim();
    const partnerValue = Number(input.repasse?.valor || 0);
    if (partnerWallet && partnerValue > 0) split.push({ walletId: partnerWallet, fixedValue: partnerValue });
    if (split.reduce((sum: number, item: any) => sum + item.fixedValue, 0) >= value) throw new Error("A soma dos repasses precisa ser menor que o valor da cobrança.");
    const payment = await asaas("/payments", apiKey, "POST", {
      customer: customerId, billingType: "UNDEFINED", value, dueDate: due,
      description: String(input.descricao || "Cobrança Pingou").trim().slice(0, 500), externalReference: `${account.codigo}:${contract}`,
      ...(Number(input.multa) > 0 ? { fine: { value: Number(input.multa), type: "PERCENTAGE" } } : {}),
      ...(Number(input.juros) > 0 ? { interest: { value: Number(input.juros), type: "PERCENTAGE" } } : {}),
      ...(split.length ? { split } : {}),
    });
    const pix = await asaas(`/payments/${encodeURIComponent(payment.id)}/pixQrCode`, apiKey).catch(() => null);
    const updated = await db(`pingou_cobrancas?id=eq.${draft.id}`, {
      method: "PATCH", headers: { Prefer: "return=representation" },
      body: JSON.stringify({ asaas_payment_id: payment.id, status: payment.status, link: payment.invoiceUrl || payment.bankSlipUrl || "", invoice_url: payment.invoiceUrl || null, bank_slip_url: payment.bankSlipUrl || null, pix_copia: pix?.payload || null, pix_qr: pix?.encodedImage || null }),
    });
    return cleanPayment(updated?.[0] || { ...draft, asaas_payment_id: payment.id, status: payment.status, link: payment.invoiceUrl || payment.bankSlipUrl || "", invoice_url: payment.invoiceUrl || null, bank_slip_url: payment.bankSlipUrl || null, pix_copia: pix?.payload, pix_qr: pix?.encodedImage });
  } catch (error) {
    await db(`pingou_cobrancas?id=eq.${draft.id}`, { method: "PATCH", body: JSON.stringify({ status: "ERROR" }) }).catch(() => {});
    throw error;
  }
}

async function webhook(req: Request) {
  const token = env("WEBHOOK_SENHA");
  if (!token || req.headers.get("asaas-access-token") !== token) return json({ ok: false }, 401);
  const event = bodyObject(await req.json());
  const payment = bodyObject(event.payment);
  if (!event.id || !payment.id || !event.event) return json({ ok: false, erro: "Evento inválido." }, 400);
  const seen = await db(`pingou_eventos_asaas?id=eq.${encodeURIComponent(String(event.id))}&select=id&limit=1`);
  if (seen?.length) return json({ ok: true, duplicado: true });
  const inserted = await db("pingou_eventos_asaas?on_conflict=id", {
    method: "POST", headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
    body: JSON.stringify({ id: event.id, tipo: event.event, payment_id: payment.id }),
  });
  if (!inserted?.length) return json({ ok: true, duplicado: true });
  let paymentRows = await db(`pingou_cobrancas?asaas_payment_id=eq.${encodeURIComponent(String(payment.id))}&select=id`);
  if (!paymentRows?.length && payment.externalReference) paymentRows = await db(`pingou_cobrancas?external_reference=eq.${encodeURIComponent(String(payment.externalReference))}&select=id`);
  if (paymentRows?.length) {
    const status = String(payment.status || "");
    const paid = ["PAYMENT_CONFIRMED", "PAYMENT_RECEIVED", "PAYMENT_RECEIVED_IN_CASH"].includes(String(event.event));
    const next = event.event === "PAYMENT_DELETED" ? "DELETED" : event.event === "PAYMENT_OVERDUE" ? "OVERDUE" : event.event === "PAYMENT_REFUNDED" ? "REFUNDED" : event.event === "PAYMENT_PARTIALLY_REFUNDED" ? "PARTIALLY_REFUNDED" : (paid ? status || "RECEIVED" : status || undefined);
    await db(`pingou_cobrancas?id=eq.${paymentRows[0].id}`, {
      method: "PATCH", body: JSON.stringify({ ...(next ? { status: next } : {}), ...(payment.invoiceUrl ? { invoice_url: payment.invoiceUrl, link: payment.invoiceUrl } : {}), ...(payment.bankSlipUrl ? { bank_slip_url: payment.bankSlipUrl } : {}), ...(paid ? { pago_em: String(payment.paymentDate || payment.confirmedDate || new Date().toISOString()).slice(0, 10), valor_pago: Number(payment.value || 0) } : {}), ...(["PAYMENT_REFUNDED", "PAYMENT_PARTIALLY_REFUNDED"].includes(String(event.event)) ? { pago_em: null, valor_pago: 0 } : {}) }),
    });
  }
  return json({ ok: true });
}

// ---------- Robôs ----------
// Data de hoje no horário de Brasília (UTC-3).
const todayBR = () => env("PINGOU_HOJE") || new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10); // PINGOU_HOJE: só para testes
function addMonths(ym: string, n: number) {
  const [y, m] = ym.split("-").map(Number);
  const total = y * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${String(total % 12 + 1).padStart(2, "0")}`;
}
function addDays(iso: string, n: number) { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
type RobotResult = { geradas: number; conferidas: number; corrigidas: number; erros: { empresa: string; onde: string; erro: string }[] };
const newResult = (): RobotResult => ({ geradas: 0, conferidas: 0, corrigidas: 0, erros: [] });
const errMsg = (e: unknown) => e instanceof Error ? e.message : String(e);

// Robô 1: gera a cobrança de cada mensalidade alguns dias antes do vencimento. Nunca gera duas vezes o mesmo mês.
async function generateSubscription(account: any, sub: any, today: string, result: RobotResult) {
  const thisMonth = today.slice(0, 7);
  for (const ym of [thisMonth, addMonths(thisMonth, 1)]) {
    if (ym < sub.inicio || (sub.fim && ym > sub.fim) || (sub.ultimo_mes && ym <= sub.ultimo_mes)) continue;
    let due = `${ym}-${String(sub.dia).padStart(2, "0")}`;
    const daysLeft = (Date.parse(due) - Date.parse(today)) / 86400_000;
    if (daysLeft > Number(account.dias_antes ?? 7)) continue;
    if (daysLeft < 1) due = addDays(today, 2); // mês que ficou para trás: cobra com 2 dias de prazo
    try {
      await createCharge(account, {
        contrato: `m-${sub.id.slice(0, 8)}-${ym}`, valor: Number(sub.valor), vencimento: due, multa: 2, juros: 1,
        descricao: sub.descricao || `Mensalidade de ${MESES[Number(ym.slice(5)) - 1]}`,
        inquilino: { nome: sub.cliente_nome, cpf: sub.cliente_cpf, tel: sub.cliente_tel },
        repasse: sub.repasse_wallet && Number(sub.repasse_valor) > 0 ? { walletId: sub.repasse_wallet, valor: Number(sub.repasse_valor) } : null,
      });
      await db(`pingou_mensalidades?id=eq.${sub.id}`, { method: "PATCH", body: JSON.stringify({ ultimo_mes: ym }) });
      sub.ultimo_mes = ym;
      result.geradas++;
    } catch (e) {
      result.erros.push({ empresa: account.codigo, onde: `mensalidade de ${sub.cliente_nome} (${ym})`, erro: errMsg(e) });
    }
  }
}

// Robô 2: confere na Asaas as cobranças em aberto, caso algum aviso de pagamento tenha se perdido.
const PAID = ["RECEIVED", "CONFIRMED", "RECEIVED_IN_CASH"];
async function reconcile(account: any, result: RobotResult) {
  const open = await db(`pingou_cobrancas?escritorio_id=eq.${account.id}&pago_em=is.null&asaas_payment_id=not.is.null&status=in.(PENDING,OVERDUE,AWAITING_RISK_ANALYSIS)&select=*&order=vencimento.asc&limit=100`);
  if (!open?.length) return;
  const apiKey = await decrypt(account.asaas_api_key);
  for (const row of open) {
    try {
      const p = await asaas(`/payments/${encodeURIComponent(row.asaas_payment_id)}`, apiKey);
      result.conferidas++;
      const status = p.deleted ? "DELETED" : String(p.status || row.status);
      const paid = PAID.includes(status);
      if (status === row.status && !paid) continue;
      await db(`pingou_cobrancas?id=eq.${row.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status, ...(paid ? { pago_em: String(p.paymentDate || p.confirmedDate || p.clientPaymentDate || todayBR()).slice(0, 10), valor_pago: Number(p.value || row.valor) } : {}) }),
      });
      result.corrigidas++;
    } catch (e) {
      result.erros.push({ empresa: account.codigo, onde: `conferir cobrança de ${row.cliente_nome}`, erro: errMsg(e) });
    }
  }
}

async function runRobots() {
  const result = newResult(), today = todayBR();
  const accounts = await db("pingou_escritorios?ativo=eq.true&select=*");
  for (const account of accounts || []) {
    try {
      const subs = await db(`pingou_mensalidades?escritorio_id=eq.${account.id}&ativa=eq.true&select=*`);
      for (const sub of subs || []) await generateSubscription(account, sub, today, result);
      await reconcile(account, result);
    } catch (e) {
      result.erros.push({ empresa: account.codigo, onde: "geral", erro: errMsg(e) });
    }
  }
  await db("pingou_robo_execucoes", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(result) });
  return { ok: true, ...result };
}

// ---------- Mensalidades (painel da empresa) ----------
function cleanSubscription(row: any) {
  return { id: row.id, cliente_nome: row.cliente_nome, cliente_tel: row.cliente_tel, valor: Number(row.valor), dia: row.dia, descricao: row.descricao, inicio: row.inicio, fim: row.fim, ativa: row.ativa, ultimo_mes: row.ultimo_mes, repasse_valor: Number(row.repasse_valor || 0) };
}
async function listSubscriptions(account: any) {
  const rows = await db(`pingou_mensalidades?escritorio_id=eq.${account.id}&select=*&order=ativa.desc,cliente_nome.asc&limit=1000`);
  return (rows || []).map(cleanSubscription);
}
async function saveSubscription(account: any, input: any) {
  const cpf = String(input.cpf || "").replace(/\D/g, "");
  const value = Number(input.valor), day = Number(input.dia);
  const start = String(input.inicio || ""), end = String(input.fim || "");
  if (String(input.nome || "").trim().length < 2 || ![11, 14].includes(cpf.length) || !Number.isFinite(value) || value < 5 || value > 1000000
    || !Number.isInteger(day) || day < 1 || day > 28 || !/^\d{4}-\d{2}$/.test(start) || (end && (!/^\d{4}-\d{2}$/.test(end) || end < start))) {
    throw new Error("Confira nome, CPF/CNPJ, valor, dia do vencimento (1 a 28) e mês de início.");
  }
  const partnerValue = Number(input.repasse?.valor || 0), partnerWallet = String(input.repasse?.walletId || "").trim();
  if (partnerWallet && partnerValue + Number(account.tarifa || 0) >= value) throw new Error("O repasse mais a tarifa precisam ser menores que o valor.");
  const rows = await db("pingou_mensalidades", {
    method: "POST", headers: { Prefer: "return=representation" },
    body: JSON.stringify({ escritorio_id: account.id, cliente_nome: String(input.nome).trim(), cliente_cpf: cpf, cliente_tel: String(input.tel || "").trim(), valor: value, dia: day,
      descricao: String(input.descricao || "").trim().slice(0, 300), inicio: start, fim: end || null,
      repasse_wallet: partnerWallet && partnerValue > 0 ? partnerWallet : null, repasse_valor: partnerWallet ? partnerValue : 0 }),
  });
  // Se o primeiro vencimento já está perto, o robô gera a cobrança na hora.
  const result = newResult();
  if (rows?.[0]) await generateSubscription(account, rows[0], todayBR(), result);
  return { mensalidade: cleanSubscription(rows[0]), gerada_agora: result.geradas > 0, aviso: result.erros[0]?.erro || null };
}

async function route(req: Request) {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, erro: "Use POST." }, 405);
  const url = new URL(req.url);
  const routeName = url.pathname.split("/").filter(Boolean).at(-1) || "";
  if (routeName === "webhook") return await webhook(req);
  if (routeName === "robo") {
    const robotKey = env("ROBO_SENHA");
    if (!robotKey || req.headers.get("x-robo") !== robotKey) return json({ ok: false, erro: "Acesso não autorizado." }, 401);
    return json(await runRobots());
  }
  if (routeName === "robo_marketing") {
    const robotKey = env("ROBO_SENHA");
    if (!robotKey || req.headers.get("x-robo") !== robotKey) return json({ ok: false, erro: "Acesso não autorizado." }, 401);
    return json({ ok: true, ...(await publishDuePosts()) });
  }
  const input = bodyObject(await req.json().catch(() => ({})));
  // Configurações públicas (sem login): só o que a tela de entrada precisa saber.
  if (routeName === "config_publica") return json({ ok: true, demonstracao: await configValor("demonstracao", true) });

  // Quem está logado (qualquer painel): perfil e se falta a segunda etapa.
  if (routeName === "eu") {
    const quem = await sessionUser(req);
    if (!quem) return json({ ok: false, erro: "Sessão inválida. Entre de novo." }, 401);
    let empresa = null;
    if (quem.escritorio_id) { const r = await db(`pingou_escritorios?id=eq.${quem.escritorio_id}&select=codigo,nome`); empresa = r?.[0] || null; }
    return json({ ok: true, usuario: { email: quem.email, nome: quem.nome, papel: quem.papel, empresa, duas_etapas: quem.aal === "aal2", exige_duas_etapas: PAPEIS_AGENCIA.includes(quem.papel) } });
  }

  const ROTAS_AGENCIA: Record<string, string[]> = {
    resumo: PAPEIS_AGENCIA, contas_asaas: PAPEIS_AGENCIA, auditoria: ["dono"], usuarios_agencia: ["dono"],
    escritorio: ["dono"], mkt_lista: PAPEIS_AGENCIA, mkt_salvar: PAPEIS_AGENCIA, mkt_apagar: ["dono", "atendimento"], mkt_publicar: ["dono", "atendimento"], config: ["dono"], config_salvar: ["dono"], robo_agora: ["dono", "financeiro"], sandbox_documentos: ["dono"], preparar_conta: ["dono"], convidar: ["dono"], usuario_ativo: ["dono"],
  };
  if (routeName === "primeiro_dono" || ROTAS_AGENCIA[routeName]) {
    // Senha única da agência: só serve para cadastrar o primeiro dono. Depois disso, só login com e-mail, senha e duas etapas.
    const legadoOk = Boolean(env("ADMIN_SENHA")) && req.headers.get("x-admin") === env("ADMIN_SENHA") && !(await existeDono());
    let quem: any = null;
    if (legadoOk) quem = { legado: true, papel: "dono" };
    else {
      quem = await sessionUser(req);
      if (!quem || !PAPEIS_AGENCIA.includes(quem.papel)) return json({ ok: false, erro: "Acesso não autorizado." }, 401);
      if (quem.aal !== "aal2") return json({ ok: false, erro: "Confirme a verificação em duas etapas para continuar.", precisa_duas_etapas: true }, 401);
    }
    if (routeName === "primeiro_dono") {
      if (!quem.legado) return json({ ok: false, erro: "O dono já está cadastrado." }, 400);
      const email = String(input.email || "").trim().toLowerCase(), nome = String(input.nome || "").trim();
      if (!email.includes("@")) throw new Error("Informe um e-mail válido.");
      const id = await inviteUser(email, nome);
      await db("pingou_usuarios", { method: "POST", body: JSON.stringify({ user_id: id, email, nome, papel: "dono" }) });
      await audit(req, quem, "primeiro_dono_convidado", { email });
      return json({ ok: true, convite_enviado_para: email });
    }
    if (!ROTAS_AGENCIA[routeName].includes(quem.papel)) return json({ ok: false, erro: "Seu perfil não tem permissão para isso." }, 403);
    if (routeName === "contas_asaas") return json({ ok: true, ...(await asaasOverview()) });
    if (routeName === "mkt_lista") return json({ ok: true, meta: metaStatus(), site: siteUrl(), posts: await db("pingou_mkt_posts?select=*&order=data.asc,horario.asc&limit=500") });
    if (routeName === "mkt_salvar") {
      const post = cleanPost(input);
      const id = Number(input.id || 0);
      const rows = id
        ? await db(`pingou_mkt_posts?id=eq.${id}&situacao=neq.publicado`, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify({ ...post, erro: null }) })
        : await db("pingou_mkt_posts", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(post) });
      if (!rows?.length) throw new Error("Post não encontrado ou já publicado.");
      await audit(req, quem, id ? "post_editado" : "post_criado", { id: rows[0].id, data: post.data });
      return json({ ok: true, post: rows[0] });
    }
    if (routeName === "mkt_apagar") {
      const id = Number(input.id || 0);
      const rows = await db(`pingou_mkt_posts?id=eq.${id}&situacao=neq.publicado`, { method: "DELETE", headers: { Prefer: "return=representation" } });
      if (!rows?.length) throw new Error("Post não encontrado ou já publicado.");
      await audit(req, quem, "post_apagado", { id });
      return json({ ok: true });
    }
    if (routeName === "mkt_publicar") {
      const id = Number(input.id || 0);
      const rows = await db(`pingou_mkt_posts?id=eq.${id}&select=*`);
      if (!rows?.length) throw new Error("Post não encontrado.");
      if (rows[0].situacao === "publicado") throw new Error("Este post já foi publicado.");
      const r = await publishPost(rows[0]);
      await audit(req, quem, "post_publicado_agora", { id, ok: r.ok });
      if (!r.ok) throw new Error(r.erro);
      return json({ ok: true, links: r.links });
    }
    if (routeName === "config") return json({ ok: true, demonstracao: await configValor("demonstracao", true) });
    if (routeName === "config_salvar") {
      const ligada = Boolean(input.demonstracao);
      await db("pingou_config?on_conflict=chave", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify({ chave: "demonstracao", valor: ligada, atualizado_em: new Date().toISOString() }) });
      await audit(req, quem, ligada ? "demonstracao_ligada" : "demonstracao_desligada");
      return json({ ok: true, demonstracao: ligada });
    }
    if (routeName === "sandbox_documentos") { await audit(req, quem, "sandbox_documentos", { empresa: input.id }); return json({ ok: true, ...(await sandboxSendDocuments(input.id)) }); }
    if (routeName === "preparar_conta") { const r = await prepararConta(input.id); await audit(req, quem, "conta_preparada", { empresa: input.id, pix: r.pix, marca: r.marca }); return json({ ok: true, ...r }); }
    if (routeName === "resumo") return json(await agencySummary());
    if (routeName === "robo_agora") { await audit(req, quem, "robos_rodados"); return json(await runRobots()); }
    if (routeName === "auditoria") return json({ ok: true, registros: await db("pingou_auditoria?select=quando,email,papel,acao,detalhe,ip,escritorio_id&order=quando.desc&limit=200") });
    if (routeName === "usuarios_agencia") return json({ ok: true, usuarios: await listUsers(null) });
    if (routeName === "convidar") {
      const email = String(input.email || "").trim().toLowerCase(), nome = String(input.nome || "").trim(), papel = String(input.papel || "");
      if (!email.includes("@") || ![...PAPEIS_AGENCIA, ...PAPEIS_CLIENTE].includes(papel)) throw new Error("Confira e-mail e perfil.");
      let escritorioId = null;
      if (PAPEIS_CLIENTE.includes(papel)) { const emp = await byCode(String(input.empresa || "").trim().toLowerCase()); if (!emp) throw new Error("Empresa não encontrada."); escritorioId = emp.id; }
      const id = await inviteUser(email, nome);
      await db("pingou_usuarios", { method: "POST", body: JSON.stringify({ user_id: id, email, nome, papel, escritorio_id: escritorioId }) });
      await audit(req, quem, "usuario_convidado", { email, papel }, escritorioId);
      return json({ ok: true, convite_enviado_para: email });
    }
    if (routeName === "usuario_ativo") {
      const alvo = String(input.email || "").trim().toLowerCase();
      if (alvo === quem.email) throw new Error("Você não pode desativar o próprio acesso.");
      const rows = await db(`pingou_usuarios?email=eq.${encodeURIComponent(alvo)}`, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify({ ativo: Boolean(input.ativo) }) });
      if (!rows?.length) throw new Error("Usuário não encontrado.");
      await audit(req, quem, input.ativo ? "usuario_reativado" : "usuario_desativado", { email: alvo }, rows[0].escritorio_id);
      return json({ ok: true });
    }
    const criado = await createOffice(input);
    await audit(req, quem, "empresa_criada", { empresa: criado.escritorio });
    return json({ ok: true, ...criado }, 201);
  }

  const account = await authorizedClient(req);
  if (!account) return json({ ok: false, erro: "Sessão inválida ou sem permissão. Entre de novo." }, 401);
  const quemCli = account._quem;
  const soDono = ["cancelar", "mensalidade_pausar", "usuarios", "convidar_usuario", "usuario_ativo_empresa"];
  if (soDono.includes(routeName) && quemCli.papel !== "cliente_dono") return json({ ok: false, erro: "Só o responsável pela empresa pode fazer isso." }, 403);
  if (routeName === "usuarios") return json({ ok: true, usuarios: await listUsers(account.id) });
  if (routeName === "convidar_usuario") {
    const email = String(input.email || "").trim().toLowerCase(), nome = String(input.nome || "").trim();
    const papel = input.papel === "cliente_dono" ? "cliente_dono" : "cliente_operador";
    if (!email.includes("@")) throw new Error("Informe um e-mail válido.");
    const id = await inviteUser(email, nome);
    await db("pingou_usuarios", { method: "POST", body: JSON.stringify({ user_id: id, email, nome, papel, escritorio_id: account.id }) });
    await audit(req, quemCli, "usuario_convidado", { email, papel }, account.id);
    return json({ ok: true, convite_enviado_para: email });
  }
  if (routeName === "usuario_ativo_empresa") {
    const alvo = String(input.email || "").trim().toLowerCase();
    if (alvo === quemCli.email) throw new Error("Você não pode desativar o próprio acesso.");
    const rows = await db(`pingou_usuarios?email=eq.${encodeURIComponent(alvo)}&escritorio_id=eq.${account.id}`, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify({ ativo: Boolean(input.ativo) }) });
    if (!rows?.length) throw new Error("Usuário não encontrado.");
    await audit(req, quemCli, input.ativo ? "usuario_reativado" : "usuario_desativado", { email: alvo }, account.id);
    return json({ ok: true });
  }
  if (routeName === "cobrar") { const c = await createCharge(account, input); await audit(req, quemCli, "cobranca_criada", { id: c.id, valor: c.valor }, account.id); return json({ ok: true, cobranca: c }, 201); }
  if (routeName === "cancelar") await audit(req, quemCli, "cobranca_cancelada", { id: input.id }, account.id);
  if (routeName === "situacao") return json({ ok: true, nome: account.nome, cobrancas: await listPayments(account) });
  if (routeName === "status_automacoes") {
    const rows = await db("pingou_robo_execucoes?select=rodou_em&order=rodou_em.desc&limit=1");
    return json({ ok: true, ultima_execucao: rows?.[0] || null, horarios: ["07:00", "14:00"], fuso: "America/Sao_Paulo", inteligencia_artificial: false });
  }
  if (routeName === "documentos") return json({ ok: true, ...(await accountDocuments(account)) });
  if (routeName === "mensalidades") return json({ ok: true, mensalidades: await listSubscriptions(account) });
  if (routeName === "mensalidade_salvar") return json({ ok: true, ...(await saveSubscription(account, input)) }, 201);
  if (routeName === "mensalidade_pausar") {
    const ativa = Boolean(input.ativa);
    const rows = await db(`pingou_mensalidades?id=eq.${encodeURIComponent(String(input.id || ""))}&escritorio_id=eq.${account.id}`, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify({ ativa }) });
    if (!rows?.length) return json({ ok: false, erro: "Mensalidade não encontrada." }, 404);
    return json({ ok: true, mensalidade: cleanSubscription(rows[0]) });
  }
  if (routeName === "cancelar") {
    const row = await db(`pingou_cobrancas?escritorio_id=eq.${account.id}&asaas_payment_id=eq.${encodeURIComponent(String(input.id || ""))}&select=*&limit=1`);
    if (!row?.length) return json({ ok: false, erro: "Cobrança não encontrada." }, 404);
    const apiKey = await decrypt(account.asaas_api_key);
    await asaas(`/payments/${encodeURIComponent(String(input.id))}`, apiKey, "DELETE");
    await db(`pingou_cobrancas?id=eq.${row[0].id}`, { method: "PATCH", body: JSON.stringify({ status: "DELETED" }) });
    return json({ ok: true });
  }
  return json({ ok: false, erro: "Rota não encontrada." }, 404);
}

async function createOffice(input: any) {
  const code = String(input.id || "").trim().toLowerCase();
  const name = String(input.nome || "").trim();
  const cpf = String(input.cpfCnpj || "").replace(/\D/g, "");
  const email = String(input.email || "").trim();
  const phone = String(input.telefone || "").replace(/\D/g, "");
  const postalCode = String(input.cep || "").replace(/\D/g, "");
  const webhookPassword = env("WEBHOOK_SENHA");
  if (!/^[a-z0-9-]{2,48}$/.test(code) || name.length < 2 || ![11, 14].includes(cpf.length) || !email.includes("@") || phone.length < 10 || postalCode.length !== 8) throw new Error("Confira código, nome, documento, e-mail, celular e CEP.");
  if (!webhookPassword || webhookPassword.length < 32 || webhookPassword.length > 255 || /\s/.test(webhookPassword)) throw new Error("Configure uma senha de webhook segura, com 32 a 255 caracteres e sem espaços.");
  // Toda empresa fatura pela Pingou: sem tarifa da agência, a conta não é aberta.
  if (!(Number(input.tarifa) > 0)) throw new Error("Informe a tarifa da agência por cobrança paga (maior que zero).");
  if (!env("ASAAS_CARTEIRA_AGENCIA")) throw new Error("Configure a carteira Asaas da agência antes de abrir contas.");
  const existing = await byCode(code);
  if (existing) throw new Error("Este código já está em uso.");
  const parentKey = env("ASAAS_CHAVE_AGENCIA");
  if (!parentKey) throw new Error("A integração Asaas ainda não está configurada.");
  const webhookUrl = `${supabaseUrl()}/functions/v1/cobranca/webhook`;
  const created = await asaas("/accounts", parentKey, "POST", {
    name, email, cpfCnpj: cpf, ...(input.tipoEmpresa ? { companyType: input.tipoEmpresa } : {}),
    ...(cpf.length === 11 && input.nascimento ? { birthDate: input.nascimento } : {}), phone, mobilePhone: phone,
    incomeValue: Math.max(0, Number(input.faturamento || 0)), address: String(input.endereco || "").trim(), addressNumber: String(input.numero || "").trim(), province: String(input.bairro || "").trim(), postalCode,
    webhooks: [{ name: "Pingou pagamentos", url: webhookUrl, email, sendType: "SEQUENTIALLY", interrupted: false, enabled: true, apiVersion: 3, authToken: webhookPassword, events: ["PAYMENT_CREATED", "PAYMENT_UPDATED", "PAYMENT_CONFIRMED", "PAYMENT_RECEIVED", "PAYMENT_OVERDUE", "PAYMENT_DELETED", "PAYMENT_REFUNDED", "PAYMENT_PARTIALLY_REFUNDED"] }],
  });
  if (!created.apiKey || !created.walletId) throw new Error("O Asaas não retornou as credenciais da subconta.");
  const panelKey = b64(crypto.getRandomValues(new Uint8Array(32))).replace(/[+/=]/g, "").slice(0, 42);
  const row = await db("pingou_escritorios", {
    method: "POST", headers: { Prefer: "return=representation" },
    body: JSON.stringify({ codigo: code, nome: name, chave_hash: await sha256(panelKey), asaas_api_key: await encrypt(created.apiKey), wallet_id: created.walletId, tarifa: Math.max(0, Number(input.tarifa || 0)), repasse_auto: Boolean(input.repasse_auto), avisos_asaas: input.avisos_asaas !== false, dias_antes: Math.min(25, Math.max(1, Number(input.dias_antes || 7))), ativo: true }),
  });
  return { escritorio: row?.[0]?.codigo || code, chave_do_painel: panelKey };
}

async function agencySummary() {
  return await db("rpc/pingou_resumo", { method: "POST", body: "{}" });
}

Deno.serve(async (req) => {
  try { return await route(req); }
  catch (error) { console.error("Pingou central error:", error instanceof Error ? error.message : "erro desconhecido"); return json({ ok: false, erro: error instanceof Error ? error.message : "Erro interno da central." }, 400); }
});
