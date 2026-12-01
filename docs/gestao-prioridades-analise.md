# Central de gestão de prioridades — Fase 1: análise (antes de codar)

Base: origin/main 49d28d5 (#167). Branch `feat/gestao-prioridades`.

## O que existe hoje (lido)

| Peça | Arquivo | O que faz |
|---|---|---|
| Pedido de prioridade | `prioridades-store.js` | Lista em `prioridades-vendedoras.json`. Vendedora CRIA (`criar`, com protocolo PRI-AAAAMMDD-NNN, duplicado vira reforço); equipe muda `status`, `assumir`, `interno`. Histórico só cresce (hoje cortado em 60 itens). Status: `recebida, em_analise, aprovada, em_atendimento, concluida, nao_aprovada`. `limpar()` apaga finalizadas com 60 dias. `fecharDespachados()` conclui sozinho ("Sistema") quando o pedido já saiu. |
| Rotas da equipe | `server.js` `/api/prioridades` (GET lista tudo, 20 s de poll, `no-store`; POST status/assumir/interno), `exigir(req,res,["admin","operador"],"ocorrencias")`, `comFila("prioridades-vendedoras")`. |
| Rotas da vendedora | `/api/vendedoras/prioridade` (POST cria), `/api/vendedoras/prioridades` (GET só o dela, `visaoMeu` + `historicoPublico`, sem nome da equipe e sem comentário interno). Limites: `limiteVendedoras`. |
| Painel | `prioridades.html` + `prioridades.js` (463 linhas): abas Solicitações / Avisos / Caixa de entrada / Dashboard / Em risco / Armazéns / Bloqueados / Exportar / Acessos; 5 KPIs clicáveis; tabela com filtros; gaveta (responder, aprovar, assumir, comentário interno, histórico). |
| Vendedora | `vendedoras.js`: "Minhas solicitações", gaveta da solicitação, selo "Resposta nova" (`itensComResposta`, `novosMinhas`), poll de 1 min. |
| Central de solicitações | `solicitacoes-store.js` (+ ui/vend/dashboard): outro assunto (cancelar, transferência...), com `area` (estoque/expedicao/faturamento) e `sla` (minutos para a 1ª resposta), conversa, reabrir, anexos. **Separada** das prioridades: não foi tocada. Reaproveitado dela só `etapaDoRastreio` (etapa do pedido) para sugerir o setor. |
| Perfis/contas | `PERFIS` fixos em `server.js` e lista de checkboxes **dentro de `bundle.js`** (proibido mexer: hash do SC9). Admin cria contas em `/api/usuarios`. `exigir(req,res,papeis,perfil)` / `exigirPerfis`. Quem tem `ocorrencias` (ou admin) já vê TODAS as prioridades. |
| Tráfego | `objLoad` com cache + ETag/304 (#163), `comFila` por objeto, `limiteVendedoras(chave,max,janela)`, `sendCachedSnapshot` (ETag) como modelo. |

## Item do prompt × hoje × falta × como encaixar

| # | Pedido do Arthur | Existe | Falta | Como encaixo sem quebrar |
|---|---|---|---|---|
| 1 | Painel com 9 indicadores clicáveis | 5 KPIs (recebidas hoje, aguardando análise, urgentes, atendimento, concluídas) | os 9 + abrir lista | Faixa nova no topo da aba Solicitações (os 5 KPIs ficam). Contagem vem de `GET /api/gestao/resumo` (ETag/304, poll 60 s só com aba visível). Clique = filtro `grupo` na tabela que já existe. Definição única em `gestao-core.js` (usada pelo servidor e pelo navegador: número e lista nunca divergem). |
| 2 | Receber com campos + destaque de novas + notificação interna | todos os campos (pedido, vendedora, data, motivo, nível, situação do pedido, observação); `novo-fio` (só "chegou agora") | etapa NO MOMENTO do pedido; destaque de "não analisada"; sino | `etapaInicial` gravada na criação (aditivo). Selo "Nova" + linha realçada enquanto `recebida`. Sino com contador (derivado do histórico, sem fila de notificações gravada). |
| 3 | "Encaminhar solicitação" a 6 setores com sugestão | nada | tudo | Ação `encaminhar` + `redistribuir`. Sugestão = função pura sobre `etapaDoRastreio` (decisão humana, confirmação, grava o sugerido x escolhido). |
| 4 | Área do setor | nada | tudo | Aba "Minha fila do setor" + `GET /api/gestao/setor` e `POST /api/gestao/acao` (aceitar, andamento, observação, pendência, finalizar, devolver). Toda ação grava quem + quando. |
| 5 | 11 status | 6 | 5 novos | ver mapeamento abaixo (nada renomeado). |
| 6 | Acompanhamento dos setores, filtros, parado há X | tabela com filtros de nível/status/vendedora/filial/data | setor, responsável, nº do pedido, parado há | Aba "Setores" com os filtros pedidos e coluna "parado há" (do último marco real). |
| 7 | Mensagens por solicitação + notificações | histórico + comentário interno (só equipe) | mensagens com autor/setor, canais | Histórico ganha `setor`/`canal` (aditivos); canais `vendedora` (todos veem) e `setor` (líder + setor). `interno` legado continua só da equipe. Nenhuma mensagem fictícia. |
| 8 | Retorno à vendedora | status, resposta, histórico público | setor responsável, aprovada/recusada, conclusão, situação simples | Objeto `retorno` na `visaoMeu` (sem nomes e sem observações internas). `status` público continua no vocabulário antigo para a tela que está em produção. |
| 9 | 5 indicadores de tempo + prazos configuráveis | SLA fixo só na Central de solicitações | marcos, prazos por prioridade e setor | Marcos em `gestao{}` (com fallback para o histórico real das linhas antigas). Config em `prioridades-gestao.json` (só admin grava). Sem prazo = sem atraso, dito na tela. |
| 10 | Histórico permanente, sem exclusão | histórico só cresce, mas cortado em 60 e `limpar()` apaga com 60 dias | permanência | corte sobe para 400; `limpar()` não apaga linhas que passaram pelo fluxo de gestão; não existe rota de apagar. |
| 11 | 3 perfis | admin/`ocorrencias` (líder de fato) e vendedora | responsável de setor | NÃO dá para criar perfil novo (a lista está dentro do `bundle.js`). Responsável de setor = conta de operador listada em `responsaveis[setor]` na configuração do admin. Quem tem `ocorrencias`/admin é líder. |
| 12 | Regras | — | todas | prioridade não mexe na fila de separação (nenhuma rota escreve no SC9/Protheus); aprovação obrigatória antes do encaminhamento; setor só enxerga o próprio; conclusão exige confirmação + justificativa. |

## Mapeamento dos 11 status (acrescenta, não renomeia)

| Arthur | Valor gravado | Observação |
|---|---|---|
| 1 Nova solicitação | `recebida` (existente) | rótulo do líder "Nova solicitação"; a vendedora continua vendo "Recebida" |
| 2 Aguardando análise do Estoque | `em_analise` (existente) | |
| 3 Aprovada | `aprovada` (existente) | |
| 4 Recusada | `nao_aprovada` (existente) | exige justificativa (já exigia) |
| 5 Aguardando encaminhamento | `aguardando_encaminhamento` (NOVO) + `aprovada` sem setor | o novo é usado quando o setor devolve ao líder |
| 6 Encaminhada ao setor | `encaminhada` (NOVO) | foi para a fila do setor |
| 7 Aguardando aceite do responsável | `aguardando_aceite` (NOVO) | encaminhada para um responsável nomeado |
| 8 Em atendimento | `em_atendimento` (existente) | |
| 9 Com pendência | `com_pendencia` (NOVO) | |
| 10 Aguardando retorno do solicitante | `aguardando_retorno` (NOVO) | a vendedora responde pelo link dela |
| 11 Concluída | `concluida` (existente) | exige confirmação + justificativa de conclusão |

Linhas antigas continuam legíveis: todos os campos novos são opcionais e normalizados com padrão vazio.

## Decisões
- Prazos em **horas corridas** (não há calendário de expediente cadastrado; inventar horário útil seria inventar regra). Documentado na tela.
- Atraso = só onde há prazo configurado para (prioridade × etapa × setor). Relógio para em "aguardando retorno do solicitante".
- WhatsApp/e-mail/rastreio de transportadora: adiados. Só notificação dentro do sistema.
- `fecharDespachados` (conclusão automática ao despachar) continua para linhas SEM setor; em linha já encaminhada ele só avisa no histórico ("pedido despachado: o responsável pode finalizar"), porque conclusão exige confirmação do responsável.

## Resultado da implementação (resumo)
Tudo da tabela acima foi implementado (ver README, seção "Central de gestão de prioridades"). Arquivos novos: `gestao-core.js`, `gestao-servidor.js`, `gestao-ui.js`, testes `gestao-modelo` e `gestao-servidor`. Não feito: e-mail/WhatsApp/transportadora (adiados), horas úteis, perfil nativo de setor (bundle.js intocável).

## Revisão independente do PR #168 (correções na mesma branch)
1. ETag/304 ineficaz: `calculo()` e `porSetor` mudavam com o relógio. Agora só marcos fixos (`desde`, `parado`, `maisAntigaEm`); o navegador conta o tempo. Medido: 0/60 304 antes, 59/60 depois.
2. Teto de 5.000: arquivamento mensal `prioridades-arquivo-AAAA-MM.json` (append) acima de ~4.000, só finalizadas; tempos/consulta leem o arquivo.
3. Perfil `gestao_setor` (só no servidor), concedido ao indicar o responsável; "limitar" deixa só a central; aviso na aba quando há telas do SC9.
4. Retenção de 60 dias passa a arquivar em vez de apagar.
5. `visaoMeu`: quem só reforçou não recebe pergunta, "aguarda você" nem texto da conclusão.
6. Reabrir concluída: limpa o setor, registra no histórico, sai da fila do setor.
7. Histórico acima de 400: eventos antigos vão para o arquivo, fica marcador e o "criado".
8. Concluir sem setor exige `confirmar` + texto.
9. "Concluídas": "Mostrando 300 de N" + "Mostrar mais 300" (`?demais=`).
10. 404 do console: `/videos/capitulos.json` fora do diretório de teste (ignorado).
