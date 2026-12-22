/* Faixa de resultados do Monitor ao vivo: Separadas / Conferidas / Expedidas de HOJE (peças e pedidos), comparação com ontem até a mesma hora,
   ritmo por hora e funil. Só lê o que o servidor já calcula em /api/dashboard (campo "kpis"); não calcula nada de negócio.
   Não faz consulta própria enquanto o Monitor busca: escuta a resposta do fetch que o Monitor já faz a cada 30 s (cópia da resposta).
   Só consulta sozinho se o Monitor ficar mais de 75 s sem trazer dados (e nunca com a aba oculta). */
(function (root) {
  'use strict';
  const TZ = 'America/Sao_Paulo';
  const CARDS = [
    { id: 'separadas', titulo: 'Separadas', cor: '#9B4B08', tinta: '#FBEFE3' },
    { id: 'conferidas', titulo: 'Conferidas', cor: '#123B7A', tinta: '#E6EEFB' },
    { id: 'expedidas', titulo: 'Expedidas', cor: '#0A7A67', tinta: '#E3F4F0' },
  ];
  const num = (v) => Number(v || 0).toLocaleString('pt-BR', { maximumFractionDigits: 0 });
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const MINUS = '\u2212';
  const fmtHoraSP = new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const horaTxt = (ms) => (Number.isFinite(ms) ? fmtHoraSP.format(new Date(ms)) : '');
  const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  // ---- comparação com ontem ----
  // atual/ontem em número; ontem = null quando não há dado de ontem. Devolve {dir, rotulo}
  function delta(atual, ontem) {
    if (ontem == null || !Number.isFinite(ontem)) return { dir: 'na', rotulo: 'sem dado de ontem', seta: '' };
    if (ontem === 0) return atual > 0 ? { dir: 'up', rotulo: 'novo', seta: '\u25B2' } : { dir: 'flat', rotulo: 'igual', seta: '=' };
    const pct = ((atual - ontem) / ontem) * 100, abs = Math.abs(pct);
    if (abs < 1) return { dir: 'flat', rotulo: 'igual', seta: '=' };
    const t = (abs < 10 ? abs.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : Math.round(abs).toLocaleString('pt-BR')) + '%';
    if (abs < 3) return { dir: 'flat', rotulo: (pct > 0 ? '+' : MINUS) + t, seta: '\u2248' }; // variação pequena: não é alarme nem festa
    return pct > 0 ? { dir: 'up', rotulo: '+' + t, seta: '\u25B2' } : { dir: 'down', rotulo: MINUS + t, seta: '\u25BC' };
  }
  // faixa de horas mostrada no mini-gráfico: do começo do expediente (ou antes, se houve movimento) até o fim do dia útil
  function janela(hoje, ontem, horaAtual) {
    let ini = 24, fim = -1;
    for (let h = 0; h < 24; h++) if ((hoje && hoje[h] > 0) || (ontem && ontem[h] > 0)) { if (h < ini) ini = h; fim = h; }
    ini = Math.min(ini, 6, Math.max(0, horaAtual)); fim = Math.max(fim, Math.min(horaAtual, 23), 19);
    return { ini: Math.max(0, ini), fim: Math.min(23, fim) };
  }
  // passos do funil a partir de kpis.funil (pedidos); separadas/conferidas = quem já passou da etapa
  function passosFunil(f) {
    if (!f) return null;
    const lib = f.liberadas || 0, pc = f.pecas || {};
    const sep = lib - f.aSeparar - f.emSeparacao, conf = sep - f.aConferir, exp = f.expedidas;
    const pct = (n) => (lib > 0 ? Math.round((n / lib) * 100) : 0);
    return [
      { id: 'liberadas', titulo: 'Liberadas', valor: lib, pct: lib > 0 ? 100 : 0, pecas: pc.liberadas, pendentes: null },
      { id: 'separadas', titulo: 'Separadas', valor: sep, pct: pct(sep), pecas: pc.liberadas != null ? pc.liberadas - pc.aSeparar - pc.emSeparacao : null, pendentes: f.aSeparar + f.emSeparacao, pendTxt: `${num(f.aSeparar)} a separar \u00B7 ${num(f.emSeparacao)} em separação`, pendPecas: pc.aSeparar != null ? pc.aSeparar + pc.emSeparacao : null },
      { id: 'conferidas', titulo: 'Conferidas', valor: conf, pct: pct(conf), pecas: pc.liberadas != null ? pc.liberadas - pc.aSeparar - pc.emSeparacao - pc.aConferir : null, pendentes: f.aConferir, pendTxt: 'a conferir', pendPecas: pc.aConferir },
      { id: 'expedidas', titulo: 'Expedidas', valor: exp, pct: pct(exp), pecas: pc.expedidas, pendentes: f.aguardandoExpedicao, pendTxt: 'conferidas, aguardando expedição', pendPecas: pc.aguardandoExpedicao },
    ];
  }
  // fonte dos dados: portal ao vivo, portal desatualizado, ou base importada
  function fonte(d, agora) {
    const p = d && d.portalIntegration;
    if (p && p.configured && p.connected) {
      const idade = Number.isFinite(Date.parse(p.lidoEm)) ? Math.max(0, Math.round((agora - Date.parse(p.lidoEm)) / 60000)) : null;
      if (p.stale) return { tom: 'stale', texto: 'Portal desatualizado' + (idade != null ? ' há ' + (idade >= 60 ? Math.floor(idade / 60) + ' h ' + (idade % 60) + ' min' : idade + ' min') : ''), aviso: 'Os números abaixo são da última leitura do portal e podem estar atrasados.' };
      return { tom: 'live', texto: 'Portal ao vivo', aviso: '' };
    }
    return { tom: 'base', texto: 'Base SC9 importada' + (p && p.configured ? ' · portal ainda sem leitura' : ''), aviso: '' };
  }

  // ---- HTML ----
  function chip(dl, extra) { return `<span class="sc9k-chip ${dl.dir}${extra ? ' ' + extra : ''}">${dl.seta ? `<span aria-hidden="true">${dl.seta}</span> ` : ''}${esc(dl.rotulo)}</span>`; }
  function barras(card, kpis, k) {
    const hoje = kpis.porHora && kpis.porHora[card.id], ontem = kpis.ontemPorHora && kpis.ontemPorHora[card.id], hAtual = kpis.horaAtual;
    if (!hoje) return '';
    const { ini, fim } = janela(hoje, ontem, hAtual);
    let max = 1; for (let h = ini; h <= fim; h++) max = Math.max(max, hoje[h] || 0, (ontem && ontem[h]) || 0);
    let pico = ini; for (let h = ini; h <= fim; h++) if ((hoje[h] || 0) > (hoje[pico] || 0)) pico = h;
    let cols = '';
    for (let h = ini; h <= fim; h++) {
      const f = h > hAtual, hv = hoje[h] || 0, ov = (ontem && ontem[h]) || 0;
      const t = `${String(h).padStart(2, '0')}h \u00B7 hoje ${num(hv)}${ontem ? ' \u00B7 ontem ' + num(ov) : ''} peças`;
      cols += `<span class="sc9k-col${h === hAtual ? ' agora' : ''}${f ? ' futuro' : ''}" title="${esc(t)}">${ontem ? `<i class="o" style="height:${Math.max(ov > 0 ? 4 : 0, Math.round((ov / max) * 100))}%"></i>` : ''}<i class="h" style="height:${f ? 0 : Math.max(hv > 0 ? 4 : 0, Math.round((hv / max) * 100))}%"></i></span>`;
    }
    const rotulos = []; for (let h = ini; h <= fim; h++) if (h % 6 === 0) rotulos.push(h);
    const eixo = rotulos.map((h) => `<span style="grid-column:${h - ini + 1}">${String(h).padStart(2, '0')}h</span>`).join('');
    const aria = (hoje[pico] > 0 ? `Ritmo por hora, em peças: maior volume às ${String(pico).padStart(2, '0')}h, com ${num(hoje[pico])} peças.` : 'Ritmo por hora, em peças: ainda sem registros hoje.') + (ontem ? ' A barra clara é ontem.' : '');
    return `<div class="sc9k-ritmo"><div class="sc9k-cols" role="img" aria-label="${esc(aria)}" style="grid-template-columns:repeat(${fim - ini + 1},minmax(0,1fr))">${cols}</div><div class="sc9k-eixo" aria-hidden="true" style="grid-template-columns:repeat(${fim - ini + 1},minmax(0,1fr))">${eixo}</div></div>`;
  }
  function cartao(card, kpis, d) {
    const k = kpis[card.id];
    const ate = k.ontemAteAgora, total = k.ontemTotal;
    const dPecas = delta(k.pecas, ate ? ate.pecas : null), dPed = delta(k.pedidos, ate ? ate.pedidos : null);
    const semMarco = card.id === 'expedidas' && !k.pecas && !k.pedidos && !(kpis.ontemFonte && kpis.ontemFonte.expedidas) && !(d.portalIntegration && d.portalIntegration.connected);
    const ateTxt = 'ontem até ' + horaTxt(kpis.agora).replace(':', 'h');
    let rodape;
    if (semMarco) rodape = '<p class="sc9k-nota">A base importada só marca expedição pelo bipe da Saída ou pela aba Entrega. Sem bipe hoje.</p>';
    else if (ate) rodape = `<p class="sc9k-ontem"><span>${esc(ateTxt)}: <b>${num(ate.pecas)}</b> peças \u00B7 <b>${num(ate.pedidos)}</b> pedidos</span>${total ? `<span class="sc9k-tot">ontem, dia todo: ${num(total.pecas)} peças</span>` : ''}</p>`;
    else if (total) rodape = `<p class="sc9k-ontem">Ontem (dia todo): <b>${num(total.pecas)}</b> peças${total.pedidos != null ? ` \u00B7 <b>${num(total.pedidos)}</b> pedidos` : ''}<span class="sc9k-tot"> \u00B7 sem detalhe por hora</span></p>`;
    else rodape = '<p class="sc9k-ontem sem">Sem registro de ontem para comparar.</p>';
    return `<article class="sc9k-card" style="--k:${card.cor};--kt:${card.tinta}" aria-label="${esc(card.titulo)} hoje">
<header><h3>${esc(card.titulo)} <span class="sc9k-hoje">hoje</span></h3>${semMarco ? '' : chip(dPecas)}</header>
<p class="sc9k-big"><strong>${num(k.pecas)}</strong><span>peças</span></p>
<div class="sc9k-linha sec"><p class="sc9k-ped"><strong>${num(k.pedidos)}</strong> pedidos</p>${semMarco ? '' : chip(dPed, 'sm')}</div>
${semMarco ? '' : barras(card, kpis, k)}
${rodape}
</article>`;
  }
  function funilHtml(kpis) {
    const passos = passosFunil(kpis.funil);
    if (!passos) return '';
    const itens = passos.map((p, i) => `<li class="sc9k-passo ${p.id}">
<span class="n">${esc(p.titulo)}</span><strong>${num(p.valor)}</strong>${p.id === 'liberadas' ? '<span class="p">no fluxo</span>' : `<span class="p">${p.pct}%</span>`}
<span class="b" aria-hidden="true"><i style="width:${p.pct}%"></i></span>
${p.pendentes != null ? `<span class="pend" title="${p.pendPecas != null ? esc(num(p.pendPecas) + ' peças') : ''}"><b>${num(p.pendentes)}</b> pendentes <small>${esc(p.pendTxt)}</small></span>` : `<span class="pend neutro">${p.pecas != null ? esc(num(p.pecas)) + ' peças' : ''}</span>`}
</li>`).join('');
    return `<section class="sc9k-funil" aria-label="Funil do dia"><header><h3>Funil do dia</h3><p>Pedidos no fluxo: fila de qualquer dia + expedidos hoje. Os cartões acima contam o que foi concluído hoje.</p></header><ol>${itens}</ol></section>`;
  }
  function alertasHtml(d) {
    const s = d.sla; if (!s) return '';
    const itens = [[s.separarEstourado, 'na separação'], [s.conferirEstourado, 'na conferência'], [s.expedicaoEstourado, 'até a expedição'], [s.faturarEstourado, 'no faturamento'], [d.atrasados, 'atrasados pela regra SC9']].filter(([n]) => n > 0);
    if (!itens.length) return '<p class="sc9k-alertas ok">Nenhum pedido acima do prazo.</p>';
    return `<p class="sc9k-alertas"><span class="t">Atenção, acima do prazo:</span> ${itens.map(([n, t]) => `<span class="a"><b>${num(n)}</b> ${esc(t)}</span>`).join('')}<a href="#" data-sc9k="prioridades">Ver prioridades</a></p>`;
  }
  // estado: { dados, erro, carregando, agora }
  function render(estado) {
    const d = estado.dados, agora = estado.agora || Date.now();
    if (!d && estado.erro) return `<section class="sc9k erro" role="alert"><div class="sc9k-msg"><strong>Não foi possível carregar os resultados de hoje.</strong><p>${esc(estado.erro)}</p><button type="button" class="sc9k-btn" data-sc9k="tentar">Tentar de novo</button></div></section>`;
    if (!d) return '<section class="sc9k carregando" aria-busy="true" aria-label="Carregando resultados de hoje"><div class="sc9k-cards">' + CARDS.map(() => '<article class="sc9k-card sk"><i></i><i></i><i></i></article>').join('') + '</div></section>';
    const nome = d.armazem === 'Tambore' ? 'Tamboré' : 'Cambuci';
    if (!d.kpis || !d.savedAt) return `<section class="sc9k vazio"><div class="sc9k-msg"><strong>Resultados de hoje · ${nome}</strong><p>${d.savedAt ? 'Esta consulta ainda não traz os resultados do dia.' : 'Aguardando a primeira base SC9 deste armazém. Quando ela chegar, aqui aparecem peças e pedidos separados, conferidos e expedidos hoje.'}</p></div></section>`;
    const f = fonte(d, agora), atual = estado.erro ? `Falha ao atualizar · mantendo a consulta das ${horaTxt(Date.parse(d.atualizadoEm))}` : '';
    const hora = horaTxt(Date.parse(d.atualizadoEm));
    return `<section class="sc9k${f.tom === 'stale' ? ' desatualizado' : ''}" aria-label="Resultados de hoje no ${nome}">
<header class="sc9k-topo"><h2>Resultados de hoje <span>${nome}</span></h2><p>${atual ? `<span class="sc9k-fonte stale"><i></i>${esc(atual)}</span>` : `<span class="sc9k-fonte ${f.tom}"><i></i>${esc(f.texto)}</span>`}${hora && !atual ? `<span class="sc9k-hora">atualizado às ${esc(hora)}</span>` : ''}</p></header>
${f.aviso ? `<p class="sc9k-aviso" role="status">${esc(f.aviso)}</p>` : ''}
<div class="sc9k-cards">${CARDS.map((c) => cartao(c, d.kpis, d)).join('')}</div>
${funilHtml(d.kpis)}
${alertasHtml(d)}
</section>`;
  }

  // Variante compacta para o Modo TV (tela cheia de painel): 3 números grandes + uma linha de funil; sem gráficos
  function renderTV(estado, escuro) {
    const d = estado.dados, agora = estado.agora || Date.now();
    const cls = 'sc9k tv' + (escuro ? ' escuro' : '');
    if (!d || !d.kpis || !d.savedAt) return `<section class="${cls}" aria-label="Resultados de hoje"><p class="sc9k-tv-vazio">${d ? 'Resultados de hoje: aguardando a base SC9.' : estado.erro ? 'Resultados de hoje indisponíveis no momento.' : 'Carregando resultados de hoje…'}</p></section>`;
    const f = fonte(d, agora), kpis = d.kpis;
    const tiles = CARDS.map((c) => {
      const k = kpis[c.id], ate = k.ontemAteAgora, dl = delta(k.pecas, ate ? ate.pecas : null);
      const semMarco = c.id === 'expedidas' && !k.pecas && !k.pedidos && !(kpis.ontemFonte && kpis.ontemFonte.expedidas) && !(d.portalIntegration && d.portalIntegration.connected);
      return `<div class="sc9k-tile" style="--k:${c.cor}"><p class="l">${esc(c.titulo)} hoje</p><p class="v"><strong>${num(k.pecas)}</strong><span>peças</span></p><p class="r"><b>${num(k.pedidos)}</b> pedidos${semMarco ? '' : ' ' + chip(dl, 'sm')}</p><p class="o">${semMarco ? 'sem marco de expedição na base importada' : ate ? 'ontem até ' + esc(horaTxt(kpis.agora).replace(':', 'h')) + ': ' + num(ate.pecas) + ' peças \u00B7 ' + num(ate.pedidos) + ' pedidos' : 'sem dado de ontem'}</p></div>`;
    }).join('');
    const p = passosFunil(kpis.funil);
    const funil = p ? `<p class="sc9k-tv-funil"><span><b>${num(p[0].valor)}</b> liberadas</span> \u203A <span><b>${num(p[1].valor)}</b> separadas <small>(${num(p[1].pendentes)} pendentes)</small></span> \u203A <span><b>${num(p[2].valor)}</b> conferidas <small>(${num(p[2].pendentes)} pendentes)</small></span> \u203A <span><b>${num(p[3].valor)}</b> expedidas <small>(${num(p[3].pendentes)} aguardando)</small></span></p>` : '';
    return `<section class="${cls}${f.tom === 'stale' ? ' desatualizado' : ''}" aria-label="Resultados de hoje">${f.tom === 'stale' ? `<p class="sc9k-aviso" role="status">${esc(f.texto)}. Números da última leitura.</p>` : ''}<div class="sc9k-tv-cards">${tiles}</div>${funil}</section>`;
  }

  const CSS = `
.sc9k{--ink:var(--sc9-ink,#14233d);--mut:var(--sc9-muted,#4f587a);--dim:var(--sc9-dim,#5c6788);--pn:var(--sc9-panel,#fff);--pn2:var(--sc9-panel2,#f1f3f9);--bd:var(--sc9-border-soft,#e5e9f3);--bd2:var(--sc9-border,#d3daea);--ac:var(--sc9-accent,#123b7a);color:var(--ink);font-family:inherit;display:block;margin:0 0 4px}
.sc9k *{box-sizing:border-box}.sc9k :where(h2,h3,p,ol){margin:0;padding:0}.sc9k ol{list-style:none}
.sc9k-topo{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:6px 16px;margin:0 2px 10px}
.sc9k-topo h2{font-size:16px;font-weight:700;letter-spacing:-.01em}.sc9k-topo h2 span{color:var(--mut);font-weight:600}
.sc9k-topo p{display:flex;flex-wrap:wrap;gap:6px 14px;align-items:center;font-size:12px;color:var(--mut)}
.sc9k-fonte{display:inline-flex;align-items:center;gap:6px;font-weight:600}.sc9k-fonte i{width:8px;height:8px;border-radius:50%;background:#7b86a8}
.sc9k-fonte.live{color:#066a5a}.sc9k-fonte.live i{background:#0a8571;box-shadow:0 0 0 3px #0a857122}.sc9k-fonte.stale{color:#8a4207}.sc9k-fonte.stale i{background:#c9690d}
.sc9k-aviso{margin:0 2px 10px;padding:8px 12px;border-radius:10px;background:#fdf1e3;color:#6f3505;font-size:13px;font-weight:600;border:1px solid #f0d3aa}
.sc9k-cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
.sc9k-card{position:relative;background:var(--pn);border:1px solid var(--bd2);border-radius:14px;padding:16px 18px 14px;box-shadow:0 2px 6px #12234a0a;min-width:0;overflow:hidden}
.sc9k-card::before{content:"";position:absolute;inset:0 0 auto 0;height:5px;background:var(--k)}
.sc9k.desatualizado .sc9k-card::before{background:repeating-linear-gradient(135deg,var(--k) 0 8px,#fff 8px 12px)}
.sc9k.desatualizado .sc9k-big strong{color:var(--mut)}
.sc9k-card header{display:flex;justify-content:space-between;align-items:baseline;gap:8px}
.sc9k-card h3{font-size:15px;font-weight:800;color:var(--k);letter-spacing:.03em;text-transform:uppercase}
.sc9k-hoje{font-size:12px;font-weight:600;color:var(--dim);letter-spacing:0;text-transform:none;margin-left:4px}
.sc9k-card header{align-items:center;min-height:30px}
.sc9k-linha{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}.sc9k-linha.sec{margin-top:2px}
.sc9k-big{display:flex;align-items:baseline;gap:8px;min-width:0}
.sc9k-big{margin-top:2px}.sc9k-big strong{font-size:clamp(40px,4.2vw,64px);line-height:1.05;font-weight:800;letter-spacing:-.035em;font-variant-numeric:tabular-nums}
.sc9k-big span{font-size:15px;font-weight:600;color:var(--mut)}
.sc9k-ped{font-size:16px;color:var(--mut);font-weight:600}.sc9k-ped strong{font-size:22px;color:var(--ink);font-weight:800;font-variant-numeric:tabular-nums;letter-spacing:-.02em}
.sc9k-chip{display:inline-flex;align-items:center;gap:3px;border-radius:999px;padding:4px 11px;font-size:14px;font-weight:800;white-space:nowrap;font-variant-numeric:tabular-nums;color:#4f587a;background:#eef1f8}
.sc9k-chip.sm{font-size:12.5px;padding:2px 9px;font-weight:700}
.sc9k-chip.flat{background:#eef1f8;color:#4f587a;font-weight:700}.sc9k-chip.up{color:#066a5a;background:#e3f4f0}.sc9k-chip.down{color:#a3271a;background:#fbe9e6}.sc9k-chip.na{font-weight:600;font-size:12px;color:#5c6788}
.sc9k-ritmo{margin-top:12px}
.sc9k-cols{display:grid;gap:3px;height:54px;align-items:end}
.sc9k-col{position:relative;display:block;height:100%;min-width:0}
.sc9k-col i{position:absolute;bottom:0;border-radius:3px 3px 0 0}
.sc9k-col .o{left:0;right:0;background:#dfe4f1}.sc9k-col .h{left:18%;right:18%;background:var(--k)}
.sc9k-col.futuro::after{content:"";position:absolute;left:0;right:0;bottom:0;height:2px;background:#e5e9f3;border-radius:2px}
.sc9k-col.agora{outline:2px solid var(--k);outline-offset:1px;border-radius:3px}
.sc9k-eixo{display:grid;gap:3px;margin-top:4px;font-size:11px;color:var(--dim);font-variant-numeric:tabular-nums}.sc9k-eixo span{white-space:nowrap}
.sc9k-ontem{margin-top:10px;padding-top:9px;border-top:1px dashed var(--bd2);font-size:13px;color:var(--mut)}.sc9k-ontem{display:flex;flex-direction:column;gap:2px}.sc9k-ontem b{color:var(--ink);font-variant-numeric:tabular-nums}.sc9k-tot{color:var(--dim);font-size:12.5px}
.sc9k-nota{margin-top:10px;padding-top:9px;border-top:1px dashed var(--bd2);font-size:12.5px;color:var(--mut);line-height:1.45}
.sc9k-funil{margin-top:12px;background:var(--pn);border:1px solid var(--bd2);border-radius:14px;padding:14px 18px 16px}
.sc9k-funil header{display:flex;flex-wrap:wrap;gap:2px 14px;align-items:baseline;margin-bottom:10px}.sc9k-funil h3{font-size:15px;font-weight:700}.sc9k-funil header p{font-size:12px;color:var(--dim)}
.sc9k-funil ol{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}
.sc9k-passo{position:relative;display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 8px;align-content:flex-start;padding:10px 12px;border-radius:10px;background:var(--pn2)}
.sc9k-passo:not(:last-child)::after{content:"\\203A";position:absolute;right:-11px;top:50%;transform:translateY(-50%);font-size:22px;line-height:1;color:var(--dim);z-index:1}
.sc9k-passo .n{flex:1 0 100%;font-size:13px;font-weight:700;color:var(--mut)}.sc9k-passo strong{font-size:28px;font-weight:800;letter-spacing:-.03em;font-variant-numeric:tabular-nums;line-height:1.1}
.sc9k-passo .p{font-size:13px;font-weight:700;color:var(--mut)}
.sc9k-passo .b{flex:1 0 100%;height:6px;border-radius:6px;background:#dfe4f1;overflow:hidden;margin:6px 0 4px}.sc9k-passo .b i{display:block;height:100%;border-radius:6px;background:var(--ac)}
.sc9k-passo.separadas .b i{background:#9b4b08}.sc9k-passo.conferidas .b i{background:#123b7a}.sc9k-passo.expedidas .b i{background:#0a7a67}.sc9k-passo.liberadas .b i{background:#7b86a8}
.sc9k-passo .pend{flex:1 0 100%;font-size:13px;color:var(--mut)}.sc9k-passo .pend b{color:var(--ink);font-variant-numeric:tabular-nums}.sc9k-passo .pend small{display:block;font-size:12px;color:var(--dim)}.sc9k-passo .pend.neutro{color:var(--dim)}
.sc9k-alertas{margin:10px 2px 2px;display:flex;flex-wrap:wrap;gap:4px 14px;align-items:center;font-size:13px;color:var(--mut)}
.sc9k-alertas .t{font-weight:700;color:#6f3505}.sc9k-alertas .a{display:inline-flex;gap:4px;align-items:baseline}.sc9k-alertas .a::before{content:"";width:7px;height:7px;border-radius:50%;background:#c9690d;align-self:center}.sc9k-alertas .a b{color:var(--ink);font-variant-numeric:tabular-nums}
.sc9k-alertas a{margin-left:auto;color:var(--ac);font-weight:700;text-decoration:none}.sc9k-alertas a:hover{text-decoration:underline}.sc9k-alertas.ok{color:#066a5a;font-weight:600}
.sc9k a:focus-visible,.sc9k-btn:focus-visible{outline:2px solid var(--ac);outline-offset:2px;border-radius:4px}
.sc9k-msg{background:var(--pn);border:1px dashed var(--bd2);border-radius:14px;padding:22px;text-align:center}.sc9k-msg strong{display:block;font-size:15px;margin-bottom:4px}.sc9k-msg p{font-size:13px;color:var(--mut);max-width:60ch;margin:0 auto}
.sc9k.erro .sc9k-msg{border-color:#e9b3ab;background:#fdf3f1}.sc9k-btn{margin-top:12px;font:inherit;font-size:13px;font-weight:700;color:#fff;background:var(--ac);border:0;border-radius:9px;padding:8px 16px;cursor:pointer;min-height:36px}
.sc9k-card.sk{min-height:210px}.sc9k-card.sk i{display:block;height:16px;border-radius:8px;margin:14px 0;background:linear-gradient(90deg,#f1f3f9,#e4e8f3,#f1f3f9);background-size:200% 100%;animation:sc9k-sk 1.4s linear infinite}.sc9k-card.sk i:nth-child(1){width:40%}.sc9k-card.sk i:nth-child(2){width:70%;height:34px}.sc9k-card.sk i:nth-child(3){width:90%;height:44px}

.sc9k.tv{margin:0 0 20px}.sc9k-tv-cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}
.sc9k-tile{background:var(--pn);border:1px solid var(--bd2);border-radius:24px;padding:18px 24px 14px;box-shadow:inset 0 6px 0 var(--k);min-width:0}
.sc9k-tile .l{font-size:18px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;color:var(--k)}
.sc9k-tile .v{display:flex;align-items:baseline;gap:10px}.sc9k-tile .v strong{font-size:clamp(56px,5.6vw,104px);line-height:1.05;font-weight:800;letter-spacing:-.04em;font-variant-numeric:tabular-nums}.sc9k-tile .v span{font-size:20px;font-weight:600;color:var(--mut)}
.sc9k-tile .r{font-size:22px;font-weight:600;color:var(--mut);display:flex;align-items:center;gap:12px;flex-wrap:wrap}.sc9k-tile .r b{font-size:30px;color:var(--ink);font-variant-numeric:tabular-nums}.sc9k-tile .r .sc9k-chip{font-size:18px;padding:3px 12px}
.sc9k-tile .o{margin-top:4px;font-size:16px;color:var(--dim)}
.sc9k-tv-funil{margin-top:12px;font-size:20px;color:var(--mut);display:flex;flex-wrap:wrap;gap:4px 14px;align-items:baseline}.sc9k-tv-funil b{color:var(--ink);font-size:26px;font-variant-numeric:tabular-nums}.sc9k-tv-funil small{font-size:16px;color:var(--dim)}
.sc9k-tv-vazio{font-size:18px;color:var(--mut)}
.sc9k.tv.escuro{--ink:#f5f7ff;--mut:#aab2d6;--dim:#8b93bc;--pn:#0f1330;--pn2:#161b40;--bd2:#232a52;--bd:#232a52}
.sc9k.tv.escuro .sc9k-tile:nth-child(1) .l{color:#f0a25a}.sc9k.tv.escuro .sc9k-tile:nth-child(2) .l{color:#8db4f5}.sc9k.tv.escuro .sc9k-tile:nth-child(3) .l{color:#3fd1b3}
.sc9k.tv.escuro .sc9k-chip{background:#1b2145;color:#cfd5f3}.sc9k.tv.escuro .sc9k-chip.up{color:#5fe0c4;background:#0e3a35}.sc9k.tv.escuro .sc9k-chip.down{color:#ff9a8c;background:#46201d}
@media (max-width:1100px){.sc9k-tv-cards{grid-template-columns:1fr}.sc9k-tile .v strong{font-size:56px}}
@keyframes sc9k-sk{to{background-position:-200% 0}}
@media (prefers-reduced-motion:reduce){.sc9k-card.sk i{animation:none}.sc9k *{transition:none!important}}
@media (min-width:1700px){.sc9k-big strong{font-size:72px}.sc9k-card h3{font-size:17px}.sc9k-cols{height:64px}.sc9k-ontem,.sc9k-ped{font-size:15px}.sc9k-passo strong{font-size:34px}}
@media (max-width:1100px){.sc9k-cards{grid-template-columns:1fr}.sc9k-card{padding-bottom:12px}.sc9k-funil ol{grid-template-columns:repeat(2,minmax(0,1fr))}.sc9k-passo:not(:last-child)::after{display:none}}
@media (max-width:520px){.sc9k-big strong{font-size:46px}.sc9k-card{padding:14px 14px 12px}.sc9k-cols{height:46px}.sc9k-topo h2{font-size:15px}.sc9k-funil{padding:12px 12px 14px}.sc9k-funil ol{gap:8px}.sc9k-passo{padding:9px 10px}.sc9k-passo strong{font-size:24px}.sc9k-alertas a{margin-left:0;flex:1 0 100%}}`;

  const api = { delta, janela, passosFunil, fonte, render, renderTV, CSS, num };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SC9MonitorKpis = api;
  if (typeof document === 'undefined' || !root.document || root.__SC9_KPIS_MANUAL) return;

  // ---------------- navegador ----------------
  const SEL = '[role="tablist"][aria-label="Armazém do Monitor ao vivo"]';
  const cache = { Cambuci: null, Tambore: null }; // última resposta por armazém: trocar de aba mostra o último valor na hora
  const estado = { erro: '', nome: '' };
  let strip = null, tv = null, raf = 0, ultimaMs = 0, timer = 0, vistoDesde = 0;
  const style = document.createElement('style'); style.id = 'sc9-kpis-css'; style.textContent = CSS; document.head.appendChild(style);

  function armazemAtivo(tl) {
    const b = tl.querySelector('[role="tab"][aria-selected="true"]');
    return b && semAcento(b.textContent).indexOf('tambor') === 0 ? 'Tambore' : 'Cambuci';
  }
  function desenhar() {
    const tl = document.querySelector(SEL);
    if (!tl) { vistoDesde = 0; if (strip) { strip.remove(); strip = null; } if (tv) { tv.remove(); tv = null; } return; }
    if (!vistoDesde) vistoDesde = Date.now();
    if (!strip) { strip = document.createElement('div'); strip.id = 'sc9-monitor-kpis'; strip.addEventListener('click', aoClicar); }
    if (strip.previousElementSibling !== tl) tl.after(strip);
    const arm = armazemAtivo(tl), dados = cache[arm];
    // armazém trocado e ainda sem resposta dele: esqueleto; resposta de outro armazém nunca aparece
    const html = render({ dados: dados && dados.armazem === arm ? dados : null, erro: estado.erro && estado.arm === arm ? estado.erro : '', agora: Date.now() });
    if (strip.__html !== html) { strip.innerHTML = html; strip.__html = html; }
    desenharTV(arm, dados);
  }
  // Modo TV (tela cheia do bundle): a faixa compacta entra logo abaixo do cabeçalho do painel de TV
  function desenharTV(arm, dados) {
    const cab = document.querySelector('div.fixed.inset-0.z-50.flex.flex-col > div.border-b.pb-5');
    if (!cab) { if (tv) { tv.remove(); tv = null; } return; }
    if (!tv) { tv = document.createElement('div'); tv.id = 'sc9-monitor-kpis-tv'; }
    if (tv.previousElementSibling !== cab) cab.after(tv);
    let escuro = false; try { escuro = root.localStorage.getItem('sc9_tv_tema') === 'escuro'; } catch (_) { /* tema claro */ }
    const html = renderTV({ dados: dados && dados.armazem === arm ? dados : null, erro: estado.erro && estado.arm === arm ? estado.erro : '', agora: Date.now() }, escuro);
    if (tv.__html !== html) { tv.innerHTML = html; tv.__html = html; }
  }
  const agendar = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; desenhar(); }); };
  function aoClicar(ev) {
    const a = ev.target.closest('[data-sc9k]'); if (!a) return;
    ev.preventDefault();
    if (a.dataset.sc9k === 'tentar') buscar(true);
    else if (a.dataset.sc9k === 'prioridades') {
      const alvo = Array.from(document.querySelectorAll('h2,h3')).find((e) => /Prioridades da opera/.test(e.textContent));
      if (alvo) alvo.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    }
  }
  function recebeu(url, dados) {
    const arm = /armazem=Tambore/i.test(url) ? 'Tambore' : 'Cambuci';
    cache[arm] = dados && typeof dados === 'object' ? dados : null; estado.erro = ''; ultimaMs = Date.now(); agendar();
  }
  function falhou(url, msg) { estado.arm = /armazem=Tambore/i.test(url) ? 'Tambore' : 'Cambuci'; estado.erro = msg; agendar(); }
  // escuta o fetch do Monitor (uma cópia da resposta); não muda nada para quem chamou
  const fetchOriginal = root.fetch && root.fetch.bind(root);
  if (fetchOriginal) root.fetch = function (entrada, opcoes) {
    const p = fetchOriginal(entrada, opcoes);
    try {
      const url = typeof entrada === 'string' ? entrada : (entrada && entrada.url) || '';
      if (/^(https?:\/\/[^/]+)?\/api\/dashboard(\?|$)/.test(url)) {
        p.then((r) => {
          if (r.status === 401 || r.status === 403) { cache.Cambuci = cache.Tambore = null; if (strip) { strip.remove(); strip = null; } return; }
          if (!r.ok) { falhou(url, 'Servidor respondeu ' + r.status + '.'); return; }
          r.clone().json().then((d) => recebeu(url, d), () => falhou(url, 'Resposta inválida do servidor.'));
        }, () => falhou(url, 'Sem conexão com o servidor.'));
      }
    } catch (_) { /* nunca atrapalha o fetch original */ }
    return p;
  };
  // consulta própria só como reserva: Monitor aberto, aba visível e nenhum dado novo por 75 s (o Monitor consulta a cada 30 s)
  let buscando = false;
  async function buscar(forcar) {
    const tl = document.querySelector(SEL);
    if (!tl || document.hidden || buscando || !fetchOriginal) return;
    if (!forcar && (Date.now() - ultimaMs < 75000 || Date.now() - vistoDesde < 10000)) return; // recém-aberto: o próprio Monitor está consultando
    buscando = true;
    try { await root.fetch('/api/dashboard' + (armazemAtivo(tl) === 'Tambore' ? '?armazem=Tambore' : ''), { cache: 'no-store', signal: AbortSignal.timeout(10000) }); } catch (_) { /* falhou() já tratou */ } finally { buscando = false; }
  }
  function ciclo() {
    clearTimeout(timer); timer = 0;
    if (document.hidden) return;
    desenhar(); // também atualiza "portal desatualizado há N min"
    buscar(false);
    timer = setTimeout(ciclo, 30000);
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) { clearTimeout(timer); timer = 0; } else ciclo(); });
  new MutationObserver(agendar).observe(document.body, { childList: true, subtree: true });
  ciclo();
})(typeof window === 'object' ? window : globalThis);
