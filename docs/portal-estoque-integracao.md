# Painel do portal do estoque no Monitor ao vivo (Cambuci)

O SC9 **recebe** a leitura do painel do estoque; quem **consulta o portal** é o coletor (`collector.js`), que roda num computador autorizado com Google Chrome (repositório do Victor: `Wtvitin/sc9-control`, arquivo `PORTAL-INTEGRATION.md`). O coletor nunca roda no Render e nenhum cookie ou senha do portal vai para o servidor.

## Servidor (este repositório)

- `POST /api/portal/ingest`: só com `Authorization: Bearer <PORTAL_INGEST_TOKEN>` (comparação em tempo constante), JSON até 4 MB, sem compressão. Sem a chave: 401.
- `GET /api/portal/status`: admin ou operador com perfil geral. Mostra `configured`, `connected`, `stale`, `lidoEm`, `pedidos`.
- Sem `PORTAL_INGEST_TOKEN` (mínimo de 32 caracteres) a integração fica desligada e nada muda.
- Com a leitura ativa, o **Monitor ao vivo do Cambuci** usa os marcos do portal (liberação, separação, conferência, NF, expedição). Faturamento e produtos continuam da base importada. O Tamboré não usa o portal.
- Leitura com mais de 5 minutos, erro de sessão ou "desatualizado" aparece sinalizada (faixa no rodapé) e não altera o histórico do dia. A última leitura válida é preservada.
- Objeto no armazenamento: `portal-estoque.json`.

## Ligar e desligar

Ligar: cadastrar `PORTAL_INGEST_TOKEN` (64 caracteres hexadecimais) no Render e a mesma chave no coletor. Desligar: remover a variável e republicar.
