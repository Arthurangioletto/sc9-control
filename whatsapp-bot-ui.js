/* Central de Pedidos · Bot de WhatsApp (SÓ ADMINISTRADOR): estado, vendedoras autorizadas, limites, simulador/colagem e registro recente.
 * As mensagens das vendedoras aparecem na Central de solicitações (painel da logística, aba "Caixa de entrada", selo "Via WhatsApp"); esta página só configura e testa.
 * JavaScript puro; tudo que vem do servidor entra como textContent. */
(function (root) {
  'use strict';
  const C = root.Central, h = C.h, ic = C.icone;
  const $raiz = root.document.getElementById('raiz');
  const CAB = { 'Content-Type': 'application/json', 'X-SC9-App': '1' };
  const est = { sessao: null, login: { usuario: '', senha: '', erro: '', entrando: false }, estado: null, cfg: null, etag: '', log: null, erro: '', carregando: true,
    form: { id: '', nome: '', telefone: '', ativo: true, erro: '', salvando: false }, lim: null, limErro: '', limSalvando: false,
    sim: { modo: 'simular', telefone: '', mensagem: '', tipo: 'text', fixar: false, criarItem: true, resultado: null, erro: '', enviando: false }, curl: false };

  async function api(url, opc) {
    const o = opc || {}, cab = Object.assign({}, CAB);
    if (o.ifMatch) cab['If-Match'] = o.ifMatch;
    const r = await root.fetch(url, { method: o.corpo ? 'POST' : 'GET', cache: 'no-store', credentials: 'same-origin', headers: cab, body: o.corpo ? JSON.stringify(o.corpo) : undefined });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) { est.sessao = Object.assign({}, est.sessao, { authed: false, pode: false }); throw Object.assign(new Error('Entre com a senha do administrador.'), { status: 401 }); }
    if (r.status === 403) { est.sessao = Object.assign({}, est.sessao, { pode: false }); throw Object.assign(new Error('Esta página é só do administrador.'), { status: 403 }); }
    if (!r.ok) throw Object.assign(new Error(j.error || 'Não consegui falar com o servidor.'), { status: r.status, dados: j, etag: r.headers.get('etag') || '' });
    return { dados: j, etag: r.headers.get('etag') || '' };
  }
  async function carregarSessao() {
    try { const j = await (await root.fetch('/api/session', { cache: 'no-store', credentials: 'same-origin' })).json(); est.sessao = { authed: Boolean(j.authed), nome: j.nome || '', pode: Boolean(j.authed && j.role === 'admin') }; }
    catch (e) { est.sessao = { authed: false, pode: false }; }
  }
  async function carregarTudo() {
    est.carregando = true; est.erro = ''; desenhar();
    try {
      const [e, c, l, sg] = await Promise.all([api('/api/whatsapp/estado'), api('/api/whatsapp/config'), api('/api/whatsapp/log'), api('/api/whatsapp/sugestoes').catch(() => ({ dados: null }))]);
      est.sug = sg.dados; est.estado = e.dados; est.cfg = c.dados; est.etag = c.etag; est.log = l.dados; est.lim = Object.assign({}, est.cfg.limites);
    } catch (e) { est.erro = e.message; }
    est.carregando = false; desenhar();
  }
  async function entrar() {
    const l = est.login; l.entrando = true; l.erro = ''; desenhar();
    try {
      const r = await root.fetch('/api/login', { method: 'POST', credentials: 'same-origin', headers: CAB, body: JSON.stringify({ usuario: l.usuario, password: l.senha }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.error || 'Não consegui entrar.');
      l.senha = ''; await carregarSessao(); if (est.sessao.pode) await carregarTudo(); else l.erro = 'Este usuário não é administrador.';
    } catch (e) { l.erro = e.message; }
    l.entrando = false; desenhar();
  }
  async function sair() { try { await root.fetch('/api/logout', { method: 'POST', credentials: 'same-origin', headers: CAB }); } catch (e) { /* segue */ } est.estado = null; est.cfg = null; await carregarSessao(); desenhar(); }

  /* ---------- ações ---------- */
  async function salvarVendedora() {
    const f = est.form; f.erro = ''; f.salvando = true; desenhar();
    try {
      const r = await api('/api/whatsapp/config', { corpo: { acao: 'vendedora', id: f.id || undefined, nome: f.nome, telefone: f.telefone, ativo: f.ativo }, ifMatch: est.etag });
      est.cfg = r.dados; est.etag = r.etag; est.form = { id: '', nome: '', telefone: '', ativo: true, erro: '', salvando: false }; est.lim = Object.assign({}, est.cfg.limites);
      C.toast('Vendedora salva.');
    } catch (e) {
      f.erro = e.message; f.salvando = false;
      if (e.status === 412 && e.dados) { est.cfg = e.dados; est.etag = e.etag; }
    }
    desenhar();
  }
  async function alternar(v) {
    try {
      const r = await api('/api/whatsapp/config', { corpo: { acao: 'vendedora', id: v.id, nome: v.nome, telefone: v.telefone, ativo: !v.ativo }, ifMatch: est.etag });
      est.cfg = r.dados; est.etag = r.etag; C.toast(v.ativo ? 'Vendedora inativada.' : 'Vendedora reativada.');
    } catch (e) { est.erro = e.message; if (e.status === 412 && e.dados) { est.cfg = e.dados; est.etag = e.etag; } }
    desenhar();
  }
  async function alternarAuto() {
    try {
      const r = await api('/api/whatsapp/config', { corpo: { acao: 'autocadastro', ativo: !est.cfg.autoCadastro }, ifMatch: est.etag });
      est.cfg = r.dados; est.etag = r.etag; C.toast(est.cfg.autoCadastro ? 'Cadastro automático ligado.' : 'Cadastro automático desligado.');
    } catch (e) { est.erro = e.message; if (e.status === 412 && e.dados) { est.cfg = e.dados; est.etag = e.etag; } }
    desenhar();
  }
  async function salvarLimites() {
    est.limErro = ''; est.limSalvando = true; desenhar();
    try {
      const r = await api('/api/whatsapp/config', { corpo: Object.assign({ acao: 'limites' }, est.lim), ifMatch: est.etag });
      est.cfg = r.dados; est.etag = r.etag; est.lim = Object.assign({}, est.cfg.limites); C.toast('Limites salvos.');
    } catch (e) { est.limErro = e.message; if (e.status === 412 && e.dados) { est.cfg = e.dados; est.etag = e.etag; } }
    est.limSalvando = false; desenhar();
  }
  async function enviarSimulacao() {
    const s = est.sim; s.erro = ''; s.enviando = true; s.resultado = null; desenhar();
    try {
      if (s.modo === 'simular') {
        s.resultado = (await api('/api/whatsapp/simular', { corpo: { telefone: s.telefone, mensagem: s.mensagem, tipo: s.tipo, fixar: s.fixar, criarItem: s.criarItem } })).dados;
      } else {
        const j = (await api('/api/whatsapp/ingest', { corpo: { telefone: s.telefone, texto: s.mensagem, tipo: s.tipo === 'text' ? 'text' : s.tipo } })).dados;
        s.resultado = { simulacao: false, enviadoAoWhatsapp: false, tipo: j.tipo, autorizada: j.autorizada, pedidos: j.pedidos, fixou: j.fixou, fixaria: j.fixou, item: j.item, resposta: j.respostaSugerida, decisoes: [], real: true };
      }
      await atualizarLog();
    } catch (e) { s.erro = e.message; }
    s.enviando = false; desenhar();
  }
  async function atualizarLog() { try { est.log = (await api('/api/whatsapp/log')).dados; est.estado = (await api('/api/whatsapp/estado')).dados; } catch (e) { /* mantém o que já tinha */ } }

  /* ---------- peças ---------- */
  const sim = (ok) => C.selo(ok ? 'Sim' : 'Não', ok ? 'verde' : 'normal', true);
  const campo = (id, rotulo, props, extra) => h('div', null, h('label', { class: 'rotulo', for: id, text: rotulo }), h('input', Object.assign({ id, class: 'entrada' }, props)), extra || null);
  const faixa = (tipo, texto) => h('div', { class: tipo, role: tipo === 'erro' ? 'alert' : 'status' }, ic(tipo === 'ok' ? 'ok' : 'alerta'), texto);

  function cartaoEstado() {
    const e = est.estado, v = e.variaveis, item = (rot, valor) => h('div', { class: 'zap-item' }, h('span', { text: rot }), valor);
    return h('section', { class: 'card', 'aria-labelledby': 'h-estado' },
      h('div', { class: 'card-titulo' }, h('h2', { id: 'h-estado', text: 'Estado' }), e.ativo ? C.selo('Ligado', 'verde') : C.selo('Desligado', 'normal')),
      h('p', { class: 'mudo peq', style: 'margin:0', text: e.ativo ? 'As mensagens recebidas viram itens na Central e os pedidos que não estão feitos são fixados para a equipe.' : 'Nada é recebido nem enviado pelo WhatsApp. O simulador e a colagem abaixo funcionam mesmo assim.' }),
      h('div', { class: 'zap-estado' },
        item('BOT_WHATSAPP_ATIVO', sim(v.BOT_WHATSAPP_ATIVO)), item('BOT_WHATSAPP_RESPONDE (resposta automática)', sim(v.BOT_WHATSAPP_RESPONDE)),
        item('WHATSAPP_VERIFY_TOKEN', sim(v.WHATSAPP_VERIFY_TOKEN)), item('WHATSAPP_APP_SECRET', sim(v.WHATSAPP_APP_SECRET)),
        item('WHATSAPP_TOKEN', sim(v.WHATSAPP_TOKEN)), item('WHATSAPP_PHONE_ID', sim(v.WHATSAPP_PHONE_ID)), item('WHATSAPP_INGEST_TOKEN', sim(v.WHATSAPP_INGEST_TOKEN))),
      h('p', { class: 'zap-nota', text: 'Só mostra se cada variável está configurada; os valores nunca aparecem aqui. Webhook oficial da Meta: ' + e.webhook + ' (versão da API ' + e.versaoApi + '). Conector: ' + e.ingest + '.' }),
      h('div', { class: 'zap-estado' },
        item('Webhook pronto', sim(e.prontoWebhook)), item('Resposta automática pronta', sim(e.prontoResposta)), item('Conector (ingest) pronto', sim(e.prontoIngest)),
        item('Vendedoras ativas', h('b', { text: String(e.vendedoras.ativas) + ' de ' + e.vendedoras.total })), item('Interações hoje', h('b', { text: String(e.hoje.interacoes) })), item('Pedidos fixados hoje', h('b', { text: String(e.hoje.fixacoes) }))),
      e.ultimoEnvio ? h('p', { class: 'zap-nota', text: 'Último envio pela API: ' + (e.ultimoEnvio.ok ? 'aceito' : 'recusado') + ' às ' + C.horaBR(e.ultimoEnvio.em) + '.' }) : null,
      h('div', { class: 'acoes', style: 'margin-top:12px' }, h('a', { class: 'btn', href: '/prioridades.html' }, ic('lista'), 'Abrir a Central (aba Caixa de entrada, filtro "Via WhatsApp")'), h('button', { class: 'btn', type: 'button', onclick: carregarTudo }, ic('atualizar'), 'Atualizar')));
  }

  function cartaoVendedoras() {
    const f = est.form, lista = est.cfg.vendedoras;
    return h('section', { class: 'card', 'aria-labelledby': 'h-vend' },
      h('div', { class: 'card-titulo' }, h('h2', { id: 'h-vend', text: 'Vendedoras autorizadas' })),
      h('p', { class: 'mudo peq', style: 'margin:0 0 10px', text: est.cfg.autoCadastro ? 'Cadastro automático LIGADO: quem escrever pelo WhatsApp entra aqui sozinha, com o nome do perfil e o telefone de quem escreveu. Se alguém não deve ter acesso, use "Inativar". Ninguém é apagado.' : 'Só números desta lista são atendidos. Quem não está aqui recebe uma única resposta padrão e nenhum pedido é consultado. Ninguém é apagado: use "Inativar".' }),
      h('label', { class: 'zap-check', for: 'v-auto', style: 'margin:0 0 10px' }, h('input', { id: 'v-auto', type: 'checkbox', checked: Boolean(est.cfg.autoCadastro), onchange: alternarAuto }), h('span', { text: 'Cadastrar automaticamente quem escrever (usa o nome do perfil do WhatsApp; máximo de ' + (est.cfg.maxAutoDia || 20) + ' novas por dia)' })),
      lista.length ? h('div', { class: 'zap-rolagem' }, h('table', { class: 'zap-tabela' }, h('thead', null, h('tr', null, ['Nome', 'Telefone', 'Situação', ''].map((t) => h('th', { scope: 'col', text: t })))),
        h('tbody', null, lista.map((v) => h('tr', null, h('td', { text: v.nome + (v.auto ? ' (automática)' : '') }), h('td', { class: 'num', text: v.telefone }), h('td', null, v.ativo ? C.selo('Ativa', 'verde', true) : C.selo('Inativa', 'normal', true)),
          h('td', null, h('div', { class: 'acoes', style: 'margin:0;gap:6px' }, h('button', { class: 'btn peq', type: 'button', 'aria-label': 'Editar ' + v.nome, onclick: () => { est.form = { id: v.id, nome: v.nome, telefone: v.telefone, ativo: v.ativo, erro: '', salvando: false }; desenhar(); root.document.getElementById('v-nome') && root.document.getElementById('v-nome').focus(); } }, 'Editar'),
            h('button', { class: 'btn peq', type: 'button', 'aria-label': (v.ativo ? 'Inativar ' : 'Reativar ') + v.nome, onclick: () => alternar(v) }, v.ativo ? 'Inativar' : 'Reativar')))))))) : C.vazio('caixa', 'Nenhuma vendedora cadastrada', 'Cadastre abaixo o nome e o telefone (com DDD) de quem vai usar o canal.'),
      h('form', { class: 'form', style: 'margin-top:14px', onsubmit: (ev) => { ev.preventDefault(); salvarVendedora(); } },
        h('h3', { text: f.id ? 'Editar vendedora' : 'Cadastrar vendedora' }),
        h('div', { class: 'zap-form-linha' },
          campo('v-nome', 'Nome', { value: f.nome, maxlength: '60', autocomplete: 'off', required: true, oninput: (ev) => { f.nome = ev.target.value; } }),
          campo('v-tel', 'Telefone (formato +5511900000000)', { value: f.telefone, inputmode: 'tel', autocomplete: 'off', placeholder: '+55…', required: true, oninput: (ev) => { f.telefone = ev.target.value; } }),
          h('button', { class: 'btn primario', type: 'submit', disabled: f.salvando, text: f.salvando ? 'Salvando…' : 'Salvar' })),
        h('label', { class: 'zap-check', for: 'v-ativa' }, h('input', { id: 'v-ativa', type: 'checkbox', checked: f.ativo, onchange: (ev) => { f.ativo = ev.target.checked; } }), h('span', { text: 'Ativa' })),
        f.id ? h('button', { class: 'btn peq', type: 'button', onclick: () => { est.form = { id: '', nome: '', telefone: '', ativo: true, erro: '', salvando: false }; desenhar(); } }, 'Cancelar edição') : null,
        f.erro ? faixa('erro', f.erro) : null));
  }

  function cartaoLimites() {
    const l = est.lim, fx = est.cfg.faixas, p = est.cfg.padraoLimites;
    const num = (id, rot, chave) => h('div', null, h('label', { class: 'rotulo', for: id, text: rot }), h('input', { id, class: 'entrada', type: 'number', inputmode: 'numeric', min: String(fx[chave][0]), max: String(fx[chave][1]), value: String(l[chave]), oninput: (ev) => { l[chave] = ev.target.value === '' ? '' : Number(ev.target.value); } }), h('p', { class: 'zap-nota', text: 'De ' + fx[chave][0] + ' a ' + fx[chave][1] + ' (padrão ' + p[chave] + ')' }));
    return h('section', { class: 'card', 'aria-labelledby': 'h-lim' }, h('div', { class: 'card-titulo' }, h('h2', { id: 'h-lim', text: 'Limites' })),
      h('form', { class: 'form', onsubmit: (ev) => { ev.preventDefault(); salvarLimites(); } },
        h('div', { class: 'zap-limites' }, num('l-fix', 'Pedidos fixados por vendedora por dia', 'fixadosPorDia'), num('l-msg', 'Mensagens por número na janela', 'mensagensPorJanela'), num('l-jan', 'Janela (minutos)', 'janelaMin')),
        h('button', { class: 'btn primario', type: 'submit', disabled: est.limSalvando, text: est.limSalvando ? 'Salvando…' : 'Salvar limites' }),
        est.limErro ? faixa('erro', est.limErro) : null));
  }

  const rotuloFx = { fixou: 'seria fixado', ja_fixado: 'já está fixado', ja_hoje: 'já registrado hoje', limite: 'limite diário atingido', lista_cheia: 'lista de fixados cheia', falha: 'falha ao fixar', concluido: 'já despachado (só informa)', nao_encontrado: 'não localizado', nenhuma: '—' };
  function cartaoSimulador() {
    const s = est.sim, r = s.resultado, real = s.modo === 'colar';
    return h('section', { class: 'card', 'aria-labelledby': 'h-sim' },
      h('div', { class: 'card-titulo' }, h('h2', { id: 'h-sim', text: 'Simulador e colagem de mensagem' })),
      h('p', { class: 'mudo peq', style: 'margin:0 0 8px', text: 'Nada é enviado ao WhatsApp. Escolha o telefone de uma vendedora cadastrada e a mensagem que ela mandaria.' }),
      h('form', { class: 'form', onsubmit: (ev) => { ev.preventDefault(); enviarSimulacao(); } },
        h('div', { class: 'zap-modo', role: 'radiogroup', 'aria-label': 'Modo' },
          h('label', { for: 'm-sim' }, h('input', { id: 'm-sim', type: 'radio', name: 'modo', checked: !real, onchange: () => { s.modo = 'simular'; desenhar(); } }), 'Simular (teste)'),
          h('label', { for: 'm-col' }, h('input', { id: 'm-col', type: 'radio', name: 'modo', checked: real, onchange: () => { s.modo = 'colar'; desenhar(); } }), 'Registrar mensagem real (colar)')),
        campo('s-tel', 'Telefone da vendedora (cadastrado)', { value: s.telefone, inputmode: 'tel', placeholder: '+55…', required: true, autocomplete: 'off', oninput: (ev) => { s.telefone = ev.target.value; } }),
        h('div', null, h('label', { class: 'rotulo', for: 's-tipo', text: 'Tipo da mensagem' }), h('select', { id: 's-tipo', class: 'entrada', onchange: (ev) => { s.tipo = ev.target.value; desenhar(); } }, [['text', 'Texto'], ['audio', 'Áudio'], ['image', 'Imagem'], ['document', 'Documento']].map(([v, t]) => h('option', { value: v, text: t, selected: s.tipo === v })))),
        s.tipo === 'text' ? h('div', null, h('label', { class: 'rotulo', for: 's-msg', text: 'Mensagem' }), h('textarea', { id: 's-msg', class: 'entrada', rows: '3', maxlength: '1000', placeholder: 'Ex.: pedido 123456, como está?', oninput: (ev) => { s.mensagem = ev.target.value; } }, s.mensagem)) : null,
        real ? h('p', { class: 'zap-nota', text: 'Registro REAL: o item entra na Central em nome da vendedora, o pedido é analisado e, se não estiver feito, fixado. Use para uma mensagem que chegou pelo WhatsApp e não foi capturada.' })
          : h('div', null,
            h('label', { class: 'zap-check', for: 's-fix' }, h('input', { id: 's-fix', type: 'checkbox', checked: s.fixar, onchange: (ev) => { s.fixar = ev.target.checked; } }), h('span', { text: 'Executar a fixação de verdade (padrão: só simular)' })),
            h('label', { class: 'zap-check', for: 's-item' }, h('input', { id: 's-item', type: 'checkbox', checked: s.criarItem, onchange: (ev) => { s.criarItem = ev.target.checked; } }), h('span', { text: 'Criar o item de teste na Central (aparece como "Simulação", já encerrado)' })))
        , h('button', { class: 'btn primario', type: 'submit', disabled: s.enviando, text: s.enviando ? 'Processando…' : real ? 'Registrar na Central' : 'Simular' }),
        s.erro ? faixa('erro', s.erro) : null),
      r ? h('div', { style: 'margin-top:14px', 'aria-live': 'polite' },
        h('h3', { text: r.real ? 'Resultado do registro' : 'Resposta que o bot enviaria' }),
        r.autorizada ? null : faixa('aviso', 'Número não cadastrado (ou inativo): o bot só enviaria a resposta padrão e não consultaria pedido algum.'),
        r.resposta ? h('pre', { class: 'zap-resposta', text: r.resposta }) : h('p', { class: 'mudo', text: 'Sem resposta (nada seria enviado).' }),
        r.resposta ? h('div', { class: 'acoes' }, h('button', { class: 'btn peq', type: 'button', onclick: () => C.copiar(r.resposta, 'Resposta copiada.') }, ic('copiar'), 'Copiar resposta')) : null,
        h('div', { class: 'resumo-lista' }, [['Tipo', r.tipo || '—'], ['Pedidos reconhecidos', (r.pedidos || []).join(', ') || 'nenhum'], r.real ? ['Fixados agora', (r.fixou || []).join(', ') || 'nenhum'] : ['Fixaria', (r.fixaria || []).join(', ') || 'nenhum'], r.real ? null : ['Fixou de verdade', r.fixouDeVerdade ? (r.fixou || []).join(', ') : 'não (simulação)'], ['Item na Central', r.item ? r.item.protocolo : 'não criado']].filter(Boolean).map(([a, v]) => h('div', null, h('span', { text: a }), h('b', { text: v })))),
        (r.decisoes || []).length ? h('ul', { class: 'mudo peq' }, r.decisoes.map((x) => h('li', { text: 'Pedido ' + x.pedido + ': ' + (rotuloFx[x.fixacao] || x.fixacao) }))) : null) : null);
  }

  function cartaoLog() {
    const l = est.log;
    return h('section', { class: 'card', 'aria-labelledby': 'h-log' },
      h('div', { class: 'card-titulo' }, h('h2', { id: 'h-log', text: 'Registro de hoje' }), h('span', { class: 'mudo peq', text: l.total + (l.total === 1 ? ' interação · ' : ' interações · ') + l.fixacoesTotal + (l.fixacoesTotal === 1 ? ' fixação' : ' fixações') })),
      h('p', { class: 'mudo peq', style: 'margin:0 0 8px', text: 'Auditoria que só acrescenta: número mascarado, pedidos citados, tipo, se fixou e a hora. O texto da conversa não é guardado.' }),
      l.interacoes.length ? h('div', { class: 'zap-rolagem' }, h('table', { class: 'zap-tabela' }, h('thead', null, h('tr', null, ['Hora', 'Vendedora', 'Número', 'Tipo', 'Pedidos', 'Fixou', 'Origem', 'Item'].map((t) => h('th', { scope: 'col', text: t })))),
        h('tbody', null, l.interacoes.map((x) => h('tr', null, h('td', { text: C.horaBR(x.em) }), h('td', { text: x.quem || '—' }), h('td', { class: 'num', text: x.tel }), h('td', { text: x.tipo }), h('td', { class: 'num', text: (x.pedidos || []).join(', ') || '—' }), h('td', { text: x.fixou ? 'Sim (' + (x.fixados || []).join(', ') + ')' : 'Não' }), h('td', { text: x.origem }), h('td', { text: x.item || '—' })))))) : C.vazio('caixa', 'Nada registrado hoje', 'As interações aparecem aqui assim que a primeira mensagem for processada.'),
      (l.fixacoes || []).length ? h('div', { style: 'margin-top:12px' }, h('h3', { text: 'Fixações' }), h('ul', { class: 'mudo peq' }, l.fixacoes.slice(0, 20).map((x) => h('li', { text: C.horaBR(x.em) + ' · pedido ' + x.pedido + ' · ' + (x.quem || '—') + ' · ' + x.origem })))) : null);
  }

  /* ---- sugestões: o bot só anota o que não entendeu e o que mais perguntam; nada muda sem o administrador aprovar ---- */
  async function sugestaoAcao(corpo) { try { est.sug = (await api('/api/whatsapp/sugestoes', { corpo })).dados; est.erro = ''; } catch (e) { est.erro = e.message; } desenhar(); }
  function cartaoQuem() {
    const s = est.sug; if (!s) return null;
    const dig = (x) => String(x || '').replace(/\D/g, ''), cadastrados = new Set(((est.cfg && est.cfg.vendedoras) || []).map((x) => dig(x.telefone)));
    const quem = (s.quem || []).filter((q) => !cadastrados.has(dig(q.tel)));
    return quem.length ? h('section', { class: 'card', 'aria-labelledby': 'h-quem' },
      h('div', { class: 'card-titulo' }, h('h2', { id: 'h-quem', text: 'Escreveram e não estão cadastrados' })),
      h('p', { class: 'mudo peq', style: 'margin:0 0 8px', text: 'O bot não responde a esses números (a linha da empresa também recebe clientes). Se for vendedora, cadastre: o próximo contato dela já é atendido. Guardamos só o número, o nome do perfil e a contagem, por 7 dias; o texto da mensagem não.' }),
      h('ul', { class: 'peq', style: 'list-style:none;padding:0' }, quem.map((q) => h('li', { key: q.tel, style: 'border-top:1px solid #e5e7eb;padding:8px 0;display:flex;gap:8px;flex-wrap:wrap;align-items:center' },
        h('span', { style: 'flex:1;min-width:180px' }, (q.nome || 'Sem nome no perfil') + ' · ' + q.tel + ' · ' + q.n + ' msg'),
        h('button', { type: 'button', class: 'btn peq primario', onclick: () => { est.form = { id: '', nome: q.nome || '', telefone: q.tel.charAt(0) === '+' ? q.tel : '+' + q.tel, ativo: true, erro: '', salvando: false }; desenhar(); const el = root.document.getElementById('v-nome'); if (el) { el.scrollIntoView({ block: 'center' }); el.focus(); } } }, 'Cadastrar como vendedora'),
        h('button', { type: 'button', class: 'btn peq', onclick: () => sugestaoAcao({ acao: 'esquecer_numero', tel: q.tel }) }, 'Ignorar'))))) : null;
  }

  function cartaoSugestoes() {
    const s = est.sug; if (!s) return null;
    const NOME = { urgente: 'urgência', rastreio: 'rastreio', cobranca: 'cobrança', endereco: 'endereço', cancelar: 'cancelamento', estoque: 'estoque', substituto: 'substituto', retirada: 'retirada', emergencia: 'emergência', entrada: 'entrada de peça', documento: 'documento', humano: 'falar com pessoa', itens: 'itens' };
    const nome = (k) => NOME[k] || k;
    const temas = Object.entries(s.temas || {}).sort((a, b) => b[1] - a[1]).slice(0, 8);
    return h('section', { class: 'card', 'aria-labelledby': 'h-sug' },
      h('div', { class: 'card-titulo' }, h('h2', { id: 'h-sug', text: 'O que o bot está aprendendo' })),
      h('p', { class: 'mudo peq', style: 'margin:0 0 8px', text: 'Sem telefone: só trechos curtos (que podem citar nomes) das mensagens que o bot não entendeu, guardados por 14 dias, e a contagem por assunto. Nada muda sozinho: você ensina, e a palavra passa a valer como o assunto escolhido.' }),
      temas.length ? h('p', { class: 'peq' }, h('strong', { text: 'Assuntos mais perguntados: ' }), temas.map(([k, n]) => nome(k) + ' (' + n + ')').join(' · ')) : null,
      (s.dias || []).length ? h('div', { class: 'zap-rolagem' }, h('table', { class: 'zap-tabela' }, h('thead', null, h('tr', null, ['Dia', 'Mensagens', 'Não entendi'].map((t) => h('th', { scope: 'col', text: t })))),
        h('tbody', null, s.dias.slice().reverse().map((x) => h('tr', null, h('td', { text: x.dia }), h('td', { class: 'num', text: String(x.msgs) }), h('td', { class: 'num', text: String(x.naoEntendi) })))))) : null,
      h('h3', { text: 'Mensagens que o bot não entendeu' }),
      (s.itens || []).length ? h('ul', { class: 'peq', style: 'list-style:none;padding:0' }, s.itens.slice(0, 15).map((it, i) => h('li', { key: it.chave, style: 'border-top:1px solid #e5e7eb;padding:8px 0' },
        h('div', null, '“' + it.t + '” ', h('span', { class: 'mudo', text: '· ' + it.n + 'x' })),
        h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;margin-top:4px' },
          h('select', { id: 'sug-a-' + i, 'aria-label': 'Assunto' }, (s.assuntos || []).map((k) => h('option', { value: k, text: nome(k) }))),
          h('input', { id: 'sug-p-' + i, type: 'text', placeholder: 'palavras separadas por vírgula', 'aria-label': 'Palavras', style: 'flex:1;min-width:160px' }),
          h('button', { type: 'button', class: 'btn peq', onclick: () => sugestaoAcao({ acao: 'regra', chave: it.chave, intencao: root.document.getElementById('sug-a-' + i).value, palavras: root.document.getElementById('sug-p-' + i).value }) }, 'Ensinar'),
          h('button', { type: 'button', class: 'btn peq', onclick: () => sugestaoAcao({ acao: 'ignorar', chave: it.chave }) }, 'Ignorar'))))) : h('p', { class: 'mudo peq', text: 'Nada novo por enquanto.' }),
      (s.regras || []).length ? h('div', { style: 'margin-top:10px' }, h('h3', { text: 'Regras que você aprovou' }), h('ul', { class: 'peq' }, s.regras.map((g) => h('li', { key: g.id }, nome(g.intencao) + ': ' + g.palavras.join(', ') + ' ', h('button', { type: 'button', class: 'btn peq', onclick: () => sugestaoAcao({ acao: 'remover_regra', id: g.id }) }, 'Remover'))))) : null);
  }

  function cartaoComoAlimentar() {
    const e = est.estado, ex = 'curl -X POST "$URL_DO_SC9/api/whatsapp/ingest" \\\n  -H "X-Ingest-Token: $WHATSAPP_INGEST_TOKEN" -H "Content-Type: application/json" \\\n  -d \'{"id":"ID-UNICO","telefone":"+5511900000000","texto":"pedido 123456?","hora":"2026-01-01T12:00:00-03:00","tipo":"text"}\'';
    return h('section', { class: 'card', 'aria-labelledby': 'h-como' }, h('div', { class: 'card-titulo' }, h('h2', { id: 'h-como', text: 'Formas de alimentar a Central' })),
      h('ul', { class: 'mudo', style: 'margin:0;padding-left:18px;display:flex;flex-direction:column;gap:6px' },
        h('li', { text: 'Webhook oficial da Meta (' + e.webhook + '): a Meta chama o sistema a cada mensagem recebida.' }),
        h('li', { text: 'Conector com o WhatsApp já logado: envia cada mensagem para ' + e.ingest + ' com o token próprio.' }),
        h('li', { text: 'Colagem manual: use "Registrar mensagem real (colar)" acima.' })),
      h('button', { class: 'btn peq', type: 'button', style: 'margin-top:10px', 'aria-expanded': String(est.curl), onclick: () => { est.curl = !est.curl; desenhar(); } }, est.curl ? 'Ocultar exemplo' : 'Ver exemplo de chamada (curl)'),
      est.curl ? h('pre', { class: 'zap-pre', text: ex }) : null);
  }

  function telaLogin() {
    const l = est.login;
    return h('main', { class: 'pagina estreita' }, h('section', { class: 'card login-caixa' }, h('h2', { text: 'Entrar' }),
      h('p', { class: 'mudo peq', style: 'margin:4px 0 14px', text: est.sessao && est.sessao.authed ? 'Esta página é só do administrador. Entre com a senha do administrador.' : 'Use o acesso de administrador do SC9.' }),
      h('form', { class: 'form', onsubmit: (ev) => { ev.preventDefault(); entrar(); } },
        h('div', null, h('label', { class: 'rotulo', for: 'u', text: 'Usuário (deixe em branco para administrador)' }), h('input', { id: 'u', class: 'entrada', value: l.usuario, autocomplete: 'username', oninput: (ev) => { l.usuario = ev.target.value; } })),
        h('div', null, h('label', { class: 'rotulo', for: 's', text: 'Senha' }), h('input', { id: 's', class: 'entrada', type: 'password', value: l.senha, autocomplete: 'current-password', oninput: (ev) => { l.senha = ev.target.value; } })),
        h('button', { class: 'btn primario', type: 'submit', disabled: l.entrando, text: l.entrando ? 'Entrando…' : 'Entrar' }),
        l.erro ? h('div', { class: 'erro', role: 'alert' }, ic('alerta'), l.erro) : null)));
  }

  function desenhar() {
    const ativo = root.document.activeElement, foco = ativo && ativo.id ? ativo.id : '', ini = ativo && ativo.selectionStart, y = root.scrollY;
    const logado = est.sessao && est.sessao.pode;
    const topo = h('header', { class: 'topo' }, h('div', { class: 'topo-in' }, C.marca('Bot de WhatsApp'), h('div', { class: 'topo-lado' },
      h('a', { class: 'btn peq', href: '/prioridades.html' }, ic('painel'), h('span', { class: 'so-largo', text: 'Painel da logística' })),
      est.sessao && est.sessao.authed ? h('span', { class: 'mudo peq', text: est.sessao.nome }) : null,
      est.sessao && est.sessao.authed ? h('button', { type: 'button', class: 'btn peq', onclick: sair }, ic('sair'), h('span', { class: 'so-largo', text: 'Sair' })) : null)));
    let corpo;
    if (!est.sessao) corpo = h('main', { class: 'pagina' }, C.esqueleto(3));
    else if (!logado) corpo = telaLogin();
    else if (est.carregando && !est.estado) corpo = h('main', { class: 'pagina' }, C.esqueleto(3));
    else if (!est.estado) corpo = h('main', { class: 'pagina' }, h('div', { class: 'erro', role: 'alert' }, ic('alerta'), est.erro || 'Não consegui carregar.'));
    else corpo = h('main', { class: 'pagina anima' }, C.cabecalho('comentario', 'Bot de WhatsApp (vendedoras)', 'Cada mensagem vira um item na Central, em nome da vendedora cadastrada; pedidos que não estão feitos são fixados para a equipe.'),
      est.erro ? h('div', { class: 'erro', role: 'alert' }, ic('alerta'), est.erro) : null, cartaoEstado(),
      cartaoQuem(), h('div', { class: 'zap-grade' }, h('div', { class: 'zap-pilha' }, cartaoVendedoras(), cartaoLimites()), h('div', { class: 'zap-pilha' }, cartaoSimulador(), cartaoComoAlimentar())), cartaoSugestoes(), cartaoLog());
    $raiz.replaceChildren(topo, corpo);
    if (foco) { const el = root.document.getElementById(foco); if (el) { el.focus({ preventScroll: true }); if (ini != null && el.setSelectionRange && /^(text|search|tel)$/.test(el.type || '')) { try { el.setSelectionRange(ini, ini); } catch (e) { /* tipo sem seleção */ } } } }
    root.scrollTo(0, y);
  }

  (async () => { await carregarSessao(); if (est.sessao.pode) await carregarTudo(); else desenhar(); })();
})(window);
