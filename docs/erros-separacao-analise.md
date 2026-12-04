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
| Conferente | perfil `conferencia_erros` (o administrador marca no painel único **Acessos de Distribuição e Conferência**, na aba Metas e acessos ou na aba Capacidade e histórico da Distribuição) | bipar, marcar erros, concluir, registrar ajuste, **só isso**: tela de lançamento e atalho. **Não vê o nome do separador**, taxas, ranking, metas nem histórico em nenhuma resposta; o contador mostra apenas "já conferidos hoje por você". O servidor guarda o nome no registro, só não o envia |
| Administrador | | **toda a análise**: painel "Qualidade da separação", "Desempenho por separador", Pareto, taxas, metas, semáforo, ranking, configuração, exportações, histórico do pedido, lista de erros e concessão de acessos |
| Demais perfis internos (`geral`, `saida`, `ocorrencias`, `distribuicao`, `recebimento`, `despacho`, `exp_planilha`) | | nada desta medição: 403 em todas as rotas `/api/erros/*` e `/api/desempenho/*` (decisão: medição de erros é só do administrador) |
| Vendedora | não tem sessão aqui | nada (401). Nenhuma rota `/api/vendedoras/*` foi alterada; nome de separador/conferente nunca vai a ela |

## 4. Dados e tráfego

* Um arquivo por dia: `erros-separacao-AAAA-MM-DD.json` `{ v, dia, versao, registros[], ajustes[] }` (+ `erros-separacao-dias.json` com os dias, + `erros-separacao-config.json` com versão e histórico de alterações). Só acrescenta: o registro nunca muda; o ajuste é outro item na lista. Limites: 2.500 conferências e 1.500 ajustes por dia, 400 linhas por pedido, 5 erros por linha, 20 ajustes por pedido. Tudo gravado dentro de `comFila` com `objLoadParaGravar` (confere com o armazenamento antes de gravar).
* Leituras com ETag/304 e corpo estável (sem horário no corpo); painel guarda o resultado em memória até o dado mudar. **Sem polling**: a tela só consulta quando a pessoa bipa, filtra ou clica em Atualizar. Limites de taxa por usuário (pedido 120/min, registrar 60/min, ajuste 30/min, painel 60/min, config 20/min).
* Crescimento: ~0,5 KB por conferência (gzip 10 a 15 vezes menor). Se passar de milhares de pedidos por dia, o arquivamento mensal segue o modelo de `prioridades-arquivo-AAAA-MM.json` (não necessário agora).

## 5. Parecer: o que medir nas 2 primeiras semanas, vieses e a aba Distribuição

**O que olhar**
1. ~~Cobertura~~ (substituída, ver seção 9): a taxa agora é sobre todos os pedidos conferidos no SC9; olhe **Qualidade do dado** antes de qualquer taxa.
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

## 6. Quem acessa (concessão de perfis)

Painel único do administrador, **Acessos de Distribuição e Conferência** (`/api/acessos-qualidade`, `acessos-qualidade.js` e `acessos-qualidade-ui.js`), visível na aba Metas e acessos desta página e na aba Capacidade e histórico da Distribuição. Lista os acessos internos ativos com duas caixas por pessoa, **Distribuição** e **Conferência de erros**, (a análise de qualidade e o desempenho são só do administrador e não têm caixa).

Padrão sugerido (não obrigatório; o administrador decide pessoa a pessoa):

| Papel | Acesso | Por quê |
|---|---|---|
| Liderança da expedição e da separação | Distribuição (inclui o Andamento do dia) | decide a divisão do dia e acompanha o andamento; **não** vê a medição de erros nem o desempenho |
| Conferentes | Conferência de erros (registrar) | só registram; não veem nome de separador nem resultado, o que evita ranking informal e constrangimento |
| Administrador | tudo | sempre |
| Vendedora | nenhum | a conta não tem sessão de equipe: toda rota responde 401 |

