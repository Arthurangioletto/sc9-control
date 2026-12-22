(() => {
  const banner = document.createElement('div');
  banner.setAttribute('role', 'status');
  banner.style.cssText = 'display:none;position:fixed;bottom:0;left:0;right:0;z-index:9999;padding:9px 18px;font:13px system-ui;background:#15263c;color:#d9eaff;border-top:1px solid #304763';
  document.body.prepend(banner);
  const show = (message, stale) => { banner.textContent = message; banner.style.display = 'block'; banner.style.background = stale ? '#493514' : '#15263c'; };
  let timer = null, inFlight = false, failures = 0, lastMessage = "";
  function schedule(ms) {
    clearTimeout(timer); timer = null;
    if (!document.hidden) timer = setTimeout(refresh, ms);
  }
  async function refresh() {
    clearTimeout(timer); timer = null;
    if (document.hidden || inFlight) return;
    inFlight = true;
    let nextMs = 60000;
    try {
      const r = await fetch('/api/portal/status', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (r.status === 401 || r.status === 403) { banner.style.display = 'none'; lastMessage = ''; failures = 0; return; }
      if (!r.ok) throw Error('status indisponível');
      const s = await r.json();
      failures = 0;
      if (!s.configured) { banner.style.display = 'none'; lastMessage = ''; return; }
      const locais = [['Cambuci', s], ['Tamboré', s.tambore || { connected: false }]];
      const partes = locais.map(([nome, v]) => {
        if (!v.connected) return nome + ': aguardando a primeira coleta';
        const velha = v.stale || Date.now() - Date.parse(v.lidoEm) > 300000;
        return nome + ': ' + (velha ? 'dados desatualizados' : 'coleta ativa') + ' (' + new Date(v.lidoEm).toLocaleTimeString('pt-BR') + ')' + (v.code === 'session_expired' ? ' · faça login de novo no coletor' : '');
      });
      const algumaVelha = locais.some(([, v]) => !v.connected || v.stale || Date.now() - Date.parse(v.lidoEm) > 300000);
      lastMessage = 'Portal · ' + partes.join(' · ') + ' · Atualização automática do Monitor; demais abas mantêm as importações.';
      show(lastMessage, algumaVelha);
    } catch {
      failures++;
      nextMs = Math.min(120000, 30000 * 2 ** Math.min(failures - 1, 2));
      if (lastMessage) show('Sem conexão com o SC9 · Último estado confirmado: ' + lastMessage, true);
      else if (banner.style.display !== 'none') show('Sem conexão com o SC9. Não foi possível verificar a atualização do portal.', true);
    } finally { inFlight = false; schedule(nextMs); }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { clearTimeout(timer); timer = null; }
    else refresh();
  });
  refresh();
})();
