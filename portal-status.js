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
      const locais = [['Cambuci', s], ['Tamboré', s.tambore || { connected: false }]];
      const partes = locais.map(([nome, v]) => {
        if (!v.connected) return nome + ': aguardando a primeira coleta';
        const velha = v.stale || Date.now() - Date.parse(v.lidoEm) > 300000;
        return nome + ': ' + (velha ? 'dados desatualizados' : 'coleta ativa') + ' (' + new Date(v.lidoEm).toLocaleTimeString('pt-BR') + ')' + (v.code === 'session_expired' ? ' · faça login de novo no coletor' : '');
      });
      const algumaVelha = locais.some(([, v]) => !v.connected || v.stale || Date.now() - Date.parse(v.lidoEm) > 300000);
      show('Portal · ' + partes.join(' · ') + ' · Atualização automática do Monitor; demais abas mantêm as importações.', algumaVelha);
    } catch { if (banner.style.display !== 'none') show('Sem conexão com o SC9. Não foi possível verificar a atualização do portal.', true); }
  }
  refresh(); setInterval(refresh, 30000);
})();