Segurança: só o administrador concede ou retira (403 para os demais, mesmo para quem já tem os perfis); a concessão é por pessoa e por perfil (não existe "salvar tudo", então uma lista desatualizada não apaga a escolha de outro administrador); só os dois perfis desta tela podem ser alterados aqui; acesso desativado não recebe perfil novo; retirar o último perfil de alguém é recusado (a pessoa precisa ser desativada em "Acessos"; antes, a rota da Distribuição trocava o perfil por outra tela, o que foi corrigido). A tela "Acessos" do bundle continua preservando os dois perfis ao salvar. **Auditoria**: não existia log de acessos; foi criado `acessos-qualidade-auditoria.json` (quem, quando, o quê e a origem; só acrescenta; guarda as últimas 500 linhas), alimentado também pelas rotas antigas de cada aba.

## 7. Metas adotadas

Definidas para o perfil real da operação: pedidos com **muitas linhas** (mediana de 3, média de cerca de 9 e até 150 linhas por pedido, no SC9 de exemplo). Os valores são o padrão versionado em `erros-core.js` (`CONFIG_PADRAO`); o administrador altera todos em Metas e acessos, e cada alteração fica no histórico de versões. Registros antigos nunca são reescritos: a meta só muda a leitura (cor e texto).

| Indicador | Verde (meta) | Amarelo | Vermelho |
|---|---|---|---|
| Pedidos com algum erro | até **3,0%** | de 3,0% a 6,0% | acima de 6,0% |
| Linhas com erro | até **0,5%** (acerto de 99,5%) | de 0,5% a 1,0% | acima de 1,0% |
| Peças divergentes por 1.000 | até **1,0** (99,9% das peças certas) | de 1,0 a 2,0 | acima de 2,0 |
| **Índice composto** (situação principal) | erro até **1,42%** (índice de qualidade igual ou acima de **98,58**) | erro de 1,42% a 2,84% (índice de 97,16 a 98,58) | índice abaixo de 97,16 |

* **Limites do semáforo:** verde até a meta; amarelo até **2 vezes** a meta; vermelho acima (`faixaAmarela`, padrão 2, vale para as quatro linhas).
* **Índice composto:** erro = 0,4 × taxa de pedidos + 0,4 × taxa de linhas + 0,2 × taxa de peças. A meta do índice **não é um número solto**: é a mesma média ponderada das três metas, com os mesmos pesos (0,4 × 3% + 0,4 × 0,5% + 0,2 × 0,1% = 1,42%); se o administrador mudar uma meta ou um peso, a meta do índice acompanha.
* **Amostra mínima:** menos de **30 pedidos conferidos** = "amostra insuficiente": sem semáforo, sem posição no ranking, com aviso na tela. 30 é o piso para **não mostrar** número solto, não para decidir: com 30 pedidos e nenhum erro, o limite superior do intervalo de Wilson (95%) ainda é de cerca de 11%. Por isso o semáforo só é marcado como **confirmado** quando o intervalo de confiança do índice inteiro fica acima da meta, e a tela sempre mostra o intervalo. Para decisões sobre pessoas, a recomendação é olhar pelo menos 4 semanas e 100 pedidos por separador (recomendação; o sistema só impõe o piso de 30).
* **Período curto:** com menos de **5 dias com conferência** no período, a tela avisa que o semáforo é apenas indicativo, mesmo que haja 30 pedidos (conferir 40 pedidos em um único dia reflete o turno e o tipo de pedido daquele dia). O período padrão é de 30 dias corridos, o que pede ao menos uma conferência regular por semana.

