/* Aba "Pedido": romaneio de separação. Página própria (/pedido.html), também aberta dentro do Control pela aba "Pedido".
 * Digita ou bipa o número do pedido (com ou sem zeros à esquerda) -> romaneio com produto, descrição e quantidade em destaque, endereço ao lado, código de barras do pedido no canto,
 * tique em cada item, assinatura do separador e impressão. Tudo montado com textContent (nada de HTML vindo do servidor). */
(function () {
  'use strict';
  const raiz = document.getElementById('raiz');
  const est = { tela: '', lote: null, sessao: null, rom: null, erro: '', aviso: '', buscando: false, admin: null, numero: '', adminAberto: false };
  const BR = { timeZone: 'America/Sao_Paulo' };

  function h(tag, attrs, ...filhos) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'checked' || k === 'disabled' || k === 'value') e[k] = v; else e.setAttribute(k, v === true ? '' : v);
    }
    for (const f of filhos.flat()) if (f != null && f !== false) e.append(f.nodeType ? f : document.createTextNode(String(f)));
    return e;
  }
  async function api(caminho, opcoes) {
    const o = Object.assign({ credentials: 'same-origin', cache: 'no-store', headers: {} }, opcoes || {});
    o.headers = Object.assign({ 'X-SC9-App': '1' }, o.headers || {});
    if (o.corpo !== undefined) { o.method = 'POST'; o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(o.corpo); delete o.corpo; }
    let r, j = {};
    try { r = await fetch(caminho, o); j = await r.json().catch(() => ({})); } catch (e) { return { ok: false, status: 0, erro: 'Sem conexão com o servidor. Confira a internet e tente de novo.' }; }
    if (r.status === 401 && est.sessao && !/\/(entrar|sessao)/.test(caminho)) { est.sessao = null; est.rom = null; setTimeout(() => telaEntrar(), 0); } // sessão venceu: volta para a tela do nome
    return { ok: r.ok, status: r.status, dados: j, erro: r.ok ? '' : (j && j.error) || 'Erro ' + r.status };
  }
  const fmtHora = (iso) => { try { return new Date(iso).toLocaleString('pt-BR', Object.assign({ day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }, BR)); } catch { return ''; } };
  const soHora = (iso) => { try { return new Date(iso).toLocaleTimeString('pt-BR', Object.assign({ hour: '2-digit', minute: '2-digit' }, BR)); } catch { return ''; } };
  const so = (s) => String(s || '').replace(/\D/g, '');
  const dentroDoControle = (() => { try { return window.self !== window.top; } catch { return true; } })();
  const numeroCanonico = (valor) => so(valor).replace(/^0+/, '');
  const painelBloqueios = { aberto: false, dados: null, erro: '', carregando: false, salvando: false };

  /* ---------- telas ---------- */
  function telaEntrar() {
    const campo = h('input', { class: 'ped-campo', type: 'text', maxlength: 40, autocomplete: 'name', placeholder: 'Seu nome', 'aria-label': 'Seu nome' });
    const msg = h('div');
    const entrar = async () => {
      msg.replaceChildren();
      const r = await api('/api/separacao/entrar', { corpo: { nome: campo.value } });
      if (!r.ok) { msg.append(h('div', { class: 'ped-erro' }, r.erro)); return; }
      await iniciar();
    };
    campo.addEventListener('keydown', (e) => { if (e.key === 'Enter') entrar(); });
    raiz.replaceChildren(h('div', { class: 'ped-pag' }, h('div', { class: 'ped-cartao ped-login' },
      h('h2', null, 'Romaneio de separação'), h('p', null, 'Escreva seu nome para entrar. Não precisa de senha.'), campo, h('div', { style: 'height:12px' }), h('button', { class: 'ped-btn', style: 'width:100%', onclick: entrar }, 'Entrar'), msg)));
    campo.focus();
  }

  function telaDesligada() {
    raiz.replaceChildren(h('div', { class: 'ped-pag' }, h('div', { class: 'ped-cartao ped-login' }, h('h2', null, 'Acesso desligado'), h('p', null, 'O acesso de separação está desligado no momento. Fale com o administrador.'))));
  }

  function topo() {
    const s = est.sessao || {};
    return h('div', { class: 'ped-topo ped-nao-imp' }, h('h1', null, 'Pedido · Romaneio de separação'), h('span', { class: 'ped-quem' }, s.nome ? '👤 ' + s.nome : ''),
      s.admin ? null : h('button', { class: 'ped-btn', onclick: async () => { await api('/api/separacao/sair', { corpo: {} }); est.sessao = null; est.rom = null; telaEntrar(); } }, 'Sair'));
  }

  /* Refaz a tela inteira, mas devolve o foco, o texto já digitado nos campos e a rolagem de onde estavam. */
  function desenhar() {
    const a = document.activeElement, chave = (e) => (e && (e.id ? '#' + e.id : e.getAttribute && e.getAttribute('aria-label') ? '[aria-label="' + e.getAttribute('aria-label').replace(/"/g, '\\"') + '"]' : '')) || '';
    const foco = a && a !== document.body && raiz.contains(a) ? chave(a) : '', y = window.scrollY, digitado = [];
    for (const e of raiz.querySelectorAll('input[type=text],input[type=search],textarea')) { const k = chave(e); if (k && e.value) digitado.push([k, e.value]); }
    desenharTela();
    for (const [k, v] of digitado) { let e = null; try { e = raiz.querySelector(k); } catch { /* seletor inválido: ignora */ } if (e && !e.value && !e.readOnly) e.value = v; }
    if (foco) { let e = null; try { e = raiz.querySelector(foco); } catch { /* ignora */ } if (e && typeof e.focus === 'function') { e.focus({ preventScroll: true }); if (e.setSelectionRange && /^(text|search)$/.test(e.type || '')) { try { const n = e.value.length; e.setSelectionRange(n, n); } catch { /* sem seleção */ } } } }
    if (!(est.erro && est.rom) && Math.abs(window.scrollY - y) > 2) window.scrollTo(0, y);
  }
  function desenharTela() {
    if (est.tela === 'lote') return desenharLote();
    if (est.tela === 'lista') return desenharLista();
    const campo = h('input', { class: 'ped-campo', id: 'numero', type: 'text', inputmode: 'numeric', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', maxlength: 24, placeholder: 'Número do pedido', 'aria-label': 'Número do pedido', value: est.numero });
    campo.addEventListener('keydown', (e) => { if (e.key === 'Enter') buscar(campo.value); });
    const cartaoBusca = h('div', { class: 'ped-cartao ped-busca-cartao' },
      h('div', { class: 'ped-busca' }, campo, h('button', { class: 'ped-btn', disabled: est.buscando, onclick: () => buscar(campo.value) }, est.buscando ? 'Buscando…' : 'Buscar')),
      h('div', { class: 'ped-dica' }, 'Digite ou bipe o número do pedido. Pedidos do Tamboré podem ter zeros na frente (ex.: 001234).'),
      est.sessao && est.sessao.gestor ? h('div', { class: 'ped-lote-atalho' }, h('button', { class: 'ped-btn sec', onclick: () => abrirLote() }, '🖨 Imprimir vários romaneios de uma vez'), ' ', h('button', { class: 'ped-btn sec', onclick: () => abrirLista() }, '📋 Imprimir por lista de pedidos')) : null,
      est.erro ? h('div', { class: 'ped-erro', role: 'alert' }, est.erro) : null, est.aviso ? h('div', { class: 'ped-aviso' }, est.aviso) : null);
    const pag = h('div', { class: 'ped-pag' }, cartaoBusca, est.rom ? romaneio(est.rom) : null, est.sessao && est.sessao.gestor ? blocoBloqueios() : null, est.sessao && est.sessao.gestor ? blocoRelatorio() : null, est.sessao && est.sessao.gestor ? blocoCobertura() : null, est.sessao && est.sessao.admin ? painelAdmin() : null);
    raiz.replaceChildren(dentroDoControle ? h('span') : topo(), pag);
    if (!est.rom) { campo.focus(); campo.select(); }
    if (est.erro && est.rom) window.scrollTo(0, 0); // erro fica no topo: leva a tela até ele
  }

  function blocoBloqueios() {
    const estado = painelBloqueios;
    const corpo = h('div', { class: 'grupo' });
    const numero = h('input', { class: 'ped-campo', type: 'text', inputmode: 'numeric', maxlength: 24, placeholder: 'Número do pedido', 'aria-label': 'Número do pedido para bloquear' });
    const motivo = h('input', { class: 'ped-campo', type: 'text', maxlength: 160, placeholder: 'Motivo (opcional)', 'aria-label': 'Motivo do bloqueio' });
    const filtro = h('input', { class: 'ped-campo', type: 'search', placeholder: 'Buscar bloqueio', 'aria-label': 'Buscar pedido bloqueado' });
    const lista = h('div', { class: 'ped-bloqueios-lista' });
    const mensagem = h('p', { role: 'status', class: 'ped-dica' });
    const bloquear = h('button', { class: 'ped-btn', type: 'submit' }, 'Bloquear impressão');
    const atualizar = h('button', { class: 'ped-btn sec', type: 'button', onclick: carregar }, 'Atualizar lista');

    function mostrar() {
      const ocupada = estado.salvando || estado.carregando;
      bloquear.disabled = ocupada;
      atualizar.disabled = ocupada;
      mensagem.textContent = estado.erro || (estado.carregando ? 'Consultando bloqueios…' : estado.salvando ? 'Salvando…' : '');
      mensagem.className = estado.erro ? 'ped-erro' : 'ped-dica';
      const consulta = filtro.value.trim().toLowerCase();
      const registros = (estado.dados || []).filter((r) => String(r.pedido).includes(consulta) || String(r.motivo || '').toLowerCase().includes(consulta));
      lista.replaceChildren(...registros.map((r) => h('div', { class: 'ped-bloqueio-item' },
        h('div', null, h('strong', null, 'Pedido ' + r.pedido),
          h('div', { class: 'ped-dica' }, [r.motivo, r.por, r.em ? fmtHora(r.em) : ''].filter(Boolean).join(' · '))),
        h('button', { class: 'ped-btn sec', disabled: ocupada, 'aria-label': 'Liberar impressão do pedido ' + r.pedido,
          onclick: () => salvar(r.pedido, false, '') }, 'Liberar impressão'))));
      if (estado.dados && !registros.length) lista.append(h('p', { class: 'ped-dica' }, consulta ? 'Nenhum bloqueio encontrado.' : 'Nenhum pedido com impressão bloqueada.'));
    }
    estado.mostrar = mostrar; // se a tela for refeita no meio de uma consulta, a resposta atualiza o bloco que está na tela
    async function carregar() {
      if (estado.carregando || estado.salvando) return;
      estado.carregando = true; estado.erro = ''; (estado.mostrar || mostrar)();
      const r = await api('/api/separacao/bloqueios');
      estado.carregando = false;
      if (r.ok && Array.isArray(r.dados.bloqueios)) estado.dados = r.dados.bloqueios;
      else estado.erro = r.erro || 'Não foi possível consultar os bloqueios.';
      (estado.mostrar || mostrar)();
    }
    async function salvar(pedido, bloqueado, observacao) {
      if (estado.salvando || estado.carregando) return;
      if (!/^\d{4,10}$/.test(numeroCanonico(pedido))) {
        estado.erro = 'Digite um número de pedido com 4 a 10 dígitos, sem contar os zeros à esquerda.';
        (estado.mostrar || mostrar)();
        return;
      }
      estado.salvando = true; estado.erro = ''; (estado.mostrar || mostrar)();
      const r = await api('/api/separacao/bloqueios', { corpo: { numero: pedido, bloqueado, motivo: observacao } });
      estado.salvando = false;
      if (!r.ok) { estado.erro = r.erro; (estado.mostrar || mostrar)(); return; }
      if (bloqueado) { numero.value = ''; motivo.value = ''; }
      if (Array.isArray(r.dados.bloqueios)) estado.dados = r.dados.bloqueios;
      else await carregar();
      if (numeroCanonico(est.numero) === numeroCanonico(pedido)) {
        if (bloqueado) {
          est.rom = null;
          est.erro = 'Impressão bloqueada para o pedido ' + numeroCanonico(pedido) + '.';
          desenhar();
        } else await buscar(est.numero);
      }
      (estado.mostrar || mostrar)();
    }
    filtro.addEventListener('input', mostrar);
    corpo.append(h('form', { class: 'linha', onsubmit: (e) => { e.preventDefault(); salvar(numero.value, true, motivo.value); } }, numero, motivo, bloquear),
      h('div', { class: 'linha' }, filtro, atualizar), mensagem, lista);
    mostrar();
    return h('details', { class: 'ped-cartao ped-admin ped-nao-imp', open: estado.aberto, ontoggle: (e) => {
      estado.aberto = e.target.open;
      if (estado.aberto && !estado.dados && !estado.erro) carregar();
    } }, h('summary', null, 'Bloqueios de impressão'), corpo);
  }

  /* ---------- romaneio ---------- */
  function romaneio(r) {
    const ex = r.execucao, comecou = Boolean(ex), concluido = Boolean(ex && ex.concluidoEm), marcados = (ex && ex.marcados) || {};
    const feitos = r.itens.filter((i) => marcados[i.chave]).length, total = r.itens.length;
    const barras = h('div', { class: 'rom-barras' });
    try { barras.innerHTML = window.SC9Barcode.svg(r.codigoBarras || r.pedido, { altura: 58, modulo: 2 }); } catch { /* sem código de barras: o número continua escrito */ }
    const nomeCampo = h('input', { class: 'ped-campo', type: 'text', maxlength: 40, value: (est.sessao && est.sessao.nome) || '', 'aria-label': 'Nome de quem está separando', placeholder: 'Nome de quem vai separar' });
    const assinatura = comecou
      ? h('div', { class: 'rom-assina' }, h('span', { class: 'rot' }, concluido ? 'Separado por' : 'Separando'), h('span', { class: 'nome' }, concluido ? ex.concluidoPor || ex.separador : ex.separador),
        h('span', { class: 'hora' }, 'início ' + fmtHora(ex.iniciadoEm) + (concluido ? ' · fim ' + soHora(ex.concluidoEm) : '')),
        h('span', { class: 'rom-prog' }, feitos + ' de ' + total + ' itens'))
      : h('div', { class: 'rom-assina nao-iniciada' }, h('span', { class: 'rot' }, 'Separador'), nomeCampo,
        h('button', { class: 'ped-btn verde', onclick: () => iniciarSeparacao(r.pedido, nomeCampo.value, false) }, 'Iniciar separação'), h('span', { class: 'hora' }, 'Escreva seu nome e inicie para poder dar o tique nos itens.'));
    const cab = (cls, txt, extra) => h('th', Object.assign({ class: cls, scope: 'col', role: 'columnheader' }, extra || {}), txt);
    const lista = h('table', { class: 'rom-itens', role: 'table', 'aria-label': 'Itens do pedido ' + (r.codigoBarras || r.pedido) },
      h('colgroup', null, h('col', { class: 'c-tq' }), h('col', { class: 'c-prod' }), h('col', { class: 'c-desc' }), h('col', { class: 'c-qtd' }), h('col', { class: 'c-lote' }), h('col', { class: 'c-end' })),
      h('thead', { role: 'rowgroup' },
        // só na impressão: repete em cada folha o número do pedido e o cliente
        h('tr', { class: 'rom-th-ped', role: 'row', 'aria-hidden': 'true' }, h('th', { colspan: 6, role: 'columnheader' }, 'Pedido ' + (r.codigoBarras || r.pedido) + (r.codCliente ? ' · Cód. ' + r.codCliente : '') + (r.cliente ? ' · ' + r.cliente : ''))),
        h('tr', { class: 'rom-th', role: 'row' }, cab('tq', h('span', { class: 'so-leitor' }, 'Separado')), cab('', 'Produto'), cab('', 'Descrição'), cab('q', 'Qtd'), cab('', 'Lote'), cab('e', 'Endereço'))),
      h('tbody', { role: 'rowgroup' }, r.itens.map((i) => {
        const feito = Boolean(marcados[i.chave]);
        const tique = h('input', { class: 'tique', type: 'checkbox', checked: feito, disabled: !comecou || concluido, 'aria-label': 'Separado: ' + i.produto, onchange: (e) => marcar(r, i, e.target) });
        return h('tr', { class: 'item' + (feito ? ' feito' : ''), 'data-chave': i.chave, role: 'row' },
          h('td', { class: 'tq', role: 'cell' }, tique), h('td', { class: 'prod', role: 'cell' }, i.produto), h('td', { class: 'desc' + (i.descricao ? '' : ' vazia'), role: 'cell' }, i.descricao || 'sem descrição cadastrada'),
          h('td', { class: 'qtd', role: 'cell' }, h('b', null, String(i.qt))), h('td', { class: 'lote', role: 'cell' }, i.lote ? 'Lote ' + i.lote : ''),
          h('td', { class: 'end' + (i.endereco ? '' : ' vazio'), role: 'cell' }, i.endereco || (r.enderecosEm ? 'lote sem endereço' : '')));
      }),
        h('tr', { class: 'rom-total', role: 'row' }, h('td', { colspan: 3, role: 'cell' }, 'Total: ' + r.itens.length + (r.itens.length === 1 ? ' item' : ' itens')), h('td', { class: 'qtd', role: 'cell' }, h('b', null, String(Number(r.itens.reduce((t, i) => t + (Number(i.qt) || 0), 0).toFixed(3))))), h('td', { colspan: 2, role: 'cell' }, 'peças')),
        // só na impressão: linhas para assinar, dentro da tabela para o último item não ficar numa folha e a assinatura em outra
        h('tr', { class: 'rom-ass-linha', role: 'row', 'aria-hidden': 'true' }, h('td', { colspan: 6, role: 'cell' }, h('div', { class: 'rom-ass-imp' }, h('div', null, 'Separador'), h('div', null, 'Conferente'), h('div', null, 'Data / hora'))))));
    const faltam = total - feitos;
    return h('article', { class: 'rom' },
      h('div', { class: 'rom-cab' }, h('div', { class: 'rom-id' }, h('div', { class: 'rom-titulo' }, 'Romaneio de separação'), h('div', { class: 'rom-num' }, h('small', null, 'PEDIDO'), r.codigoBarras || r.pedido),
        h('div', { class: 'cli' }, h('div', { class: 'rot' }, 'Cliente'), h('div', { class: 'val' }, r.cliente || '—'), r.codCliente ? h('div', { class: 'cod-cli' }, 'Código do cliente: ', h('b', null, r.codCliente)) : null)), barras),
      r.fixado ? h('p', { class: 'rom-prio' }, '⚠ ' + (r.fixado.nota || 'Pedido priorizado')) : null,
      h('div', { class: 'rom-info' },
        h('div', null, h('div', { class: 'rot' }, 'Transportadora'), h('div', { class: 'val' }, h('span', { class: 'selo' + (r.retira ? ' retira' : '') }, r.transportadora || '—'))),
        h('div', null, h('div', { class: 'rot' }, 'Armazém'), h('div', { class: 'val' }, h('span', { class: 'selo arm' }, r.armazem || '—'))),
        h('div', null, h('div', { class: 'rot' }, 'Liberado em'), h('div', { class: 'val' }, r.liberadoEm ? fmtHora(r.liberadoEm) : '—')),
        h('div', null, h('div', { class: 'rot' }, 'Itens / peças'), h('div', { class: 'val' }, r.itens.length + ' / ' + r.pecas)),
        h('div', null, h('div', { class: 'rot' }, 'Nota fiscal'), h('div', { class: 'val' }, r.nf || '—'))),
      r.separadorSC9 ? h('p', { class: 'rom-aviso-sc9' }, 'O SC9 já mostra separador neste pedido: ' + r.separadorSC9 + (r.conferidoSC9 ? ' (já conferido)' : '') + '.') : null,
      assinatura, lista,
      h('div', { class: 'rom-rodape ped-nao-imp-btn' },
        h('span', { class: 'rom-prog' }, concluido ? '✓ Separação concluída' : comecou ? (faltam ? 'Faltam ' + faltam + ' de ' + total : 'Todos os itens marcados') : ''), h('span', { class: 'esp' }),
        concluido ? h('button', { class: 'ped-btn sec', onclick: () => reabrir(r.pedido) }, 'Reabrir') : h('button', { class: 'ped-btn verde', disabled: !comecou || faltam > 0, onclick: () => concluir(r.pedido) }, 'Concluir separação'),
        h('button', { class: 'ped-btn sec', onclick: (e) => imprimirPedido(r.pedido, e.currentTarget) }, 'Imprimir romaneio')));
  }

  function imprimirAutorizado(classe, limpar = () => {}) {
    const fim = () => { document.body.classList.remove(classe); limpar(); };
    document.body.classList.add(classe);
    try { window.print(); } finally { fim(); }
  }

  async function imprimirPedido(pedido, botao) {
    if (botao.disabled) return;
    botao.disabled = true;
    try {
      const r = await api('/api/separacao/pedido?numero=' + encodeURIComponent(pedido));
      if (est.buscando || est.tela === 'lote' || est.tela === 'lista' || est.rom?.pedido !== pedido) return;
      if (!r.ok || r.dados.romaneio?.pedido !== pedido) {
        const mensagem = r.erro || 'Não foi possível verificar a impressão deste pedido.';
        if (r.status === 423) { est.rom = null; est.erro = mensagem; desenhar(); }
        else { est.erro = mensagem; desenhar(); }
        return;
      }
      est.rom = r.dados.romaneio;
      desenhar();
      imprimirAutorizado('imprimindo-pedido');
    } finally { botao.disabled = false; }
  }


  /* ---------- impressão em lote (formato parecido com o romaneio do SC9, em A4 paisagem) ---------- */
  const agoraBR = () => new Date().toLocaleString('pt-BR', Object.assign({ day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }, BR));
  const casaArm = (v) => (/tambor/i.test(String(v || '')) ? '03' : '01');
  const qtBR = (n) => Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function romaneioLote(r, impressoEm) {
    const barras = h('div', { class: 'rl-barras' });
    try { barras.innerHTML = window.SC9Barcode.svg(r.codigoBarras || r.pedido, { altura: 60, modulo: 2 }); } catch { /* o número continua escrito */ }
    const par = (rot, val, cls) => h('div', { class: 'rl-par' + (cls ? ' ' + cls : '') }, h('span', { class: 'rl-rot' }, rot), h('span', { class: 'rl-val' }, val || '—'));
    const itens = r.itens || [];
    return h('section', { class: 'rl' },
      h('div', { class: 'rl-cab' },
        h('div', { class: 'rl-dados' }, par('Pedido', r.codigoBarras || r.pedido, 'rl-ped'), par('Cliente', r.cliente), r.codCliente ? par('Cód. cliente', r.codCliente) : null, par('Centro de custo', r.armazem), par('Transportadora', r.transportadora, r.retira ? 'rl-retira' : ''), par('Liberado em', r.liberadoEm ? fmtHora(r.liberadoEm) : ''), r.fixado ? par('Prioridade', r.fixado.nota || 'Pedido priorizado', 'rl-prio') : null),
        h('div', { class: 'rl-meio' }, h('div', { class: 'rl-titulo' }, 'Romaneio de Separação'), h('div', { class: 'rl-sub' }, itens.length + ' itens · ' + r.pecas + ' peças'), barras, h('div', { class: 'rl-imp' }, 'Impresso em ' + impressoEm))),
      h('table', { class: 'rl-tab' },
        h('colgroup', null, h('col', { class: 'rc-seq' }), h('col', { class: 'rc-item' }), h('col', { class: 'rc-nome' }), h('col', { class: 'rc-sub' }), h('col', { class: 'rc-lote' }), h('col', { class: 'rc-loc' }), h('col', { class: 'rc-qtd' }), h('col', { class: 'rc-ok' })),
        h('thead', null,
          h('tr', { class: 'rl-rep' }, h('th', { colspan: 8 }, 'Pedido ' + (r.codigoBarras || r.pedido) + (r.codCliente ? ' · Cód. ' + r.codCliente : '') + ' · ' + (r.cliente || '') + (r.retira ? ' · ' + r.transportadora : ''))),
          h('tr', null, ['Seq.', 'Item', 'Nome', 'Sub-Est.', 'Lote', 'Localização', 'Qtde.', 'OK'].map((t, k) => h('th', { class: k === 6 ? 'rl-q' : k === 7 ? 'rl-okh' : '' }, t)))),
        h('tbody', null, itens.map((i, k) => h('tr', { class: 'rl-item' },
          h('td', { class: 'rl-seq' }, String(k + 1).padStart(2, '0')), h('td', { class: 'rl-cod' }, i.produto), h('td', { class: 'rl-nome' }, i.descricao || 'sem descrição cadastrada'),
          h('td', { class: 'rl-sub' }, casaArm(r.armazem)), h('td', { class: 'rl-lote' }, i.lote || ''),
          h('td', { class: 'rl-loc' + (i.endereco ? '' : ' vazio') }, i.endereco ? i.endereco.split(' · ').map((e) => h('span', { class: 'end-chip lote' }, e)) : ''),
          h('td', { class: 'rl-qtd' }, h('b', null, qtBR(i.qt)), h('span', null, ' UN')), h('td', { class: 'rl-ok' }, h('span', { class: 'caixa' })))),
          h('tr', { class: 'rl-total' }, h('td', { colspan: 6 }, 'Total: ' + r.itens.length + (r.itens.length === 1 ? ' item' : ' itens')), h('td', { class: 'rl-qtd' }, h('b', null, qtBR(r.itens.reduce((t, i) => t + (Number(i.qt) || 0), 0))), h('span', null, ' UN')), h('td')),
          h('tr', { class: 'rl-ass' }, h('td', { colspan: 8 }, h('div', { class: 'rl-ass-linhas' }, h('div', null, 'Separador'), h('div', null, 'Conferente'), h('div', null, 'Data / hora')))))));
  }

  /* ---------- imprimir por lista de números de pedido (cola do SC9: um número por linha, com repetição por item) ---------- */
  function abrirLista() { est.tela = 'lista'; est.erro = ''; est.lista = est.lista || { texto: '', dados: null, sel: new Set(), ordem: 'lista', pular: false, carregando: false, imprimindo: false, erro: '', ignorados: 0 }; desenhar(); }
  const numerosDoTexto = (txt) => { const todos = String(txt || '').split(/[\s,;]+/).filter(Boolean), nums = todos.filter((t) => /^\d{1,12}$/.test(t)); return { nums, ignorados: todos.length - nums.length }; };
  async function conferirLista() {
    const L = est.lista, { nums, ignorados } = numerosDoTexto(L.texto);
    if (!nums.length) { L.erro = 'Cole ao menos um número de pedido.'; return desenhar(); }
    L.carregando = true; L.erro = ''; L.ignorados = ignorados; desenhar();
    const r = await api('/api/separacao/consulta', { corpo: { pedidos: nums } });
    L.carregando = false;
    if (!r.ok) { L.erro = r.erro; L.dados = null; return desenhar(); }
    L.dados = r.dados; L.sel = new Set(r.dados.pedidos.filter((p) => !p.bloqueado).map((p) => p.pedido)); desenhar();
  }
  const visiveisLista = () => { const L = est.lista, ps = ((L.dados && L.dados.pedidos) || []).filter((p) => !(L.pular && p.impresso)); return L.ordem === 'numero' ? ps.slice().sort((a, b) => numDoPedido(a) - numDoPedido(b)) : ps; };
  function desenharLista() {
    const L = est.lista, vis = visiveisLista(), D = L.dados, imprimiveis = vis.filter((p) => !p.bloqueado), nSel = imprimiveis.filter((p) => L.sel.has(p.pedido)).length, todos = imprimiveis.length > 0 && imprimiveis.every((p) => L.sel.has(p.pedido));
    const area = h('textarea', { class: 'ped-campo lista-area', rows: 8, placeholder: 'Cole aqui os números dos pedidos, um por linha.\nPode repetir o mesmo número (um por item): cada pedido sai uma vez só.', 'aria-label': 'Números dos pedidos' });
    area.value = L.texto; area.addEventListener('input', () => { L.texto = area.value; });
    const marca = (p) => [p.bloqueado ? 'BLOQUEADO' : '', p.sc9 === 'faturado' ? 'Faturado no SC9' : p.sc9 === 'conferido' ? 'Conferido no SC9' : p.sc9 === 'separado' ? 'Separado no SC9' : '', p.impresso ? 'Já impresso ' + fmtHora(p.impresso.em) + (p.impresso.por ? ' · ' + p.impresso.por : '') : ''].filter(Boolean).join(' · ');
    const linhas = vis.map((p, k) => h('tr', { class: (L.sel.has(p.pedido) ? 'sel ' : '') + (p.bloqueado ? 'bloq' : '') },
      h('td', null, h('input', { type: 'checkbox', class: 'tique-peq', disabled: p.bloqueado, checked: L.sel.has(p.pedido) && !p.bloqueado, 'aria-label': 'Selecionar o pedido ' + p.codigoBarras, onchange: (e) => { if (e.target.checked) L.sel.add(p.pedido); else L.sel.delete(p.pedido); desenhar(); } })),
      h('td', { class: 'n' }, String(k + 1)), h('td', { class: 'n' }, p.codigoBarras), h('td', null, p.cliente || '—'), h('td', null, p.transportadora || '—'), h('td', null, p.armazem || '—'), h('td', null, p.liberadoEm ? fmtHora(p.liberadoEm) : '—'),
      h('td', { class: 'n' }, p.linhas + ' / ' + p.pecas), h('td', null, marca(p))));
    const resumo = D ? h('div', { class: 'lista-resumo' },
      h('p', null, h('strong', null, D.linhas + ' linha(s) lidas → ' + D.distintos + ' pedido(s) diferentes'), D.repetidos ? ' (' + D.repetidos + ' repetida(s) ignoradas, não saem em duplicado)' : '', '. ', h('strong', null, D.pedidos.length + ' achado(s)'), D.naoAchados.length ? ', ' + D.naoAchados.length + ' não achado(s) no SC9.' : '.'),
      L.ignorados ? h('p', { class: 'ped-dica' }, L.ignorados + ' item(ns) do texto não eram número de pedido e foram ignorados.') : null,
      D.naoAchados.length ? h('p', { class: 'ped-erro' }, 'Não achados: ' + D.naoAchados.join(', ')) : null) : null;
    const corpo = h('div', { class: 'ped-cartao' },
      h('div', { class: 'lote-topo' }, h('button', { class: 'ped-btn sec', onclick: () => { est.tela = ''; desenhar(); } }, '← Voltar'), h('h2', null, 'Imprimir por lista de pedidos'), h('span', { class: 'esp' }),
        h('button', { class: 'ped-btn verde', disabled: !nSel || L.imprimindo, onclick: () => imprimirPedidos(L, 'lista', vis.filter((p) => L.sel.has(p.pedido) && !p.bloqueado).map((p) => p.pedido)) }, L.imprimindo ? 'Preparando…' : '🖨 Imprimir ' + (nSel || '') + ' pedido(s)')),
      h('p', { class: 'ped-dica' }, 'Cole só os números dos pedidos (como estão no SC9: um por linha, mesmo repetidos por item). O sistema junta os repetidos, procura cada pedido e deixa você imprimir todos de uma vez, na ordem escolhida.'),
      area,
      h('div', { class: 'lote-filtros' }, h('button', { class: 'ped-btn', disabled: L.carregando, onclick: () => { L.texto = area.value; conferirLista(); } }, L.carregando ? 'Conferindo…' : 'Conferir lista'),
        h('button', { class: 'ped-btn sec', onclick: () => { L.texto = ''; L.dados = null; L.sel = new Set(); L.erro = ''; desenhar(); } }, 'Limpar')),
      L.erro ? h('div', { class: 'ped-erro', role: 'alert' }, L.erro) : null, resumo,
      D ? h('div', { class: 'lote-ordem' }, h('div', { class: 'lote-ordem-linha' }, h('strong', null, 'Ordem de impressão: '),
          (() => { const e = h('select', { class: 'ped-campo ped-sel', 'aria-label': 'Ordem' }, [['lista', 'Na ordem em que colei'], ['numero', 'Sequencial pelo número do pedido']].map((o) => h('option', { value: o[0] }, o[1]))); e.value = L.ordem; e.addEventListener('change', () => { L.ordem = e.value; desenhar(); }); return e; })(),
          h('label', { class: 'lote-chk' }, h('input', { type: 'checkbox', checked: L.pular, onchange: (e) => { L.pular = e.target.checked; desenhar(); } }), ' não incluir os que já foram impressos'))) : null,
      D && vis.length ? h('div', { class: 'lote-tab-rolagem' }, h('table', { class: 'lote-tab' }, h('thead', null, h('tr', null,
        h('th', null, h('input', { type: 'checkbox', class: 'tique-peq', checked: todos, disabled: !imprimiveis.length, 'aria-label': 'Selecionar todos', onchange: (e) => { for (const p of imprimiveis) { if (e.target.checked) L.sel.add(p.pedido); else L.sel.delete(p.pedido); } desenhar(); } })),
        ['Ordem', 'Pedido', 'Cliente', 'Transportadora', 'Armazém', 'Liberado em', 'Itens / peças', 'Situação'].map((t) => h('th', null, t)))), h('tbody', null, linhas))) : null,
      D && !vis.length ? h('p', { class: 'ped-dica' }, 'Nenhum pedido para mostrar.') : null);
    raiz.replaceChildren(dentroDoControle ? h('span') : topo(), h('div', { class: 'ped-pag' }, corpo));
  }
  async function abrirLote() { est.tela = 'lote'; est.erro = ''; est.lote = est.lote || { dados: null, sel: new Set(), dias: 3, arm: '', tr: '', iniciados: false, ordem: 'numero', tOrdem: [], carregando: false, imprimindo: false, erro: '' }; desenhar(); carregarLote(); }
  async function carregarLote() {
    const L = est.lote; L.carregando = true; L.erro = ''; desenhar();
    const r = await api('/api/separacao/pendentes?dias=' + L.dias);
    L.carregando = false;
    if (!r.ok) { L.erro = r.erro; L.dados = null; return desenhar(); }
    L.dados = r.dados; for (const n of Array.from(L.sel)) if (!r.dados.pedidos.some((p) => p.pedido === n)) L.sel.delete(n);
    L.tOrdem = L.tOrdem.filter((t) => r.dados.transportadoras.includes(t));
    desenhar();
  }
  /* Ordem de impressão: "numero" = sequencial pelo número do pedido (002230, 002231…); "transportadora" = as transportadoras na ordem escolhida
     (as não escolhidas vão no fim) e, dentro de cada uma, sequencial pelo número do pedido. */
  const numDoPedido = (p) => Number(String(p.pedido).replace(/\D/g, '')) || 0;
  function ordenarLote(lista) {
    const L = est.lote, rank = (p) => { if (L.ordem !== 'transportadora') return 0; const k = L.tOrdem.indexOf(p.transportadora); return k < 0 ? 9999 : k; };
    const liber = (p) => Date.parse(p.liberadoEm) || 0;
    if (L.ordem === 'liberacao') return lista.slice().sort((a, b) => liber(a) - liber(b) || numDoPedido(a) - numDoPedido(b));
    return lista.slice().sort((a, b) => rank(a) - rank(b) || (L.ordem === 'transportadora' && rank(a) === 9999 ? String(a.transportadora).localeCompare(String(b.transportadora), 'pt-BR', { numeric: true }) : 0) || numDoPedido(a) - numDoPedido(b));
  }
  const visiveisLote = () => { const L = est.lote; return ordenarLote(((L.dados && L.dados.pedidos) || []).filter((p) => (!L.arm || p.armazem === L.arm) && (!L.tr || p.transportadora === L.tr) && (L.iniciados || !p.emSeparacao))); };
  async function imprimirLote(modo) { // 'todos' = todos os não impressos; 'nao' = só os selecionados da lista dos não impressos; 'ja' = reimprimir os selecionados da lista dos já impressos
    const L = est.lote, vis = visiveisLote(); if (modo === true || modo === 'todos') for (const p of vis) if (!p.impresso) L.sel.add(p.pedido);
    const nums = vis.filter((p) => (modo === 'ja' ? Boolean(p.impresso) : !p.impresso) && L.sel.has(p.pedido)).map((p) => p.pedido); if (!nums.length) return;
    return imprimirPedidos(L, 'lote', nums);
  }
  /* Gera e imprime os romaneios dos pedidos em nums (na ordem dada). Usada pela tela de lote e pela de lista; L é o estado da tela. */
  async function imprimirPedidos(L, tela, nums) { // garante que a tela nunca fica presa em "Preparando…"
    try { return await imprimirPedidosInterno(L, tela, nums); }
    catch (e) { L.erro = 'Não foi possível preparar a impressão. Confira a internet e tente de novo.'; }
    finally { if (L.imprimindo) { L.imprimindo = false; desenhar(); } }
  }
  async function imprimirPedidosInterno(L, tela, nums) {
    L.imprimindo = true; L.erro = ''; desenhar();
    const achados = new Map(), bloqueados = new Set(); let faltou = 0;
    for (let i = 0; i < nums.length; i += 100) { // pedaços de 100 para não pesar; a ordem escolhida é mantida
      const r = await api('/api/separacao/lote', { corpo: { pedidos: nums.slice(i, i + 100), marcar: false } });
      if (!r.ok) { L.imprimindo = false; L.erro = r.erro; return desenhar(); }
      for (const n of r.dados.bloqueados || []) bloqueados.add(String(n));
      if (!Array.isArray(r.dados.romaneios)) throw new Error('resposta inesperada'); for (const x of r.dados.romaneios) achados.set(x.pedido, x); faltou += r.dados.naoAchados || 0;
    }
    if (est.tela !== tela || est[tela] !== L) { L.imprimindo = false; return; }
    const situacao = achados.size
      ? await api('/api/separacao/lote/confirmar-impressao', { corpo: { pedidos: [...achados.keys()] } })
      : { ok: true, dados: { autorizados: [], bloqueados: [] } };
    L.imprimindo = false;
    if (est.tela !== tela || est[tela] !== L) return;
    if (!situacao.ok || !Array.isArray(situacao.dados.autorizados) || !Array.isArray(situacao.dados.bloqueados)) {
      L.erro = situacao.erro || 'Não foi possível verificar os bloqueios antes de imprimir.';
      return desenhar();
    }
    for (const n of situacao.dados.bloqueados) bloqueados.add(String(n));
    const autorizados = new Set(situacao.dados.autorizados);
    faltou += achados.size - autorizados.size - situacao.dados.bloqueados.length;
    for (const n of nums) L.sel.delete(n);
    const romaneios = nums.filter((n) => autorizados.has(n)).map((n) => achados.get(n)).filter(Boolean);
    const impressos = new Set(romaneios.map((r) => r.pedido));
    const em = new Date().toISOString(), por = est.sessao?.nome || '';
    for (const p of L.dados?.pedidos || []) if (impressos.has(p.pedido)) p.impresso = { em, por };
    L.erro = [
      bloqueados.size ? 'Impressão bloqueada para: ' + [...bloqueados].join(', ') + '.' : '',
      faltou ? faltou + ' pedido(s) não foram achados na base e ficaram de fora.' : '',
    ].filter(Boolean).join(' ');
    desenhar();
    if (!romaneios.length) return;
    const quando = agoraBR(), alvo = document.getElementById('lote-impressao') || document.body.appendChild(h('div', { id: 'lote-impressao' }));
    alvo.replaceChildren(...romaneios.map((x) => romaneioLote(x, quando)));
    imprimirAutorizado('imprimindo-lote', () => alvo.replaceChildren());
  }
  function desenharLote() {
    const L = est.lote, vis = visiveisLote();
    const sel = (rot, valor, opcoes, aoMudar) => { const e = h('select', { class: 'ped-campo ped-sel', 'aria-label': rot }, opcoes.map((o) => h('option', { value: o[0] }, o[1]))); e.value = valor; e.addEventListener('change', () => aoMudar(e.value)); return e; };
    const filtros = h('div', { class: 'lote-filtros' },
      h('label', null, 'Liberados nos últimos ', sel('Dias', String(L.dias), [['1', '1 dia'], ['2', '2 dias'], ['3', '3 dias'], ['7', '7 dias'], ['15', '15 dias'], ['30', '30 dias']], (v) => { L.dias = Number(v); carregarLote(); })),
      h('label', null, 'Armazém ', sel('Armazém', L.arm, [['', 'Todos']].concat(((L.dados && L.dados.armazens) || []).map((a) => [a, a])), (v) => { L.arm = v; desenhar(); })),
      h('label', null, 'Só a transportadora ', sel('Transportadora', L.tr, [['', 'Todas']].concat(((L.dados && L.dados.transportadoras) || []).map((a) => [a, a])), (v) => { L.tr = v; desenhar(); })),
      h('label', { class: 'lote-chk' }, h('input', { type: 'checkbox', checked: L.iniciados, onchange: (e) => { L.iniciados = e.target.checked; desenhar(); } }), ' incluir os que já foram iniciados aqui (desmarcado = só sem separação)'),
      h('button', { class: 'ped-btn sec', onclick: () => carregarLote() }, 'Atualizar'));
    const transps = ((L.dados && L.dados.transportadoras) || []);
    const ordem = h('div', { class: 'lote-ordem' },
      h('div', { class: 'lote-ordem-linha' }, h('strong', null, 'Ordem de impressão: '),
        sel('Ordem', L.ordem, [['numero', 'Sequencial pelo número do pedido'], ['liberacao', 'Por data de liberação (mais antigos primeiro)'], ['transportadora', 'Por transportadora (eu escolho a ordem)']], (v) => { L.ordem = v; desenhar(); })),
      L.ordem === 'transportadora' ? h('div', null,
        h('p', { class: 'ped-dica' }, 'Toque nas transportadoras na ordem em que quer imprimir (1º, 2º, 3º…). Dentro de cada uma os pedidos saem em sequência. As que você não marcar saem no fim.'),
        h('div', { class: 'lote-chips' }, transps.map((t) => { const k = L.tOrdem.indexOf(t); return h('button', { class: 'lote-chip' + (k >= 0 ? ' on' : ''), 'aria-pressed': k >= 0 ? 'true' : 'false', onclick: () => { if (k >= 0) L.tOrdem.splice(k, 1); else L.tOrdem.push(t); desenhar(); } }, k >= 0 ? h('b', null, String(k + 1)) : null, ' ' + (t || 'sem transportadora') + ' (' + ((L.dados.pedidos || []).filter((p) => p.transportadora === t).length) + ')'); })),
        h('div', { class: 'lote-chips' }, h('button', { class: 'ped-btn sec', onclick: () => { L.tOrdem = []; desenhar(); } }, 'Limpar ordem'),
          h('button', { class: 'ped-btn sec', disabled: !L.tOrdem.length, onclick: () => { for (const p of (L.dados.pedidos || [])) { if (L.tOrdem.includes(p.transportadora)) L.sel.add(p.pedido); else L.sel.delete(p.pedido); } desenhar(); } }, 'Selecionar só as escolhidas'))) : null);
    const naoImp = vis.filter((p) => !p.impresso), jaImp = vis.filter((p) => p.impresso), nSelNao = naoImp.filter((p) => L.sel.has(p.pedido)).length, nSelJa = jaImp.filter((p) => L.sel.has(p.pedido)).length;
    const tabela = (lista, rotuloExtra) => {
      const todos = lista.length > 0 && lista.every((p) => L.sel.has(p.pedido));
      const linhas = lista.map((p, k) => h('tr', { class: L.sel.has(p.pedido) ? 'sel' : '' },
        h('td', null, h('input', { type: 'checkbox', class: 'tique-peq', checked: L.sel.has(p.pedido), 'aria-label': 'Selecionar o pedido ' + p.codigoBarras, onchange: (e) => { if (e.target.checked) L.sel.add(p.pedido); else L.sel.delete(p.pedido); desenhar(); } })),
        h('td', { class: 'n' }, String(k + 1)), h('td', { class: 'n' }, p.codigoBarras), h('td', null, p.cliente || '—'), h('td', null, p.transportadora || '—'), h('td', null, p.armazem || '—'), h('td', null, p.liberadoEm ? fmtHora(p.liberadoEm) : '—'),
        h('td', { class: 'n' }, p.linhas + ' / ' + p.pecas), h('td', null, rotuloExtra ? rotuloExtra(p) : (p.separadoNaAba ? 'Separado aqui' : p.emSeparacao ? 'Em separação aqui' : ''))));
      return h('div', { class: 'lote-tab-rolagem' }, h('table', { class: 'lote-tab' }, h('thead', null, h('tr', null,
        h('th', null, h('input', { type: 'checkbox', class: 'tique-peq', checked: todos, disabled: !lista.length, 'aria-label': 'Selecionar todos da lista', onchange: (e) => { for (const p of lista) { if (e.target.checked) L.sel.add(p.pedido); else L.sel.delete(p.pedido); } desenhar(); } })),
        ['Ordem', 'Pedido', 'Cliente', 'Transportadora', 'Armazém', 'Liberado em', 'Itens / peças', rotuloExtra ? 'Impresso' : ''].map((t) => h('th', null, t)))), h('tbody', null, linhas)));
    };
    async function desmarcarImpressos() {
      const nums = jaImp.filter((p) => L.sel.has(p.pedido)).map((p) => p.pedido); if (!nums.length) return;
      const r = await api('/api/separacao/impressos', { corpo: { pedidos: nums } });
      if (!r.ok) { L.erro = r.erro; return desenhar(); }
      for (const p of ((L.dados && L.dados.pedidos) || [])) if (nums.includes(p.pedido)) p.impresso = null; desenhar();
    }
    const secNao = h('div', { class: 'lote-sec' },
      h('div', { class: 'lote-sec-topo' }, h('h3', null, 'Ainda não impressos (' + naoImp.length + ')'), h('span', { class: 'esp' }),
        h('button', { class: 'ped-btn verde', disabled: !naoImp.length || L.imprimindo, onclick: () => imprimirLote(true) }, L.imprimindo ? 'Preparando…' : '🖨 Imprimir TODOS os não impressos (' + naoImp.length + ')')),
      naoImp.length ? tabela(naoImp) : h('p', { class: 'ped-dica' }, 'Nada pendente: tudo o que está na lista já foi impresso.'),
      h('div', { class: 'lote-rodape' }, h('span', { class: 'rom-prog' }, nSelNao + ' selecionado(s)'), h('span', { class: 'esp' }),
        h('button', { class: 'ped-btn sec', disabled: !nSelNao || L.imprimindo, onclick: () => imprimirLote('nao') }, '🖨 Imprimir só os ' + (nSelNao || '') + ' selecionado(s)')));
    const secJa = h('div', { class: 'lote-sec ja' },
      h('div', { class: 'lote-sec-topo' }, h('h3', null, 'Já impressos (' + jaImp.length + ')'), h('span', { class: 'esp' }),
        h('button', { class: 'ped-btn sec', disabled: !nSelJa, onclick: () => desmarcarImpressos() }, 'Marcar como não impresso'),
        h('button', { class: 'ped-btn', disabled: !nSelJa || L.imprimindo, onclick: () => imprimirLote('ja') }, '🖨 Reimprimir ' + (nSelJa || '') + ' selecionado(s)')),
      h('p', { class: 'ped-dica' }, 'Estes já saíram na impressora e não entram no "Imprimir TODOS". Para imprimir de novo, marque e use "Reimprimir".'),
      jaImp.length ? tabela(jaImp, (p) => fmtHora(p.impresso.em) + (p.impresso.por ? ' · ' + p.impresso.por : '')) : null);
    const corpo = h('div', { class: 'ped-cartao' },
      h('div', { class: 'lote-topo' }, h('button', { class: 'ped-btn sec', onclick: () => { est.tela = ''; desenhar(); } }, '← Voltar'), h('h2', null, 'Imprimir vários romaneios'), h('span', { class: 'esp' }),
        h('button', { class: 'ped-btn verde', disabled: !naoImp.length || L.imprimindo, onclick: () => imprimirLote(true) }, L.imprimindo ? 'Preparando…' : '🖨 Imprimir TODOS os não impressos (' + naoImp.length + ')')),
      h('p', { class: 'ped-dica' }, 'Pedidos que o SC9 ainda mostra sem separador, sem conferência e sem nota fiscal. Imprima todos de uma vez ou marque só os que quer. Os que já foram impressos ficam separados, na lista "Já impressos", e não entram no "Imprimir TODOS". As listas já estão na ordem em que vão sair.'),
      filtros, ordem,
      L.erro ? h('div', { class: 'ped-erro', role: 'alert' }, L.erro) : null,
      L.carregando ? h('p', { class: 'ped-carregando' }, 'Buscando pedidos…') : L.dados ? h('p', { class: 'ped-dica' }, vis.length + ' pedido(s) na lista' + (L.dados.cortado ? ' (mostrando os ' + L.dados.pedidos.length + ' mais antigos)' : '') + '.') : null,
      secNao, secJa);
    raiz.replaceChildren(dentroDoControle ? h('span') : topo(), h('div', { class: 'ped-pag' }, corpo));
  }

  /* ---------- cobertura dos endereços (SC9 carregado x base de endereços subida pelo ADM) ---------- */
  const cob = { dias: 30, pend: false, dados: null, carregando: false, erro: '', aberto: false };
  async function carregarCobertura() {
    cob.carregando = true; cob.erro = ''; desenhar();
    const r = await api('/api/separacao/cobertura?dias=' + cob.dias + (cob.pend ? '&pendentes=1' : ''));
    cob.carregando = false; if (r.ok) cob.dados = r.dados; else { cob.erro = r.erro; cob.dados = null; }
    desenhar();
  }
  function baixarCsv(nome, cab, linhas) {
    const esc = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const txt = '\ufeff' + [cab.map(esc).join(';')].concat(linhas.map((l) => l.map(esc).join(';'))).join('\r\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: 'text/csv;charset=utf-8' })); a.download = nome; document.body.appendChild(a); a.click(); a.remove();
  }
  function blocoCobertura() {
    const D = cob.dados, pct = (n, t) => (t ? Math.round((n / t) * 1000) / 10 : 0).toLocaleString('pt-BR') + '%';
    const caixa = (rot, n, t, cls) => h('div', { class: 'cob-cx ' + (cls || '') }, h('div', { class: 'cob-n' }, String(n)), h('div', { class: 'cob-r' }, rot), h('div', { class: 'cob-p' }, pct(n, t)));
    const conteudo = cob.carregando ? h('p', { class: 'ped-carregando' }, 'Conferindo…') : cob.erro ? h('div', { class: 'ped-erro' }, cob.erro) : !D ? null : [
      !D.baseSubida ? h('div', { class: 'ped-erro' }, 'Nenhuma planilha de endereços foi enviada ainda: nada tem endereço.') : h('p', { class: 'ped-dica' }, 'Base de endereços: ' + D.lotesNaBase + ' lotes e ' + D.produtosNaBase + ' produtos' + (D.enderecosEm ? ' (enviada em ' + fmtHora(D.enderecosEm) + ')' : '') + '.'),
      h('p', { class: 'ped-dica' }, D.total.pedidos + ' pedidos do SC9 (' + D.total.itens + ' itens) · ' + D.total.pedidosCompletos + ' pedidos com todos os itens endereçados (' + pct(D.total.pedidosCompletos, D.total.pedidos) + ')'),
      h('div', { class: 'cob-cxs' }, caixa('itens com endereço do lote', D.total.porLote, D.total.itens, 'ok'), caixa('lote SEM endereço na planilha', D.total.semEndereco, D.total.itens, 'falta')),
      h('div', { class: 'lote-tab-rolagem' }, h('table', { class: 'lote-tab' }, h('thead', null, h('tr', null, ['Armazém', 'Itens', 'Com endereço do lote', 'Sem endereço'].map((t) => h('th', null, t)))),
        h('tbody', null, Object.entries(D.porArmazem).map(([a, v]) => h('tr', null, h('td', null, a), h('td', { class: 'n' }, v.itens), h('td', null, v.porLote + ' (' + pct(v.porLote, v.itens) + ')'), h('td', { class: 'n' }, v.semEndereco + ' (' + pct(v.semEndereco, v.itens) + ')')))))),
      D.faltam.length ? h('div', null, h('h3', { class: 'cob-h' }, 'Sem endereço nenhum (' + D.faltam.length + ' lote/produto)'),
        h('div', { class: 'lote-tab-rolagem' }, h('table', { class: 'lote-tab' }, h('thead', null, h('tr', null, ['Armazém', 'Lote', 'Produto', 'Descrição', 'Pedidos', 'Peças'].map((t) => h('th', null, t)))),
          h('tbody', null, D.faltam.slice(0, 40).map((f) => h('tr', null, h('td', null, f.armazem), h('td', { class: 'n' }, f.lote || '—'), h('td', { class: 'n' }, f.produto), h('td', null, f.descricao || '—'), h('td', null, f.pedidos), h('td', null, f.pecas)))))),
        D.faltam.length > 40 ? h('p', { class: 'ped-dica' }, 'Mostrando 40 de ' + D.faltam.length + '. Baixe a lista completa:') : null,
        h('button', { class: 'ped-btn sec', onclick: () => baixarCsv('sem-endereco.csv', ['Armazem', 'Lote', 'Produto', 'Descricao', 'Pedidos', 'Pecas'], D.faltam.map((f) => [f.armazem, f.lote, f.produto, f.descricao, f.pedidos, f.pecas])) }, 'Baixar lista que falta (CSV)')) : (D.baseSubida ? h('p', { class: 'ped-aviso' }, 'Todos os lotes têm endereço.') : null),
      null];
    const selDias = h('select', { class: 'ped-campo ped-sel', 'aria-label': 'Período' }, [['7', '7 dias'], ['15', '15 dias'], ['30', '30 dias'], ['60', '60 dias'], ['120', '120 dias']].map((o) => h('option', { value: o[0] }, o[1]))); selDias.value = String(cob.dias); selDias.addEventListener('change', () => { cob.dias = Number(selDias.value); carregarCobertura(); });
    return h('details', { class: 'ped-cartao ped-admin cob', open: cob.aberto, ontoggle: (e) => { cob.aberto = e.target.open; if (cob.aberto && !cob.dados && !cob.carregando && !cob.erro) carregarCobertura(); } },
      h('summary', null, 'Conferir cobertura dos endereços (SC9 x base subida)'),
      h('div', { class: 'lote-filtros' }, h('label', null, 'Pedidos liberados nos últimos ', selDias), h('label', { class: 'lote-chk' }, h('input', { type: 'checkbox', checked: cob.pend, onchange: (e) => { cob.pend = e.target.checked; carregarCobertura(); } }), ' só os ainda não separados'), h('button', { class: 'ped-btn sec', onclick: () => carregarCobertura() }, 'Atualizar')),
      conteudo);
  }

  /* ---------- relatório: pedidos e peças liberados por dia ---------- */
  const rel = { arm: 'Tambore', de: '', ate: '', dados: null, carregando: false, erro: '', aberto: false };
  async function carregarRelatorio() {
    rel.carregando = true; rel.erro = ''; desenhar();
    const r = await api('/api/separacao/relatorio-dias?armazem=' + encodeURIComponent(rel.arm) + (rel.de ? '&de=' + rel.de : '') + (rel.ate ? '&ate=' + rel.ate : ''));
    rel.carregando = false; if (r.ok) { rel.dados = r.dados; rel.de = r.dados.de; rel.ate = r.dados.ate; } else { rel.erro = r.erro; rel.dados = null; }
    desenhar();
  }
  function blocoRelatorio() {
    const D = rel.dados, nome = (dia) => new Date(dia + 'T12:00:00Z').toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', timeZone: 'UTC' });
    const n = (v) => Number(v || 0).toLocaleString('pt-BR');
    const armSel = h('select', { class: 'ped-campo ped-sel', 'aria-label': 'Armazém' }, [['Tambore', 'Tamboré'], ['Cambuci', 'Cambuci'], ['', 'Todos']].concat(((D && D.armazens) || []).filter((a) => !/tambor|cambuci/i.test(a)).map((a) => [a, a])).map((o) => h('option', { value: o[0] }, o[1]))); armSel.value = rel.arm; armSel.addEventListener('change', () => { rel.arm = armSel.value; carregarRelatorio(); });
    const de = h('input', { type: 'date', class: 'ped-campo ped-sel', value: rel.de, 'aria-label': 'De' }), ate = h('input', { type: 'date', class: 'ped-campo ped-sel', value: rel.ate, 'aria-label': 'Até' });
    const corpo = rel.carregando ? h('p', { class: 'ped-carregando' }, 'Calculando…') : rel.erro ? h('div', { class: 'ped-erro' }, rel.erro) : !D ? null : [
      h('div', { class: 'cob-cxs' }, h('div', { class: 'cob-cx ok' }, h('div', { class: 'cob-n' }, n(D.total.pedidos)), h('div', { class: 'cob-r' }, 'pedidos liberados'), h('div', { class: 'cob-p' }, 'de ' + D.de.split('-').reverse().slice(0, 2).join('/') + ' a ' + D.ate.split('-').reverse().slice(0, 2).join('/'))), h('div', { class: 'cob-cx ok' }, h('div', { class: 'cob-n' }, n(D.total.pecas)), h('div', { class: 'cob-r' }, 'peças'), h('div', { class: 'cob-p' }, n(D.total.itens) + ' linhas de item'))),
      h('div', { class: 'lote-tab-rolagem' }, h('table', { class: 'lote-tab' }, h('thead', null, h('tr', null, ['Dia', 'Pedidos', 'Peças'].map((t) => h('th', null, t)))),
        h('tbody', null, D.dias.map((x) => h('tr', null, h('td', null, nome(x.dia)), h('td', { class: 'n' }, n(x.pedidos)), h('td', { class: 'n' }, n(x.pecas)))), h('tr', { class: 'sel' }, h('td', { class: 'n' }, 'Total'), h('td', { class: 'n' }, n(D.total.pedidos)), h('td', { class: 'n' }, n(D.total.pecas)))))),
      h('p', { class: 'ped-dica' }, 'Conta os pedidos pela data de liberação no SC9 que está carregado no Control' + (D.atualizadoEm ? ' (última carga: ' + fmtHora(D.atualizadoEm) + ')' : '') + '. Pedido que já saiu do SC9 carregado não entra.'),
      h('button', { class: 'ped-btn sec', onclick: () => baixarCsv('liberados-por-dia.csv', ['Dia', 'Pedidos', 'Pecas'], D.dias.map((x) => [x.dia, x.pedidos, x.pecas]).concat([['Total', D.total.pedidos, D.total.pecas]])) }, 'Baixar (CSV)')];
    return h('details', { class: 'ped-cartao ped-admin cob', open: rel.aberto, ontoggle: (e) => { rel.aberto = e.target.open; if (rel.aberto && !rel.dados && !rel.carregando && !rel.erro) carregarRelatorio(); } },
      h('summary', null, 'Pedidos e peças liberados por dia'),
      h('div', { class: 'lote-filtros' }, h('label', null, 'Armazém ', armSel), h('label', null, 'De ', de), h('label', null, 'Até ', ate), h('button', { class: 'ped-btn sec', onclick: () => { rel.de = de.value; rel.ate = ate.value; carregarRelatorio(); } }, 'Atualizar')),
      corpo);
  }
  /* ---------- ações ---------- */
  async function buscar(valor) {
    const n = so(valor).replace(/^0+/, '');
    est.numero = String(valor || '').trim(); est.erro = ''; est.aviso = '';
    if (n.length < 4) { est.erro = 'Digite o número do pedido (pelo menos 4 números).'; est.rom = null; return desenhar(); }
    const meu = est.seqBusca = (est.seqBusca || 0) + 1; est.buscando = true; desenhar();
    const r = await api('/api/separacao/pedido?numero=' + encodeURIComponent(n));
    if (meu !== est.seqBusca) return; // chegou uma resposta de busca mais antiga: descarta
    est.buscando = false;
    if (r.status === 401) { est.sessao = null; return telaEntrar(); }
    if (!r.ok) { est.rom = null; est.erro = r.erro; return desenhar(); }
    est.rom = r.dados.romaneio; est.numero = est.rom.codigoBarras || est.rom.pedido;
    try { const u = new URL(location.href); u.searchParams.set('p', est.rom.pedido); history.replaceState(null, '', u); } catch { /* sem histórico: segue */ }
    desenhar();
    window.scrollTo(0, 0);
    // computador com leitor: o próximo bipe cai no campo (no celular não, para não abrir o teclado)
    if (window.matchMedia && window.matchMedia('(pointer: fine)').matches) { const c = document.getElementById('numero'); if (c) { c.focus({ preventScroll: true }); c.select(); } }
  }
  async function iniciarSeparacao(pedido, nome, assumir) {
    est.erro = ''; est.aviso = '';
    const r = await api('/api/separacao/iniciar', { corpo: { pedido, nome, assumir } });
    if (r.status === 409 && r.dados && r.dados.separador && !assumir) {
      if (window.confirm('Este pedido já está sendo separado por ' + r.dados.separador + ' desde ' + fmtHora(r.dados.iniciadoEm) + '.\n\nQuer assumir mesmo assim?')) return iniciarSeparacao(pedido, nome, true);
      return;
    }
    if (!r.ok) { est.erro = r.erro; return desenhar(); }
    est.rom.execucao = r.dados.execucao; desenhar();
  }
  async function marcar(rom, item, caixa) {
    const marcado = caixa.checked; caixa.disabled = true;
    const r = await api('/api/separacao/marcar', { corpo: { pedido: rom.pedido, chave: item.chave, marcado } });
    if (!r.ok) { caixa.checked = !marcado; caixa.disabled = false; est.erro = r.erro; return desenhar(); }
    rom.execucao = r.dados.execucao; est.erro = ''; desenhar();
  }
  async function concluir(pedido) {
    const r = await api('/api/separacao/concluir', { corpo: { pedido } });
    if (!r.ok) { est.erro = r.erro; return desenhar(); }
    est.rom.execucao = r.dados.execucao; est.erro = ''; est.aviso = ''; desenhar(); window.scrollTo(0, 0);
  }
  async function reabrir(pedido) {
    if (!window.confirm('Reabrir a separação? Os tiques continuam, mas ela volta a ficar em andamento.')) return;
    const r = await api('/api/separacao/reabrir', { corpo: { pedido } });
    if (!r.ok) { est.erro = r.erro; return desenhar(); }
    est.rom.execucao = r.dados.execucao; desenhar();
  }

  /* ---------- administrador: liga/desliga, nomes e planilha de endereços ---------- */
  const ALIAS = { qt: ['QUANT', 'QUANTIDADE', 'QTD', 'SALDO', 'SALDO LOTE'], lote: ['LOTE', 'NUM LOTE', 'NUMERO DO LOTE', 'LOTECTL', 'B8_LOTECTL', 'BF_LOTECTL'], produto: ['PRODUTO', 'COD', 'CODIGO', 'COD PRODUTO', 'COD. PRODUTO', 'BF_PRODUTO', 'BE_PRODUTO', 'B1_COD', 'ITEM'], endereco: ['ENDERECO', 'LOCALIZACAO', 'LOCALIZ', 'BF_LOCALIZ', 'BE_LOCALIZ', 'ENDERECO ESTOQUE', 'END'], local: ['ARMAZEM', 'ALMOXARIFADO', 'BF_LOCAL', 'BE_LOCAL', 'FILIAL'] };
  const norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toUpperCase();
  function mapearColunas(linhas) {
    for (let i = 0; i < Math.min(linhas.length, 8); i++) {
      const cab = linhas[i].map(norm), col = {};
      for (const [k, nomes] of Object.entries(ALIAS)) { const j = cab.findIndex((c) => nomes.includes(c)); if (j >= 0) col[k] = j; }
      if (col.endereco === undefined) { const j = cab.indexOf('LOCAL'); if (j >= 0) col.endereco = j; } // planilha de lote: a coluna LOCAL é o endereço
      else if (col.local === undefined) { const j = cab.indexOf('LOCAL'); if (j >= 0) col.local = j; }
      if ((col.produto !== undefined || col.lote !== undefined) && col.endereco !== undefined) return { col, de: i + 1 };
    }
    return null;
  }
  /* Planilha sem coluna de endereço, mas com o lote (coluna Lote ou Ordem), como o retorno da Sterigenics: todos os lotes dela ganham o local fixo (ex.: SALA M) */
  function mapearSoLote(linhas) {
    for (let i = 0; i < Math.min(linhas.length, 8); i++) { const cab = linhas[i].map(norm), j = cab.findIndex((c) => c === 'ORDEM' || c === 'LOTE'); if (j >= 0) return { lote: j, de: i + 1 }; }
    return null;
  }
  function linhasDeTexto(txt) {
    const ls = String(txt).split(/\r?\n/).filter((l) => l.trim()); if (!ls.length) return [];
    const sep = [';', '\t', ','].map((s) => [s, (ls[0].match(new RegExp(s === '\t' ? '\t' : '\\' + s, 'g')) || []).length]).sort((a, b) => b[1] - a[1])[0][0];
    return ls.map((l) => l.split(sep).map((c) => c.replace(/^"|"$/g, '').trim()));
  }
  async function linhasDeXlsx(arq) {
    if (!window.ExcelJS) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = '/vendor-exceljs.js'; s.onload = ok; s.onerror = () => no(new Error('A biblioteca do Excel não carregou.')); document.head.append(s); });
    const wb = new window.ExcelJS.Workbook(); await wb.xlsx.load(await arq.arrayBuffer());
    const ws = wb.worksheets[0]; if (!ws) return [];
    const out = []; ws.eachRow({ includeEmpty: false }, (row) => { const v = row.values.slice(1).map((c) => (c && typeof c === 'object' ? (c.richText ? c.richText.map((t) => t.text).join('') : c.result != null ? c.result : c.text != null ? c.text : '') : c == null ? '' : c)); out.push(v.map((x) => String(x).trim())); });
    return out;
  }
  async function enviarEnderecos(arq, saida, opcoes) {
    const nome = h('strong', null, arq.name + ': ');
    const caixa = saida; saida = { replaceChildren: (...x) => caixa.replaceChildren(nome, ...x) };
    saida.replaceChildren(h('span', null, 'Lendo a planilha…'));
    try {
      const linhas = /\.xlsx$/i.test(arq.name) ? await linhasDeXlsx(arq) : linhasDeTexto(await arq.text());
      const m = mapearColunas(linhas);
      if (!m && opcoes.fixo && (/sterigenics/i.test(arq.name) || linhas.slice(0, 8).some((l) => l.some((c) => /STERIGENICS/.test(norm(c)))))) { // retorno da Sterigenics etc.: sem endereço na planilha, vale o local fixo para o lote
        const f = mapearSoLote(linhas); const local = String(opcoes.fixo).trim().slice(0, 40);
        if (f && local) {
          const dados = linhas.slice(f.de).map((l) => ({ lote: l[f.lote], endereco: local, local: opcoes.arm, padrao: true })).filter((x) => x.lote);
          if (!dados.length) { saida.replaceChildren(h('div', { class: 'ped-erro' }, 'Nenhum lote encontrado na planilha.')); return false; }
          let aceitas = 0, ignoradas = 0;
          for (let i = 0; i < dados.length; i += 5000) {
            const r = await api('/api/separacao/enderecos', { corpo: { linhas: dados.slice(i, i + 5000), modo: 'somar', local: opcoes.arm } });
            if (!r.ok) { saida.replaceChildren(h('div', { class: 'ped-erro' }, r.erro)); return false; }
            aceitas += r.dados.aceitas; ignoradas += r.dados.ignoradas;
          }
          saida.replaceChildren(h('div', { class: 'ped-ok' }, '✓ ' + aceitas + ' lotes ficam em "' + local + '" (só quando o lote não tem endereço na planilha de endereços' + (ignoradas ? '; ' + ignoradas + ' linhas ignoradas' : '') + ').'));
          carregarAdmin(false); return true;
        }
      }
      if (!m) { saida.replaceChildren(h('div', { class: 'ped-erro' }, 'Não achei coluna de endereço (Local/Endereço) junto com Lote ou Produto. Esta planilha não tem endereço, então não dá para vincular o lote. Títulos esperados, por ex.: Lote, Produto, Local.')); return false; }
      const arm = opcoes.arm, ehSter = /sterigenics|complemento/i.test(arq.name); // planilha da Sterigenics (lote + local/caixa): vale só para o lote que não tem endereço na planilha de endereços
      const dados = linhas.slice(m.de).map((l) => ({ lote: m.col.lote !== undefined ? l[m.col.lote] : '', produto: m.col.produto !== undefined ? l[m.col.produto] : '', endereco: l[m.col.endereco], qt: m.col.qt !== undefined ? l[m.col.qt] : '', local: (m.col.local !== undefined && l[m.col.local]) || arm, padrao: ehSter })).filter((x) => (x.lote || (!ehSter && x.produto)) && x.endereco);
      const semDados = Math.max(0, linhas.slice(m.de).filter((l) => l.some((x) => String(x).trim())).length - dados.length);
      if (!dados.length) { saida.replaceChildren(h('div', { class: 'ped-erro' }, 'Nenhuma linha com lote/produto e endereço.')); return false; }
      let aceitas = 0, ignoradas = 0, produtos = 0, lotes = 0;
      for (let i = 0; i < dados.length; i += 5000) {
        saida.replaceChildren(h('span', null, 'Enviando ' + Math.min(i + 5000, dados.length) + ' de ' + dados.length + '…'));
        const r = await api('/api/separacao/enderecos', { corpo: { linhas: dados.slice(i, i + 5000), modo: i === 0 && !ehSter ? opcoes.modo : 'somar', local: arm } });
        if (!r.ok) { saida.replaceChildren(h('div', { class: 'ped-erro' }, r.erro)); return false; }
        aceitas += r.dados.aceitas; ignoradas += r.dados.ignoradas; produtos = r.dados.produtos; lotes = r.dados.lotes;
      }
      saida.replaceChildren(h('div', { class: 'ped-ok' }, ehSter ? '✓ Complemento de endereços (Sterigenics/complemento): ' + new Set(dados.map((x) => x.lote)).size + ' lotes (' + aceitas + ' linhas). Vale só para o lote que não tem endereço na planilha principal.' : '✓ ' + lotes + ' lotes e ' + produtos + ' produtos com endereço (' + aceitas + ' linhas' + (ignoradas ? ', ' + ignoradas + ' ignoradas' : '') + ').' + (semDados ? ' ⚠ ' + semDados + ' linha(s) da planilha sem lote ou sem endereço ficaram de fora.' : '')));
      carregarAdmin(false); return true; /* sem redesenhar: o aviso do envio fica na tela */
    } catch (e) { saida.replaceChildren(h('div', { class: 'ped-erro' }, 'Não consegui ler o arquivo: ' + (e && e.message ? e.message : e))); return false; }
  }
  async function carregarAdmin(redesenhar) { const r = await api('/api/separacao/admin'); if (r.ok) { est.admin = r.dados; if (redesenhar !== false && est.sessao && est.sessao.admin) desenhar(); } }
  function painelAdmin() {
    const a = est.admin, saida = h('div');
    const selArm = h('select', { class: 'ped-campo ped-sel', 'aria-label': 'Armazém desta planilha' }, h('option', { value: '03' }, 'Tamboré (03)'), h('option', { value: '01' }, 'Cambuci (01)'), h('option', { value: '' }, 'Vale para os dois'));
    const selModo = h('select', { class: 'ped-campo ped-sel', 'aria-label': 'O que fazer com os endereços atuais' }, h('option', { value: 'trocar_armazem' }, 'Trocar só os endereços deste armazém'), h('option', { value: 'somar' }, 'Somar aos que já existem'), h('option', { value: 'substituir' }, 'Apagar tudo e usar só esta planilha'));
    const campoFixo = h('input', { type: 'text', class: 'ped-campo', value: 'SALA M', maxlength: 40, 'aria-label': 'Local das planilhas sem endereço (Sterigenics)', style: 'max-width:12em' });
    const arq = h('input', { type: 'file', multiple: true, accept: '.xlsx,.csv,.txt,.tsv', 'aria-label': 'Planilhas de endereços (pode escolher várias)', onchange: async (e) => {
      const fs = Array.from(e.target.files || []).slice(0, 6); e.target.value = ''; if (!fs.length) return;
      saida.replaceChildren(); let primeira = true;
      const soComplementa = (f) => /sterigenics|complemento/i.test(f.name); fs.sort((a, b) => (soComplementa(a) ? 1 : 0) - (soComplementa(b) ? 1 : 0)); // a da Sterigenics por último: só completa os lotes sem endereço
      for (const f of fs) { // várias planilhas de uma vez: a 1ª usa o modo escolhido, as outras SOMAM (uma não apaga a outra); cada uma com o armazém do nome do arquivo ou o escolhido
        const arm = fs.length === 1 ? (/cambuci/i.test(f.name) ? '01' : /tambor/i.test(f.name) ? '03' : selArm.value) : (/cambuci/i.test(f.name) ? '01' : /tambor/i.test(f.name) ? '03' : selArm.value);
        if (fs.length === 1) selArm.value = arm;
        const linha = h('div', { class: 'ped-up-linha' }); saida.append(linha);
        const ok = await enviarEnderecos(f, linha, { arm, modo: primeira ? selModo.value : 'somar', fixo: campoFixo.value }); if (ok) primeira = false;
      }
    } });
    return h('details', { class: 'ped-cartao ped-admin', open: est.adminAberto, ontoggle: (e) => { est.adminAberto = e.target.open; if (e.target.open && !est.admin) carregarAdmin(); } },
      h('summary', null, 'Administração (acesso, nomes e endereços)'),
      !a ? h('p', null, 'Carregando…') : [
        h('div', { class: 'grupo' }, h('h3', null, 'Acesso de separação'), h('div', { class: 'linha' }, h('span', null, a.ligado ? 'Ligado: qualquer pessoa que entrar com um nome vê o romaneio.' : 'Desligado: ninguém entra.'),
          h('button', { class: 'ped-btn sec peq', onclick: async () => { await api('/api/separacao/admin', { corpo: { acao: 'ligado', valor: !a.ligado } }); carregarAdmin(); } }, a.ligado ? 'Desligar' : 'Ligar')),
        h('div', { class: 'ped-dica' }, a.pedidosHoje + ' pedido(s) com separação hoje.')),
        h('div', { class: 'grupo' }, h('h3', null, 'Nomes que já entraram'),
          a.logins.length ? h('table', null, h('thead', null, h('tr', null, h('th', null, 'Nome'), h('th', null, 'Último acesso'), h('th', null, ''))),
            h('tbody', null, a.logins.slice().sort((x, y) => String(y.ultimoAcesso).localeCompare(String(x.ultimoAcesso))).map((l) => h('tr', null, h('td', null, l.nome + (l.ativo ? '' : ' (bloqueado)')), h('td', null, l.ultimoAcesso ? fmtHora(l.ultimoAcesso) : '—'),
              h('td', null, h('button', { class: 'ped-btn sec peq', onclick: async () => { await api('/api/separacao/admin', { corpo: { acao: l.ativo ? 'revogar' : 'liberar', id: l.id } }); carregarAdmin(); } }, l.ativo ? 'Bloquear' : 'Liberar')))))) : h('div', { class: 'ped-dica' }, 'Ninguém entrou ainda.')),
        h('div', { class: 'grupo' }, h('h3', null, 'Endereços dos produtos'),
          h('div', { class: 'ped-dica' }, (a.enderecos.produtos || a.enderecos.lotes) ? (a.enderecos.lotes || 0) + ' lotes e ' + (a.enderecos.produtos || 0) + ' produtos com endereço (atualizado em ' + fmtHora(a.enderecos.atualizadoEm) + ').' : 'Nenhuma planilha enviada ainda.'),
          h('div', { class: 'ped-dica' }, 'Envie a planilha (Excel ou CSV). Pode escolher várias de uma vez: a primeira segue a opção abaixo e as outras são somadas. Arquivo com "complemento" ou "sterigenics" no nome só completa os lotes que ainda não têm endereço (a planilha principal sempre vence). O romaneio mostra só o endereço do LOTE (coluna Lote x coluna Local). Lote que não estiver na planilha fica sem endereço. Escolha o armazém abaixo antes de enviar.'),
          h('div', { class: 'linha' }, h('label', null, 'Armazém: '), selArm), h('div', { class: 'linha' }, h('label', null, 'Ao enviar: '), selModo), h('div', { class: 'linha' }, h('label', null, 'Retorno da Sterigenics (sem endereço) fica em: '), campoFixo), arq, saida)]);
  }

  /* ---------- início ---------- */
  async function iniciar() {
    const s = await api('/api/separacao/sessao');
    if (!s.ok) { raiz.replaceChildren(h('div', { class: 'ped-pag' }, h('div', { class: 'ped-erro' }, s.erro))); return; }
    est.sessao = s.dados;
    if (!s.dados.autenticado) return s.dados.ligado ? telaEntrar() : telaDesligada();
    desenhar();
    if (s.dados.admin) carregarAdmin();
    const p = new URL(location.href).searchParams.get('p');
    if (p) buscar(p);
  }
  window.PedidoUI = { focar() { const c = document.getElementById('numero'); if (c && !est.tela) { c.focus({ preventScroll: true }); c.select(); } } }; // o Control chama ao voltar para a aba: o próximo bipe cai no campo
  iniciar();
})();
