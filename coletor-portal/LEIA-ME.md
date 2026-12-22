# Coletor do portal do estoque

Roda **no computador do Victor** (Windows, Google Chrome instalado, Node.js 22.13 ou superior). Não roda no Render e não guarda senha do portal: o login é feito pela pessoa na janela própria do Chrome.

1. Abra o PowerShell nesta pasta (`coletor-portal`) e rode `./configurar-coletor.ps1 -Sc9Url https://sc9-control.onrender.com -AutoStart`. Cole a `PORTAL_INGEST_TOKEN` (Render → sc9-control → Environment) no campo protegido.
2. Rode `./iniciar-coletor.ps1`, faça o login no portal na janela do Chrome e deixe-a aberta.
3. A cada ~100 s aparece, para Cambuci e Tambore, "N pedidos enviados". No SC9, como admin, o rodapé mostra "Portal · Coleta ativa".

A chave e o perfil do Chrome ficam só neste computador (arquivos ignorados pelo Git). Detalhes do servidor: `docs/portal-estoque-integracao.md`.