### Justificativa
1. **Linhas (0,5%)**: é o ponto de encontro das referências de mercado: 99,5% é a mediana citada na pesquisa WERC/DC Velocity de 2013 (mais de 500 empresas), é o patamar dos "melhores" em guias de 3PL, e 99% é o piso de uma operação bem conduzida; erro de picking acima de 0,5% é tratado como problema de processo. A faixa amarela (até 1,0%) corresponde a esse piso de 99%; acima disso é vermelho.
2. **Pedidos (3%)**: a taxa por pedido depende do tamanho do pedido. Com erros independentes, a chance de um pedido de L linhas ter ao menos um erro é 1 − (1 − p)^L. Com 99,5% por linha: **1,5%** (3 linhas, a mediana), **3,0%** (6 linhas), **4,4%** (9 linhas, a média) e 12,7% (27 linhas, o percentil 90). Com 99% por linha: 3,0%, 5,9%, 8,7% e 23,8%. A meta de **3%** equivale a 99,5% por linha em pedidos de 6 linhas, e o limite amarelo de **6%** a 99% por linha no mesmo tamanho. A meta anterior (1% de pedidos) só seria cumprida com cerca de 99,9% por linha em pedidos médios, nível de "classe mundial" que nenhuma operação manual com muitas linhas alcança no começo da medição: manteria todos no vermelho e a cor deixaria de informar.
3. **Peças (1 por 1.000)**: o erro costuma afetar poucas unidades de uma linha com muitas unidades; 99,9% das peças certas é a ponta alta das faixas publicadas para picking com leitura de código de barras. Nenhuma das fontes consultadas traz meta por peça: este valor é uma convenção adotada, a revisar com os dados reais.
4. **Revisão**: após 4 semanas de conferência regular, comparar o resultado real com as metas e ajustar (por exemplo, apertar a meta de pedidos para 2% se a operação ficar sempre no verde). Primeiras semanas: cobertura da conferência (pedidos conferidos ÷ separados) é mais importante que o semáforo, porque taxa calculada sobre uma parte pequena do total não representa o todo.
5. **Quem tinha a configuração anterior**: o padrão anterior era 1% de pedidos (sem meta própria de linhas e peças) e o semáforo vinha só dos pedidos. Configuração salva com exatamente esses valores e sem a marca de versão das metas passa ao padrão novo; qualquer outro valor gravado pelo administrador é mantido.

### Fontes (consultadas em 02/12/2026; a unidade de medida nem sempre é informada)
* Cisco-Eagle, "Order Picking Error Rates: What's Acceptable?": mediana de 99,5% de acurácia na pesquisa WERC/DC Velocity 2013 (mais de 500 empresas); 100% é inalcançável por muito tempo. https://www.cisco-eagle.com/blog/2014/11/05/order-picking-error-rates-whats-acceptable/
* Extensiv, "10 picking accuracy metrics 3PLs should track in WMS": melhores a 99,5% ou mais, piso de 99% para uma operação bem conduzida; taxa de erro de picking (mispick) acima de 0,5% tratada como problema de processo ou etiquetagem. https://www.extensiv.com/blog/10-picking-accuracy-metrics-3pls-should-track-in-wms
* Racklify, "Order Accuracy Benchmarks": faixas observadas de 99,5% a 99,9% (e-commerce de uma linha por pedido, com código de barras) e de 99,0% a 99,8% (e-commerce ou omnicanal com várias linhas); a página reforça que a definição de medida muda o número. https://racklify.com/encyclopedia/order-accuracy-benchmarks-what-good-looks-like-for-e-commerce-and-b2b-fulfillment/
* BEUMER Group, glossário "Order fulfilment accuracy": 96% a 98% é desempenho forte na maioria dos armazéns (medida por pedido); operações líderes buscam 99,5% ou mais. https://www.beumergroup.com/knowledge/wd/glossary-warehouse-distribution/glossary-order-fulfilment-accuracy/
* Limite desta pesquisa: as fontes são guias de mercado, não normas; o patamar de 99,9% aparece como ponta alta das faixas, não como "classe mundial" definido por uma fonte. A conversão de linha para pedido é cálculo próprio (probabilidade de ao menos um erro entre L linhas independentes), que subestima o erro real quando os erros se agrupam em pedidos difíceis.

## 8. Desempenho por separador (só administrador)

Tela dentro da Conferência de erros, rota `GET /api/desempenho/painel` (`desempenho-core.js`, `desempenho-servidor.js`, `desempenho-ui.js`). Por pessoa e por dia: pedidos, linhas e volume; média por dia trabalhado na janela (padrão 30 dias úteis, só dias com produção; fora bloqueados, outro armazém, fins de semana e hoje).

* **Volume = peças liberadas.** O SC9 não tem campo de volumes (o parser não guarda esse dado); a tela e o PR dizem isso. Com o campo no parser, a fonte pode ser trocada (mudar o parser altera o hash do SC9).
* **Índice de produtividade** = 100 × média dos componentes (média diária ÷ referência) de pedidos, linhas e peças; referência = média do top 3 de cada métrica (mesma regra da capacidade da Distribuição; mínimo de 3 dias trabalhados).
* **Desempenho** = (1 − p) × produtividade + p × índice de qualidade, p padrão 30% (0 a 50%). A qualidade vem da taxa de erro desta medição e só entra com amostra mínima (30 pedidos; abaixo de 100, aviso de amostra pequena); sem amostra, só produtividade.
* Fórmula visível na tela, ranking com detalhe por dia e exportação CSV, tudo restrito ao administrador.

