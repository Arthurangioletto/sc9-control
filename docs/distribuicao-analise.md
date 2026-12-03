# Distribuição de pedidos por separador: análise e parecer

Pedido do líder logístico: bipar todos os pedidos do dia, escolher os separadores presentes e dividir os pedidos entre eles, de forma equilibrada (peças, linhas e prioridade), vinculando cada pedido a um separador para responder "com quem está o pedido?". Os grupos com urgência (Retira, Brasil e São Paulo) precisam sair até as 18h. Uso e regras: seção "Distribuição de pedidos por separador" do README.

## 1. Onde encaixa

- O `bundle.js` não pode ser alterado (o teste de hash prova que o SC9 não muda), então **não há aba nova no menu do SC9**. A solução é uma página própria, `/distribuicao.html`, no mesmo padrão do Fechamento do dia (login próprio, CSP própria, `central-ui.js` e `central.css`), com atalhos na Expedição, na Central de prioridades e na tela "Separador do dia".
- No servidor é um módulo com injeção de dependências (modelo de `gestao-servidor.js`), ligado por um único gancho de rota em `server.js`. Todas as mudanças em arquivos existentes são aditivas.

## 2. Dados que o sistema já tem (nada novo para coletar)

| Necessidade | De onde vem |
|---|---|
| Pedido, linhas, peças, armazém, cliente | snapshot do SC9 (`orders`: `pedido`, `itens`, `qt`, `armazem`, `nome`) |
| Etapa e histórico do pedido | rastreio já existente (`montarRastreio`) |
| Prioridade (Retira 04/02/03, Brasil, São Paulo) | transportadora do SC5 (`sc5PorPedido`) traduzida por `nomeTransportadora` (2 Brasil, 4 Retira 01, 5 Retira 02, 6 Retira 03, 7 Retira 04, 10023 São Paulo) |
| Bloqueio de crédito/estoque | `bloqueioPorPedido` |
| Quem separou e quando | `itens`: separador, fim da separação, peças (base da produtividade e do "planejado × feito") |

A única informação nova é o **vínculo** pedido → separador, gravado em arquivo diário no Supabase Storage.

## 3. Grupos de prioridade e prazo

Ordem de urgência (do Arthur): Retira 04, Retira 02, Retira 03, Brasil, São Paulo; demais ("outros") por último.

**Corte (decisão da diretoria, revisada).** Leitura adotada: **somente** Retira (02, 03 e 04, às **16:00**), Brasil e São Paulo (às **18:00**) têm corte de saída; os demais grupos (inclusive Retira 01 e transportadoras comuns) **não têm corte de horário** na Distribuição: entram depois, na ordem normal de prioridade, sem urgência por horário e sem alerta de "perto do corte". Cada grupo é editável pelo administrador na aba Capacidade e histórico (hora própria ou caixa "Sem corte"), com histórico da alteração. A leitura alternativa ("só estes têm saída às 18h e os outros também têm algum corte") se resolve na mesma tela, sem mudar código. Configuração padrão antiga (16:00 para todos ou 18:00 para todos, sem edição de corte no histórico) passa ao padrão novo (`cortesVersao` 3); o que o administrador editou é mantido. O corte da Saída p/ Expedição e do painel "Em risco hoje" (16h para Retira 02, 03 e 04; 17h para Brasil e São Paulo) é outro assunto e **não foi alterado**.

## 4. Algoritmo

Guloso e determinístico (mesma entrada, mesma saída), com pedido nunca dividido:

1. Ordenar pedidos por prazo, grupo, peso decrescente e ordem de bipagem.
2. Para cada pedido, escolher o separador que minimiza a carga relativa depois de receber o pedido: peças ÷ capacidade em peças e linhas ÷ capacidade em linhas (peso 50/50) mais uma parcela de equilíbrio por grupo de prioridade (peso 0,6).
3. Peças e linhas têm **teto rígido** próprio. O que não cabe vira "não alocado" com motivo e sugestão (mais gente ou próximo dia útil); confirmar acima do teto exige aceite explícito.
4. Separadores ordenados por nome e id para o desempate ser estável. A carga que o separador já tem no dia entra na conta, o que também faz a redistribuição (quando alguém falta) funcionar com a mesma regra.

Alternativas descartadas: otimização inteira (complexidade e tempo sem ganho perceptível para dezenas de pedidos) e sorteio (não é equilibrado nem auditável).

## 5. Capacidade pelos números reais

