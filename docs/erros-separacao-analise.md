# Medição de erros de separação — análise, encaixe e parecer

Base: origin/main cd3bd5b (#175). Branch `feat/erros-separacao`. Pedido do líder logístico: medir os erros dos pedidos (conferente confere, separador erra), com um cálculo justo para tamanho e volume.

## 1. Como a aplicação organiza telas e abas (lido)

| Peça | O que é | Consequência para a aba nova |
|---|---|---|
| `bundle.js` | O app React compilado. A lista de abas por perfil está **dentro dele** (inclusive "Saída p/ Expedição", id `saida`, e a tela de Acessos com a lista fixa de perfis). Só leitura: o teste de hash prova que o SC9 não muda. | A aba nova **não** pode ser um id novo do bundle. |
| `navigation.js` | Menu lateral (grupos `Operação`, `Produtividade`...). Recebe as abas autorizadas do bundle. | Recebeu um atalho (link) logo abaixo da Saída p/ Expedição. |
| `ui-workspaces.js`, `operation-*.js`, `separador-dia.js` | Visões de separador/conferente, rankings, produtividade. | Não tocados. |
| `recebimento-expedicao-frame.js` + `expedicao.html` | Painel da Expedição numa moldura. Páginas próprias (`prioridades.html`, `fechamento-dia.html`, `expedicao.html`) com CSP rígida, JavaScript puro e `central-ui.js`. | É o padrão para páginas novas: **página própria**. |
| `expedicao-ui.js` / `expedicao-vinculo.js` / `expedicao-lista.js` | Bipagem do recebimento (perfis `exp_bipar`, `exp_planilha`, `exp_pod`). A Saída p/ Expedição grava `saida-pv-AAAA-MM-DD.json` (`/api/saida/bipar`). | Nada alterado. A aba nova só **lê** a saída e, se o perfil `saida` existir, chama o `/api/saida/bipar` que já existe (sem duplicar a lógica). |
| `rastreio.js` / `montarRastreio` | Linha do tempo do pedido (liberação, separação, conferência, nota, saída, despacho). | Reaproveitado no "Histórico do pedido" interno. |
| `server.js` | `PERFIS`, `exigir`, `comFila`, `objLoad/objSave` com cache e ETag (#163), `limiteVendedoras`. O servidor aceita perfis extras que o bundle não conhece (`gestao_setor` foi criado assim). | Criado o perfil `conferencia_erros` do mesmo jeito (e preservado quando alguém edita as telas em "Acessos"). |

### Encaixe decidido (sem editar `bundle.js`)

* **Página própria** `/conferencia-erros.html` (`erros-ui.js`, `erros-core.js`, `erros.css`), com CSP igual à das outras páginas próprias.
* **Atalho "Conferência de erros"** no menu lateral, no grupo Operação, **logo depois de "Saída para expedição"** (`navigation.js`; aparece só para quem tem a Saída e também registra ou acompanha: uma consulta pequena por sessão do navegador, guardada por 10 min). Atalho também no cabeçalho do Painel da Expedição, ao lado de "Fechamento do dia" e "Painel da logística".
* Quem só tem o acesso de conferência (sem nenhuma aba do SC9) entra direto pelo endereço `/conferencia-erros.html`, como o responsável de setor entra em `prioridades.html`.
* A Saída p/ Expedição não foi alterada: a aba fica ao lado. Se o pedido ainda não desceu e a pessoa tem o perfil `saida`, há um botão que chama a rota existente.

## 2. O que o SC9 real traz (arquivo de exemplo do líder, aba SC9, cabeçalho na linha 3)

Linhas do SC9: 42.649; **41.810 válidas** e 839 com bloqueio de crédito/estoque (fora de toda conta, como sempre). 4.604 pedidos.

| Campo (coluna) | Linhas preenchidas | % | Observação |
|---|---:|---:|---|
| Pedido (3), Produto (9), Qt Liberada (10), Armazém (34) | 41.810 | 100% | |
| Lote (29) | 41.747 | 99,8% | 63 linhas sem lote |
| **Separador(a)** (80) | 35.249 | **84,3%** | nome (ex.: "DANILO FRANCISCO DA CONCEICAO", "SERGIO.CARLOS"); 28 pessoas distintas; "0" ou vazio = ninguém |
| **Conferente** (81) | 33.409 | **79,9%** | login (ex.: "carla.avelino"); 13 pessoas |
| Dt/Hr **Fim Pick** (77/78) | 34.643 | 82,9% | o restante vem em branco (`  /  /    `) |
| Dt Ini Separ (75) | 35.254 | 84,3% | |
| Dt Fin Conf / Hr (99/100) | 33.436 | 80,0% | |
| Liberação (11/73) | 41.810 | 100% | |
| Nota Fiscal (17) | 34.990 | 83,7% | |
| Nome Sep. (87) e Nome Conf. (96) | 0 | 0% | **vazias**: o SC9 usa as colunas 80 e 81 |
| **Qt Conf. Rea** (82) | 33.409 | 79,9% | **não serve como "erro"**: difere da Qt Liberada em 25.583 das 33.409 linhas (ex.: liberou 1, "conferiu" 2 ou 4): parece outra unidade/volume |

Pedidos: mediana de 3 linhas, 90% até 27 linhas, máximo 150 linhas; um pedido chega a 177 mil peças. Só **41 pedidos (0,9%)** têm mais de um separador, mas isso existe, por isso o erro é atribuído **à linha**, não ao pedido. 4.184 dos 4.604 pedidos têm separador em todas as linhas.

### O que o parser (`tn`) e o snapshot guardam

* `items` (uma entrada por linha do SC9): armazém, pedido, produto, qt, **lote**, liberação, `pickStart`, `pickEnd`, `confStart`, `confEnd`, **separador**, **conferente**, cliente, nota. **Já guarda tudo o que a medição precisa**; nenhuma mudança no parser nem no bundle.
* `orders` (um por pedido+armazém) guarda só o separador/conferente da **primeira** linha: por isso a medição lê `items`.
* **Descartados pelo parser** (e por isso não disponíveis): o **número do item** (coluna 4) e **Qt Conf. Rea**. Contorno: o "nº da linha" mostrado na tela é a ordem da linha na base (documentado na tela e no histórico). Se o líder quiser o número do item do Protheus ou a Qt Conf. Rea, é decisão dele: exige acrescentar esses campos ao parser (bundle.js), o que muda o hash do SC9. **Pedimos decisão antes de mexer.**
* Horários por linha (liberação, início/fim do pick, início/fim da conferência), a saída p/ expedição (arquivo da Saída) e o despacho (Entrega) ficam no "Histórico do pedido" (`GET /api/erros/historico`).

## 3. Perfis

| Quem | Como | Pode |
|---|---|---|
| Conferente | perfil `conferencia_erros` (o administrador marca em **Metas e acessos** da própria aba) | bipar, marcar erros, concluir, registrar ajuste, ver o histórico do pedido |
| Líder | acesso "Ocorrências" (o mesmo do painel da logística) ou administrador | painel "Qualidade da separação", pedidos com erro, exportar, ler a configuração |
| Administrador | | tudo, inclusive meta/pesos/amostra mínima e quem registra |
| Perfis internos (`geral`, `saida`, `ocorrencias`, `recebimento`, `despacho`, `exp_planilha`, `conferencia_erros`) | | só o "Histórico do pedido" (separador, conferente e horários) |
| Vendedora | não tem sessão aqui | nada (401). Nenhuma rota `/api/vendedoras/*` foi alterada; nome de separador/conferente nunca vai a ela |

## 4. Dados e tráfego

* Um arquivo por dia: `erros-separacao-AAAA-MM-DD.json` `{ v, dia, versao, registros[], ajustes[] }` (+ `erros-separacao-dias.json` com os dias, + `erros-separacao-config.json` com versão e histórico de alterações). Só acrescenta: o registro nunca muda; o ajuste é outro item na lista. Limites: 2.500 conferências e 1.500 ajustes por dia, 400 linhas por pedido, 5 erros por linha, 20 ajustes por pedido. Tudo gravado dentro de `comFila` com `objLoadParaGravar` (confere com o armazenamento antes de gravar).
* Leituras com ETag/304 e corpo estável (sem horário no corpo); painel guarda o resultado em memória até o dado mudar. **Sem polling**: a tela só consulta quando a pessoa bipa, filtra ou clica em Atualizar. Limites de taxa por usuário (pedido 120/min, registrar 60/min, ajuste 30/min, painel 60/min, config 20/min).
* Crescimento: ~0,5 KB por conferência (gzip 10 a 15 vezes menor). Se passar de milhares de pedidos por dia, o arquivamento mensal segue o modelo de `prioridades-arquivo-AAAA-MM.json` (não necessário agora).

## 5. Parecer: o que medir nas 2 primeiras semanas, vieses e a aba Distribuição

**O que olhar**
1. **Cobertura** antes de qualquer taxa. Se menos da metade dos pedidos separados está sendo conferida na aba, a taxa não representa o todo (o painel avisa).
2. **Tipos de erro** e **Pareto por produto e lote**: mostram se o problema é de pessoa, de produto parecido, de lote ou de endereço. Em duas semanas isso costuma ser mais útil que o ranking.
3. Taxa de **linhas** e **peças por 1.000**: comparam pedido grande e pequeno. A taxa de pedidos sozinha castiga quem pega pedidos grandes.
4. **Não ranquear** ninguém com menos de 30 pedidos (padrão). Em 2 semanas, com ~10 pedidos conferidos por dia por separador, o ranking passa a existir na 2ª semana.

**Vieses da amostra**
* Se o conferente só bipa os pedidos "suspeitos" ou só no fim do turno, a taxa fica inflada: combinar que **todo pedido** passa pela aba (ou um sorteio fixo, p.ex. 1 em cada 3).
* O erro que passa despercebido na conferência não existe aqui (o que a expedição ou o cliente acha depois entra por **ajuste**, com justificativa).
* O mesmo conferente pode ser mais ou menos rigoroso: a tabela de **conferentes** mostra o volume e os erros achados por pessoa para comparar o rigor, sem tratá-la como nota de qualidade.
* Linhas sem separador no SC9 (cerca de 16%) ficam em "Sem separador" e **fora do ranking**; vale cobrar o preenchimento.
* Pedido com mais de um separador: cada um responde pelas **suas** linhas.

**Ligação com a aba Distribuição** (feature paralela, não acoplada): se existir `distribuicao-AAAA-MM-DD.json` (hoje, ontem e anteontem) com o vínculo do pedido, a tela mostra o "Separador designado" e o registro guarda `designado`. Sem o arquivo, nada muda. A atribuição do erro continua sendo o separador **da linha no SC9** (quem separou de fato). Comparar designado × SC9 fica para depois (relatório de divergência).

**Fica para depois**: arquivamento mensal, foto do erro, comparação designado × separador do SC9, nº do item e Qt Conf. Rea (dependem de decisão sobre o parser), alerta automático por tendência.