## 9. Nova definição do denominador (regra do líder, 02/12/2026 12:54)

Só se lança erro na aba; pedido sem erro segue para a Saída p/ Expedição e não é lançado. A primeira versão usava como universo os pedidos concluídos na própria aba, o que inflava a taxa de erro (os pedidos sem lançamento ficavam fora da base) e fazia a "cobertura" parecer baixa. O reforço do líder: "só 3 pedidos foram conferidos, mas às vezes o cara errou e separou 50"; por isso o painel passou a comparar sobre **todos** os pedidos.

| Peça | Antes | Agora |
|---|---|---|
| Denominador (pedidos, linhas, peças) | pedidos concluídos na aba | **todo pedido conferido no período segundo o SC9** (todas as linhas com `confEnd` ou conferente preenchido, critério do `rastreio.js`); dia = fim da conferência. Sem reflexo no SC9, vale a **Saída p/ Expedição** (dia da saída) |
| Numerador | erros registrados | erros lançados cujo pedido está nesse universo (a linha do erro é casada com a linha do SC9 por nº da linha + produto, ou produto + lote) |
| Atribuição do erro | separador gravado no registro | **separador (e conferente) da linha no SC9**: o numerador é sempre parte do denominador do mesmo separador |
| Conferente | quem lançou | conferente do SC9 da linha |
| Cobertura | conferidos na aba ÷ separados | **Qualidade do dado**: pedidos conferidos sem separador/conferente, pedidos via Saída, bloqueados fora, **erros lançados fora do SC9** (pendência) |
| Bloqueio crédito/estoque | fora (o parser descarta as linhas) | fora; o pedido que tem bloqueio sai inteiro (mesma regra do desempenho por separador) |
| Armazém | filtro livre | filtro livre no painel; o Desempenho por separador usa só Cambuci (regra do módulo de capacidade) |
| Média por dia | não havia | pedidos, erros e linhas por dia trabalhado (dia com conferência), para a equipe, cada separador e cada conferente |
| Período padrão | últimos 30 dias | todos os dias de conferência do SC9 carregado (até 366 dias); a tela mostra o período e a data/hora da carga |
| Tela do conferente | "Conferido sem erros" / "Conferido com N erro(s)" | só "Registrar N erro(s)"; o servidor ainda aceita `sem_erros` (compatibilidade) |

Registros antigos (`sem_erros` e `com_erros`) **não são reescritos**: os `com_erros` seguem como numerador quando o pedido está no SC9; os `sem_erros` são só informação (contador em Qualidade do dado). Funções antigas (`montarPainel`, `baseSeparados`, `contarSeparados`, `cobertura`) continuam no código, sem uso pelo painel.

### Campos do SC9 usados (já lidos pelo parser; parser e `bundle.js` intactos)
`pedido`, `armazem`, `produto`, `lote`, `qt` (peças), `separador`, `conferente`, `pickEnd`, `confEnd`, mais `bloqueioPorPedido`. Conferido = todas as linhas com `confEnd` ou `conferente` (nome real, não "0"). O dia vem do maior `confEnd` (fallback: dia da saída, depois do fim do pick).

### Comparativo para o líder
Tabela lado a lado (separador, conferente, dia, semana e mês), barras taxa × meta × média da equipe, diferença para a média em pontos percentuais, leitura automática por linha e ordenação alternável. Regras para não induzir erro: **amostra pequena (menos de 30 pedidos) sempre depois dos demais, em cinza e sem posição**, com "não concluir" na leitura; o intervalo aparece como "entre x% e y%". Cenários de teste: separou 50 e 1 com erro (2,0%, entre 0,4% e 10,5%, dentro da meta de pedidos) e separou 3 com 1 erro (33,3%, entre 6,1% e 79,2%, amostra pequena). Por conferente o erro é do separador: a coluna mostra em quantos pedidos conferidos pela pessoa houve erro, não é nota do conferente. Exportação CSV com seção "Como ler".

