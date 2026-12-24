// Login da Pingou (Supabase Auth): e-mail e senha, convite, "esqueci a senha", duas etapas e saída por inatividade.
// Uso: PingouAuth.iniciar({ area: "agencia" | "cliente", caixa: elemento, aoEntrar: async (perfil) => {}, central: url })
(function () {
  const SUPA_URL = "https://isvsjccvhjbqobswcrhs.supabase.co";
  const SUPA_PUBLICA = "sb_publishable_5k1O_3rDCllJMeCHM59Bwg_a9OhTrX0";
  const INATIVIDADE_MIN = 30;
  const esc = t => String(t ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // O tipo do link (convite ou recuperação) vem no endereço; lemos antes do cliente limpar.
  const hash = new URLSearchParams(location.hash.slice(1));
  const tipoLink = hash.get("type");
  const erroLink = !hash.get("error") ? "" : /expired|invalid/i.test(hash.get("error_code") + " " + hash.get("error_description"))
    ? "Esse link já foi usado ou venceu. Toque em \"Esqueci a senha\" para receber outro e abra só o e-mail mais recente."
    : "Não deu para abrir esse link. Toque em \"Esqueci a senha\" para receber outro.";
  // Guarda só o e-mail (nunca a senha), para não digitar toda vez neste aparelho.
  const CHAVE_EMAIL = "pingou_email";
  let emailAtual = ""; try { emailAtual = localStorage.getItem(CHAVE_EMAIL) || ""; } catch (e) {}
  const lembrarEmail = v => { emailAtual = v; try { localStorage.setItem(CHAVE_EMAIL, v); } catch (e) {} };
  let liberaEnvio = 0; // evita pedir dois links seguidos: só o último vale e há limite de envios

  let sb = null, cfg = null, timer = null;
  const cliente = () => sb || (sb = window.supabase.createClient(SUPA_URL, SUPA_PUBLICA, { auth: { persistSession: true, storage: window.sessionStorage, autoRefreshToken: true, detectSessionInUrl: true } }));

  async function token() { const { data } = await cliente().auth.getSession(); return data.session?.access_token || null; }
  async function sair(motivo) { clearTimeout(timer); try { await cliente().auth.signOut(); } catch (e) {} sessionStorage.clear(); if (motivo) sessionStorage.setItem("pingou_aviso", motivo); location.href = location.pathname; }
  function vigiarInatividade() {
    const reinicia = () => { clearTimeout(timer); timer = setTimeout(() => sair("Por segurança, saímos da sua conta depois de " + INATIVIDADE_MIN + " minutos sem uso."), INATIVIDADE_MIN * 60000); };
    ["click", "keydown", "mousemove", "touchstart", "scroll"].forEach(ev => addEventListener(ev, reinicia, { passive: true }));
    reinicia();
  }

  async function chamar(rota, corpo) {
    const t = await token();
    const r = await fetch(cfg.central.replace(/\/+$/, "") + "/" + rota, { method: "POST", headers: { "Content-Type": "application/json", ...(t ? { Authorization: "Bearer " + t } : {}) }, body: JSON.stringify(corpo || {}) });
    const j = await r.json().catch(() => ({ ok: false, erro: "A central respondeu " + r.status }));
    if (!r.ok || j.ok === false) { const e = new Error(j.erro || "A central recusou (código " + r.status + ")."); e.precisaDuasEtapas = j.precisa_duas_etapas; e.status = r.status; throw e; }
    return j;
  }

  // ---------- telas ----------
  const tela = html => { cfg.caixa.innerHTML = html; };
  const msg = (t, tipo = "erro") => { const el = cfg.caixa.querySelector("[data-msg]"); if (el) { el.textContent = t; el.dataset.tipo = tipo; } };
  const VER_SENHA = `<label class="ver-senha"><input type="checkbox" data-ver> Mostrar a senha</label>`;
  const ligarVerSenha = f => { f.querySelector("[data-ver]").onchange = e => f.querySelectorAll("[autocomplete$=password]").forEach(i => { i.type = e.target.checked ? "text" : "password"; }); };
  const ocupado = (b, sim, txt) => { if (!b) return; b.disabled = sim; if (txt) b.textContent = txt; };

  function telaEntrar() {
    const aviso = sessionStorage.getItem("pingou_aviso"); sessionStorage.removeItem("pingou_aviso");
    tela(`<form class="campos" data-f="entrar" autocomplete="on">
      <label>E-mail<input name="email" type="email" required autocomplete="username" placeholder="voce@empresa.com.br" value="${esc(emailAtual)}"></label>
      <label>Senha<input name="senha" type="password" required autocomplete="current-password"></label>
      ${VER_SENHA}
      <div class="linha-b"><button class="btn btn-ouro" type="submit">Entrar com segurança →</button><button class="btn btn-claro" type="button" data-esqueci>Esqueci a senha</button></div>
      <p class="sub auth-msg" data-msg role="alert">${esc(aviso || erroLink || "")}</p></form>`);
    const f = cfg.caixa.querySelector("form");
    ligarVerSenha(f);
    f.onsubmit = async e => {
      e.preventDefault(); const b = f.querySelector("[type=submit]"); ocupado(b, true, "Entrando...");
      const { error } = await cliente().auth.signInWithPassword({ email: f.email.value.trim(), password: f.senha.value });
      if (error) { ocupado(b, false, "Entrar com segurança →"); msg(/invalid/i.test(error.message) ? "E-mail ou senha incorretos." : /many|rate/i.test(error.message) ? "Muitas tentativas. Espere alguns minutos e tente de novo." : "Não deu para entrar: " + error.message); return; }
      lembrarEmail(f.email.value.trim());
      depoisDoLogin();
    };
    cfg.caixa.querySelector("[data-esqueci]").onclick = () => { emailAtual = f.email.value.trim() || emailAtual; telaEsqueci(); };
  }

  function telaEsqueci() {
    tela(`<form class="campos" data-f="esqueci"><p class="sub">Digite seu e-mail. Vamos mandar um link para você criar uma senha nova.</p>
      <label>E-mail<input name="email" type="email" required autocomplete="username" value="${esc(emailAtual)}"></label>
      <div class="linha-b"><button class="btn btn-ouro" type="submit">Enviar o link</button><button class="btn btn-claro" type="button" data-voltar>Voltar</button></div>
      <p class="sub auth-msg" data-msg role="alert"></p></form>`);
    const f = cfg.caixa.querySelector("form");
    cfg.caixa.querySelector("[data-voltar]").onclick = telaEntrar;
    const enviar = f.querySelector("[type=submit]");
    const contar = () => {
      if (!enviar.isConnected) return;
      const falta = Math.ceil((liberaEnvio - Date.now()) / 1000);
      if (falta <= 0) return ocupado(enviar, false, "Enviar o link");
      ocupado(enviar, true, "Link pedido. Outro só em " + falta + " s"); setTimeout(contar, 1000);
    };
    contar();
    f.onsubmit = async e => {
      e.preventDefault(); const b = enviar; ocupado(b, true, "Enviando...");
      const { error } = await cliente().auth.resetPasswordForEmail(f.email.value.trim(), { redirectTo: location.origin + location.pathname });
      if (error?.status === 429) { ocupado(b, false, "Enviar o link"); return msg("Foram pedidos muitos links seguidos e este não foi enviado. Use o último e-mail que chegou ou tente de novo daqui a 1 hora."); }
      if (error && (!error.status || error.status >= 500)) { ocupado(b, false, "Enviar o link"); return msg("Não deu para enviar agora. Confira a internet e tente de novo em alguns minutos."); }
      // Mesma resposta exista ou não o e-mail, para não revelar quem tem conta.
      msg("Se esse e-mail tiver cadastro, o link chega em alguns minutos. Confira também o spam e abra só o e-mail mais recente: os antigos param de valer.", "ok");
      liberaEnvio = Date.now() + 120000; contar();
    };
  }

  function telaCriarSenha(titulo) {
    tela(`<form class="campos" data-f="senha"><p class="sub"><b>${esc(titulo)}</b><br>Use pelo menos 10 caracteres, com letra maiúscula, minúscula, número e símbolo (ex.: ! @ #).</p>
      <label>Nova senha<input name="s1" type="password" required minlength="10" autocomplete="new-password"></label>
      <label>Repita a senha<input name="s2" type="password" required minlength="10" autocomplete="new-password"></label>
      ${VER_SENHA}
      <div class="linha-b"><button class="btn btn-ouro" type="submit">Salvar senha e entrar</button></div>
      <p class="sub auth-msg" data-msg role="alert"></p></form>`);
    const f = cfg.caixa.querySelector("form");
    ligarVerSenha(f);
    f.onsubmit = async e => {
      e.preventDefault();
      if (f.s1.value !== f.s2.value) return msg("As duas senhas não são iguais.");
      if (!/[a-z]/.test(f.s1.value) || !/[A-Z]/.test(f.s1.value) || !/\d/.test(f.s1.value) || !/[^A-Za-z0-9]/.test(f.s1.value)) return msg("A senha precisa ter maiúscula, minúscula, número e símbolo.");
      const b = f.querySelector("[type=submit]"); ocupado(b, true, "Salvando...");
      const { error } = await cliente().auth.updateUser({ password: f.s1.value });
      if (error) { ocupado(b, false, "Salvar senha e entrar"); return msg(error.code === "same_password" ? "Essa já é a sua senha atual. Escolha outra." : "Não salvou: " + error.message); }
      history.replaceState(null, "", location.pathname); depoisDoLogin();
    };
  }

  async function telaDuasEtapas(depois = depoisDoLogin) {
    const { data: fatores } = await cliente().auth.mfa.listFactors();
    const totp = (fatores?.totp || []).find(f => f.status === "verified");
    if (totp) {
      tela(`<form class="campos" data-f="codigo"><p class="sub"><b>Verificação em duas etapas</b><br>Abra o aplicativo autenticador (Google Authenticator, Microsoft Authenticator ou similar) e digite o código de 6 números da Pingou.</p>
        <label>Código<input name="codigo" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required pattern="\\d{6}"></label>
        <div class="linha-b"><button class="btn btn-ouro" type="submit">Confirmar</button><button class="btn btn-claro" type="button" data-sair>Sair</button></div>
        <p class="sub auth-msg" data-msg role="alert"></p></form>`);
      cfg.caixa.querySelector("[data-sair]").onclick = () => sair();
      const f = cfg.caixa.querySelector("form");
      f.codigo.focus();
      f.onsubmit = async e => {
        e.preventDefault(); const b = f.querySelector("[type=submit]"); ocupado(b, true, "Conferindo...");
        const { error } = await cliente().auth.mfa.challengeAndVerify({ factorId: totp.id, code: f.codigo.value.trim() });
        if (error) { ocupado(b, false, "Confirmar"); return msg("Código errado ou vencido. Confira o relógio do celular e tente de novo."); }
        depois();
      };
      return;
    }
    // Primeira vez: cadastrar o aplicativo autenticador
    const pendentes = (fatores?.all || []).filter(f => f.status !== "verified");
    for (const p of pendentes) await cliente().auth.mfa.unenroll({ factorId: p.id }).catch(() => {});
    const { data, error } = await cliente().auth.mfa.enroll({ factorType: "totp", friendlyName: "Pingou " + new Date().toLocaleDateString("pt-BR") });
    if (error) { tela(`<p class="sub auth-msg" data-tipo="erro">Não deu para preparar a verificação: ${esc(error.message)}</p>`); return; }
    tela(`<form class="campos" data-f="cadastro-2fa"><p class="sub"><b>Proteja sua conta (só uma vez)</b><br>1. Instale no celular o <b>Google Authenticator</b> ou o <b>Microsoft Authenticator</b>.<br>2. No aplicativo, toque em <b>+</b> e leia este QR Code.<br>3. Digite abaixo o código de 6 números que aparecer.</p>
      <div class="auth-qr"><img alt="QR Code para o aplicativo autenticador" src="${esc(data.totp.qr_code)}"><small>Não consegue ler? Digite esta chave no aplicativo:<br><code>${esc(data.totp.secret)}</code></small></div>
      <label>Código de 6 números<input name="codigo" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required pattern="\\d{6}"></label>
      <div class="linha-b"><button class="btn btn-ouro" type="submit">Ativar e entrar</button><button class="btn btn-claro" type="button" data-sair>Sair</button></div>
      <p class="sub auth-msg" data-msg role="alert"></p></form>`);
    cfg.caixa.querySelector("[data-sair]").onclick = () => sair();
    const f = cfg.caixa.querySelector("form");
    f.onsubmit = async e => {
      e.preventDefault(); const b = f.querySelector("[type=submit]"); ocupado(b, true, "Conferindo...");
      const { error } = await cliente().auth.mfa.challengeAndVerify({ factorId: data.id, code: f.codigo.value.trim() });
      if (error) { ocupado(b, false, "Ativar e entrar"); return msg("Código errado. Confira se leu o QR Code certo e tente de novo."); }
      depoisDoLogin();
    };
  }

  async function depoisDoLogin() {
    let perfil;
    try { perfil = (await chamar("eu")).usuario; }
    catch (e) { await cliente().auth.signOut(); tela(""); telaEntrar(); return msg(e.status === 401 ? "Seu acesso não está ativo. Fale com a equipe Pingou." : e.message); }
    const ehAgencia = perfil.exige_duas_etapas;
    if (cfg.area === "agencia" && !ehAgencia) { await cliente().auth.signOut(); telaEntrar(); return msg("Este acesso é de cliente. Use o painel do cliente."); }
    if (cfg.area === "cliente" && ehAgencia) { location.href = "agencia.html"; return; } // mesma aba, mesmo login: leva a equipe ao painel certo
    const { data: nivel } = await cliente().auth.mfa.getAuthenticatorAssuranceLevel();
    if (ehAgencia && nivel.currentLevel !== "aal2") return telaDuasEtapas();
    if (!ehAgencia && nivel.nextLevel === "aal2" && nivel.currentLevel !== "aal2") return telaDuasEtapas(); // cliente que ativou por conta própria
    vigiarInatividade();
    await cfg.aoEntrar(perfil);
  }

  async function iniciar(opcoes) {
    cfg = opcoes;
    if (!window.supabase) { tela(`<p class="sub auth-msg" data-tipo="erro">Não carregou o módulo de login. Confira a internet e recarregue a página.</p>`); return; }
    const { data } = await cliente().auth.getSession();
    if (data.session && (tipoLink === "invite" || tipoLink === "recovery")) {
      const criar = () => telaCriarSenha(tipoLink === "invite" ? "Bem-vindo(a) à Pingou! Crie sua senha." : "Crie sua senha nova.");
      // Quem já tem duas etapas precisa do código ANTES: sem ele o servidor recusa a troca de senha.
      const { data: nivel } = await cliente().auth.mfa.getAuthenticatorAssuranceLevel();
      return nivel?.nextLevel === "aal2" && nivel.currentLevel !== "aal2" ? telaDuasEtapas(criar) : criar();
    }
    if (data.session) return depoisDoLogin();
    telaEntrar();
  }

  // Cliente pode ligar a verificação em duas etapas por conta própria
  async function ativarDuasEtapasCliente() { return telaDuasEtapas(); }

  window.PingouAuth = { iniciar, chamar, token, sair, ativarDuasEtapasCliente };
})();
