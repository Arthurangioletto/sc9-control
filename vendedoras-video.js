/* Cartão "Veja como usar o aplicativo", no topo do Início das vendedoras. Capítulos em /videos/capitulos.json (ver docs/video-vendedoras.md).
 * Leve: fechado não baixa nada; aberto baixa só a lista e a capa (o vídeo só quando ela toca: preload="none").
 * O cartão é UM elemento só, reaproveitado a cada redesenho da página, para o vídeo não voltar ao começo. Textos entram só como textContent. */
(function (root) {
  'use strict';
  const C = root.Central, h = C.h, ic = C.icone;
  const LS = 'sc9v_video', BASE = '/videos/', NOME_MP4 = /^[a-z0-9][a-z0-9-]{0,80}\.mp4$/, NOME_JPG = /^[a-z0-9][a-z0-9-]{0,80}\.jpg$/;
  const lerFechado = () => { try { return root.localStorage.getItem(LS) === '"fechado"'; } catch (x) { return false; } };
  const gravar = (fechado) => { try { root.localStorage.setItem(LS, JSON.stringify(fechado ? 'fechado' : 'aberto')); } catch (x) { /* sem armazenamento: segue sem lembrar */ } };
  let no = null, corpo = null, titulo = null, video = null, rotuloAtual = null, aviso = null, botoes = [], capitulos = [], atual = 0, estado = 'nada', pendente = null;

  // Só o que dá para tocar com segurança: nome simples de arquivo (nada de endereço de fora).
  function validos(m) {
    return (m && Array.isArray(m.capitulos) ? m.capitulos : []).filter((c) => c && typeof c.titulo === 'string' && typeof c.arquivo === 'string' && NOME_MP4.test(c.arquivo));
  }
  function duracaoTxt(s) {
    const t = Math.round(Number(s) || 0); if (t <= 0) return '';
    if (t < 60) return t + '\u00a0s'; // espaço que não quebra a linha entre o número e a unidade
    return Math.floor(t / 60) + '\u00a0min' + (t % 60 ? '\u00a0' + (t % 60) + '\u00a0s' : '');
  }
  function escolher(i, tocar) {
    if (!video || !capitulos[i]) return;
    atual = i; aviso.hidden = true;
    video.src = BASE + capitulos[i].arquivo;
    video.setAttribute('aria-label', 'Vídeo: ' + capitulos[i].titulo + ', capítulo ' + (i + 1) + ' de ' + capitulos.length);
    rotuloAtual.textContent = 'Capítulo ' + (i + 1) + ' de ' + capitulos.length + ': ' + capitulos[i].titulo;
    botoes.forEach((b, n) => { if (n === i) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); });
    if (tocar) { video.removeAttribute('poster'); const p = video.play(); if (p && p.catch) p.catch(() => { /* o aparelho pediu outro toque: ela usa o botão do próprio vídeo */ }); }
  }
  function falhou(texto, repetir) {
    aviso.replaceChildren(ic('alerta'), h('span', { text: texto }), h('button', { id: 'vid-tentar', class: 'btn peq', type: 'button', onclick: repetir }, ic('atualizar'), 'Tentar de novo'));
    aviso.hidden = false;
  }
  function montar(m) {
    const total = capitulos.reduce((s, c) => s + (Number(c.duracao) || 0), 0);
    titulo.textContent = 'Veja como usar o aplicativo' + (total > 0 ? ' (' + duracaoTxt(total) + ')' : '');
    video = h('video', { id: 'vid-player', class: 'vid-player', controls: true, preload: 'none', playsinline: true, poster: NOME_JPG.test(String(m.poster || '')) ? BASE + m.poster : null });
    video.addEventListener('ended', () => { if (atual + 1 < capitulos.length) escolher(atual + 1, true); });
    video.addEventListener('error', () => falhou('Não consegui tocar este vídeo. Confira a internet. O texto abaixo diz a mesma coisa.', () => escolher(atual, true)));
    video.addEventListener('webkitendfullscreen', retomar);
    rotuloAtual = h('p', { class: 'vid-atual', 'aria-live': 'polite' });
    botoes = capitulos.map((c, i) => h('button', { id: 'vid-cap-' + i, class: 'vid-cap', type: 'button', onclick: () => escolher(i, true) },
      h('span', { class: 'vid-n', 'aria-hidden': 'true', text: String(i + 1) }), h('span', { class: 'vid-cap-t', text: c.titulo }), h('small', { text: duracaoTxt(c.duracao) })));
    const texto = h('details', { class: 'vid-texto' }, h('summary', { id: 'vid-texto-resumo' }, 'Ler o vídeo em texto'),
      capitulos.map((c, i) => h('section', null, h('h3', { text: (i + 1) + '. ' + c.titulo }), h('ul', null, (Array.isArray(c.texto) ? c.texto : []).map((t) => h('li', { text: String(t) }))))));
    corpo.replaceChildren(h('p', { class: 'dica', text: 'Tem narração e legenda. Se não quiser ver agora, toque no título para fechar: este aparelho lembra da sua escolha.' }),
      h('div', { class: 'vid-grade' }, h('div', { class: 'vid-quadro' }, video, rotuloAtual),
        capitulos.length > 1 ? h('ol', { class: 'vid-lista', 'aria-label': 'Capítulos do vídeo' }, botoes.map((b) => h('li', null, b))) : null),
      aviso, texto);
    escolher(0, false);
  }
  async function carregar() {
    if (estado === 'carregando' || estado === 'ok') return;
    estado = 'carregando'; aviso.hidden = true;
    corpo.replaceChildren(h('p', { class: 'dica', role: 'status', text: 'Carregando o vídeo…' }), aviso);
    try {
      const r = await root.fetch(BASE + 'capitulos.json', { credentials: 'omit' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const m = await r.json(); capitulos = validos(m);
      if (!capitulos.length) throw new Error('sem capítulos');
      montar(m); estado = 'ok';
    } catch (x) { estado = 'erro'; corpo.replaceChildren(aviso); falhou('Não consegui carregar o vídeo agora.', carregar); }
  }
  function cartao() {
    if (no) return no;
    titulo = h('h2', { class: 'vid-titulo', text: 'Veja como usar o aplicativo' });
    aviso = h('div', { class: 'aviso vid-aviso', role: 'alert', hidden: true });
    corpo = h('div', { class: 'vid-corpo' });
    const aberto = !lerFechado();
    no = h('details', { class: 'card vid-card', open: aberto }, h('summary', { id: 'vid-resumo', class: 'vid-resumo' }, h('span', { class: 'sol-orbe tom-azul', 'aria-hidden': 'true' }, ic('info')), titulo, h('span', { class: 'vid-seta', 'aria-hidden': 'true' })), corpo);
    let antes = aberto; // o "toggle" também dispara sozinho quando o cartão nasce aberto: só grava quando ela muda
    no.addEventListener('toggle', () => {
      if (no.open === antes) return;
      antes = no.open; gravar(!no.open);
      if (no.open) carregar(); else if (video) video.pause();
    });
    if (aberto) carregar();
    return no;
  }
  const telaCheia = () => Boolean(video && ((root.document.fullscreenElement && root.document.fullscreenElement === video) || video.webkitDisplayingFullscreen));
  function retomar() { const f = pendente; pendente = null; if (f) root.setTimeout(f, 0); }
  // Chamado antes de redesenhar a página: com o vídeo em tela cheia, guarda o redesenho para quando ela sair.
  function adiar(redesenho) { if (!telaCheia()) return false; pendente = redesenho; return true; }
  if (root.document && root.document.addEventListener) root.document.addEventListener('fullscreenchange', () => { if (!telaCheia()) retomar(); });
  root.VendVideo = { cartao, adiar, _teste: { validos, duracaoTxt } };
})(window);