### Parecer atualizado
* A taxa agora é comparável com a demanda real: cobertura deixou de ser o ponto de atenção; **a disciplina de lançar todo erro** é que passa a mandar. Se o erro não é lançado, ele não existe na conta (viés para menos). Vale reforçar com os conferentes e conferir por amostragem (ex.: devoluções por erro de separação que chegam depois entram por **ajuste**).
* Acompanhe **Qualidade do dado** nas 2 primeiras semanas: pedidos sem separador no SC9 (~16%) e erros lançados fora do SC9 (pendências) mostram quando a carga do SC9 está atrasada ou o número do pedido foi digitado errado.
* Viés restante: pedido conferido sem lançamento conta como sem erro mesmo quando o conferente não conferiu direito; o conferente com mais rigor "acha" mais erros.
* Ligação com a Distribuição inalterada (separador designado é só informação).

## 10. Vários erros por linha/lote e média por dia da separação (03/12/2026)

**Vários erros.** O fluxo de lançamento só permitia, na prática, um conjunto de erros por pedido: depois de concluir, o pedido virava "já conferido" e o segundo lote com erro era recusado (a única saída era um ajuste com justificativa, pouco claro). Agora: (1) o quadro abre por item (produto) e cada erro escolhe o seu lote (a linha do SC9), com tipo, peças e observação próprios; (2) vários erros do mesmo tipo/do mesmo separador no mesmo pedido são aceitos (limites: 10 por linha e 50 por pedido, com mensagem clara); (3) depois de concluir, **Acrescentar mais erros a este pedido** grava um novo registro (ajuste do tipo "complemento", justificativa opcional) que só acrescenta, sem mexer no registro original; corrigir um erro já gravado continua exigindo justificativa. Tudo continua append-only.

**Contagem.** Ocorrência = cada erro lançado; linha com erro = linha distinta; pedido com erro = pedido distinto. Duas ocorrências na mesma linha: 1 linha, 2 ocorrências, 1 pedido. Peças divergentes somam todas as ocorrências (a taxa limita cada linha às suas peças, para não passar de 100%; a soma sem limite vai no Excel). Pareto e tipos contam ocorrências.

**Média por dia.** Pedido do líder: a média de erro é pelo total do dia que o separador produziu, não pelo período inteiro do SC9. Regra: produção e erro de cada linha contam no dia do fim do pick dessa linha (se faltar, no dia da conferência, sinalizado em Qualidade do dado); a taxa do dia = erros do dia ÷ produção do dia do separador; a média exibida = média das taxas diárias dos dias com produção (cada dia pesa igual); mediana, pior dia e número de dias ao lado; o total agregado do período é informação secundária. Exemplo: A separou 50 pedidos no dia 1 (1 com erro, 2%) e 10 no dia 2 (0%): média diária (2% + 0%)/2 = 1,0%; total agregado 1/60 = 1,67% (secundário). Dia com menos de 10 pedidos do separador = baixa amostra (aviso; opção de ignorar, desligada por padrão). Meta, semáforo e índice composto avaliam a média diária; Wilson e a amostra mínima valem para o conjunto de dias (pedidos de todos os dias) e, por dia, só como aviso. A conferência é procurada de 10 dias antes do período até hoje, para que um pedido separado no último dia do período e conferido depois ainda entre. Desempenho por separador e o índice composto usam a mesma regra.

**Números absolutos (04/12/2026).** Pedido do líder: ler a produção e o erro em números inteiros. A frase de leitura passou a trazer pedidos, linhas e peças separados e, ao lado, pedidos, linhas, peças divergentes e ocorrências de erro (ex.: "Separou 30 pedidos (412 linhas, 2.318 peças) e errou em 1 pedido (2 linhas, 5 peças; 2 ocorrências): 3,3% dos pedidos, 0,5% das linhas, 2,2 por 1.000 peças"), com milhar pt-BR e singular/plural. As taxas, a média diária, a amostra mínima e o semáforo seguem as mesmas regras. Linhas sem separador identificado no SC9 ficam fora do ranking e o aviso de "Qualidade do dado" informa a contagem de pedidos, linhas e peças.