Padrão = média do **top 3** de produção diária (peças e linhas separadas), teto +10%. Base: 30 dias úteis, só Cambuci, dias completos, mínimo de 3 dias trabalhados para entrar no top 3. No arquivo SC9 de 30/11/2026:

- **1.115 peças/dia** (teto 1.227) e **263 linhas/dia** (teto 290) para todos, no padrão. A média de todos os separadores é 410 peças e 104 linhas por dia.
- O chute inicial (800 peças, 350 linhas) ficou só como valor de partida sem histórico: peças subestimava o topo, linhas superestimava (ninguém passa de 346 linhas/dia).
- Peças e linhas **não andam juntas** (quem lidera em peças é 7º em linhas): por isso são duas restrições separadas, com ranking e top 3 próprios. O ranking completo está no README e na aba "Capacidade e histórico".
- **Decisão confirmada pelo Arthur: "top 3 para todos"** (média dos 3 que mais separam, em peças e em linhas) é o padrão de todos os separadores, com o botão "Recalcular pelo histórico". Capacidade individual não é padrão: continua existindo apenas como ajuste manual opcional por pessoa.
- Cuidado de leitura: o top 3 mostra o que os melhores fazem, não o que todos conseguem. A média de todos (410 peças) é um terço disso. O acompanhamento do "planejado × feito" mostra rápido se o padrão está alto demais.

## 6. Parecer de viabilidade

**É viável e de baixo risco.** Não mexe no SC9, não depende de nenhuma coleta nova, os dados necessários já existem e o consumo de rede é pequeno (ETag/304, respostas curtas, atualização a cada 120 s só com a aba visível, um arquivo por dia).

Ganhos esperados
- Responde "com quem está o pedido?" (hoje só se sabe quem separou depois de separado).
- Tira da cabeça do líder a divisão manual e dá critério igual para todos (peças, linhas e prioridade).
- Avisa cedo o que não vai fechar até o corte (16h ou 18h) nos grupos com corte (carga acima da capacidade, pedido perto do prazo sem separador).

Riscos e como foram tratados
- **Capacidade irreal** gera distribuição injusta: padrão calculado do histórico, ajuste por pessoa, aceite explícito para passar do teto.
- **Pedido bipado errado**: validação por bipe (não encontrado, outro armazém e bloqueado nunca entram; já separado/despachado/vinculado só com marcação).
- **Dois líderes ao mesmo tempo**: gravação sob fila, tudo ou nada, conflito devolve 409.
- **Consumo de dados**: ver seção de dados e rede no README.
- **Privacidade**: vendedora nunca vê a aba nem o nome do separador; o perfil `distribuicao` só é concedido pelo administrador.
- **Adoção**: só funciona se o líder bipar todos e confirmar; o "planejado × feito" mostra rápido se o vínculo está sendo seguido.

O que medir nas duas primeiras semanas
1. % de pedidos do dia com vínculo (meta: perto de 100%).
2. Planejado × feito por separador: quanto o plano foi seguido e quanto foi remanejado (reatribuições no histórico).
3. % de pedidos saídos até o corte (16h/18h) por grupo com corte, antes e depois.
4. Pedidos "não alocados" e quantas vezes o líder aceitou estouro de capacidade (indica capacidade mal calibrada).
5. Divergência entre a capacidade do padrão e o que cada pessoa realmente fez, para ajustar por pessoa.

Decisões do Arthur (respondidas)
1. **Corte:** Retira 02, 03 e 04 às 16:00; Brasil e São Paulo às 18:00; os demais sem corte de horário (seção 3).
2. **Capacidade:** top 3 para todos, com "Recalcular pelo histórico" (seção 5).
3. **Quem acessa o perfil `distribuicao`:** proposta implementada e documentada: painel único do administrador, padrão sugerido "liderança da expedição/separação + administrador", vendedora nunca, concessão e retirada na auditoria (ver `docs/erros-separacao-analise.md`, seção 6).

## 7. Programar para outro dia

Pedido do líder: bipar e distribuir hoje o que será separado amanhã (ou no próximo dia útil) sem misturar com o trabalho do dia. Solução: o arquivo diário passa a ser o do **dia de trabalho**; o vínculo guarda a hora do bipe e a data de trabalho, tudo só acrescenta (remoção programada vira evento com justificativa) e o Andamento de hoje nunca lê o arquivo de dias futuros. Custo de rede: um arquivo por dia, um índice de datas programadas e ETag/304 nas leituras novas. Detalhes de uso: seção "Programar para outro dia" do README.
