(() => {
  const banner = document.createElement('div');
  banner.setAttribute('role', 'status');
  banner.style.cssText = 'display:none;position:fixed;bottom:0;left:0;right:0;z-index:9999;padding:9px 18px;font:13px system-ui;background:#15263c;color:#d9eaff;border-top:1px solid #304763';
  document.body.prepend(banner);
  const show = (message, stale) => { banner.textContent = message; banner.style.display = 'block'; banner.style.background = stale ? '#493514' : '#15263c'; };
  async function refresh() {
    try {
      const r = await fetch('/api/portal/status', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (r.status === 401 || r.status === 403) { banner.style.display = 'none'; return; }
      if (!r.ok) throw Error('status indisponível');
      const s = await r.json();
      if (!s.configured) { banner.style.display = 'none'; return; }
      if (!s.connected) { show(s.code === 'session_expired' ? 'Portal: faça login na janela do coletor para iniciar.' : 'Portal do estoque: aguardando a primeira coleta. Dados importados continuam disponíveis.', true); return; }
      s.stale = s.stale || Date.now() - Date.parse(s.lidoEm) > 300000;
      const when = new Date(s.lidoEm).toLocaleString('pt-BR');
      show('Portal · Filial 01 / Armazém 01 · ' + (s.stale ? 'Dados desatualizados' : 'Coleta ativa') + ' · Leitura: ' + when + (s.code === 'session_expired' ? ' · Faça login novamente no coletor.' : '') + ' · Atualização automática do dashboard; demais abas mantêm as importações.', s.stale);
    } catch { if (banner.style.display !== 'none') show('Sem conexão com o SC9. Não foi possível verificar a atualização do portal.', true); }
  }
  refresh(); setInterval(refresh, 30000);
})();
