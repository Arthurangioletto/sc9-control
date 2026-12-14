<div align="center">

# SC9 Control

### Visibilidade da operação · Pedidos · Produtividade · Estoque e lotes

**Painel web para transformar bases operacionais em consultas, indicadores e acompanhamento da rotina logística.**

![JavaScript](https://img.shields.io/badge/JavaScript-323330?style=flat-square&logo=javascript&logoColor=F7DF1E)
![React](https://img.shields.io/badge/React-18-20232A?style=flat-square&logo=react&logoColor=61DAFB)
![Node.js](https://img.shields.io/badge/Node.js-339933?style=flat-square&logo=nodedotjs&logoColor=white)
![Supabase Storage](https://img.shields.io/badge/Supabase-Storage-3ECF8E?style=flat-square&logo=supabase&logoColor=white)

**[Visão geral](#visão-geral)** · **[Recursos](#recursos-principais)** · **[Arquitetura](#como-funciona)** · **[Executar](#execução-local)** · **[Configuração](#configuração)** · **[Documentação](#documentação-e-histórico)**

</div>

---

## Visão geral

O **SC9 Control** reúne informações de pedidos, separação, conferência, expedição, produtividade e estoque em uma interface acessível pelo navegador. O objetivo é facilitar a consulta das bases importadas, identificar pendências e apoiar o acompanhamento da operação por diferentes perfis de acesso.

Em vez de consultar cada planilha isoladamente, a equipe pode navegar pelos indicadores, abrir os pedidos correspondentes, analisar produtos e lotes e registrar as ações disponíveis ao seu perfil.

> **Origem dos dados:** as bases são atualizadas por importação de arquivos. A atualização automática do Monitor consulta os dados disponíveis no servidor; ela não representa uma conexão contínua com o Protheus.

## Recursos principais

| Área | O que oferece |
| --- | --- |
| **Resumo da operação** | Indicadores de pedidos, atrasos, filas de atenção e comparativo por armazém, com consultas na própria página. |
| **Fluxo e expedição** | Acompanhamento de etapas, consulta de pedidos e timeline, confirmação de despacho e registros operacionais. |
| **Monitor** | Consulta periódica da operação do Cambuci, prioridades, indicadores e modo TV. |
| **Produtividade** | Visões de separadores e conferentes, rankings, cobertura dos registros e filtros de análise. |
| **Análises** | Performance, horários, clientes, produtos, Curva ABC, tendências e movimentação. |
| **Estoque e lotes** | Análise de duplicados, validade inconsistente, saldo negativo e vencimentos, com observações e acompanhamento. |
| **Importações SB8** | Prévia de saldos, aplicação controlada, backups e recuperação da posição anterior pelo administrador. |
| **Controle e transferências** | Registros do Controle 02 → 01, bipagem, conferência e histórico. |
| **Administração** | Gestão de usuários, ativação de acessos e atribuição de perfis. |

### Uma navegação para diferentes rotinas

- **Gestão:** visão geral dos pedidos, pendências e indicadores no recorte selecionado.
- **Operação:** consultas e registros de separação, conferência, saída, recebimento e despacho, conforme as permissões.
- **Cadastro:** investigação de lotes, acompanhamento de validade e atualização dos saldos SB8.
- **Análise:** busca, filtros, paginação e exportações disponíveis nas respectivas telas.

A interface adapta a navegação para computador e celular. A busca do menu considera apenas as telas permitidas ao usuário.

## Como funciona

```mermaid
flowchart LR
    F["Arquivos das bases operacionais"] --> B["Navegador · React e SheetJS"]
    B <-->|"HTTP / JSON"| S["Servidor Node.js · Sessões e permissões"]
    S <--> D["Supabase Storage privado ou arquivos locais"]
    S --> M["Consultas compartilhadas e Monitor"]
```

A leitura das planilhas e os cálculos do painel são realizados no navegador. O servidor recebe e persiste os dados processados e os registros das funcionalidades operacionais, aplica as permissões e atende às consultas dos usuários.

Os registros de acompanhamento possuem armazenamento separado da base SC9. Atualizar a base de pedidos não deve ser confundido com substituir históricos ou a posição de saldos SB8.

## Tecnologias

| Camada | Tecnologias |
| --- | --- |
| Interface | React 18, JavaScript, HTML e CSS |
| Estilos e visualização | Tailwind via CDN, estilos próprios e Recharts |
| Leitura de planilhas | SheetJS / XLSX |
| Servidor | Node.js com módulos nativos, sem dependências npm externas |
| Persistência | Supabase Storage ou arquivos locais em `data/` |
| Testes | Executor nativo `node:test` |

O frontend utiliza bibliotecas carregadas por CDN e um `bundle.js` já compilado. As versões e os endereços efetivamente carregados estão em `index.html`.

## Execução local

### Pré-requisitos

- Node.js compatível com `package.json` (`>=18`); prefira uma versão LTS ainda suportada.
- Git para clonar o repositório.
- Internet para carregar as bibliotecas externas da interface.

### 1. Obter o projeto

```bash
git clone https://github.com/Arthurangioletto/sc9-control.git
cd sc9-control
```

### 2. Definir o acesso e iniciar

No PowerShell, configure valores exclusivos para o seu ambiente:

```powershell
$env:APP_PASSWORD = Read-Host "Defina a senha administrativa local"
$env:SESSION_SECRET = [guid]::NewGuid().ToString("N") + [guid]::NewGuid().ToString("N")
npm start
```

Abra [http://localhost:3000](http://localhost:3000). A porta pode ser alterada pela variável `PORT`. Entre como administrador e configure os acessos necessários na administração.

Essas variáveis valem para a sessão atual do terminal. A chave de sessão gerada acima é adequada a um teste local; em uma instalação persistente, mantenha uma chave estável no ambiente do servidor.

Sem configuração de Supabase, o sistema grava arquivos em `data/`. Use bases fictícias para conhecer e validar as telas. Não é necessário compilar o frontend nem instalar dependências npm para iniciar a versão presente neste repositório.

## Configuração

| Variável | Finalidade |
| --- | --- |
| `APP_PASSWORD` | Senha do administrador. Sem esse valor, o código concede acesso administrativo sem autenticação. |
| `SESSION_SECRET` | Chave de assinatura das sessões; mantenha um valor aleatório e estável no servidor. Se ausente, é gerada a cada reinício. |
| `PORT` | Porta HTTP; padrão `3000`. |
| `SUPABASE_URL` | URL do projeto Supabase. |
| `SUPABASE_SERVICE_KEY` | Chave de serviço usada somente pelo servidor para acessar o Storage. |
| `SUPABASE_BUCKET` | Bucket de armazenamento; padrão `sc9-data`. |
| `SUPABASE_GZIP` | Defina `0` para desativar a compressão nas gravações do servidor no Storage. |
| `NODE_ENV` | Use `production` no ambiente publicado, com acesso por HTTPS. |

O projeto lê as variáveis de `process.env`; o comando `npm start` não carrega um arquivo `.env` automaticamente. Configure-as no terminal, no gerenciador do processo ou no provedor de hospedagem.

### Publicação com Render e Supabase

1. Crie um projeto Supabase e um bucket **privado** chamado `sc9-data`, ou ajuste `SUPABASE_BUCKET`.
2. No Render, crie um Web Service conectado ao repositório.
3. Use `npm start` como comando de inicialização. O código entregue já inclui o bundle do frontend e não exige uma etapa de compilação.
4. Configure `APP_PASSWORD`, `SESSION_SECRET`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` e `NODE_ENV=production` no ambiente do serviço.
5. Após a publicação, valide login, importação com dados fictícios e acesso por outro navegador. Confira a persistência após reiniciar o serviço.

Em hospedagem com disco efêmero, use armazenamento persistente para conservar os dados entre recriações da instância. Disponibilidade, suspensão por inatividade e limites dependem do plano contratado.

## Acessos e dados

O sistema possui administrador e usuários com combinações dos perfis `geral`, `controle0201`, `saida`, `alteracoes`, `cadastro`, `recebimento`, `despacho`, `transferencia` e `gaveta`. A autorização é aplicada no servidor; a navegação acompanha o acesso permitido.

- As credenciais de serviço do Supabase devem permanecer no ambiente do servidor.
- Planilhas reais, arquivos de `data/`, backups e credenciais devem ficar fora dos commits.
- Importações de saldo SB8 exigem prévia; registros ausentes do arquivo não são automaticamente zerados.
- A recuperação de posição anterior é uma ação administrativa e preserva os achados e observações.
- Filtros de análise delimitam consultas e exportações; não representam uma substituição da base completa.

## Onde fica cada tela (Operação)

| Tela | Onde aparece | Quem vê | O que faz |
| --- | --- | --- | --- |
| **Conferência de erros** | Dentro do SC9, em **Operação**, logo abaixo (menu lateral) ou ao lado (barra de abas) de **Saída p/ Expedição** | Administrador, **quem tem o acesso à Saída p/ Expedição** e, por compatibilidade, o perfil `conferencia_erros` | Lançar a conferência: bipar o pedido, ver itens e lotes, marcar o erro e concluir. Quem só lança não vê nome de separador, taxas, ranking nem metas. |
| **Distribuição** | Página própria `/distribuicao.html` (como sempre). No fim da **Operação** há apenas um atalho (menu lateral e barra de abas) que abre essa página | Administrador e perfil `distribuicao` | Distribuir os pedidos entre os separadores, acompanhar a fila e o andamento do dia. |
| **Qualidade da separação**, **Desempenho por separador**, **Metas e acessos** | Subabas dentro da aba **Conferência de erros** | **Somente administrador** (não aparecem para os demais; as rotas respondem 401/403) | Análise da medição de erros, desempenho, metas e acessos. |
| **Pedidos distribuídos finalizados** (aviso) | No topo da área de **Despacho** (aba **Recebimento Expedição**), com selo de quantidade no item | Administrador e quem tem o perfil `despacho` | Avisa quando um pedido distribuído fica pronto. Ver *Aviso do Despacho* abaixo. |

**Como o acesso é concedido.**
- **Conferência de erros:** não precisa de concessão própria. Basta marcar, na tela **Acessos** (Administração), a caixa de acesso à **Saída p/ Expedição**: a pessoa passa a ver a aba Conferência de erros ao lado, só para lançar. O perfil `conferencia_erros` continua válido e pode ser dado a quem precisa só da Conferência, sem a Saída.
- **Distribuição:** o administrador marca a pessoa no painel **Acessos de Distribuição e Conferência** (dentro da página da Distribuição, em "Capacidade e histórico"). Na tela **Acessos** há um aviso com o botão que abre direto esse painel. A caixa não foi acrescentada ao formulário de perfis da tela **Acessos** porque ele faz parte do `bundle.js`, que não é alterado (o teste de hash prova que o SC9 não muda).
- A tela **Acessos** preserva os perfis `distribuicao` e `conferencia_erros` ao salvar.

**Como funciona por baixo.** O script `abas-extras.js` (carregado pelo `index.html` antes do `bundle.js`) consulta `/api/session`, acrescenta os itens ao menu (via `navigation.js`) ou à barra de abas do operador e abre `/conferencia-erros.html?embed=1` em um quadro (`iframe`) da mesma origem. O quadro é criado na primeira abertura e mantido ao trocar de aba, então o que foi digitado ou bipado não se perde. O servidor só permite embutir essa página (e o Painel da Expedição, que já era assim) na própria origem (`frame-ancestors 'self'` e `X-Frame-Options: SAMEORIGIN`); o app principal, a Distribuição e as demais páginas continuam bloqueados para embutir. Nada de endereço externo foi acrescentado.

### Aviso do Despacho: pedidos distribuídos finalizados

- **O que é.** Quando um pedido distribuído na Distribuição fica **pronto** (separado e conferido, segundo o SC9 carregado; ou com saída registrada) e ainda não foi despachado, ele aparece em um quadro **Pedidos distribuídos finalizados** no topo da área de Despacho (aba **Recebimento Expedição**), com o pedido, a **hora em que ficou pronto**, se já **saiu** para a expedição e o dia da distribuição. O item **Recebimento** do menu (e da barra de abas) ganha um selo com a quantidade.
- **Quem vê.** Administrador e quem tem o perfil `despacho` (quem só tem `recebimento`, `exp_*` ou outro perfil não vê). **O nome do separador só aparece para o administrador**: o servidor nem envia o nome ao Despacho.
- **Marcar como visto.** Botão por pedido e "Marcar todos como vistos". O visto é gravado em `distribuicao-vistos-AAAA-MM-DD.json` (um arquivo por dia, só acrescenta: quem marcou, quando, dia da distribuição e hora em que ficou pronto) e vale para todos: o pedido visto não volta.
- **Quando é detectado.** A cada SC9 carregado (também com nova saída ou novo vínculo). Rota `GET /api/despacho/finalizados` com ETag/304; a tela consulta a cada 2 minutos só com a aba do navegador visível. Sem SC9 carregado a lista vem vazia. Rotas: 401 sem sessão, 403 para quem não é administrador nem `despacho`.
- **Janela.** Pedidos distribuídos hoje e nos 7 dias anteriores. Pedido já despachado, bloqueado, de outro armazém ou fora da base não entra.

## Validação

Para executar a suíte automatizada disponível:

```bash
npm test
```

Para verificar a sintaxe dos arquivos de entrada:

```bash
node --check server.js
node --check navigation.js
node --check bundle.js
```

Os testes do repositório incluem cenários de permissões, integridade dos registros, filtros, saldos e integração HTTP. A publicação também deve ser conferida no navegador, incluindo importação, troca de perfis, persistência e navegação em celular.

## Estrutura do projeto

```text
sc9-control/
├── index.html                 # Entrada da interface e bibliotecas via CDN
├── bundle.js                  # Aplicação principal compilada
├── server.js                  # HTTP, autenticação, permissões e persistência
├── storage.js                 # Utilitários de armazenamento
├── navigation.js / .css       # Navegação e componentes visuais compartilhados
├── abas-extras.js / .css      # Aba Conferência de erros e atalho da Distribuição na Operação (sem alterar o bundle)
├── despacho-avisos.js         # Quadro "Pedidos distribuídos finalizados" na área de Despacho
├── operation-*.js             # Apresentação das telas operacionais
├── inventory-*.js             # Integridade e apresentação do cadastro
├── stock-*.js                 # Posição e importação de saldos
├── lot-*.js                   # Filtros e registros de lotes
├── expiry-panel.js            # Visão de vencimentos
├── ui-workspaces.js           # Contexto, tabelas e exploração de dados
├── entradas-tdc*.js           # Módulos de entradas TDC
├── tests/                     # Testes automatizados
├── docs/                      # Documentação complementar
└── package.json               # Scripts e requisitos do runtime
```

`data/` é criada em execução quando o armazenamento local é utilizado. O `App.jsx` original não está disponível neste repositório: alterações no bundle exigem cuidado para preservar as integrações existentes.

## Limitações e interpretação dos indicadores

- **Atualização por importação:** o Monitor consulta o servidor periodicamente, mas não importa uma nova base automaticamente.
- **Recorte dos dados:** os indicadores refletem os arquivos disponíveis, os filtros e as regras de cada tela.
- **Produtividade:** intervalos entre registros não comprovam ociosidade, jornada ou capacidade disponível.
- **Estoque:** saldos iguais em importações sucessivas não comprovam ausência de movimentação.
- **Colunas do SC9 (export com título e cabeçalho na linha 3):** as colunas são localizadas pelo NOME do cabeçalho (Pedido, Produto, Qt Liberada, DT Liberacao, Nota Fiscal, Bloq.Credito, Bloq.Estoque, Armazem, Separador(a), Conferente…). O leitor procura o cabeçalho nas 10 primeiras linhas; antes só olhava a 1ª e caía no layout posicional do export de 102 colunas, o que fazia um export mais curto (75 colunas) responder "Nenhum pedido válido". Para exports de 102 colunas o resultado é idêntico ao anterior (conferido carregando o SC9 anterior de 102 colunas nas duas versões: painel idêntico).
- **Dependências externas:** bloqueios aos CDNs podem impedir o carregamento da interface.
- **Alterações por nota:** o registro de complemento não cria nem altera um pedido no Protheus.
- **Licença:** o repositório não informa uma licença de uso; consulte os responsáveis antes de reutilizar ou distribuir o código.

## Documentação e histórico

O [registro técnico anterior](docs/registro-tecnico-anterior.md) preserva integralmente o README existente antes desta reorganização, incluindo detalhes das funcionalidades e relatos de validação das etapas anteriores. Ele é uma referência histórica; para iniciar e configurar a versão atual, utilize as instruções desta página.

---

<div align="center">
**SC9 Control** · Informação organizada para acompanhar a operação logística.
</div>


## Medição de erros de separação

Aba **Conferência de erros**, ao lado da Saída para expedição, dentro da Operação (ver *Onde fica cada tela*; a página `/conferencia-erros.html` continua abrindo direto). O conferente bipa o pedido, vê todos os itens com o **lote** ao lado, marca o item onde está o erro e conclui (o conferente só lança: não vê nome de separador, taxas, ranking nem metas). **A análise é só do administrador**: painel **Qualidade da separação**, **Desempenho por separador**, metas e exportações. Análise, cobertura dos dados do SC9 e parecer: `docs/erros-separacao-analise.md`.

### Passo a passo do conferente
1. Entre com o seu usuário do SC9 (quem tem a Saída para expedição já vê a aba) e abra **Conferência de erros**, ao lado da Saída. O campo de bipagem já fica ativo: leia o código de barras (ou digite/cole o número) e dê Enter.
2. Aparecem o cabeçalho (pedido, cliente, armazém, linhas, peças, conferente do SC9, fim do pick) e a tabela de itens com **produto, descrição, quantidade e lote** (só o administrador vê também o separador da linha).
3. No item com problema, toque no quadrado **Erro**. Escolha o tipo (produto trocado/item errado, quantidade a menos, quantidade a mais, lote errado, avaria/embalagem, falta de item, outro), as **peças divergentes** e, se quiser, uma observação. O quadro abre para o **item (produto)**: se o produto aparece em mais de um lote no pedido, o campo **Lote com erro** escolhe o lote de cada erro, e **Adicionar outro erro neste item** permite vários erros (do mesmo tipo ou de tipos diferentes) no mesmo lote ou em lotes diferentes. Cada erro tem o seu tipo, peças, lote e observação; os ainda não concluídos têm um × para remover. Limites: 10 erros por linha e 50 por pedido, com mensagem clara se passar.
4. Registre: **Registrar N erro(s)**. **Só lance quando houver erro; pedidos sem erro seguem normalmente para a Saída p/ Expedição** e já entram na conta como conferidos sem erro (não há mais o botão "Conferido sem erros"; registros antigos desse tipo continuam guardados e valem só como informação). Depois de registrado o erro **não muda**. Achou mais erro depois de concluir (outro lote, outro tipo, a mesma pessoa de novo)? Use **Acrescentar mais erros a este pedido**: grava um novo registro só com o que foi acrescentado, sem justificativa obrigatória e sem mexer no que já estava. Para corrigir um erro já registrado, use **Corrigir um erro registrado (com justificativa)**, com justificativa; o original continua guardado e o ajuste é somado a ele.
5. Avisos: pedido não encontrado ou bloqueado no Protheus (não registra), sem fim de pick no SC9 (só com confirmação) e ainda não descido para a expedição (se você tem o acesso da Saída, há o botão que usa o fluxo que já existe). Pedido já conferido mostra o registro. O contador **Erros lançados hoje por você** fica no topo.

### Nova definição: o denominador vem do SC9
Como só se lança erro, quem **não** foi lançado é pedido conferido sem erro. Por isso a conta é:
* **Denominador (universo) = TODOS os pedidos conferidos no período segundo o SC9 carregado**: pedido com conferência concluída (todas as linhas com fim de conferência ou conferente preenchido, o mesmo critério do rastreio), no dia do fim da conferência. Quando o SC9 ainda não reflete a conferência, a **Saída p/ Expedição** vale como prova de que o pedido foi conferido e desceu (o dia é o da saída). Linhas e pedidos com bloqueio de crédito/estoque ficam fora de toda conta. Linhas, peças, separador e conferente de cada linha vêm do SC9 (campos já lidos pelo parser; nada foi alterado no parser nem no `bundle.js`).
* **Numerador = erros lançados** na aba para pedidos desse universo. O erro vai para o separador da linha **no SC9**, então o numerador é sempre parte do denominador.
* **Erro sem SC9 não entra na taxa**: pedido que não está na base carregada, ainda sem conferência no SC9 e sem saída, bloqueado, ou linha que não existe mais no pedido. Aparece em **Qualidade do dado** como pendência e entra sozinho na taxa quando o SC9 refletir.
* **Média de erro por DIA da separação (regra de 03/12/2026).** A taxa de cada separador é calculada **por dia**: erros do dia ÷ produção do dia dele (pedidos, linhas e peças separados naquele dia e conferidos). O dia é o **dia em que o separador separou** (fim do pick de cada linha no SC9), mesmo que a conferência seja no dia seguinte; sem o fim do pick, vale o dia da conferência e a tela avisa em **Qualidade do dado**. A **média de erro** mostrada é a **média das taxas diárias** dos dias com produção (cada dia pesa igual; dia sem produção não entra), com mediana, pior dia e número de dias. O **total do período** (n pedidos, n com erro) aparece só como informação secundária. Para a equipe: taxa de cada dia com todos os separadores e a média das médias dos separadores. Dia com menos de 10 pedidos do separador é **dia de baixa amostra**: entra na média com aviso; a caixa **Ignorar dias com menos de 10 pedidos** (desligada por padrão) tira esses dias da média. Meta, semáforo e índice composto avaliam a média diária (o intervalo de Wilson é calculado sobre os pedidos de todos os dias e, por dia, só como aviso). A tabela **Dia a dia** (equipe ou separador) e a exportação **Dia a dia (CSV)** trazem separou X pedidos/Y linhas/Z peças, ocorrências, taxa e semáforo de cada dia. O **Desempenho por separador** usa a mesma regra.
* **Ocorrências × linhas × pedidos.** Ocorrência = cada erro lançado (vários por linha e por pedido); linha com erro = linha distinta com 1 ou mais ocorrências (2 erros na mesma linha = 1 linha e 2 ocorrências); pedido com erro = pedido distinto (2 lotes com erro no mesmo pedido = 1 pedido, 2 linhas). Peças divergentes somam todas as ocorrências (na taxa, limitadas às peças da linha). Pareto e tipos contam ocorrências. O painel traz o quadro **Como contamos**.
* **Números absolutos (04/12/2026).** Toda leitura do painel mostra a produção e os erros em números inteiros, não só percentuais: _"Separou 30 pedidos (412 linhas, 2.318 peças) e errou em 1 pedido (2 linhas, 5 peças; 2 ocorrências): 3,3% dos pedidos, 0,5% das linhas, 2,2 por 1.000 peças — …meta"_; no período: _"Em 21 dias separou 118 pedidos (…); errou em 1 pedido (…). Média diária: 0,1% de pedidos com erro (total do período: 1 de 118, 0,8%)"_. Vale por separador, conferente, dia/semana/mês e geral (`ErrosCore.leituraDe`), na tela de **Desempenho por separador** e nos CSV. Cartões do topo: pedidos, linhas e peças conferidos e pedidos, linhas, peças divergentes e ocorrências de erro. As tabelas (comparativo e dia a dia) e os CSV trazem lado a lado **Pedidos separados · Linhas · Peças · Pedidos com erro · Linhas com erro · Peças divergentes · Ocorrências de erro** e depois as taxas. Linhas sem separador identificado no SC9 não entram no ranking; o aviso em **Qualidade do dado** diz quantos pedidos, linhas e peças são (e quantos têm erro). A média diária, a amostra pequena e o semáforo não mudaram; os registros gravados não são tocados.
* Substitui a antiga "cobertura" (conferidos na aba ÷ separados), que deixou de fazer sentido. No lugar, **Qualidade do dado**: pedidos conferidos sem separador/conferente identificado no SC9, pedidos que entraram pela Saída, bloqueados fora da conta e erros lançados fora do SC9.
* O período padrão do painel cobre **todos os dias de conferência do SC9 carregado** e a tela mostra o período e a data/hora da carga do SC9 usados.
* O **Desempenho por separador** usa exatamente este denominador (só Cambuci, como o restante daquele módulo).

Exemplo: o separador separou 50 pedidos conferidos e 1 teve erro lançado: 2,0% (entre 0,4% e 10,5%). Se o conferente nunca lançou "sem erro" para os outros 49, eles continuam contando como conferidos sem erro. Antes, só o pedido lançado entrava na base e a taxa parecia muito maior.

### Como a medição é calculada
Cada erro é atribuído ao **separador da linha** no SC9 (linhas sem separador vão para "Sem separador" e ficam fora do ranking). Um pedido conta uma vez para cada separador que tem linha nele. As peças divergentes de uma linha nunca passam das peças da linha.

| Indicador | Fórmula | Por quê |
|---|---|---|
| Taxa de pedidos com erro | pedidos com 1 erro lançado ou mais ÷ **pedidos conferidos no SC9** | leitura direta para o líder (meta padrão 3,0%) |
| Taxa de linhas com erro | linhas com erro ÷ linhas conferidas | pedido grande tem mais chance de errar; a linha normaliza o tamanho (meta padrão 0,5%) |
| Peças divergentes por 1.000 | peças divergentes ÷ peças conferidas × 1.000 | normaliza o volume (meta padrão 1,0 por 1.000) |
| Acurácia e pedidos perfeitos | 1 − taxa de linhas; 1 − taxa de pedidos | leitura direta |
| Ocorrências por 100 pedidos | ocorrências (erros lançados) ÷ pedidos conferidos × 100 | conta vários erros no mesmo pedido e na mesma linha |
| **Índice de qualidade** | 100 × (1 − (0,4 × taxa de pedidos + 0,4 × taxa de linhas + 0,2 × taxa de peças)) | resume as três visões; **pesos configuráveis** (40/40/20), componentes sempre à vista; a meta do índice é a média ponderada das três metas (erro de 1,42%, índice de **98,58**) |
| Amostra e confiança | n = pedidos conferidos no SC9; **menos de 30 = amostra pequena** (configurável); intervalo de **Wilson 95%** da taxa de pedidos e do índice | não punir 1 erro em 3 pedidos |
| Meta e semáforo | até a meta = verde; até 2× a meta = amarelo; acima = vermelho; menos de 30 pedidos = cinza (amostra insuficiente). Cada taxa tem o seu semáforo e a **situação principal é a do índice composto**. Menos de 5 dias com conferência no período: aviso de leitura apenas indicativa | metas, faixa, pesos e amostra configuráveis; "confirmado" só quando o intervalo de confiança do índice inteiro está acima da meta. Justificativa e fontes das metas: `docs/erros-separacao-analise.md`, seção "Metas adotadas" |
| Qualidade do dado | pedidos conferidos sem separador/conferente no SC9; erros lançados fora do SC9 (pendência); pedidos via Saída; bloqueados fora | mostra o que não conseguiu entrar na conta (substitui a cobertura) |
| Pareto e tendência | erros por tipo, produto e lote com % acumulado; últimos 30 dias × 30 dias anteriores (melhorando/estável/piorando só com amostra mínima nos dois) | onde agir e se está melhorando |

A taxa de peças usa as **linhas** como unidade para o intervalo (os erros se agrupam por linha), o que o deixa mais largo e mais honesto.

**Metas padrão** (versionadas; o administrador altera em Metas e acessos): pedidos com erro **3,0%** (amarelo até 6,0%); linhas com erro **0,5%** (amarelo até 1,0%); peças divergentes **1,0 por 1.000** (amarelo até 2,0); índice composto: erro até **1,42%**, ou índice de qualidade **98,58** ou mais (amarelo até 97,16); amostra mínima de **30 pedidos**. Para pedidos com muitas linhas, 99,5% de acerto por linha equivale a cerca de 3% de pedidos com erro (pedido de 6 linhas), por isso a meta de pedidos não é 1%.

**Exemplos** (metas padrão, amostra mínima 30):
* **Pedido enorme, 1 peça errada:** 150 linhas e 6.000 peças, 1 peça errada em 1 linha. Taxa de pedidos 100% (n = 1: amostra pequena, sem semáforo e fora do ranking), mas taxa de linhas **0,67%** e **0,17 peça por 1.000**: o erro foi pequeno diante do tamanho do pedido.
* **50 pedidos, 1 pedido errado:** 2,0% de pedidos com erro, **[0,4%–10,5%]**; taxa de linhas 1,0% (100 linhas, amarelo); 2 peças por 1.000 (amarelo); índice 98,76, acima da meta composta de 98,58: situação principal verde, **não conclusivo** para qualquer problema (o intervalo de pedidos inclui a meta de 3%).
* **3 pedidos, 1 errado:** 33,3% **[6,1%–79,2%]**, amostra pequena: aparece como "amostra insuficiente", sem ranking.
* **Zero erro em 30 pedidos:** 0%, acurácia 100%, verde; o teto do intervalo ainda é ~11%: com poucos pedidos "zero" não prova perfeição.

### Painel Qualidade da separação (só administrador)
Filtros de período (padrão: todo o SC9 carregado; atalhos 7/30 dias e mês), armazém, separador e conferente (o do SC9). No topo, o período e a carga do SC9 usados e quatro cartões: **pedidos conferidos no período (SC9)**, **pedidos com erro lançado**, **taxa geral** e **média por dia**. Em seguida o **Comparativo lado a lado**, por separador, conferente, dia, semana ou mês: pedidos conferidos · pedidos com erro · taxa (com "entre x% e y%", Wilson 95%) · linhas · linhas com erro · taxa de linhas · peças · peças divergentes por 1.000 · acurácia · índice · semáforo · diferença para a média da equipe (pontos percentuais) · posição, mais uma barra horizontal com a taxa da pessoa, a meta (traço azul) e a média da equipe (traço preto) e uma **leitura em linguagem simples** por linha (ex.: "Separou 50 pedidos e teve 1 com erro (2,0%): dentro da meta de pedidos (3,0%)" ou "Amostra pequena (menos de 30 pedidos): não concluir"). A ordem pode ser por posição (índice), mais pedidos com erro, maior taxa ou mais pedidos; **amostra pequena sempre fica depois, em cinza, sem posição**, então 1 erro em 3 pedidos nunca aparece acima de 5 em 300 sem o aviso. Depois, os indicadores completos, a **Qualidade do dado** (com a lista de erros que ainda não entraram na taxa), tipos de erro, Pareto de produtos e lotes, Pareto de produtos e lotes, pedidos com erro (itens, lotes, tipo, quantidade, quem conferiu, histórico do pedido) e exportação do **comparativo** (CSV para Excel com os mesmos números e uma seção "Como ler") e exportação para Excel (CSV com ";" e acentos). **Metas e acessos**: o administrador ajusta as metas (pedidos, linhas e peças por 1.000), a faixa de atenção, os pesos e a amostra mínima (gravados com versão e histórico) e usa o painel único de acessos.

### Histórico do pedido
Dentro da aba (e na lista de pedidos com erro): separador e conferente de cada linha, horários (liberação, início/fim do pick, conferência), saída p/ Expedição, despacho, nota e o registro de erros. Só perfis internos. O número da linha é a ordem na base (o parser não guarda o item do Protheus).

### Perfis, limites e dados
* Lança a conferência: administrador, quem tem a aba **Saída p/ Expedição** (perfil `saida`, sem concessão separada) e o perfil `conferencia_erros` (compatibilidade; para quem precisa só da Conferência). `conferencia_erros` é concedido pelo administrador no painel único **Acessos de Distribuição e Conferência** (aba Metas e acessos, ou aba Capacidade e histórico da Distribuição); o bundle não o conhece e a tela de Acessos o preserva. **Medição de erros = só administrador**: o perfil `conferencia_erros` fica restrito à tela de lançamento (bipar, itens e lotes, tique de erro, concluir) e ao atalho; painel, Pareto, taxas, metas, semáforo, ranking, configuração, exportações, histórico e todas as rotas de leitura/estatística (`/api/erros/painel`, `/lista`, `/historico`, `/config`, `/acessos` e `/api/desempenho/*`) respondem 401 sem sessão e 403 para qualquer outro perfil (inclusive `geral`, `distribuicao` e a liderança com acesso "Ocorrências"). Conferente não vê nome de separador nem resultados. Vendedora nunca vê a aba nem nomes de separador ou conferente. Concessões e retiradas ficam na auditoria (`acessos-qualidade-auditoria.json`).
* Dados em `erros-separacao-AAAA-MM-DD.json` (um por dia, só acrescenta), `erros-separacao-config.json` e `erros-separacao-dias.json`. Rotas `/api/erros/*` com ETag/304, sem polling, limites de taxa e gravação em fila.
* Se existir `distribuicao-AAAA-MM-DD.json` (aba Distribuição), o separador designado é mostrado e guardado; nada depende dele.
* **Fica para depois:** arquivamento mensal, foto do erro, comparação designado × separador do SC9, nº do item e Qt Conf. Rea (exigem mudar o parser do SC9, decisão do líder), alertas por tendência.

## Indicador I 09 · OM e OS do almoxarifado

Módulo aditivo (`indicador-i09.js`, `indicador-i09-ui.js` e as rotas `/api/indicador-i09`). Nenhum arquivo existente foi alterado além de duas linhas de `<script>` no `index.html`, a liberação dos dois arquivos no servidor e o novo bloco de rotas no `server.js`.

Calcula, da SC2 do Protheus, os dois indicadores do BSC I 09 com as mesmas regras da aba Indicators da planilha de controle:

- **OM (o almoxarifado separa):** Mod. OP Montagem Produto Acabado ou Serviço Retrabalho, sequência 01, sem filtro de armazém.
- **OS (o almoxarifado estoca):** Mod. OP Serviço de Componente, Intermediário, Semi-Acabado ou código 4, qualquer sequência e armazém, só produtos usinados (fora da lista Não considera).
- Nos dois: quantidade = Qtd.Produzid, mês = mês da DT Real Fim. O tipo vem da lista Type Korea (código → classificação); sem tipo aparece como "(sem tipo)".
- Perda = coluna Perda; enviado = coluna Quantidade da OP; % de perda = perda ÷ enviado.

**Uso.** O administrador sobe a SC2 do mês no campo "SC2 do mês" da tela inicial (ou em Indicador I 09 → Atualizar base), informa a data da extração e grava. Só o mês enviado é substituído; os demais ficam como estão. O cálculo roda no navegador; o servidor guarda as linhas da SC2 de cada mês (`indicador-i09.json`) e a configuração (`indicador-i09-config.json`: metas de OM e OS, feriados, tipo de cada produto e lista Não considera). Leitura: administrador ou perfil geral; gravação: só administrador.

**Dashboard.** OM e OS lado a lado (% da meta, real, saldo, perda), peças por dia, % da meta acumulada, comparativo, por tipo com % de perda e dia a dia. O Relatório Geral ganha as abas `I09 Dashboard`, `I09 Mês a mês`, `I09 Por tipo` e `I09 Por dia` (mês mais recente da base).

**Primeira vez.** Importe a carga inicial em Atualizar base → Importar base (.json). Os dados da empresa (SC2, tipos de produto) não ficam no repositório.

Validação: `node --test` (modelo e rotas), mais conferência com os números da planilha de controle: OM de Setembro 160.523 e Outubro 163.157; OS de Setembro 278.257 e Outubro 259.969.


## Controle 02 → 01 por recebimento físico e SD3

A aba passa a começar por quem recebe no 01: lote e quantidade recebida, com data, pessoa e identificador gravados pelo servidor. Não exige lançamento de envio pelo 02. A leitura mantém o reconhecimento de códigos/GS1 existente. O histórico anterior de envios e confirmações fica preservado, paginado e exportável em uma seção própria; não é convertido em recebimentos novos nem consome documentos desta conferência.

Usuários com acesso ao Controle 02 → 01, incluindo operadores, importam o SD3 completo do período pela própria aba, confirmam a filial e as datas de cobertura e conferem a prévia antes de aplicar. A atualização substitui somente os movimentos daquela filial dentro do período informado e retém os demais períodos. Arquivos repetidos ou sobrepostos não acumulam saldos. Cada aplicação salva uma cópia de segurança; os recebimentos físicos, SB8 e base global não são substituídos. O arquivo deve incluir as colunas Tipo de movimento, Produto, Quantidade, Armazém, Documento, Data de emissão, Lote e Estornado. Filial e Tipo RE/DE são reconhecidos quando presentes; sem coluna Filial, usa a filial explicitamente selecionada na tela. Movimentos de outros tipos ou sem lote ficam fora da conferência de lotes.

São usados movimentos 999/499, com RE4/DE4 ou RE7/DE7 quando o tipo RE/DE está informado. Estornados e reversões de outros tipos não validam recebimentos. Para conferir, saída do 02 e entrada no 01 precisam compartilhar filial, data, documento, produto e lote e ter quantidades iguais. Entrada em outro armazém ou documento com pontas divergentes é evidência de divergência. A tela identifica o movimento documentado, sem afirmar saldo atual do estoque a partir do SD3.

A regra existente de recebimentos parciais é atendida pela distribuição da quantidade documental entre os registros do mesmo lote/produto/filial, em ordem de recebimento. Uma transferência não pode conferir duas vezes a mesma quantidade. Mantém a janela anterior de dois dias para movimentos que precedem o recebimento; lançamentos posteriores podem regularizar a pendência e ficam identificados pela data documental. Quantidade restante do SD3 sem recebimento é exibida à parte. Lote repetido em produtos diferentes exige identificação do produto antes de conciliar.

Verde: quantidade recebida conciliada. Aguardando SD3: falta cobertura atualizada para a data do recebimento, sem presumir erro pela ausência no arquivo antigo. Vermelho: diferença ou transferência não encontrada no SD3 já coberto. Um arquivo importado antes de um novo recebimento no mesmo dia não comprova ausência desse movimento posterior. O arquivo do dia seguinte permite conferir os recebimentos anteriores. Correções exigem cancelamento com motivo por quem registrou ou administrador; preservam o lançamento original e liberam sua quantidade documental para a conferência dos demais registros.

Persistência separada em controle-recebimentos.json, protegida por perfil controle0201. Importação do SD3 exige perfil controle0201, envio sequencial, prévia, proteção contra concorrência e backup. Cada usuário só pode enviar, conferir, aplicar ou cancelar a importação que ele próprio iniciou. Identidade e data vêm da sessão/servidor; repetição de uma solicitação de recebimento com o mesmo identificador é idempotente. Não há novas dependências. A tela consulta a posição do servidor, oferece busca/filtro e 50 recebimentos por página. Exportação usa o recorte completo e relaciona as quantidades conciliadas aos documentos; histórico antigo tem exportação independente sem limpeza de dados.

Validação: testes do cálculo, parser, servidor e interface cobrem parciais, documentos/filiais/produtos distintos, estornos, atualizações repetidas/sobrepostas, cobertura antiga, lançamento tardio, concorrência, permissões, cancelamento auditado, rascunho/idempotência, exportação completa e preservação das bases antigas. Conferência local no navegador com SD3 CSV fictício: GS1, duas entregas de 4 e 6 conciliadas com 10 transferidas, destino 18 em vermelho, ausência no período coberto em vermelho, produto ambíguo resolvido, recebimento posterior à importação aguardando SD3, páginas de 50 e 7 registros, busca e celular de 390 px sem alargar a página.

A visão de gestão do Controle 02 → 01 usa três indicadores principais e um recorte compartilhado de filial e data do recebimento (horário de São Paulo). O padrão é Últimos 7 dias; Hoje, Personalizado e Todo o histórico permanecem disponíveis. Busca e situação refinam apenas a lista e a exportação, sem alterar os indicadores do período. A conferência documental é calculada sobre todo o histórico antes do recorte visual, preservando a distribuição de entregas parciais.

As prioridades mostram até três recebimentos com divergência ou produto a identificar, com acesso aos registros do lote. Documentos, mensagens complementares e correção ficam nos detalhes do registro. A área de documentos SD3 ainda sem vínculo e o histórico anterior permanecem separados do período de recebimentos, com essa distinção indicada na tela. Novas importações registram o usuário responsável a partir da sessão; importações anteriores não recebem um responsável presumido.

## Relatório de divergências do 59 (Entradas TDC → Exportar relatório)

O modal tem **Imprimir relatório** (abre o relatório e já chama a impressão), **Baixar PDF** (gera e baixa o arquivo direto, sem janela de impressão), **Baixar .html** e **Baixar Excel (dados)**. O PDF é montado no navegador com html2pdf.js (`vendor-html2pdf.js`, MIT, servido pelo próprio servidor): a página do relatório roda escondida, em A4 retrato, e o arquivo sai como `Relatorio_Entradas_TDC_<de>_a_<ate>.pdf`. É um PDF de imagem (o texto não é selecionável); se a biblioteca não carregar, a tela avisa para usar Imprimir e escolher Salvar como PDF. Dentro da própria página do relatório também há os botões Imprimir e Baixar PDF.

## SD3 enviado pelo perfil do TDC (Entradas TDC → Dados)

Quem tem o perfil `alteracoes` (o mesmo que vê Entradas TDC e a análise de alteração pós-faturamento) envia a movimentação (SD3) no quadro "2 · SD3 — movimentação" da aba Dados, além do administrador na tela inicial ("Movimentação interna"). Os dois caminhos gravam a mesma base (`POST /api/movimentacao-analise`, mesmo formato compacto: só linhas com lote), então um envio alimenta o painel do TDC e a análise de alteração. A rota passou de "somente admin" para admin ou perfil `alteracoes`; quem não tem o perfil continua recebendo 403. A leitura da planilha (`detectarColunasSD3`, `lerSD3`, `compactarSD3` em `entradas-tdc.js`) segue as mesmas regras da tela inicial: aba "Movimentação" (ou a primeira com o cabeçalho reconhecido), colunas TP Movimento, Produto, Quantidade, Armazém, Documento, DT Emissão, Usuário, Lote, Tipo RE/DE, Estornado e Valid. Lote. Testes em `tests/entradas-tdc-sd3.test.cjs`.

Correções no Controle 02 → 01 exigem motivo e preservam o lançamento original cancelado, com responsável e data. O botão explicita que salvar o motivo cancela o registro; a quantidade correta é registrada em um novo recebimento. A exportação contém o motivo no recorte e uma aba Correções com os cancelamentos dos recebimentos da filial e período selecionados, independente da busca e situação da lista.

Na conferência, quantidades vinculadas parcialmente a documentos válidos aparecem como Saldo parcial, com a diferença explícita. Sem documento válido correspondente, o registro aguarda cobertura suficiente do SD3 ou aponta divergência quando a cobertura já permite avaliar. Mensagens distinguem quantidade insuficiente, documentos consumidos por outros recebimentos e transferência não encontrada.

Bipagens parciais do Controle 02 → 01 são vinculadas pelas quantidades efetivamente distribuídas aos mesmos documentos válidos, respeitando filial, produto e lote. Uma bipagem de 135 para documento de 245 fica com Saldo parcial; ao receber as 110 restantes, ambas passam a conferidas e descrevem o vínculo. As bipagens permanecem separadas, com seus responsáveis e horários. Um documento já iniciado e ainda aberto pode ser completado depois da janela inicial de dois dias; documentos antigos sem vínculo anterior continuam sujeitos à janela existente.

Recebimento com parte da quantidade conciliada e parte excedente também aparece como Saldo parcial, explicitando o excesso. Novas bipagens não regularizam excesso sem documento correspondente ou correção. Destino incorreto, documentos inválidos, produto ambíguo e ausência de evidência continuam com suas indicações próprias. Cancelar uma bipagem recalcula o grupo e reabre a pendência quando necessário.

A tela mantém três indicadores: Conferidos, Pendentes (parciais e aguardando SD3 discriminados) e Divergências. O filtro de situação distingue Saldo parcial de Aguardando SD3. A exportação inclui uma aba Bipagens parciais, com o grupo completo dos registros exibidos e seus documentos, mesmo quando alguma bipagem está fora do recorte. Totais do grupo são identificados como referência para evitar soma duplicada. Os grupos são calculados no servidor sobre todo o histórico e enviados uma única vez, sem alterar os lançamentos originais.

## I 09: SC2 grava na hora e abas em paisagem no Relatório Geral

- Ao escolher o SC2 (tela inicial ou aba Atualizar base), os meses lidos são gravados automaticamente, desde que nenhum fique com menos linhas do que já está guardado. Se algum mês for ficar menor (arquivo mais antigo ou parcial), a tabela de conferência aparece e a gravação continua dependendo de "Gravar meses marcados".
- As abas `I09 Dashboard`, `I09 Mês a mês`, `I09 Por tipo` e `I09 Por dia` do Relatório Geral saem em orientação paisagem, ajustadas à largura de uma página. O SheetJS gratuito não grava a orientação, então o .xlsx pronto é reaberto (zip) e só essas abas recebem o ajuste (`paisagemXlsx`). Se o navegador não tiver `CompressionStream`, ou o ajuste falhar, o arquivo sai normal, em retrato. Testes em `tests/indicador-i09-paisagem.test.cjs`.

Exportações Excel passam pelo módulo compartilhado export-workbook.js, carregado antes das telas. O módulo normaliza nomes de abas (caracteres proibidos, limite de 31 caracteres, aspas nas extremidades e nomes repetidos) e nomes de arquivos, preservando linhas, tipos e filtros de origem. Erros de geração/download são apresentados e propagados para interromper ações posteriores. A súmula de Entradas TDC usa o mesmo limite de download, mantendo suas larguras e formatos; o gancho do I 09 no Relatório Geral permanece preservado.

Validação da revisão de exportações: botão Excel de atrasados executado a partir da segunda página na cópia local; arquivo baixado e relido com os 88 pedidos do recorte. Geração e releitura adicional com 35 abas representativas das áreas, números fracionados, datas, códigos com zeros e motivos de correção. Dados de teste fictícios; nenhum dado de produção foi alterado.

## Transportadora nas exportações de pedidos

As planilhas geradas a partir de listas de pedidos (atrasados, em aberto, enviados, pedidos críticos, atraso de faturamento, faturados sem despacho e demais listas do recorte) ganharam a coluna **Transportadora**, logo depois do Cliente. O nome vem do SC5 (código → Brasil, São Paulo, Retira 01–04, Emergência; códigos ainda sem nome aparecem como "Código N"), com a coluna do próprio SC9 como alternativa; sem informação, aparece "Não informada". As exportações de Saída, Recebimento e Coleta por transportadora já traziam essa informação.

## Consolidado semanal ou mensal (Cambuci + filiais + Tamboré)

No cabeçalho do painel, o botão **Consolidado** abre uma caixinha para escolher **Semana** (segunda a domingo) ou **Mês** e baixa o Excel `Consolidado_Cambuci_09a13Nov2026.xlsx` (ou `…Novembro2026.xlsx`). O padrão é o último período fechado; o que ainda está em andamento aparece como "(parcial)". Usa só o que já está carregado no painel (SC9, SC5, Entrega e nomes dos itens), sem subir nada novo. Cálculo em `consolidado.js`, botão em `consolidado-ui.js`.

- **Abas:** Dashboard (totais, status, por armazém, tendência diária e, no mês, por semana), Base de Dados (um pedido por linha, com NF, status, separador, conferente e transportadora, com filtro), Ranking Itens por Armazém (top 10 em peças, com o nome do item) e Por Transportadora. O Excel sai com o mesmo desenho do dashboard: título azul, cartões de KPI, tabelas coloridas, barras de dados, dois gráficos nativos (pedidos por dia Enviado × Atrasado × Pendente, e Pedidos × Peças em dois eixos) e, no mês, a tabela por semana. Na Base de Dados o status é colorido; Ranking e Transportadora têm barras e linha de Total. Geração em `consolidado-xlsx.js` (ExcelJS + JSZip, carregados só ao clicar em `vendor-exceljs.js` e `vendor-jszip.js`, com as licenças ao lado). Se algo falhar, baixa o Excel simples de antes (sem cores e gráficos) e avisa.
- **Regras (as mesmas dos consolidados feitos antes fora do sistema):** armazéns **Cambuci, BH, CE, DF, RJ e Tamboré** (cabeçalho do Excel e da caixinha: "Armazéns: Cambuci, BH, CE, DF, RJ e Tamboré"); pedidos com Implacil no nome do cliente (transferência interna) ficam de fora; as regras de bloqueio e itens "IP" já vêm do painel (linhas bloqueadas continuam fora de toda conta). **Cambuci e Tamboré** = Enviado se o pedido está na Entrega; sem Entrega mas separado e conferido = Pendente; senão Atrasado. **BH, CE, DF e RJ** = Enviado só precisa de NF; sem NF e liberado antes do corte (último dia do período) = Atrasado.
- **Tamboré no Consolidado (desde 02/12/2026).** Antes ficava de fora, herança dos consolidados manuais; a pedido do Arthur ("Tamboré só conta que nem o Cambuci, pedido do 01") entrou como a última linha de armazém, com a regra do Cambuci e o mesmo recorte de período. Na base o armazém se chama `Tambore` (sem acento); nas telas e planilhas aparece "Tamboré". A fonte é o campo **Base SC9 — Tamboré** da tela de carga (o leitor `tn` do `bundle.js` rotula o arquivo como `Tambore`; as linhas do armazém T3 do SC9 principal recebem o mesmo rótulo e não há marca de origem, então as duas fontes se somam, sem remoção de duplicadas). Armazém T4 e outros continuam fora. A aba Entrega do arquivo de Tamboré é somada à do SC9 principal (a chave é o número do pedido). O Excel mostra, na linha 4 do Dashboard, a contagem de pedidos de Tamboré na Entrega e sem Entrega, e um aviso quando não há Tamboré no período consultado (por exemplo, arquivo de novembro com Consolidado de dezembro: "Carregue o SC9 de Tamboré de dezembro"); a mesma mensagem aparece na caixinha do botão. O aviso lê as datas de liberação da própria base, não altera nenhuma conta. A tela de carga é mantida pelo `bundle.js` (a escolha do arquivo de Tamboré fica só no navegador; o servidor guarda a base mesclada, sem origem por arquivo).
- **O que continua sem Tamboré (decisão pendente do Arthur):** indicadores do dashboard e KPIs do SC9 no `bundle.js`/`server.js` (o dashboard próprio já listava Tamboré à parte), Risco hoje, Sair hoje e Saída para expedição (só Cambuci), rastreio (regra própria), Histórico de atraso gravado (`atraso-historico-AAAA-MM.json`: dados antigos não foram reescritos) e o Relatório Geral do painel de atraso (regra própria por pedido). Já usam a mesma lista do Consolidado e passam a incluir Tamboré: Geral lançado × expedido (`atraso-geral.js`) e o filtro de armazém dele (aceita "Tamboré").
- **Pedido liberado em partes:** conta em cada período só com as linhas liberadas naquele período, igual aos consolidados anteriores. Por isso o total do mês pode diferir da soma das semanas.
- **Transportadora:** vem do SC5 (código sem zeros à esquerda → nome); `10085` aparece como TCS (é o que a aba Entrega registra para esses pedidos); códigos sem nome seguem como "Código N" e sem informação como "(não definida)".
- **Datas numéricas:** exportações do Protheus trazem Dt Fim Pick / Dt Fim Conf como número (serial do Excel) nas linhas mais recentes. O painel passou a ler esses números como data; antes essas linhas apareciam como "não separadas".
- **Validação:** o consolidado de 09 a 13/11/2026 gerado no navegador com a base de 17/11 bate coluna a coluna com o que foi feito à mão (1.165 pedidos, 33.494 peças, 1.154 enviados, 4 atrasados, 7 pendentes). Testes em `tests/consolidado.test.cjs` e `tests/consolidado-xlsx.test.cjs`. No Excel estilizado os números são os mesmos; só muda a ordem de itens empatados no Ranking.

## Relatório Geral com visual novo e botão Histórico de Atraso

O botão **Relatório Geral** do painel baixa o Excel com o mesmo desenho do Consolidado (faixa azul, cartões de indicadores, tabelas com cabeçalho azul e listras, barras de %, gráfico na Tendência Diária). As abas e colunas são as mesmas de antes (Resumo, Por Armazém, Tendência Diária e Semanal, Top 5 Itens, Top Separadores, Alertas); porcentagens e datas viram valores de verdade do Excel. Geração em `relatorio-geral-xlsx.js` (ExcelJS + JSZip, `vendor-exceljs.js` e `vendor-jszip.js`, carregados só ao clicar). Se algo falhar, baixa o Excel simples de antes.

Ao lado dele fica o botão **Histórico de Atraso** (`atraso-historico-ui.js`, Excel em `atraso-historico-xlsx.js`): escolhe o mês e baixa `SC9_Historico_Atraso_AAAA-MM.xlsx`.

- **Resumo do Mês:** cartões do último dia, dois gráficos (% de atraso de estoque × faturamento por dia; entraram × saíram por dia) e a tabela dia a dia (pedidos na base, atraso de estoque e de faturamento em pedidos, peças e %, total, entraram, saíram, continuam e uma frase de comparativo). O dia é um link para a aba dele.
- **Uma aba por dia (DD-MM-AAAA, a mais recente primeiro):** cartões, o **comparativo com o dia anterior gravado** (frase "Melhorou/Piorou/Igual", tabela dia anterior → saíram → continuam → entraram → hoje), a lista dos pedidos em atraso (pedido, armazém, liberado em, dias de atraso, **peças**, **transportadora**, tipo, situação e se é novo, continua ou mudou de tipo) com filtro, e ao lado a lista dos que **saíram do atraso** desde o dia anterior. O comparativo atravessa a virada do mês.
- **Transportadora e peças:** a transportadora vem do SC5 pelo número do pedido (código → nome, a mesma tabela do Consolidado); peças é a quantidade liberada do pedido.
- **Não apaga nada:** clicar em Baixar grava a foto de hoje (e a carga do SC9 pelo administrador também grava) em `atraso-historico-AAAA-MM.json`, um arquivo por mês; o mesmo dia é trocado pela versão mais recente e os outros ficam. Rotas `GET/POST /api/atraso-historico` (somente administrador); regras em `atraso-historico.js`.
- **Regras:** *Faturamento* = sem nota, já separado e conferido (entra também "em processo", como o "Atraso Faturamento" do Resumo). *Estoque* = qualquer outro pedido Atrasado (ainda não separado/conferido ou, se já tem nota, ainda sem saída na Entrega), o mesmo "Atrasados" do painel. % = pedidos em atraso ÷ pedidos da base no dia. "Saiu do atraso" = estava na lista do dia anterior e não está mais (enviado, faturado ou regularizado).
- **Só passa a existir daqui para frente:** dias anteriores à primeira foto gravada depois desta versão não existem; o primeiro dia sai sem comparativo.
- **Validação:** com a base real de 17/11 no navegador, o Resumo bate com a aba do dia (Atrasados 144 = 142 de estoque + 2 de faturamento), as transportadoras aparecem e dias gravados antes continuam no arquivo. Testes em `tests/relatorio-geral-xlsx.test.cjs`, `tests/atraso-historico-xlsx.test.cjs` e `tests/atraso-historico-server.test.cjs`.

## Ocorrências da expedição

Aba **Ocorrências da expedição** (menu Operação). A expedição registra o que impede um pedido de sair, com as colunas da planilha que já usava: **Nº da Nota Fiscal, Data da Ocorrência, Detalhes, Responsável, Solução e Data da Solução**. Pode digitar uma linha ou **colar várias do Excel** (notas que já existem com a mesma data e detalhe são puladas). Datas aceitam `24/11/2026`, `24/11` e `11/24/2026`.

- **Acesso**: administrador e o perfil novo `ocorrencias` (liberar em Acessos, botão "Ocorr."). Não depende da base estar aberta no navegador.
- **O SC9 completa sozinho**: procura a nota no último SC9 salvo e mostra pedido, cliente, armazém, transportadora, valor e se o pedido já saiu (Saída p/ Expedição) ou foi despachado (planilha de Entrega).
- **Status automático**: Aberta, Aberta · atrasada (3 dias ou mais sem solução), Em andamento (tem retorno escrito, sem data da solução), Resolvida · falta despachar, Resolvida e despachada, Pedido despachado · fechar a ocorrência. A coluna **O que fazer** diz o próximo passo.
- **Compartilhada** pela equipe e guardada no servidor (`ocorrencias-expedicao.json`). Na primeira abertura entram as 3 linhas que a expedição já tinha. Botão **Baixar para Excel** (CSV).
- Código: `ocorrencias-store.js` (validação), `ocorrencias-lookup.js` (nota → pedido), `ocorrencias.js` (datas e status), `ocorrencias-ui.js` (tela), rota `/api/ocorrencias`.

## Recebimento Expedição em 3 abas (Bipar · Planilha de entrega · Entregas/POD)

Tudo usa a mesma base central (`recebimento-exp-AAAA-MM-DD.json`, uma entrada por pedido bipado). Campos novos das entradas são opcionais e **só se acrescenta**: nada é apagado nem sobrescrito.

- **Perfis** (cadastro de usuário, marcados pelo administrador): `exp_bipar` (só bipa; no `GET /api/recebimento` vê apenas o que ele mesmo bipou hoje, sem planilha, importação nem POD), `exp_planilha` (ver, filtrar, imprimir, observar e trocar transportadora), `exp_pod` (conferir entregas). Os antigos seguem valendo: `recebimento` = bipar + planilha; `despacho` = planilha + importar da Entrega; administrador = tudo. `GET /api/expedicao/acesso` diz quais abas a pessoa tem.
- **Planilha** (`GET /api/expedicao/planilha?dia=&transportadoras=A,B&q=&situacao=`): um dia por vez (padrão hoje), várias transportadoras no filtro, nota que aparece sozinha depois de um novo `/api/save` ("Aguardando nota" enquanto não existe). `POST /api/expedicao/observacao` acrescenta observações (até 30 por pedido). `POST /api/expedicao/transportadora` troca a transportadora em que o pedido **saiu** (motivo obrigatório; vale para vários ids; a original nunca muda e o histórico fica em `trocas`). A transportadora **efetiva** (a trocada, senão a do pedido) é a usada em tudo: planilha, lista, fechamento do dia e manifesto.
- **Lista de saída** (`POST /api/expedicao/lista`, `{dia, ids}` ou `{dia, transportadoras}`): só pedidos do dia indicado (outro dia = 400), devolve `listaId` (`L-AAAAMMDD-HHMMSS-xxxx`) e um grupo por transportadora; cada impressão fica registrada em `impressoes` das entradas (reimpressão permitida).
- **Entregas (POD)** (`GET /api/expedicao/entregas`, `POST /api/expedicao/pod`): pedidos que saíram (Entrega ou lista impressa) com status pendente/entregue/divergente/não entregue, link da transportadora (só `https://`), "a foto confere com a nota?" (sim/não/não vi), quem conferiu e quando, histórico. O app só guarda o link e o resultado; a foto é conferida por uma pessoa.
- Gravações são serializadas na fila `recebimento` (observações, trocas, POD e impressões simultâneas não se perdem) e têm limite por minuto por pessoa. Testes: `tests/expedicao-3abas-server.test.cjs` e `tests/expedicao-vinculo.test.cjs`.

## Pedidos fixados (painel inicial)

No **Resumo da operação** (painel inicial) há o quadro **📌 Pedidos fixados**: digite o número do pedido (atrasado ou não) e, se quiser, uma observação, e clique em **Fixar pedido**. A lista é **compartilhada pela equipe** (administrador e perfil `geral`), fica guardada no servidor (`pedidos-fixados.json`) e cada pedido mostra cliente, armazém, transportadora, nota, etapa (separado → conferido → faturado → Saída p/ Expedição → despachado) e a situação em relação ao horário.

- **Atrasados entram sozinhos**: logo abaixo, a lista "Em atraso" traz todos os pedidos com status Atrasado da base (com busca e botão **Fixar**).
- **Horário limite** para sair p/ Expedição (hora de Brasília, só em dias úteis): **Retira 02, 03 e 04 até 16h; Brasil e São Paulo até 17h** (por transportadora). Sem estar na Saída p/ Expedição até lá o pedido fica **VENCIDO**.
- **Saída p/ Expedição**: o servidor procura o pedido fixado nas bipagens da Saída (ignora zeros à esquerda); ao aparecer, o pedido passa a "Saiu p/ Expedição" e gera um aviso. Despachado (planilha de Entrega) fica como concluído.
- **Alarme** (enquanto o SC9 estiver aberto, em qualquer aba): resumo do dia ao abrir; aviso 60 min e 15 min antes do limite; ao vencer, repete a cada 30 min; aviso quando o pedido sai p/ Expedição. Aparece na tela (faixa vermelha + avisos), toca um som e, se você clicar em **Ativar avisos do navegador**, também usa a notificação do sistema. O som pode ser desligado no próprio quadro. O alarme **não roda com o SC9 fechado**.
- A lógica está em `pedidos-fixados.js` (regras testadas em `tests/pedidos-fixados.test.cjs`) e a lista no servidor em `pedidos-fixados-store.js`; os horários ficam em `limiteDaTransportadora`.

## Página do Histórico de Atraso (link fixo)

`/historico-atraso.html` (arquivos `historico-atraso.html` e `historico-atraso.js`) mostra, no navegador, tudo o que o Histórico de Atraso já grava por dia no servidor, sem baixar Excel. Quem abre o link já logado no SC9 (administrador ou perfil `geral`) entra direto; se não, a própria página pede usuário e senha.

- **Escolha o dia:** faixa com todos os dias do mês (dias sem foto aparecem apagados). `#AAAA-MM-DD` no endereço abre um dia específico; "Copiar link deste dia" gera esse endereço.
- **Detalhe do dia:** frase do comparativo com o dia anterior, cartões (em atraso, estoque, faturamento, peças em atraso, pedidos e peças despachados) com a variação, e a lista de pedidos em três abas: Em atraso, Entraram e Saíram do atraso. Filtros por tipo, situação, armazém, transportadora e busca; colunas ordenáveis; "Baixar lista (CSV)". Clicar num pedido abre todos os dados dele e os dias em que apareceu no atraso.
- **Despacho por dia:** vem da **planilha de Entrega**. Quando o Histórico de Atraso é exportado no SC9, a foto leva junto os pedidos (cada pedido uma vez) e as peças (itens do pedido na base) por data de entrega, e o servidor guarda em `atraso-expedicao-AAAA-MM.json`; `GET /api/atraso-historico` devolve isso em `expedicao`. Um dia só cresce (vale o maior número de pedidos, porque a ponta da planilha pode vir cortada).
- **Status de cada pedido:** coluna "Status do pedido" (e filtro): *Despachado em dd/mm* (planilha de Entrega; a exportação leva junto a data de despacho de cada pedido, guardada em `atraso-entregues.json` por 120 dias), *Estava em atraso · despachado em dd/mm* (despachado depois da foto), *Saída p/ expedição em dd/mm às hh:mm*, *Saiu do atraso · sem despacho* ou *Em atraso*. Na aba "Saíram do atraso" há o resumo de quantos saíram despachados.
- **Saída p/ Expedição em tempo real:** a página cruza os pedidos das fotos com a Saída p/ Expedição (ignora zeros à esquerda; o primeiro registro vale e fica guardado em `atraso-saidas.json`). Pedido que o SC9 marcou como **estoque** mas já foi achado na saída (registrada até o dia da foto) passa a contar como **atraso de faturamento** (só falta a nota), com aviso na tela e a marca "(saída)" no tipo. Isso vale só para a página; o Excel continua como o SC9 classifica. A página refaz esse cruzamento a cada 30 segundos (`GET /api/atraso-historico?so=saidas`), sem mexer nas fotos.
- **Ocorrências da expedição na página:** cada pedido com nota fiscal é ligado às ocorrências registradas na aba Ocorrências do SC9 (mesma nota). A tabela ganhou as colunas **Ocorrência (expedição)** (status e responsável) e **O que fazer**; o detalhe mostra detalhes, responsável e solução; há filtros por ocorrência (aberta, com, sem, sem e 5+ dias) e o CSV leva essas colunas. As ocorrências atualizam junto da Saída p/ Expedição (a cada 30 s).
- **Registrar pelo próprio link:** no fim da página (e no botão "Ocorrências da expedição ↓" do topo) fica o painel completo das ocorrências. Quem abre o link vê e analisa tudo (a leitura usa o código `?k=`); para registrar, editar, apagar ou importar, a pessoa da expedição entra ali mesmo com usuário e senha (precisa do acesso "Ocorr."; o administrador entra com a senha dele). O código do link nunca grava nada.
- **Faturados por dia:** junto do despacho por dia, a página mostra quantos pedidos e peças foram faturados em cada dia (pedidos com nota fiscal, pelo dia da emissão da nota na aba SF2), porque pode faturar mais do que despachar. Aparece em dois cartões do dia (com a diferença para o despachado), num gráfico do mês e em duas colunas do "Dia a dia". O dado vai junto da foto quando o atraso é exportado no SC9 e fica no arquivo do mês (`atraso-expedicao-AAAA-MM.json`, campo `faturados`; vale o maior número do dia). Dias anteriores à primeira exportação com esta versão só aparecem se a base do SC9 exportada ainda tiver as notas deles.
- **Justificar atraso:** em cada pedido da lista de atrasados há o botão **Justificar atraso** (ou **+ Ocorrência**, se já tem). Ele abre o detalhe do pedido (clicar no pedido também abre), com o campo **Por que este pedido está atrasado?**: lista as ocorrências do pedido e deixa registrar/editar ali mesmo (data, motivo, responsável, solução e data da solução). Quem não entrou vê usuário e senha no próprio campo. Funciona sem o painel do fim da página (que depende do React do unpkg); é só escrever o motivo (ex.: cliente pediu para segurar, endereço, cadastro) e quem resolve. Assim o pedido que está parado por motivo que não é culpa da expedição fica explicado na lista, no "O que fazer agora" e no Excel.
- **Ocorrência por nota OU por pedido:** a ocorrência pode ser registrada pelo número da nota fiscal ou, se o pedido ainda não tem nota, pelo número do pedido (pode informar os dois). A página liga a ocorrência ao pedido por qualquer um dos dois. Na colagem do Excel, o pedido vai numa 7ª coluna opcional.
- **O que fazer agora:** quadro no topo do dia que agrupa os pedidos da foto pelo próximo passo (resolver ocorrência, fechar ocorrência de pedido despachado, despachar, levar à expedição, faturar, conferir, separar) e avisa quantos estão há 5+ dias sem ocorrência registrada. Clicar filtra a lista. O próximo passo é calculado pela etapa, pela ocorrência e pelos dias de atraso.
- **Como ler esta página** usa um glossário único (Estoque, Faturamento, Atrasado/Em processo, Ocorrência, O que fazer, setas e cores), com as definições conforme as regras reais do SC9.
- **As fotos e os despachados da Entrega só mudam quando o atraso é exportado.** O SC9 não grava mais a foto ao carregar a base; só o botão Histórico de Atraso grava. A página mostra a data e hora da última exportação.
- **Link sem senha (leitura, registrar e editar ocorrências):** no botão Histórico de Atraso do painel, o administrador gera o link `/historico-atraso.html?k=CÓDIGO`. Quem tiver o link vê o histórico sem login (inclusive a atualização em tempo real da Saída p/ Expedição) e também **registra e edita ocorrências da expedição** (no detalhe do pedido e no quadro "Ocorrências da expedição"); essas gravações ficam identificadas como "Link do histórico" e têm limite de 60 por 10 minutos por IP. **Apagar ocorrência e importar do Excel continuam exigindo usuário e senha** (perfil Ocorrências ou administrador), e o link não administra mais nada. O código tem 192 bits e fica em `atraso-link.json`; "Gerar novo" desativa o anterior e "Desativar" derruba o link (`GET/POST /api/atraso-historico-link`, só administrador). A página não é indexada (`noindex`) e não envia o endereço como referência a outros sites. Quem entra pelo endereço sem código continua precisando do login (administrador ou perfil `geral`).
- A gravação da foto continua só do administrador; a leitura passou a aceitar também o perfil `geral`.
- No painel, o botão **Histórico de Atraso** ganhou o atalho "Abrir a página do histórico".

### Dados do pedido na foto (cliente, nota, valor, etapa)

Cada pedido em atraso gravado na exportação leva também (campo extra da linha, só chaves conhecidas, limpas no servidor): nome e código do cliente, nota fiscal, valor da nota (aba SF2), linhas do pedido, etapa em que parou (separação, conferência, faturamento ou despacho), separador, conferente, fim da separação/conferência, faturado em e liberado às. A página mostra o cliente na tabela, os detalhes ao abrir o pedido, o "Valor em atraso" (só pedidos já com nota), busca por cliente/nota/código, filtro por etapa e as colunas novas no CSV. O Excel do Histórico de Atraso também traz, em cada aba de dia, as colunas Cliente, Etapa em que parou, Nota fiscal e Valor da nota. Fotos gravadas antes dessa versão não têm esses dados (aparecem com "—"); valem a partir da próxima exportação do Histórico de Atraso.

**Excel de atrasados autoexplicativo.** O Excel passa a usar as mesmas regras da página (reclassificação pela Saída p/ Expedição, status do pedido, ocorrências da expedição pela nota fiscal): nova aba **Como ler** (glossário, colunas e cores), bloco **O que fazer agora** na aba do dia mais recente e três colunas por pedido — Status do pedido, Ocorrência (situação atual) e O que fazer (traço nos dias antigos). Ao baixar, o botão lê o histórico completo do servidor (`/api/atraso-historico`); se a leitura falhar, gera o Excel básico como antes.

### Painel executivo do Histórico de Atraso (padrão no link de sempre)

O painel aparece no próprio `/historico-atraso.html` (com login ou com o link `?k=`), **acima** da página de sempre; nada foi removido. O botão "Página anterior" (ou `?painel=0`) esconde o painel e o botão "Painel executivo" volta a mostrá-lo. Ele só lê o histórico já gravado: não grava nem apaga nada.

- Barra de controle: período (7, 15, 30 dias, mês atual, personalizado, podendo cruzar meses), armazém e transportadora (ficam na URL: `p`, `arm`, `tr`, `de`, `ate`), selo de atualização e Imprimir.
- Cartões com valor, variação contra a posição anterior, % e melhora/piora (cor + seta + texto); clicar abre os pedidos na lista. Despachados e faturados são sempre o total da empresa (o dado não tem armazém) e o cartão avisa quando há filtro.
- Gráficos em SVG puro, cada um com "Ver como tabela": evolução (estoque + faturamento, média de 5 dias, dias sem posição como lacuna, fluxo entraram/saíram), produtividade (pedidos ou peças, nunca juntos; média por dia da semana), gargalos por etapa, armazéns e faixas de dias de atraso.
- Definições: em atraso = o que está na posição do dia; 5+ dias = dias de atraso >= 5; aguardando despacho = próxima ação "levar" ou "despachar"; ocorrência aberta = estado de agora (o SC9 não guarda histórico de ocorrências); valor = só pedidos já faturados.
- Modo TV: `&modo=tv` (4 telas em rodízio de 20 s, setas trocam, Esc sai). Impressão: A4 paisagem, 3 páginas (painel + os 20 pedidos mais atrasados).
- Dados novos gravados a partir da próxima exportação (campos opcionais; o que já está gravado não muda): `totalPorArmazem` (pedidos da base por armazém, dá a % de atraso de cada um) e `por` dentro de despachados/faturados de cada dia (detalhe por armazém, faz o filtro de armazém valer também para esses cartões). Antes disso o painel mostra o total da empresa e avisa.
- Código: `atraso-painel.js` (cálculo puro, testado em `tests/atraso-painel.test.cjs`) e `atraso-painel-ui.js` (tela). `historico-atraso.js` ganhou só o ponto de entrada, o filtro `diasMin` e a lista de ações separada por vírgula no `filtrar`.

### Linguagem do painel de atraso

Todo texto exibido no painel de atraso (`atraso-painel-ui.js`, `atraso-painel.js`), na página do histórico (`historico-atraso.js`, `historico-atraso.html`), no botão Histórico de Atraso (`atraso-historico-ui.js`) e nas legendas do Excel (`atraso-historico-xlsx.js`) segue o padrão corporativo: impessoal, objetivo e sem gíria; sem "a gente" nem "nós"; datas em dd/mm (dd/mm/aaaa quando o ano importa); milhar com ponto (29.968) e decimal com vírgula (77,9%). Só o texto mudou: nenhum cálculo, dado gravado, chave de campo ou nome de coluna de exportação foi alterado. O teste `tests/linguagem-painel-atraso.test.cjs` reprova "a gente", "nós", "feito/feitos/feita/feitas", "foto" e frases coloquiais nesses arquivos.

Glossário (termo adotado → significado):

| Termo | Significado |
| --- | --- |
| **Lançado / liberado (no SC9)** | Pedido ou peça liberado no SC9 no período (liberação). |
| **Expedido / enviado** | Pedido com status **Enviado** pela regra do Consolidado: **Cambuci e Tamboré** = pedido registrado na planilha de Entrega; **demais filiais** (BH, CE, DF e RJ) = pedido com nota fiscal emitida (Tamboré entrou nessa conta em 02/12/2026). Substitui "feito". Não mede peça separada ou conferida: compara liberação × envio. |
| **Despachado** | Pedido que consta na planilha de Entrega no dia (cartões e gráficos de produtividade). |
| **Pendente** | Pedido lançado e ainda não enviado que não está classificado como atrasado (status Pendente do Consolidado). |
| **Atraso / em atraso** | Pedido não despachado que passou do prazo, ou já conferido e aguardando apenas a nota (Em processo). **5 dias ou mais** = atraso de 5 dias ou mais. |
| **Percentual expedido** | Pedidos (ou peças) expedidos ÷ pedidos (ou peças) lançados no período. |
| **Semana regular / semana de pico** | Pico = semana (ou dia) com volume lançado acima de Q3 + 1,5 × (Q3 − Q1) (regra de Tukey; com menos de 5 semanas, 1,5 × a mediana). As demais são regulares. "Excluindo picos" calcula as médias só com semanas e dias regulares. |
| **Capacidade de expedição** | Média semanal expedida nas semanas regulares (linha vermelha tracejada do gráfico semana a semana). Volume acima do limite de pico tende a exceder a capacidade. |
| **Posição (do dia)** | Registro do atraso gravado quando o Histórico de Atraso é exportado no SC9. Substitui "foto". |
| **Encaminhado à expedição** | Pedido que passou pela Saída p/ Expedição. Substitui "desceu". Só a saída registrada comprova que o pedido está pronto. |

Exemplo do texto de impacto: "Impacto do volume: nas 3 semanas de volume regular, foram expedidos 100% das peças liberadas; na semana de pico, 77,9%. A capacidade de expedição em semana regular é de 29.968 peças; volume acima de 50.059 peças por semana excede a capacidade."

## Central intuitiva (página das vendedoras)

Meta: a vendedora abre o link e, em menos de 10 segundos, entende onde está o pedido, como acompanhar uma encomenda, sem treinamento.

- **Primeira tela = Acompanhar.** Uma ação só: "Digite o número do pedido para acompanhar." + botão **Consultar pedido**. Abaixo, agrupado em "Precisa de outra coisa?": Pedir ajuda, Transferência de peças, Minhas solicitações e "Criar acesso ou entrar (opcional)". A lista de pedidos bloqueados não aparece para as vendedoras: o bloqueio só aparece quando ela digita o número do pedido (#169). O vídeo e o "Como funciona" ficam no fim. `?pedido=123456` abre direto o acompanhamento (a chave `?k=` do link é mantida e só é enviada pela função `api()`); `?aba=inicio` abre "Pedir ajuda".
- **Vídeo "Veja como usar o aplicativo" (versão 4):** 9 capítulos curtos (cadastro, acompanhar um pedido, solicitar prioridade, pedir ajuda, transferência de peças, minhas solicitações, conversa e anexos, consultar um pedido bloqueado, retirada e prazo de hoje) com voz brasileira offline, cartão no fim da primeira tela e em "Pedir ajuda"; só baixa o capítulo em que a vendedora toca (`preload="none"`, nomes `-vN` com cache de um ano). Capítulo 1 = cadastro. Sem capítulo da lista de bloqueados (ela não existe mais para as vendedoras); "Solicitar prioridade" e "Minhas solicitações" mostram o retorno da gestão de prioridades (#168): decisão, setor responsável, situação, "Por quê" e conclusão. Na versão 4 (sobre o #171), "Acompanhar um pedido" explica o que a tela mostra agora (número e mensagem em destaque, etapas em ordem pelo horário real, verde, azul e cinza, a frase de cada etapa e "O que significa cada etapa", o aviso quando a nota sai antes da separação no fechamento do mês, "Última atualização" e "Atualizar acompanhamento") e "Retirada e prazo de hoje" traz o "Pronto para despacho" (separado, conferido, na expedição, com nota, aguardando a coleta após as 18h). Quando a tela mudar, regrave tudo com `bash videos/fonte/regravar.sh --nova-versao`. Detalhes em `docs/video-vendedoras.md`.
- **Barra:** Acompanhar · Pedir ajuda · Minhas · Exportar (os formulários antigos continuam em Pedir ajuda → "Formulários completos").
- **Tela do pedido:** número grande, etapa atual, mensagem amiga (ex.: "Nossa equipe está separando os produtos."), linha do tempo de 8 passos (vertical no celular, horizontal a partir de 760 px) e "Última atualização: DD/MM às HH:MM." Cores: verde = concluído, azul = em andamento, cinza = futuro, vermelho só para atraso real. Sem animação (a atualização automática de 90 s continua em `vendedoras-auto.js`).
- **Linha do tempo (`linhaDoTempo` em `rastreio.js`)**: segue os horários reais. Recebido · Aguardando separação · Em separação · Aguardando conferência · Em conferência · Aguardando faturamento · Nota fiscal emitida · Na expedição (só Cambuci) · Despachado; cada passo traz `quando` (fim), `inicio` (começo, quando se sabe) e `explicacao` (uma linha). O que só dá para deduzir fica "Concluído (horário não registrado)" (tracejado), sem horário inventado. `etapas` (6 passos, com `cod`), `resumo`, `mensagemCliente`, risco de hoje e `etapaDoRastreio` mantêm os mesmos códigos; `situacaoAmiga` traz o texto amigável. Quando a nota sai antes da separação, veja "Faturamento do fechamento do mês no rastreio" (mais abaixo).
- **4 ações no pedido:** Solicitar prioridade (destacado) · Atualizar acompanhamento · Ver histórico · Consultar outro pedido. "Mais opções" guarda Avisar a expedição, Acompanhar este pedido, Copiar status, Copiar link do pedido e a mensagem pronta para a cliente.
- **Solicitar prioridade:** janela pequena (folha no celular) com o pedido já preenchido, motivo, nível Normal/Alta/Urgente e **Enviar solicitação**; depois, confirmação com "Acompanhar o andamento do pedido". Usa a mesma API (`/api/vendedoras/prioridade`): não altera a fila sozinha, o Estoque continua aprovando.
- **Ver histórico:** o que já aconteceu (com horário), o que ela já pediu sobre o pedido e os dados do pedido (cliente, filial, peças, nota fiscal...).
- **Textos sem jargão:** "SC9", "protocolo" e "formulário antigo" saíram das telas da vendedora ("sistema", "número de acompanhamento", "formulário completo").
- Testes: `tests/central-intuitiva.test.cjs`.

## Central das vendedoras: rastreio do pedido e pedido de prioridade (link à parte)

Uma área separada do SC9, para as vendedoras acompanharem os pedidos sem perguntar à expedição e pedirem prioridade. Dados vêm da mesma carga do SC9 que a equipe já faz (2 a 3 vezes por dia); não há conexão direta com o Protheus e nada é gravado nele.

**Para as vendedoras** (`/vendedoras.html?k=CÓDIGO`, sem senha, funciona bem no celular). Três abas:
- **Rastrear pedido:** digita o número (ou vários) e vê o andamento em linha do tempo, como nos Correios: etapas, data e hora, em que etapa está e há quanto tempo, nota fiscal, transportadora, peças, ocorrência da expedição. "Copiar status" para colar no WhatsApp. Mostra sempre o horário da última carga e avisa se faz mais de 10 horas.
- **Pedir prioridade:** número do pedido, nível (Normal, Média, Alta, Urgente), motivo (lista) e observação. Antes de enviar ela vê os dados do pedido e confirma; recebe um protocolo (`PRI-AAAAMMDD-NNN`). Em "Meus pedidos de prioridade" acompanha status, resposta da equipe e histórico com data e hora.
- **Prioridades em andamento:** fila geral só com número, nível e status.

Nunca aparecem para a vendedora: valores, nomes de separador e conferente, itens e lotes, nomes da equipe, comentários internos.

**Para a logística** (`/prioridades.html`, com usuário e senha; administrador ou perfil "Ocorr."): lista com protocolo, vendedora, data e hora, nível, motivo, observação, situação atual do pedido, tempo desde o pedido e responsável. Filtros por prioridade, status, vendedora, filial e data. Ações: assumir (registra quem), mudar o status (Recebida, Em análise, Aprovada, Em atendimento, Concluída, Não aprovada, a última exige explicação), responder à vendedora, comentário interno e histórico completo de alterações. Urgentes ficam em destaque. Prioridade só diz que a equipe vai analisar: não passa o pedido na frente sozinha.

- **Link:** o administrador gera, copia, troca ou desativa em `/prioridades.html` ("Link das vendedoras"). Trocar derruba o antigo. O código é só desta área (arquivo `vendedoras-link.json`): o link do histórico de atraso não abre isto, nem o contrário.
- **Regras:** pedido já despachado não aceita pedido de prioridade e o que estava aberto é concluído sozinho quando o pedido é despachado; pedir de novo um pedido já na fila reforça o existente (só sobe o nível); máximo de 10 pedidos por vendedora (nome) em 24 h.
- **Proteções:** limites por IP (consultas, buscas sem resultado, envios e total por hora), bloqueio após códigos errados, mesma resposta para pedido inexistente ou ainda não liberado, cabeçalhos de segurança (CSP, sem referrer, sem indexação) e tudo mostrado como texto.
- **Visual:** identidade própria "Central de Pedidos" (fundo claro, azul da marca, verde = concluído, laranja = alerta, vermelho = problema), linha do tempo vertical com ícones, painel da logística com indicadores, tabela, filtros e painel lateral de análise; funciona em computador e celular. As cores, ícones e componentes ficam em `central.css` e `central-ui.js` (o nome da plataforma é a constante `NOME` em `central-ui.js`). A linha do tempo mostra só as etapas que o SC9 registra (liberado, separação, conferência, nota, saída para expedição, despacho); etapa sem registro não aparece como feita.
- **Arquivos:** `rastreio.js` (monta as etapas só com o que a vendedora pode ver), `vendedoras-contas.js` (acesso opcional), `prioridades-store.js` (regras e histórico; dados em `prioridades-vendedoras.json`), `central.css`, `central-ui.js`, `vendedoras.html/.js` e `prioridades.html/.js`; rotas `/api/vendedoras/*` (público com código), `/api/vendedoras-link` (administrador) e `/api/prioridades` (equipe). Testes em `tests/vendedoras-rastreio.test.cjs`.
- **Aviso de espera (sempre à vista):** as telas de pedido mostram que o andamento vem do SC9, carregado pela expedição 2 a 3 vezes por dia (com a hora da última carga), e que a análise do pedido de prioridade é feita pela equipe do SC9 e não é na hora: depois de enviar, é aguardar a resposta em "Minhas solicitações".
- **Acesso opcional (login + código):** a vendedora pode criar um login (3 a 24 caracteres) e um código (mínimo 6, sem códigos fáceis) por cima do link. Com ele, as solicitações ficam no nome e no login dela, aparecem em qualquer aparelho, e a logística vê quem pediu (coluna "login"). Sem criar nada, tudo continua como antes (só pelo nome, lista deste aparelho). O código nunca é guardado (só hash scrypt com sal, `vendedoras-contas.json`), a sessão é um token assinado de 30 dias, trocar ou redefinir o código derruba as sessões, e há trava por login (8 erros = 10 min) e limite de criação por IP. As solicitações que ela já fez com o mesmo nome neste aparelho passam para o login. O administrador vê os acessos em `/prioridades.html` ("Acessos das vendedoras"), redefine um código esquecido (código temporário que aparece uma vez) e desativa. Rotas: `/api/vendedoras/conta` (atrás do link com código) e `/api/vendedoras-contas` (só administrador).
- **Cada vendedora vê só o que é dela; a administração vê tudo:** a vendedora recebe apenas as solicitações que criou (pelo login, ou pelo nome quando não tem login) ou reforçou, e as próprias consultas. Não existe lista geral para elas. Se ela pede prioridade num pedido que outra já pediu, o pedido é reforçado e ela acompanha o status e a resposta, mas **não** vê a observação, o motivo nem o nome de quem pediu. A base do SC9 não traz o vendedor do pedido, então o rastreio de um número de pedido continua aberto a quem tem o link (a restrição "só os pedidos dela" depende de ter essa informação).
- **Registro de consultas (com login):** cada pedido que a vendedora consulta logada fica gravado no servidor no login dela (`vendedoras-consultas.json`: pedido, data e hora, situação na hora, filial e cliente), em qualquer aparelho; a atualização automática da tela e o mesmo pedido em 10 minutos não contam de novo. Sem login não há registro. Guarda 90 dias (máx. 5000 linhas). A vendedora vê e exporta as dela; o administrador vê todas em `/prioridades.html` → "Acessos das vendedoras" (filtro por vendedora e CSV), via `/api/vendedoras-consultas`. A tela de acesso avisa que isso fica registrado.
- **Pronto para despacho** (texto atualizado em "Faturamento do fechamento do mês no rastreio"): pedido que já desceu para a expedição (planilha de saída), com nota fiscal emitida e ainda não despachado aparece como **"Pronto para despacho"** (selo verde-água, caminhão), com a saída provável: **hoje, na coleta (após as 18h)**; depois das 18h, "provável saída ainda hoje"; se desceu em outro dia e continua sem sair, diz "na expedição desde dd/mm, aguardando a coleta" e pede para confirmar com a expedição. Sem nota fiscal não é "pronto" (a etapa mostra "já desceu para a expedição: falta a nota fiscal"). Só para Cambuci (o despacho dos outros armazéns não é registrado aqui). O horário de coleta é `HORA_COLETA = 18` em `rastreio.js`. Despachado continua virando "Despachado" (e concluindo a solicitação de prioridade). **Ocorrência da expedição:** continua aparecendo para a vendedora (status, detalhes e solução, sem o nome do responsável); se houver ocorrência **aberta** em um pedido que já desceu, ele não é mais "pronto": o texto passa a ser "já está na expedição, mas há uma ocorrência aberta: a saída na coleta de hoje não é garantida. Confirme com a expedição".
- **Pedido que ainda não está no SC9:** a vendedora é avisada com destaque (na consulta, ao localizar, ao enviar e em "Minhas solicitações") e **pode incluir a solicitação mesmo assim**. A equipe é sinalizada no painel (`/prioridades.html`) com a faixa laranja "Recarregue o SC9" (lista os pedidos e as vendedoras), o selo "Fora do SC9" na linha, um filtro "Ver esses pedidos" e o título da aba (`⚠ N fora do SC9`). O aviso é calculado ao vivo e **some sozinho** quando o SC9 é recarregado e o pedido entra na base. Se o pedido já era mais velho que a última carga e continua fora, o aviso muda para "Conferir o número" (pode estar errado). O pedido recém-incluído mostra a situação assim que a base o tiver.
- **Exportar (CSV para Excel):** a vendedora baixa "Minhas solicitações" (com resposta e histórico) e "Pedidos que consultei" (do login em qualquer aparelho; sem login, só deste). A logística baixa as solicitações (respeitando os filtros) e o histórico completo (um acontecimento por linha, com comentários internos: não compartilhar). Separador `;`, acentos certos e texto digitado nunca vira fórmula do Excel.

### Acesso (login) das vendedoras: só com e-mail corporativo

Criar o acesso (login + código) passa a exigir o **e-mail corporativo**: o endereço precisa ter `implacil` depois do `@` (ex.: `nome@implacil.com.br`; `implacil@gmail.com` não vale). Com e-mail válido o acesso é liberado **na hora**, sem aprovação. O e-mail fica na conta (aparece na aba *Acessos das vendedoras* do painel), é único por conta e é validado no servidor (`vendedoras-contas.js`). Limitação conhecida: o SC9 não manda e-mail, então não confirma que a pessoa é dona do endereço; é uma barreira de cadastro. Contas antigas, sem e-mail, continuam funcionando. Quem não cria login segue consultando e avisando pelo link.

Limite de requisições por IP subiu de 240 para 1.200 por minuto: a empresa inteira costuma sair por um IP só e as telas consultam o servidor a cada poucos segundos.

### Avisos das vendedoras à expedição

Pelo link das vendedoras, a aba **Avisar a expedição** (e o botão no resultado do rastreio) deixa a vendedora informar algo sobre um pedido: tipo (endereço, retirada, transportadora, cancelar/segurar, itens, outro) e texto de 5 a 500 letras. Cada aviso ganha protocolo `AVI-AAAAMMDD-NNN` e fica em `avisos-vendedoras.json` (`avisos-store.js`), **separado das ocorrências oficiais**. A equipe (perfil Ocorrências ou administrador) vê tudo na aba **Avisos das vendedoras** do painel de Prioridades, com alerta e contagem no título da aba para os novos, e pode assumir, responder (a vendedora vê), marcar como em andamento/resolvido e deixar comentário interno (a vendedora não vê). Cada vendedora vê só os próprios avisos (por aparelho ou, com login, em qualquer aparelho). Limites: 10 avisos por vendedora por dia, 10 por 10 min por login (8 por IP sem login), 60 por hora no total. Pedido que ainda não está no SC9 é aceito e a equipe vê o alerta "Recarregue o SC9". Exportação em CSV nos dois lados. Rotas: `/api/vendedoras/aviso`, `/api/vendedoras/avisos`, `/api/avisos`.

## Central de solicitações

Pedido de ajuda das vendedoras à logística, no mesmo link delas (aba **Solicitar**), que pode ou não ter número de pedido. Tipos: cancelar pedido (não separar), segurar pedido, **transferência de peça**, consulta de estoque, alterar pedido, nota fiscal e outro assunto. Cada tipo tem uma área padrão (estoque, expedição ou faturamento) e um prazo para a primeira resposta da equipe (SLA: 30, 60, 240, 60, 120, 120 e 240 minutos, nessa ordem). Fica em `solicitacoes-vendedoras.json` (`solicitacoes-store.js`), **separado das prioridades e dos avisos**, que continuam como estavam; o painel só lê os dois para juntar os números no dashboard.

- **Protocolo e limites:** `S-AAMMDD-NNN`; no máximo 15 solicitações por vendedora por dia; cancelar/segurar o mesmo pedido de novo, enquanto o primeiro está ativo, é recusado. Status: recebida, em análise, em andamento, concluída ou negada (negar exige resposta). O histórico só cresce; só concluídas/negadas com mais de 120 dias saem do arquivo.
- **Cancelamento esperto:** ao pedir para cancelar ou segurar, o servidor olha o pedido no SC9 salvo e grava a etapa (`nao_separado`, `em_separacao`, `separado`, `conferido`, `faturado`, `despachado` ou `nao_achado`). Só `nao_separado` conta como "a tempo" e vira prioridade **urgente**; nos demais casos a prioridade é alta. A vendedora recebe um aviso em português (por exemplo, "O pedido já foi separado: a logística vai avaliar; pode não dar tempo.").
- **Transferência de peça:** de 1 a 30 produtos (código, lote opcional, quantidade de 1 a 99.999), origem e destino com **filial + armazém** (Cambuci = 01, Tamboré = 03; BH, CE, DF e RJ pela sigla), prazo opcional e motivo. Origem e destino não podem ser iguais; mesma filial com armazéns diferentes é "entre armazéns", filiais diferentes é "entre filiais". A descrição do produto e o saldo na origem (por lote, se informado) são preenchidos pelo **servidor**; quantidade acima do saldo só gera alerta, não bloqueia.
- **Busca de produto para a vendedora:** `GET /api/vendedoras/produtos?q=&filial=&armazem=` (mesma autenticação do link, 60 buscas por minuto por IP). Procura por código (igual ou começando com) e por trecho da descrição (sem acento, todas as palavras), até 10 resultados, com saldo total, saldo por filial/armazém e lotes. O catálogo vem do último snapshot do SC9 (`itemNames`) e o saldo de `saldo-lotes.json` (se estiver vazio, da posição do SB8). Tudo fica num **índice em memória** que só é refeito quando um novo snapshot é salvo (e confere no máximo 1 vez por minuto); a busca nunca lê arquivo nem Supabase a cada digitação. Nunca devolve custo, valor, fornecedor nem dado de cliente.
- **Equipe** (administrador ou perfil "Ocorr."): `GET/POST /api/solicitacoes` (lista com filtros de status, tipo, área, datas e busca; ações assumir, status, comentário interno, prioridade e área), `GET /api/solicitacoes/dashboard?dias=30` (até 90; KPIs, por tipo, por dia, por vendedora, por filial, cancelamentos a tempo, rotas e produtos das transferências e fila dos mais antigos, juntando solicitações, prioridades e avisos) e `GET /api/solicitacoes/exportar` (CSV UTF-8 com BOM). Cada pessoa da equipe tem limite de requisições por minuto.
- **Vendedora:** `POST /api/vendedoras/solicitacao` e `GET /api/vendedoras/solicitacoes`; com acesso (login) vê as dela, sem login só as que guardou neste aparelho; nunca vê nomes da equipe nem comentários internos. Quem cria o acesso depois leva as solicitações do aparelho (`idsSolic`).
- Testes em `tests/solicitacoes-store.test.cjs` e `tests/solicitacoes-server.test.cjs`.

### Vendedoras · onda 1 (armazéns por filial, "Para quando", Minhas numa lista só)

- **ZZ2 não é armazém.** É a tabela de endereços das gavetas; deixou de aparecer como exemplo, placeholder ou texto de armazém na área das vendedoras.
- **Lista de armazéns por filial (padrão confirmado em 27/11/2026; a equipe ainda edita na aba Armazéns).** `armazens-vendedoras.json` (no mesmo armazenamento dos outros JSONs) guarda `{filial, codigo, rotulo, origem, destino, vendavel, nota}`. Sem arquivo, vale um padrão conservador: Cambuci 01 e 02 (origem, destino e venda); Tamboré 01; BH, CE, DF e RJ com o armazém da própria filial; 59 (TDC) e 26 (Retem) existem na lista, mas `vendavel:false` e sem origem/destino. A tela da equipe mostra o aviso "lista provisória" até alguém salvar.
  - Vendedora: `GET /api/vendedoras/armazens` (mesmo link com código) devolve só o que ela pode escolher, por filial, cruzado com o que tem saldo no índice de produtos. O formulário de transferência usa um select de filial e um de armazém, **sem campo livre**.
  - Equipe (administrador ou perfil "Ocorr.", aba **Armazéns** do painel da logística): `GET/POST /api/armazens-vendedoras` (`salvar` com a lista inteira ou `restaurar` o padrão). Cada gravação fica no histórico (quem, quando, o que mudou). Lista inválida (filial desconhecida, repetida, sem nenhuma origem ou destino, mais de 100) é recusada.
  - O servidor RECUSA armazém fora da lista ao criar a transferência ("O armazém ZZ2 não existe na lista de armazéns de Cambuci…"; "…não está liberado como origem de transferência pela logística"). Se a lista não puder ser lida, vale o padrão conservador. A lista fica em cache de 60 s e é limpa na gravação.
- **"Total em todas as filiais" soma só armazém vendável.** 59 e 26 (e o que ainda não foi classificado) aparecem à parte, como "saldo separado" (`saldoSeparado`, `saldoSeparadoTotal` em `/api/vendedoras/produtos`).
- **"Como funciona" recolhido** (`<details>`) em Acompanhar, Prioridade, Avisar e Solicitar; lembra se foi aberto.
- **Minhas = uma lista só** (prioridades + avisos à expedição + solicitações da Central), com filtro Abertas / Concluídas / Acompanho e por tipo; o formato antigo (abas separadas) continua em "Abrir no formato antigo". **Exportar** ganhou "Minhas solicitações à logística".
- **"Para quando"** (opcional): hoje antes da coleta, hoje até 16h, amanhã ou uma data. O servidor valida (só essas opções; data não passada e até 1 ano), grava `{tipo, data}` com o dia já resolvido em São Paulo, mostra na lista da logística e põe uma coluna no CSV. Vale na Prioridade e em Solicitar (quem pede para sair hoje sobe a prioridade inicial).
- **Prioridade sem "Normal" pré-selecionado:** nenhum nível vem marcado; é preciso escolher.
- **Consultar antes de enviar:** em cancelar, segurar, alterar e nota fiscal a tela consulta o pedido (`etapa` e `avisoEtapa` ficaram acrescentados em `/api/vendedoras/pedido` e `/pedidos`) e mostra "ainda dá tempo" ou "já foi separado"; se já andou, pede um segundo toque ("Enviar mesmo assim").
- Testes: `tests/vendedoras-onda1.test.cjs` (servidor) e `tests/vendedoras-onda1-ui.test.cjs` (front).

### Vendedoras · onda 2 (entrada única "O que você precisa?")

- **Aba "Início"** (`vendedoras-inicio.js`): campo de pedido(s) (aceita colar uma lista; até 20), 6 cartões (sair hoje, saída especial, corrigir pedido, nota fiscal, subir pedido, estoque/transferência) e "Outro assunto". Barra: Início · Acompanhar · Minhas · Exportar. Prioridade, Avisar, Solicitar e Transferência continuam acessíveis por link (`?aba=`) e por "Outros caminhos"; `?pedido=` abre o Acompanhar.
- **Fluxo guiado pelo pedido:** o front consulta o pedido (`/api/vendedoras/pedidos`) e só deixa enviar o que cabe na etapa (`etapa` / `avisoEtapa`); o que não cabe fica desabilitado com o motivo. As regras de etapa (tabela `REGRAS`) são do front, exceto pedido já despachado, que o servidor também recusa.
- **Tipos novos na Central** (com área, SLA, caixa de entrada, dashboard e CSV): `sair_hoje`, `saida_especial`, `subir_pedido`, `falta_item` (com itens), `erro_pedido` e subtipos de `nota_fiscal`. Os tipos antigos e os 3 endpoints continuam como estavam.
- **Lote:** até 20 pedidos num protocolo só (`pedidos[]`; o servidor limpa, remove repetidos e recusa mais de 20); a equipe conclui (e reabre) pedido por pedido e a vendedora vê "x de y atendidos".
- **Motoboy urgente** entra como `aguardando_aprovacao`; a equipe aprova ou nega na caixa de entrada.
- **"Pedir de novo" e modelos rápidos:** com login, modelos guardados no servidor (`GET/POST /api/vendedoras/modelos`, `vendedoras-modelos.js`: máx. 20 por conta, nome único, só campos do tipo, sem pedidos, "Para quando" por data é descartado); sem login, `localStorage` (`sc9v_modelos`).
- **Aviso de resposta nova:** selo em "Minhas" e `(n)` no título da aba, atualizado a cada minuto também fora da aba Minhas. O que já existia na primeira carga de cada aparelho conta como visto (`sc9v_vistos`); há "Marcar tudo como visto".
- **Fica para a onda 3:** anexos (foto/arquivo) nas solicitações, por exigir armazenamento e limites próprios.
- **SC9 · bloqueio de crédito/estoque (só para a vendedora ver):** o parser (`bundle.js`, função `tn`) continua descartando toda linha com `BLOQ.CREDITO` (coluna 18) ou `BLOQ.ESTOQUE` (coluna 27) diferente de vazio/10, então **nenhuma conta, análise, histórico ou KPI muda**. Agora, além de descartar, o parser guarda à parte o código do bloqueio por pedido (`bloqueioPorPedido` no snapshot: `[pedido, {c:[códigos de crédito], e:[códigos de estoque], n:linhas}]`). `rastreio.js` devolve `bloqueio` (com `parcial:true` quando o pedido tem linhas liberadas e outras bloqueadas) e a vendedora vê "Bloqueado no Protheus por crédito (código 01)" no Acompanhar, na entrada "Início" e nas prévias. Os códigos são os do Protheus e aparecem como vêm (a tela não os traduz). **Só aparece depois de carregar o SC9 de novo** ("Nova base"): o snapshot salvo antes não tem o campo. Teste: `tests/sc9-bloqueio.test.cjs`.
- **Pedidos com bloqueio (lista):** painel da logística, aba **Bloqueados** (admin ou perfil `ocorrencias`, `GET /api/bloqueados`, com "Exportar CSV"); link das vendedoras: a lista está desligada (`LISTA_BLOQUEADOS = false` em `vendedoras.js`, #169); elas só veem o bloqueio ao digitar o número do pedido. Mostra resumo (total, crédito, estoque, ambos, parciais), filtros por motivo, filial e busca, códigos do Protheus, linhas, peças e há quantos dias (contados da data de liberação da linha). Pedidos com "Implacil" no cliente ficam de fora, como nas contas do SC9. Se a base salva é anterior a esta função, a tela pede para carregar o SC9 de novo, em vez de mostrar lista vazia. Código: `bloqueados.js` (puro) e `bloqueados-ui.js` (tela compartilhada). Teste: `tests/bloqueados.test.cjs`.
- Testes: `tests/vendedoras-onda2.test.cjs` (servidor) e `tests/vendedoras-onda2-ui.test.cjs` (front).

### Vendedoras · onda 3 (conversa, "aguardando você", reabrir e anexos)

- **Conversa dentro da solicitação:** a logística pergunta no painel (com a opção "Esperar a resposta dela") e a vendedora responde no próprio protocolo. Cada mensagem tem autor, hora e até 500 letras; até 60 por solicitação (40 dela) 40 por dia por vendedora e 600 por dia somando todas (o teto geral não impede de responder quando a logística está esperando). A vendedora vê "Logística", nunca o nome de quem escreveu. Mensagem da logística acende o selo **Resposta nova**; no painel aparece **Ela respondeu**.
- **Estados:** `aguardando_vendedora` ("Aguardando você" para ela, "Aguardando a vendedora" no painel; a resposta dela devolve a solicitação ao andamento) e `aguardando_aprovacao`, que agora também pode ser marcado pela equipe em qualquer assunto.
- **Reabrir:** a vendedora reabre o que foi concluído ou negado, com motivo, até 7 dias depois e no máximo 2 vezes; volta como "Recebida" (conta como nova no painel).
- **Anexos:** até 3 por solicitação (PDF até 5 MB; foto reduzida no aparelho para JPEG de até 1600 px). O servidor decide o tipo pelos primeiros bytes (`%PDF-`, JPEG, PNG). O conteúdo fica **fora** do JSON das solicitações, um objeto por arquivo (`solic-anexo-<id aleatório>.json`) no mesmo Supabase do app; o nome original é só texto. Download só para a equipe (admin ou perfil `ocorrencias`) e para a dona, sempre com `Content-Disposition: attachment` e `nosniff`. Apagados após **90 dias** (limpeza a cada 6 h e quando a equipe abre a caixa de entrada). Cotas: 10 por vendedora por dia, 12 tentativas por IP em 10 min, 60 por hora no total, 60 MB por dia somando todos, 20 por dia nas solicitações sem login e 300 MB guardados. Envio: o servidor confere quem é a dona **antes** de ler o arquivo; no máximo 3 ao mesmo tempo (1 por solicitação), com 90 s de prazo. Download: no máximo 4 ao mesmo tempo (a equipe tem 2 vagas a mais). A equipe pode **apagar** um anexo no painel (libera o espaço). No Render sem Supabase o envio fica desligado (o disco some a cada publicação). A tela avisa para não enviar documento pessoal sensível.
- **Quem é a dona:** solicitação com login exige o login; sem login, vale o código da solicitação guardado no aparelho dela. Os códigos novos têm parte aleatória forte. Em solicitação com login, conversa e anexos só aparecem para quem está logado (sem login a tela pede para entrar).
- **Antes de voltar uma versão (rollback) no Render:** o código anterior à onda 3 não conhece as mensagens e os anexos e os perderia na primeira gravação. Guarde uma cópia de `solicitacoes-vendedoras.json` antes e prefira corrigir para frente.
- **Limites conhecidos:** não há antivírus (a equipe deve abrir só o que fizer sentido); o PDF vai como está, inclusive com os dados internos do arquivo; sem login, o limite diário é pelo nome digitado (os limites por IP e total continuam valendo).
- Código: `solicitacoes-store.js`, `solicitacoes-anexos.js`, rotas `/api/vendedoras/solicitacao/{conversa,anexo,anexo-baixar}` e `GET /api/solicitacoes/anexo`. Teste: `tests/vendedoras-onda3.test.cjs`.

## Revisão do Histórico de Atraso e do link das meninas

Revisão feita por agentes (back-end, front-end, design, dados e Power BI). Só acrescentou; nada que já existia foi removido.

- **Leitura que falha não apaga dados:** os pontos que lêem um arquivo para gravar em seguida (ocorrências, histórico do mês, despachados, saídas, avisos, prioridades, contas das vendedoras, pedidos fixados) usam `objLoadParaGravar`. Se o Supabase falhar ou o JSON estiver quebrado, o servidor responde erro e **não grava**; antes a falha virava "arquivo vazio" e a gravação seguinte sobrescrevia tudo.
- **Saída de pedido antigo:** o arquivo `atraso-saidas.json` só poda o que ninguém está procurando (antes o pedido com mais de 120 dias era reincluído e podado a cada consulta, e a data de saída sumia).
- **Link das meninas (`?k=`):** funciona mesmo se a pessoa tiver outra sessão aberta no navegador sem o acesso "Ocorrências"; não mostra o valor em R$ da nota; a página passa a receber `id` e `atualizadoEm` das ocorrências (sem o `id`, "Editar" criava uma ocorrência nova); editar com a tela velha devolve 409 (`baseAtualizadoEm`) em vez de apagar a alteração da outra pessoa, e editar uma linha já apagada devolve 404 em vez de ressuscitá-la; "Editar" não fica mais preso em "Carregando…".
- **Atualização de 30 s:** o cursor e o foco do teclado voltam ao lugar depois de redesenhar (antes o texto novo entrava no começo do campo).
- **Números do painel:** "aguardando despacho" e "pedidos com ocorrência aberta" usam a situação do pedido **naquele dia** (despacho, saída p/ expedição e solução que vieram depois não contam; `filtrar` ganhou `noDia` para o clique abrir a mesma contagem); o valor em atraso é neutro (sobe quando mais pedidos são faturados); frase e selo do topo seguem os filtros; média de 5 dias calculada com os dias anteriores ao período; "N dias antes" mostra o número real; despachados/faturados de um armazém ausente no dia com detalhe = 0; "% da base" só sem filtro de transportadora; período personalizado inválido volta para 30 dias e vai no máximo a 1 ano; valores da URL que não existem são ignorados; o filtro "Todos" da lista volta para o painel.
- **Gráficos novos (Power BI):** cascata do dia, mapa de calor armazém × tempo de atraso (ou etapa), Pareto de transportadoras, dicas ricas em todos os gráficos, variação de 7 dias nas faixas, marca de média na produtividade. Modo TV com 6 telas e impressão em 4 páginas.
- **Visual (design):** rótulos maiores e com contraste, hero e cartões mais firmes, tablet e celular sem cartão órfão, TV legível a 3 m, impressão sem texto cortado.
- **Mensagens do painel de ocorrências em português** ("Sem conexão com o servidor…"), motivo obrigatório e data no máximo 7 dias à frente; o aviso de validação não some na atualização automática.
- **Ainda não feito (decisão ou configuração):** `TRUST_PROXY_HOPS=1` no Render (sem isso o limite por IP pode ser contornado com `X-Forwarded-For`); cache da leitura a cada 30 s; confirmar na fonte por que "dias de atraso" difere em 1 a 3 dias do cálculo pela data de liberação (muda o "5+ dias").

## Transferência (aba por perfil)

Cópia do fluxo do Retem 26 (`transferencia-de-lotes.html`, `operation-transferencia.js`, `transferencia-inventory.js`), liberada por usuário no perfil `transferencia` (admin sempre vê). Diferenças em relação ao Retem:

- Lê somente o saldo do armazém **59** no SB8 e soma as linhas do mesmo produto e lote.
- Mostra o endereço a partir da aba ZZ2 do armazém **01**, sempre (tabela, busca, bipagem e exportação), cruzando filial, produto e lote quando disponível. A origem é sempre o **59**; o armazém de destino da transferência (padrão 02) é escolhido na própria tela de bipagem, no bloco **Armazéns da transferência** (botões 01/02/03, os armazéns que existem na ZZ2 ou qualquer código digitado em *Outro*) e vai para o arquivo de transferência; o 59 não é aceito como destino.
- A bipagem mostra o saldo do 59 e avisa quando a contagem excede esse saldo.
- A quantidade conferida pode ser **editada direto** na tabela.
- A exportação soma as quantidades por filial, produto, lote e armazém de origem nas duas abas. O destino é escolhido na tela de bipagem (e também na tela Documentos; padrão 02; quem já tinha salvo 01 nesse navegador escolhe 02 uma vez).
- Transferência e Retem salvam os documentos no servidor com numeração própria (`TRF-000001` e `DOC-000001`). Operadores consultam e editam somente os próprios documentos conforme o perfil de cada aba. O administrador consulta todos e pode importar documentos antigos no navegador onde foram criados. O histórico antigo é identificado sem atribuir autoria.
- Em cada aba, o comparativo do administrador usa um arquivo SD3 com filial e reúne os documentos finalizados na data selecionada. Mantém as referências dos documentos SC9 para cada lote e rota.
- Em **Visualizar documentos**, somente o administrador pode exportar dois ou mais documentos finalizados num Excel consolidado. A aba **Transferência múltipla** soma por produto, lote e armazém de origem. O **Resumo** identifica o documento original de cada lançamento.
- No Retem, **Retornos do Retem** usa o SB8 com data de fabricação para listar os lotes com saldo no 26 que já completaram dois anos ou completam nos próximos 90 dias. A aba ZZ2 do mesmo arquivo fornece o endereço no 01. O painel filtra e exporta pelo mês previsto de retorno, e a última importação fica salva no navegador.

## Análise de gaveta (celular e tablet)

Aba nova, liberada por usuário no perfil `gaveta` (o administrador sempre vê). A tela ocupa o aparelho todo e foi feita para o dedo: botões grandes, campos de 16px, barra de ação fixa embaixo e dois níveis de layout (celular e tablet).

**Carga (administrador, aba Bases):** escolha o SB8, o ZZ2 e o SB1 do Protheus (um por vez ou juntos; o sistema reconhece cada aba pelos cabeçalhos). O SB8 é lido no navegador e só vão para o servidor as linhas com saldo maior que zero e não excluídas. O SB8 completo (~65 MB, ~418 mil linhas) vira um XML de ~850 MB dentro do .xlsx e o leitor comum de Excel do navegador o descarta sem avisar; por isso, quando isso acontece, o arquivo é aberto aos pedaços (leitura em fluxo, só as colunas necessárias, ~15 s) e sobem cerca de 46 mil linhas. Exige navegador atual (Chrome/Edge/Safari 16.4+/Firefox 113+) no computador do administrador.

**Na tela do celular/iPhone:**
- Cada produto mostra primeiro o armazém da gaveta (01). Os lotes aparecem **fechados** (só o número); ao tocar abrem saldo, validade, o campo de validade correta e **onde o lote está** nos outros armazéns, com o botão de transferir.
- Se o produto não tem saldo no 01, "Também em outros armazéns" já abre sozinho. A ordem de consulta é 01, 02, 59, 30, 20, 25, ES, BH, DF, RJ, CE, ET, BT, RT, CT, DT; qualquer outro armazém aparece depois, em "Demais armazéns".
- A **lupa** (ou Enter) pesquisa o lote em todos os armazéns do SB8: se está nesta gaveta, o lote abre; se está em outro lugar, lista os armazéns e endereços; se não existe saldo, avisa claramente (dá para anotar como encontrado).
- O botão de **código de barras** (na lista de gavetas e no campo do lote) abre a câmera traseira e lê o código de barras da gaveta (Code 128, Code 39, EAN, QR etc.; aceita só o número, texto com prefixo, URL ou 1 caractere extra de verificação). Usa o leitor do navegador quando existe e, no iPhone, o ZXing (arquivo `vendor-zxing.js`, MIT, só carregado ao abrir a câmera). Precisa de conexão segura (https) e da permissão da câmera.
- Cada lote tem a caixa **Lote analisado** (confirmação de que conferiu o lote e a validade). O produto só pode ser marcado como **Conferido** com todos os lotes analisados (há um botão para marcar todos de uma vez). A análise grava, por lote, saldo, validade do SB8, validade informada e se foi analisado.
- **Exportar análises** (Painel, administrador) gera 3 abas: **Lotes** (uma linha por lote, com saldo, validades, situação, "Analisado", e também as linhas de produto sem saldo, lote a transferir e lote fora do cadastro), **Gavetas** (resumo por gaveta) e **Transferir p-01**.
- Na lista, **Gavetas / Armários** separa os endereços `ZARM…` (armários, com dezenas de produtos) das gavetas.
- **Contagem física por lote.** Em cada lote o operador informa *quantas peças achou na gaveta* (o lote abre sozinho ao bipar). O sistema compara com o saldo do armazém da gaveta: **confere**; **falta no físico** (achou menos); ou, se achou mais, mostra *"N un. encontrada(s) em outro armazém: 1 do 59, 4 do ES"* (armazéns na ordem de prioridade, só o que cobre a diferença) com um botão que já marca essa transferência, e **sobra sem saldo no sistema** quando nenhum armazém cobre o resto. Vale também para lote que o SB8 só tem em outro armazém (aparece em *Também em outros armazéns*) e, pela lupa, para lote fora do cadastro da gaveta (guarda a quantidade achada e onde o sistema tem saldo). A tag do lote mostra o resultado e a finalização traz "Lotes contados · com diferença". A exportação (aba Lotes) ganhou **Qtd física**, **Diferença (físico − saldo)** e **Contagem**; a aba Gavetas ganhou lotes contados e divergências. A contagem é opcional.
- **Localização do produto na lupa.** Além do lote, a lupa aceita **código, EAN ou descrição** e mostra onde o produto mora (gavetas do ZZ2, por armazém). Se não é desta gaveta aparece *"Não é desta gaveta. Gaveta certa: Arm. 01 · AB9"*; se é, *"Este produto é desta gaveta"* com botão para ir direto ao produto.
- **Tirar de outro armazém.** Em cada armazém de *Também em outros armazéns* há o campo *"Quantas tirou do arm. X?"*: digitar a quantidade marca a transferência para o armazém da gaveta (vazio ou 0 desmarca) e avisa se passa do saldo daquele armazém.
- **Exportação (aba Lotes).** Lote achado que só tem saldo em outro armazém sai com o **armazém de origem** na coluna Armazém (e *Saldo no sistema: arm. 59 (3)* na Observação), não mais o da gaveta.

- **SB8 vale 24 horas.** Passou disso sem ser atualizado, o servidor apaga o SB8 e quem analisa deixa de ver a base (a lista de gavetas e o painel continuam).
- **ZZ2 e SB1** (endereços e descrições) ficam até serem trocados. Cada endereço do ZZ2 num armazém/filial é uma **gaveta**.
- **As análises feitas nunca são apagadas** (`gaveta-analises.json`). O painel conta gavetas analisadas por dia, quantas faltam, média por dia, tempo médio por gaveta e quem analisou hoje; o administrador exporta tudo em Excel.

**Análise:** a pessoa escolhe a gaveta e vê, por produto, todos os endereços cadastrados no ZZ2, os lotes com saldo e a validade no armazém da gaveta (colorida: vencido, até 30 dias, até 90 dias, válido) e o saldo em outros armazéns (59, ES, 20…). Pode:

- bipar/digitar um **lote** no topo: se está na gaveta, vai até o produto; se não está, mostra onde o saldo está e permite anotar "encontrado nesta gaveta";
- **corrigir a validade** do lote (a correção fica gravada na análise, o SB8 não é alterado);
- marcar um lote de outro armazém como **transferir para o armazém da gaveta**, com quantidade e observação;
- deixar observação e tocar em **Conferido**. A gaveta só fecha com todos os produtos conferidos; o rascunho fica salvo no aparelho e reenvio não duplica.

## Verificação do back-end (leitura segura, limites e vazamentos)

- Só o status 404 (ou `statusCode` 404 no corpo) conta como "arquivo ainda não existe". Qualquer outro erro do Supabase sobe, para a gravação seguinte não sobrescrever o dado com o valor inicial.
- O histórico de 14 dias do dashboard e as leituras do histórico de atraso, ocorrências, avisos, prioridades e contas deixam de virar "vazio" quando a leitura falha: a rota responde erro.
- Quem só reforça a prioridade de outra pessoa recebe um id diferente (não dá para chegar ao id do dono), então a observação do dono não sai nem sabendo o nome dela.
- A cota geral de avisos e de prioridades (60 por hora) só conta pedido válido; os limites por IP ficaram mais folgados (escritório atrás de um IP só).
- A foto de um dia que já passou não é trocada por uma com menos da metade dos pedidos (resposta 409), a não ser com `forcar: true`.
- `/api/meta-faturamento` recusa corpo vazio e valor infinito; `/api/save` devolve `avisos` quando algo não foi gravado; consultas das vendedoras voltam para a fila se a gravação falhar; e-mail corporativo exige "implacil" no domínio da empresa.
- Continua por configuração: `TRUST_PROXY_HOPS=1` no Render e, se nenhum cliente antigo usa, `LEGACY_AUTH=0`.

## Melhorias para as vendedoras e a expedição (rastreio)

- **Copiar mensagem para a cliente**: texto pronto por situação (separando, aguardando nota, pronto para coleta, atrasado, ocorrência aberta, despachado), sem nome de funcionário, valor nem termo interno. A cliente não consulta o sistema; a vendedora cola a mensagem no WhatsApp.
- **Pedir prioridade / Avisar a expedição** abrem já com o pedido localizado quando vêm da tela do pedido.
- **Onde mais demorou**: o rastreio mostra a etapa que mais demorou (ou há quanto tempo está na etapa de agora); abaixo de 4 horas não destaca.
- **Tipo da ocorrência** (lista fechada: endereço, cadastro, pedido ou nota trocados, volume faltando, avaria, coleta não passou, cliente ausente, outro). Opcional; ocorrências antigas continuam valendo. A vendedora vê o tipo e quem resolve.
- Nome da transportadora 10085 passa a aparecer como "TCS" na Saída e no Recebimento.
- O limite de 16h/17h (sair do estoque para a expedição) e as 18h (coleta da transportadora) são coisas diferentes e continuam como estão.

## Faturamento do fechamento do mês no rastreio

No fechamento do mês (dias 30/31) a empresa **fatura tudo de uma vez**: muitos pedidos têm nota emitida **antes** de serem separados, conferidos e despachados. Por isso a tela do pedido (`rastreio.js` + `vendedoras.js` + `central.css`) deixou de tratar a nota como prova de que o pedido está pronto.

- **Ordem pelos horários reais.** A linha do tempo coloca cada evento onde o horário manda. Se a nota foi emitida antes do início da separação, **"Nota fiscal emitida"** aparece logo depois de **"Recebido"**, com a data e hora reais da nota e o aviso "A nota foi emitida antes da separação (faturamento do fechamento do mês). O pedido ainda precisa ser separado, conferido e levado para a expedição." (o fim da frase acompanha o que já aconteceu; "fechamento do mês" só aparece quando a nota é de dia 28 ou depois). Nota emitida no meio da separação/conferência entra no ponto certo e diz "antes de a separação/conferência terminar". Sem a antecipação, a ordem continua a de sempre (conferência, aguardando faturamento, nota, expedição); se o pedido desceu para a expedição antes da nota, "Na expedição" vem antes de "Aguardando faturamento".
- **Sem horário repetido.** "Nota fiscal emitida" mostra só o horário da nota. No caso normal, "Aguardando faturamento" mostra a faixa "de HH:MM até HH:MM" (do fim da conferência até a nota). No caso antecipado a etapa "Aguardando faturamento" **não existe** (não se aplica antes da separação e não fica pendente depois); a linha do tempo tem uma etapa a menos. Cada etapa com começo e fim conhecidos mostra a faixa ("das 07:57 às 08:42" no mesmo dia; "De 27/11 19:55 até 01/12 07:57" em dias diferentes).
- **Dedução honesta.** A nota **não** deduz separação nem conferência. Os campos/horários da etapa (separador, conferente, início/fim) aparecem na linha do tempo como o horário daquele passo, mas **o resumo só afirma separado/conferido** com o pedido já **descido para a expedição** (planilha Saída p/ Expedição), **despachado** ou **Enviado** no Cambuci (ver "Só a saída prova..." abaixo). Nesses casos a etapa fica "Concluído (horário não registrado)", sem inventar horário. Sem nenhuma prova a etapa fica pendente/atual: nota emitida sem conferência registrada nem saída continua em "Aguardando conferência".
- **Casos de borda.** Nota sem horário: não diz "antes da separação" (diz "horário não registrado") e não inventa hora. Várias notas: ordena pela **primeira emissão** e avisa "Foram emitidas N notas". Nota com data depois do despacho: o despacho fica por último e a etapa avisa para confirmar com o faturamento. Outras filiais: sem a etapa "Na expedição" (a saída só é registrada em Cambuci) e sem prometer coleta.
- **Textos para quem não conhece o processo.** Cada etapa tem uma explicação de uma linha (visível no celular sob a etapa e em "O que significa cada etapa" no computador). Pronto para despacho = "Pedido separado, conferido e na expedição, com nota fiscal emitida. Aguardando a coleta da transportadora (após as 18h)." (só com saída + nota + não despachado; ocorrência aberta, corte e retirada seguem como antes). "Despachado — Aguardando saída" virou "Aguardando a coleta"; "Nesta etapa há cerca de X" virou "O pedido está nesta etapa há cerca de X". A mensagem para a cliente não diz "faturado/pronto" quando só a nota saiu ("... está sendo separado no estoque agora, e a nota fiscal já foi emitida").
- **O que não mudou.** `cod` das 6 `etapas` (na nota antecipada a nota passa a vir logo depois de "Recebido"), status/risco/contas do SC9 e `bundle.js`. Campos novos (aditivos): `explicacao`, `inicio`, `aguardando` e `notaAntecipada` no rastreio. Para cancelamento (`etapaDoRastreio`), nota antecipada não vira "faturado": vale o ponto físico (não separado, separado, conferido...).
- Testes: `tests/rastreio-fechamento.test.cjs`.


## Só a saída prova que o pedido está separado, conferido e pronto para despachar

Regra do Arthur: *"todo pedido faturado você está confirmando que falta despacho, mas se não está na planilha que desceu para expedição, separação e conferência ainda faltam processo; só se está no DESCEU PARA EXPEDIÇÃO você pode contar [como] desceu para despacho, ou separado e conferido."* A nota fiscal **não** prova nada disso (o fechamento do mês fatura tudo antes). A **única** prova de "separado e conferido" e de "pronto/aguardando despacho" é o pedido constar na planilha **Saída p/ Expedição** (`ev.saida.feita` no rastreio, "desceu para a expedição"), ou já estar despachado/Enviado.

- **Rastreio (`rastreio.js`).** Os campos de separação/conferência do SC9 continuam aparecendo na linha do tempo com o horário do passo, mas nenhuma frase, resumo, aviso, selo, risco ou mensagem para a cliente afirma "separado", "conferido", "na expedição", "pronto para despacho" nem "falta despachar" sem a saída registrada. Textos finais (sem saída): só a nota, sem campos: **"A nota fiscal já foi emitida, mas o pedido ainda precisa ser separado, conferido e levado para a expedição."**; nota + campos: **"A nota fiscal já foi emitida. Separação e conferência registradas, mas o pedido ainda não desceu para a expedição."**; só separação: "Separação registrada, mas o pedido ainda não desceu para a expedição."; sem nota e com os dois campos: "Separação e conferência registradas, mas o pedido ainda não desceu para a expedição. Falta emitir a nota fiscal." A etapa "Na expedição" pendente passa a se chamar **"Aguardando descer para a expedição"**. Com saída + nota continua **"Pronto para despacho"** (Cambuci); com saída e sem nota: "O pedido já está na expedição, mas ainda falta emitir a nota fiscal para poder despachar."; despachado/Enviado do Cambuci: concluído.
- **Mensagem para a cliente.** Sem saída diz só "está em preparação no estoque e ainda não foi levado para a expedição" (ou a fila/andamento da separação), e avisa que a nota já saiu quando for o caso. "Já está separado, conferido e com a nota emitida, aguardando a coleta" só com a saída.
- **Filiais (não Cambuci).** O despacho/saída não é registrado aqui. "Enviado = com nota" continua valendo só nas contas do Consolidado; no rastreio "Enviado" de filial **não** deduz separação nem conferência, e o texto é "A nota fiscal já foi emitida. A separação, a conferência e o despacho desta filial não são registrados aqui: confirme com a expedição." (mensagem à cliente: "Vou confirmar com a expedição quando ele sai e aviso você.").
- **Risco de hoje (`risco-hoje.js`, `rastreio-extras.js`).** O pedido só sai do risco se a saída estiver registrada; sem saída o motivo é "Ainda não desceu para a expedição (conferência registrada)" / "Separação registrada, falta conferir e descer para a expedição". "Pronto para retirar" só com saída.
- **Painel de atraso e histórico (`atraso-painel.js`, `historico-atraso.js`).** O cartão **"Aguardando despacho"** conta só quem já está na Saída p/ Expedição (ação "despachar"). Quem tem nota e ainda não desceu (ação "levar") vira o cartão novo **"Com nota, sem saída p/ expedição"**. A etapa "Despacho (já tem nota)" passou a **"Com nota (falta expedição e despacho)"** e o "O que fazer" diz para separar, conferir e levar para a expedição. A coluna e as contas gravadas (`e: 'D'`) não mudaram.
- **Ocorrências, pedidos fixados e visão da operação.** "Resolvida · falta despachar" só com saída; sem saída é "Resolvida · sem saída p/ expedição". Nos pedidos fixados a nota sozinha não enche as barras de etapa ("Com nota fiscal, mas ainda precisa ser separado, conferido e levado para a expedição"). "Confirmar despacho" da visão da operação avisa que a saída não é checada ali.
- **Solicitações e gestão de prioridades (`solicitacoes-store.js`, `gestao-core.js`).** Nova etapa **`na_expedicao`** (saída registrada); `separado` e `conferido` passam a significar só "separação/conferência registradas" (avisos: "Há separação registrada: a logística vai avaliar; pode não dar tempo."). Em "Pedir ajuda", "ele sai na coleta" só aparece com saída. A sugestão de setor de um pedido com nota e sem saída segue o ponto físico (nunca Expedição só porque tem nota).
- **O que não mudou.** `bundle.js`, `server.js`, as contas do SC9/Consolidado, os códigos das 6 `etapas` e dos 9 passos da linha do tempo.
- Testes: `tests/rastreio-so-saida.test.cjs` (e os existentes atualizados).
- **Vídeo (regravado na versão 5, `feat/video-v5`):** os 9 capítulos foram regravados em arquivos novos `-v5` (os `-v4` ficam na pasta, sem uso). Capítulo 2 "Acompanhar um pedido" (13 cenas, cerca de 1 min 22 s): pedido normal em andamento (900101, "sendo conferido e ainda não desceu para a expedição"), pedido com nota emitida no fechamento do mês e SEM saída (900108: "a nota fiscal já foi emitida, mas o pedido ainda não está pronto") e pedido que já desceu para a expedição (900106, "Pronto para despacho"), com a frase "só a etapa Na expedição quer dizer que o pedido está pronto". Capítulo 4 "Pedir ajuda": cena do aviso "Há separação registrada: pode não dar tempo. A logística avalia.". Capítulo 9 "Retirada e prazo de hoje": "Pronto para retirar" só com a saída e cena do aviso "falta conferir e descer para a expedição" (pedido fictício 900110). Para caber em 6 MB com os capítulos mais longos, o `montar.py` passou a usar `crf 29` e áudio de 40 kbit/s. Detalhes em `docs/video-vendedoras.md`.

## Fechamento do dia da expedição (`/fechamento-dia.html`)

- Tela nova para a expedição e a diretoria, também ligada pelo botão "Fechamento do dia" do Painel da logística. Entra quem é administrador ou tem o acesso "Recebimento" ou "Despacho" (mesma regra do Recebimento: quem não é administrador vê hoje e ontem).
- Por transportadora, a partir do Recebimento na Expedição do dia: recebidos, volumes, confirmados pela planilha de Entrega, "não sai hoje" (com o motivo) e o que ficou sem confirmação. "Copiar resumo" gera o texto para colar no WhatsApp.
- Aponta pedidos em que a transportadora da planilha de Entrega difere da cadastrada no SC5 (comparação sem acento, caixa nem pontuação, e "TCS" casa com "TCS TRANSPORTES").
- Rota: `GET /api/recebimento/fechamento?dia=AAAA-MM-DD`. O cálculo é `fechamento-dia.js` (função pura, não servida ao navegador). Nada é gravado: só lê o que o Recebimento já guarda.
- Os volumes só aparecem quando a expedição informa no Recebimento; enquanto não informam, a tela mostra "não informados" em vez de 0.

## Acompanhar pedidos e ajustes da tela da vendedora

- **Acompanhar este pedido** (botão no resultado da consulta; também é ativado ao pedir prioridade): a lista fica só no aparelho (`localStorage`, até 30 pedidos), sem back-end novo. A situação é consultada de novo a cada minuto com a tela aberta, e o selo **Mudou** aparece quando a etapa atual, a situação geral ou a ocorrência é diferente da última vez que ela olhou. "Já vi" ou abrir o pedido zera o selo. A lista aparece na tela Acompanhar e em Minhas > Acompanho.
- Faixa do topo mais curta (hora da atualização) com "Como funciona" recolhido; pedido não encontrado passa a ter "Digitar outro número" como ação principal, e "Avisar a expedição".
- Botões pequenos com 44px de altura em telas de toque e cores com mais contraste (placeholder, etapa pendente, "aguarde").

## Rastreio mais leve para o servidor

- `GET /api/vendedoras/pedidos?pedidos=1,2,3` (até 30, com o código do link): devolve o andamento de vários pedidos numa chamada só. A lista "Pedidos que você acompanha" usa essa rota (antes seria 1 chamada por pedido, por minuto, por aparelho).
- Cache de 20 segundos, na memória do servidor, só para o rastreio das vendedoras: lista de ocorrências e saída de cada pedido (antes cada consulta baixava `ocorrencias-expedicao.json` e `atraso-saidas.json` do Supabase e varria os dias da saída). Gravar uma ocorrência limpa o cache na hora.
- Arquivos do app (HTML, JS, CSS até 700 KB, exceto `vendor-*`) também saem em brotli quando o navegador aceita; gzip e arquivo puro continuam para os demais.

## Consumo de dados (Render e Supabase)

O que custa dinheiro: a **banda que SAI do servidor no Render** (respostas aos navegadores e gravações enviadas ao Supabase) e o **egress do Supabase Storage** (cada leitura de arquivo feita pelo servidor). Nada abaixo remove função, tela ou dado: o SC9 é processado uma vez e todo mundo lê o mesmo resultado.

### O que foi feito

- **Uma leitura por versão do dado, não por pessoa** (`objLoad` em `server.js`). O app roda em **uma instância só** (o plano gratuito do Render não escala; as memórias de saída, recebimento, gaveta etc. já assumiam isso) e toda gravação passa por `objSave`/`objDelete`. Então a leitura vem da memória; gravar atualiza a cópia (write-through); gravação que falha ou arquivo apagado descarta a cópia; leituras iguais simultâneas dividem uma só ida ao Supabase. A cada 5 min a cópia é conferida com `If-None-Match` (se o Supabase responde 304, nada é baixado) para pegar mudança feita por fora no bucket. Cada leitor recebe um objeto próprio (a cópia guarda o texto JSON). **Quem vai gravar sempre confere antes** (`objLoadParaGravar`): pergunta ao Supabase com o ETag da cópia (304 = usa a cópia, quase nada trafega; 200 = atualiza a cópia), então nunca grava por cima de algo escrito fora do app; só as leituras comuns usam a cópia sem conferir. Depois de uma gravação do próprio app o ETag ainda é desconhecido e a primeira conferência baixa o arquivo uma vez. Uma leitura que começou antes de uma gravação/exclusão (inclusive durante um DELETE) não vira cópia. `OBJ_CACHE=0` desliga TUDO: esta cópia, a do SC9 (`latest.json`) e a do índice de pedidos (cada consulta lê do Supabase, como antes); `OBJ_CACHE_TTL_MS` muda os 5 min.
- **SC9 (`latest.json`) e índice de pedidos** ficam na memória até o próximo `/api/save` (antes eram relidos inteiros a cada 30 s e a cada 60 s). Conferência de segurança a cada 5 min (`SNAPSHOT_TTL_MS`), também condicional; uma conferência lenta que volta depois de um `/api/save` novo é descartada (contador de geração), então o pedido do SC9 novo não vira "não existe".
- **Histórico do painel**: `dashboard-historico.json` só é regravado quando um número do dia muda (ou a cada 5 min para a hora não ficar velha). Antes era regravado a cada consulta ao painel (a cada 4-6 s por tela aberta). O formato do arquivo não mudou.
- **Respostas JSON sem CSP/Permissions-Policy** (só têm efeito em página HTML): ~700 bytes a menos em cada requisição. As páginas continuam com todos os cabeçalhos.
- **Polls pausam com a aba oculta** em todas as telas que atualizam sozinhas (pedidos fixados, ocorrências, recebimento do controle, I 09 e Entradas TDC, que ainda consultavam a sessão a cada 20 s mesmo ocultas). As demais já pausavam.
- **Saída e Recebimento do painel recuam quando nada muda**: depois de ~10 min sem mudança chegam a 15 s, subindo em degraus (Saída 4→8→12→15 s a cada 25 consultas iguais; Recebimento 5→10→15 s a cada 40); qualquer mudança volta ao ritmo normal. Ao voltar à aba, pedidos fixados, ocorrências e recebimento atualizam na hora.
- Já existiam e foram mantidos: gzip/brotli nos arquivos do app com ETag (304 vazio), gzip nas respostas da API, `/api/load` com ETag, versão `?v=` na Saída/Recebimento, gravações compactadas em gzip no Supabase.
- `GET /api/consumo` (só administrador): leituras reais ao Supabase, acertos da memória, conferências 304 e gravações, por arquivo, desde que o servidor subiu.

### Como medir

`node scripts/medir-consumo/simular.cjs <pasta-do-código> <segundos> [saida.json]` sobe o servidor com um Supabase falso (em memória), carrega um SC9 de teste grande (6.000 pedidos, ~30 mil itens, 20 mil lotes) e simula o uso típico: painel da logística aberto (dashboard 6 s, Saída 4 s, Recebimento 5 s, pedidos fixados, atraso, solicitações, prioridades), 5 vendedoras com a página aberta (3-4 consultas por minuto cada, pedido e produtos de vez em quando), 1 bipe a cada 20 s, painel e fechamento da expedição, histórico, 1 SC9 novo por hora. Intervalos reais; o resultado de uma janela de N segundos é multiplicado para 1 hora (abrir páginas e o SC9 novo contam 1 vez). Para comparar com o código antigo: `git worktree add /tmp/antes origin/main` e rode os dois. `FAKE_SEM_304=1` simula um Supabase que ignora `If-None-Match` (pior caso). O servidor não é alterado pela medição (os contadores ficam no `rodar-servidor.cjs`).

Resultado da medição (janela de 10 min, uso típico acima, por hora):

| Total por hora | Antes | Depois | Variação |
|---|---:|---:|---:|
| Saída do servidor aos navegadores (KB) | 9.117 | 6.433 | -29% |
| Uploads ao Supabase (KB) | 2.667 | 2.589 | -3% |
| **Banda que sai do Render (soma, KB)** | 11.784 | 9.022 | -23% |
| Leituras de arquivos no Supabase (nº) | 6.095 | 213 | -97% |
| **Egress do Supabase (KB baixados)** | 204.875 | 12.159 | -94% |
| Gravações no Supabase (nº) | 802 | 214 | -73% |

As 15 rotas que mais pesavam (por hora; KB que saem do servidor | leituras do Supabase e KB baixados):

| Rota | Req/h | Saída antes → depois (KB) | Leituras Supabase antes → depois (KB baixados) |
|---|---:|---:|---:|
| `GET /api/atraso-geral` | 180 | 210 → 103 | 42 → 6 (61402 → 8771) |
| `GET /api/vendedoras/avisos` | 305 | 283 → 102 | 646 → 7 (52661 → 0) |
| `GET /api/dashboard` | 600 | 2779 → 2426 | 2400 → 42 (44389 → 445) |
| `GET /api/vendedoras/pedido` | 60 | 95 → 60 | 150 → 0 (17558 → 0) |
| `GET /api/saida` | 900 | 1072 → 537 | 36 → 6 (14699 → 0) |
| `POST /api/saida/bipar` | 180 | 267 → 161 | 24 → 6 (11759 → 2940) |
| `GET /api/vendedoras/produtos` | 60 | 73 → 38 | 72 → 6 (1881 → 0) |
| `GET /api/load` | 1 | 1463 → 1462 | 0 → 0 (0 → 0) |
| `GET /api/recebimento` | 714 | 920 → 500 | 18 → 18 (0 → 0) |
| `GET /api/vendedoras/pedidos` | 305 | 578 → 397 | 629 → 7 (52 → 0) |
| `GET /api/vendedoras/solicitacoes` | 305 | 301 → 120 | 610 → 7 (30 → 0) |
| `GET /api/vendedoras/prioridades` | 305 | 301 → 120 | 629 → 6 (30 → 1) |
| `GET /api/vendedoras/armazens` | 5 | 6 → 3 | 7 → 1 (313 → 0) |
| `GET /api/solicitacoes` | 180 | 268 → 161 | 186 → 6 (0 → 0) |
| `GET /api/prioridades` | 180 | 173 → 67 | 396 → 6 (66 → 0) |

Leitura: o maior ganho é no **egress do Supabase** (−94%, de ~205 MB/h para ~12 MB/h neste cenário), porque o SC9 (`latest.json`), o índice de pedidos e o painel eram baixados de novo a cada consulta. Os ~12 MB/h que restam são as conferências de segurança (a cada 5 min) feitas depois de gravar: a primeira conferência de um arquivo recém-gravado baixa uma vez para guardar o ETag e as seguintes devem dar 304. A janela de 10 min só pega essa primeira conferência e a multiplica por 6, então o número é um teto para as conferências com 304. **Não foi possível testar contra o Supabase real**: se ele ignorar `If-None-Match`, cada conferência baixa o arquivo (12 por hora por arquivo; estimativa, não medida: ~25 MB/h neste cenário, ainda ~8x menos que antes). A **banda do Render** cai menos (−24%) porque o que sobra é a resposta ao navegador (painel a cada 6 s, abertura do SC9) e o envio do SC9 novo (1 por hora no teste). O total muda na mesma proporção se houver mais ou menos pessoas e telas abertas. As ~20 leituras a mais por hora (213 contra 192 antes de quem grava passar a conferir) são essas conferências antes de gravar: voltam 404 ou 304, ~0 KB. Consultas comuns (rastreio, pedidos fixados) leem da cópia e só conferem se forem gravar. Não entrou nos números o recuo dos polls da Saída/Recebimento (só aparece depois de ~10 min parado).

### O que ficou de fora (de propósito)

- **Dashboard (painel, 6 s)** continua baixando o JSON inteiro (~4 KB comprimido) a cada consulta: os campos de espera mudam com o tempo e a tela usa `atualizadoEm` para o selo "ao vivo"; mandar 304 deixaria a tela diferente. Se quiser, o próximo passo é mandar só o que mudou.
- **Gravar o arquivo do dia inteiro a cada bipe** (compactado em gzip). Agrupar bipes em lote arrisca perder bipe numa queda do servidor; não foi feito.
- **Pré-calcular rastreio/bloqueados/consolidado no `/api/save`**: com o SC9 e o índice na memória essas consultas já não usam banda do Supabase; só CPU. Ficam para se a CPU do Render virar problema.
- **Arquivos do app com cache longo e nome por hash**: hoje a página confere o ETag de cada arquivo (304 de poucos bytes). Cache longo exigiria renomear arquivos no HTML e no deploy.
- **ETag nas listas pequenas das vendedoras** (menos de 1 KB cada): o ganho seria só alguns bytes, porque os cabeçalhos dominam.
- **Vários processos/instâncias**: o cache de leitura só é válido com uma instância. Se um dia o app rodar em mais de uma, use `OBJ_CACHE=0` (desliga a cópia geral, a do SC9 e a do índice).

### Passo a passo para olhar o uso

**Render** (render.com → seu serviço): aba **Metrics** → gráfico de **Bandwidth** (banda que sai); no menu do workspace, **Billing / Usage** mostra a banda do mês e o que passou da franquia. Os nomes dos menus podem mudar um pouco.

**Supabase** (supabase.com → seu projeto): **Project Settings → Usage** (ou **Billing → Usage**): veja **Egress** (e **Storage Egress**) do mês; é o que o servidor baixa dos arquivos. Em **Storage** também aparece o tamanho do bucket `sc9-data`.

**Dentro do app**: logado como administrador, abra `/api/consumo` no navegador: mostra por arquivo quantas vezes o servidor baixou do Supabase, quantas vezes a memória atendeu e quanto foi gravado desde que o servidor subiu. Se "lidos" crescer rápido num arquivo, é ele o culpado.

### Ordem de mesclagem testada (#161 → #162 → #163)

Simulada em branch local (não enviado): #161 (`melhorias/pendencias-seguras`) já contém a `main`; depois #162 (`feat/funcoes-pesquisa`); por último este (#163). Com os três juntos a suíte inteira passou (687 testes). Passos que funcionaram:

1. `git checkout -b sim origin/melhorias/pendencias-seguras` (#161).
2. `git merge --no-ff origin/feat/funcoes-pesquisa` (#162). **Um conflito, em `prioridades.js`, dois trechos:** (a) na função `abas()` ficam as abas e o código de rolagem/teclado do #161, mas a linha `const lista = [...]` é a do #162 (traz a aba `risco`/"Em risco hoje"); (b) ficam as duas linhas `ctxExtras` (#162) e `ctxBloqueados` do #161 (a que tem `pedir('/api/bloqueados' + consulta, opc)`). `node --check prioridades.js`, `git add`, `git commit`.
3. `git merge --no-ff origin/melhorias/menos-trafego` (#163). **Um conflito, em `bundle.js`** (arquivo de uma linha só, CRLF): fique com a versão do lado do #161+#162 e reaplique as 4 trocas "menos tráfego" do teste `tests/expedicao-3abas-server.test.cjs` (as 4 linhas depois do comentário `// menos tráfego`), cada uma exatamente uma vez, trocando o 1º texto do par pelo 2º (em Python com `newline=''`, para manter o CRLF; o arquivo continua com 28 quebras). O próprio teste de hash já fica certo: o Git junta sozinho as listas `trocas` dos dois lados e o hash é o do bundle da `main`, que desfazendo todas as trocas volta igual. Nada mais a editar.
4. `node --test tests/*.test.cjs` (tudo verde). Os testes copiam o código para `/tmp/sc9-*` e não apagam: depois de cada rodada limpe com `rm -rf /tmp/sc9-*`, senão o disco pode encher e derrubar testes de servidor (inclusive `pesquisa-correcoes` "corpo estável entre minutos", que foi o que aparentou ser "instável").

## Visual da tela das vendedoras

- Novo visual em `central.css` (também usado por `prioridades.html` e `fechamento-dia.html`): faixa azul da marca no topo com a hora da última atualização, cartões com cantos maiores e sombras em camadas, botões e selos em relevo. Os tamanhos de canto, espaços, textos e sombras ficam em variáveis no topo do arquivo (`--raio-*`, `--e1..e6`, `--t-*`, `--sombra*`).
- Consulta: herói azul com campo grande, botão que mostra "Consultando…" com indicador girando e recentes em atalhos. O resultado virou um "bilhete" do pedido: faixa colorida pela situação (No prazo/andamento, Atrasado, Pronto para despacho, Despachado), trilha de etapas com orbes em relevo e progresso animado, linha do tempo vertical, cartão "Onde mais demorou" e cartão "Mensagem para a cliente" com o texto à vista e o botão de copiar.
- "Pedidos que você acompanha": cartões com mini barra de progresso, selo "Mudou" que pulsa e leve inclinação 3D só com mouse.
- Celular: navegação por abas fixa na parte de baixo, painéis laterais viram folha que sobe, alvos de toque de 44 px. Telas vazias com ilustração em SVG, avisos (toasts) novos e transições suaves.
- Sem fonte, imagem ou biblioteca de fora (só SVG inline e `data:`); animações só com `transform`/`opacity`; com "reduzir movimento" ligado, tudo fica parado e sem inclinação.
- Nenhuma funcionalidade, texto de ajuda, rota ou formato de API mudou. O `server.js` não foi alterado.

## "Onde mais demorou" não aparece mais para as vendedoras

A etapa mais lenta nem sempre é onde está o problema (e podia passar a ideia errada sobre a logística). O cartão saiu da tela e o servidor deixou de enviar o campo `espera` nas consultas das vendedoras. O cálculo continua no módulo `rastreio.js` para uso interno.

## Faturados por dia automáticos e rótulos no gráfico de produtividade

- Ao salvar a base do SC9 (`/api/save`), o servidor calcula os pedidos e peças **faturados por dia** (pedido com nota fiscal, no dia de São Paulo da emissão da nota, uma vez por pedido, por armazém, sem IMPLACIL) e grava em `atraso-expedicao-AAAA-MM.json`, junto dos despachados. O histórico não depende mais de exportar o Histórico de Atraso para as colunas "Pedidos/Peças faturados" ficarem preenchidas. O dia só cresce (vale o maior número), então uma base menor nunca apaga o que já estava gravado. A exportação continua valendo e completa dias antigos.
- Gráfico "Produtividade da expedição": quadro no topo com o número principal em destaque (despachados do dia), faturados do dia e a média, e valores escritos nas barras sem precisar passar o mouse (em período longo, só o maior, o menor e o último). A dica ao passar o mouse continua.

## Vínculo Entrega ↔ Recebimento ↔ Saída

> **Atualização (a planilha de Entrega NÃO introduz pedido no Recebimento).** Só o **bipe** cria entrada no Recebimento (bipe de recebimento no início e coleta/saída). A planilha de Entrega carregada junto da base é **controle** do SC9 (consolidado, atraso, rastreio, dashboard "Enviado", painel da expedição). Os trechos abaixo que falam em "criar entradas a partir da Entrega" (importação, `origem:"entrega"`, "cria as entradas dos pedidos da Entrega") só valem com a chave **`ENTREGA_ALIMENTA_RECEBIMENTO` ligada**; o padrão é **desligado**.
>
> - **Onde mudar:** variável de ambiente `ENTREGA_ALIMENTA_RECEBIMENTO` do servidor (Render > Environment). Vazio/ausente/`0` = desligado (padrão). `1`, `true`, `sim` ou `on` = liga e volta ao comportamento antigo (a Entrega cria entradas ao carregar o SC9 e no botão "Trazer da planilha de Entrega", que só aparece com a chave ligada). Está no começo do bloco do Recebimento em `server.js` (`ENTREGA_ALIMENTA_RECEBIMENTO`). Precisa reiniciar o servidor.
> - **O que a chave desligada NÃO faz:** não cria entrada, não aparece nada da Entrega na Planilha de entrega, na lista de impressão, nos totais do dia, em Entregas (POD), no fechamento nem na pesquisa do Recebimento.
> - **O que continua sempre ligado (só para pedido JÁ bipado):** a base completa o que falta na entrada: **nota fiscal**, cliente, **transportadora** (a troca de transportadora feita à mão na planilha nunca é desfeita: a efetiva é a trocada), o **andamento** (saiu / data de entrega) e o **volume**, se a Entrega trouxer a coluna (`volumes`/`volume`): ele substitui só o "1 automático" (`volumeAuto`), nunca um volume digitado. Hoje a planilha de Entrega do SC9 traz só data e transportadora, então nenhum volume vem da base até a planilha ganhar essa coluna. Regra geral: o que a pessoa digitou/bipou vale mais; a base só preenche vazio ou "1 automático".
> - **A análise do SC9 não muda:** `GET /api/expedicao/painel` e `/pedidos` continuam mostrando o que consta na Entrega e não foi bipado como `saiu_sem_recebimento` ("só no SC9"/"faltando"); consolidado, atraso e dashboard leem a Entrega direto da base.
> - **Entradas que a importação antiga já criou:** continuam gravadas (nada é apagado), identificadas por `origem:"entrega"` (e `importadoEm`, `recebidoPorNome:"Planilha de Entrega"`), e ficam **escondidas** na leitura do Recebimento (planilha, lista, POD, painel, fechamento, pesquisa). Para mostrá-las de novo: `RECEB_MOSTRAR_IMPORTADOS=1` (ou ligar a chave acima). O administrador consulta a contagem em `GET /api/expedicao/importados-entrega?de&ate` (total de importadas por dia e quantas entradas bipadas tiveram a saída marcada pela Entrega; somente leitura). Se o pedido de uma importada for bipado, o bipe cria a entrada de verdade (hora e pessoa reais) e a antiga continua guardada, escondida. As bipadas que já receberam `saiuEntrega` vindo da Entrega continuam como estão (é o "andamento").
> - Testes: `tests/entrega-nao-entra-no-recebimento.test.cjs` (padrão desligado, chave ligada, entradas antigas escondidas). Os testes antigos da importação (`expedicao-vinculo` e `expedicao-3abas-server`) rodam com a chave ligada.
Uma base só que casa as três pontas de cada pedido: **desceu** do estoque (Saída p/ Expedição), **foi recebido** na expedição (Recebimento) e **saiu** (planilha de Entrega do SC9). A lógica pura fica em `expedicao-vinculo.js` (sem disco); as rotas e as filas de gravação ficam no `server.js`.

**Rotas** (todas exigem login; leitura: administrador, perfil `recebimento` ou `despacho`; respostas com `Cache-Control: no-store`; `de`/`ate` no formato `AAAA-MM-DD`, padrão = mês corrente até hoje, no máximo 62 dias):
- `GET /api/expedicao/painel?de&ate`: totais, dias, transportadoras, pendências (até 200 de cada, com o total em `pendenciasTotal`), `baseEntregaEm`, `pedidosNaEntrega` (e `pedidosNaEntregaAnterior`/`entregaPossivelmenteCortada`, para denunciar planilha cortada) e `podeImportar`.
- `GET /api/expedicao/pedidos?de&ate&transportadora&situacao&q&pagina&limite`: linhas com `situacao` ∈ `saiu | recebido | nao_sai_hoje | desceu_nao_recebido | saiu_sem_recebimento` (limite padrão 100, máximo 500).
- `POST /api/expedicao/importar-entrega` `{de, ate, simular}` (só administrador/despacho): traz para o Recebimento os pedidos que já constam na Entrega do último SC9 carregado. **Sem `simular:false` só simula** (não grava nada).
- `POST /api/expedicao/rastreio` `{id, dia, codigo, link}`: guarda o código/link que a transportadora devolve (link só `https://`, sem usuário/senha; campo vazio não apaga o que já existe).
- `GET /api/expedicao/exportar?de&ate&transportadora&somentePendentes=0|1`: linhas para o Excel/CSV da transportadora (pendentes = recebido, não sai hoje e desceu sem receber).

**Regras**
- O número do pedido é normalizado (só dígitos, sem zeros à esquerda) dos dois lados. Data da Entrega que vem como ISO com horário é convertida para o **dia de São Paulo**. Pedido repetido na Entrega: vale a data **mais nova**.
- Nada é apagado nem sobrescrito: dado preenchido nunca é trocado por vazio. Entradas importadas têm `origem:"entrega"`, `horaEstimada:true` (meio-dia de São Paulo do dia da Entrega), `recebidoPorNome:"Planilha de Entrega"`, `saiuEntrega` preenchido e `desceuNaHora` ("ok" se há saída do estoque em algum dia guardado ou no cache `atraso-saidas.json`).
- Importar é **idempotente**: pedido já recebido (de 10 dias antes a 2 dias depois da data da Entrega) só é confirmado como "saiu"; Entrega com data **anterior** ao recebimento real não confirma, só é contada em `anteriores`. A 2ª rodada dá 0 novos. Cada importação que muda algo vira um item em `recebimento-entregas.json` (origem "importação do SC9").
- **A nota só existe depois de um SC9 novo.** No bipe a nota normalmente está vazia ("Aguardando nota", `aguardandoNota:true`). Ao carregar o SC9 (`POST /api/save`) o servidor completa NF/cliente/transportadora das entradas dos últimos 10 dias, cria as entradas dos pedidos da Entrega que ainda não têm recebimento e marca `saiuEntrega`; falha aí nunca derruba o save (vai para `avisos`). A leitura (`GET /api/recebimento`, fechamento, pesquisa e as rotas novas) também resolve os dados a partir do SC9 mais novo.
- `POST /api/recebimento/bipar` devolve, além do contrato antigo, `resumo` (cliente, transportadora, linhas, peças, nota, quando/quem desceu) e `tempos: {desceuEm, minutosDesceuAteReceber}`. Se o pedido veio da planilha, o bipe **promove** a entrada (`origem:"bipe"`, quem bipou e hora reais, `saiuEntrega` mantido) em vez de responder 409.
- Tempos usam só hora real (entradas importadas ficam de fora): `minutosDesceuAteReceber`, `horasNaExpedicao` (enquanto não saiu) e `diasAteSair` (a planilha só tem a data; a permanência em horas é `diasAteSair × 24`). `totais` traz as médias e P90 (`desceuAteReceberMediaMin/P90Min`, `permanenciaMediaHoras/P90Horas`), `saidaMesmoDiaPct`, `transportadoraDiferente` e `rastreioPct`.
- Leitura de rotina vem da memória (caches de Recebimento/Saída, último SC9 e índice que o servidor mantém ao salvar); toda gravação passa pela fila `recebimento`, a mesma de `/api/recebimento/*`.
- **Desfazer:** só o administrador desfaz uma entrada que veio da planilha; ela vai para `removidos` e nem o `save` nem a importação a recriam (a importação conta em `removidosIgnorados`; o pedido aparece no painel como "saiu sem recebimento"). Pedido já recebido em qualquer dia **depois** da data da Entrega não é duplicado nem confirmado (conta em `anteriores`). Bipar um pedido que a planilha já deu como saído em outro dia responde 409 com `mensagem` e não altera nada; só a entrada importada **de hoje** é promovida.
- **Limite da Saída:** a Saída p/ Expedição guarda 30 dias (depois o administrador exporta e apaga). Em janelas longas, "desceram" e "desceu e não recebido" ficam incompletos na parte mais antiga; só o primeiro registro de cada pedido sobrevive no cache de atraso (usado apenas para mostrar quando desceu).
- Painel e lista aceitam 60 consultas por minuto por pessoa. O Recebimento do mês corrente é carregado na memória logo após a subida do servidor (sem atrasar o boot) e leituras iguais simultâneas dividem uma só ida ao armazenamento.

## Painel da Expedição (aba Recebimento Expedição do SC9)

A aba **Recebimento Expedição** do SC9 passa a abrir o painel (`/expedicao.html?embed=1`, dentro de uma moldura da mesma origem; `recebimento-expedicao-frame.js`), com o botão **Tela antiga** para voltar à tela que já existia. A **Saída p/ Expedição** do estoque continua onde está. A página também abre sozinha em `/expedicao.html` (tela cheia, modo TV em `?modo=tv`).

Tela única, no mesmo visual do SC9, que casa o que **desceu do estoque**, o que a **expedição recebeu** (bipe) e o que **saiu** (planilha de Entrega): funil com %, tempos (estoque → recebimento e tempo na expedição), pendências (desceu e não recebido, recebido e não saiu, saiu sem recebimento), quadro por transportadora, tabela pedido a pedido com campo de rastreio (código/link devolvido pela transportadora), manifesto por transportadora em Excel/CSV, resumo do dia para copiar e modo TV (`?modo=tv`). Quem tem acesso Recebimento (ou admin) bipa direto na tela; o processo principal é o bipe em tempo real, e a planilha só confirma a saída e traz o histórico. "Trazer o mês da planilha de Entrega" (admin/despacho) simula antes e só grava depois de confirmar; rodar de novo não duplica nada. Link no cabeçalho do Fechamento do dia e das Prioridades.

### Produção por dia de separação
Na tela **Separadores** (Produtividade), o painel "Produção por dia de separação" mostra, para o dia escolhido, as peças, pedidos e linhas de cada separador, contando pelo dia em que o pick terminou (`pickEnd`, horário de Brasília) e não pelo dia de liberação do pedido. Respeita o filtro de armazém, tem botão Hoje/Último dia com pick e CSV. Só lê a base carregada (`separador-dia.js`).

### Taxa de atraso no geral (Histórico de Atraso)
Bloco "Atraso no geral: taxa sobre o volume" no painel do Histórico de Atraso: pedidos que entraram em atraso ÷ pedidos despachados, por dia, semana (segunda a domingo) ou mês, somando os dias (não média de porcentagens). Dia sem despacho ou sem posição anterior fica fora da conta. Com filtro de transportadora não há volume, então a taxa não é mostrada. Hora-homem e número de separadores ainda não ficam no histórico. Cálculo em `taxaAtraso` (atraso-painel.js).

## Cinco funções da pesquisa de painéis (em risco hoje, pronto p/ retirar, bloqueios, saúde das cargas, sair hoje)

Tudo é **só leitura**: nada muda contas, análises do SC9 nem o formato do que já está guardado. Pedido bloqueado continua fora de tudo. Cada cálculo roda **uma vez no servidor**, fica em memória (invalida quando entra um SC9 novo, ou a cada minuto no caso do risco) e responde com `ETag`/304. As telas só consultam com a aba visível.

| Função | Onde aparece | Rota / campo | Módulo |
|---|---|---|---|
| Em risco hoje | Central de pedidos: aba "Em risco hoje" + faixa no topo; aviso nos pedidos da vendedora | `GET /api/risco-hoje`; campo `riscoHoje` no rastreio | `risco-hoje.js` |
| Pronto para retirar | Rastreio das vendedoras (selo verde, etapa e mensagem p/ copiar) | campo `retirada` no rastreio | `rastreio-extras.js` |
| Bloqueios: o que mudou | Aba Bloqueados (novos, liberados, mais antigos) | `GET /api/bloqueados/mudancas` (`?contar=1` = só números) | `bloqueados-mudancas.js` |
| Saúde das cargas | Faixa âmbar/vermelha no topo da Central | `GET /api/saude-cargas` | `saude-cargas.js` |
| Cumprimento do "sair hoje" | Dashboard de solicitações | campo `sairHoje` em `/api/solicitacoes/dashboard` | `sair-hoje.js` |

As rotas ficam em `servidor-pesquisa.js` (só GET, mesmas permissões do painel: admin, geral ou ocorrências; limite 240/min por usuário). O `server.js` só "pendura" as rotas e chama `capturar`/`aoSalvar` no `/api/save`. Se o módulo faltar, o servidor segue normal (a pesquisa vira um no-op).

**Guardado novo:** `cargas-meta.json` = `{ bases, bloqueios, atualizadoEm }`: a hora da última carga de cada base e **só a lista de números dos pedidos bloqueados** da carga atual e da anterior. O snapshot (`latest.json`) não cresce.

**Em risco hoje.** Usa só as regras de corte que já existem (`limiteDaTransportadora`): Retira 02, 03 e 04 até **16h**; Brasil e São Paulo até **17h**. As demais (TCS, Emergência, Retira 01 etc.) aparecem como "sem regra de corte", sem inventar horário. Escopo: Cambuci, não enviado, ainda sem Saída p/ Expedição, liberado hoje ou no dia útil anterior (mais antigos só entram na contagem "antigos"). Níveis: perdeu o corte, urgente (até 30 min), atenção (até 2 h, ou etapa parada acima do SLA: separar 4 h, conferir 2 h, expedição 1 h, mesmas variáveis `SLA_*_HORAS`), no prazo. A causa provável é a etapa parada. Fim de semana: sem risco.

**Pronto para retirar.** Só para Retira 02, 03 e 04 (Cambuci), com Saída p/ Expedição e nota emitida e sem ocorrência aberta. Antes da nota, o rastreio mostra "aguardando nota". A mensagem p/ o cliente segue o padrão das outras. Retira 01 **não** entra (um teste antigo espera o comportamento atual).

**Bloqueios.** Compara os bloqueados da carga atual com os da anterior. Reaproveita `Bloqueados.listar`. Na primeira carga depois de subir a versão, a comparação nasce do snapshot anterior. Gravar de novo a mesma carga não desloca a comparação. O contador leve (`?contar=1`) devolve só números; o contador do Início ainda baixa a lista inteira até o `?contar=1` do PR #161 entrar (não mexi em `bloqueados-ui.js` para evitar conflito).

**Saúde das cargas.** Bases: SC9, SC5, SF2, Entrega e Saldo (SB8). A idade conta em **horas úteis** (seg a sex, 7h às 19h, Brasília; feriados não são tratados). Limiares como constantes em `saude-cargas.js` (`BASES`): 4 h amarelo / 8 h vermelho para SC9, SC5, SF2 e Entrega; 24 h / 48 h para Saldo. Base nunca carregada não alerta (exceto SC9). Sem registro ainda (primeiro uso), vale a hora da carga atual e aparece como "estimado".

**Cumprimento do "sair hoje".** Pedidos de solicitações do tipo "sair hoje" (Central), só agregado, nada por pessoa. **Suposição a confirmar:** cumprido = o pedido foi despachado (data na planilha de Entrega) **no mesmo dia da solicitação**. Despacho depois do dia = não cumprido; já despachado antes do pedido = fora da conta; ainda sem despacho em dia passado = não cumprido, no dia de hoje = aguardando. Só Cambuci; conta também as negadas. Sem a base de Entrega, mostra "sem base". Com menos de 10 pedidos, avisa "amostra pequena". Também está escrito na tela.

**Decisões que dependem do Arthur**
- Horários de corte de TCS, Emergência, Retira 01 e outras. Hoje só estão no código as regras acima. Tabela editável pela equipe **não foi feita** (decidir antes de incluir; é só acrescentar a regra em `limiteDaTransportadora`).
- Janelas e limiares da saúde das cargas (4/8 h úteis; Saldo 24/48 h): são provisórios.
- Definição de "cumprido" no sair hoje (acima).
- Se Retira 01 também é retirada na loja.
- Escopo do risco (hoje + dia útil anterior).

### Correções da revisão independente (PR #162)

- **Em risco hoje, fim de semana:** o escopo agora é "do dia útil anterior até hoje" (`>=` dia útil anterior e `<=` hoje): na segunda entram os pedidos liberados na sexta, no sábado e no domingo (antes sábado e domingo caíam em "antigos").
- **Menos banda, 304 de verdade:** o corpo de `/api/risco-hoje` e `/api/saude-cargas` não leva mais `geradoEm`, `minutos`, `paradoHoras` nem `texto` (mudavam todo minuto). Cada item leva `corteEm` e `desdeEm` (horários fixos) e a tela calcula "faltam X min" e "nesta etapa há X h" sozinha, a cada 30 s, sem rede (relógio corrigido pelo cabeçalho `Date`). A consulta passou para **120 s** (só com a aba visível) e o servidor responde 304 enquanto a lista não muda.
- **Tela sem pulos:** a aba só é redesenhada quando a lista mudou e nunca com campo de texto em foco (fica pendente para o próximo ciclo, como o `carregar(true)` do painel).
- **Bloqueados:** aviso "Lista muito grande: comparação parcial" quando a lista foi cortada em 3000; se a consulta falha há mensagem com botão "Tentar de novo", e a aba tenta de novo ao reabrir e no próximo ciclo.
- **Saúde das cargas:** o texto usa as horas úteis do próprio estado ("sem carga há 5 h úteis (3 dias no relógio)"), não mais a idade corrida.
- **Desempenho:** um `Intl.DateTimeFormat` único por módulo (`pedidos-fixados.js`, `risco-hoje.js`, `sair-hoje.js`, `saude-cargas.js`); 6000 pedidos no "em risco" caem de ~680 ms para ~80 ms, sem mudar nenhum resultado (o rastreio também ganha).
- **`cargas-meta.json` corrompido:** se for erro de JSON (não de rede), o arquivo é guardado como `.bak` e o registro recomeça na próxima carga (um log só); falha de leitura de rede continua sem gravar nada por cima.
- **SC5:** o código de transportadora do "em risco" é achado também com zeros à esquerda, como no rastreio.
- **Rastreio:** o gancho de `rastreio-extras.js` carrega o módulo uma vez e registra erro uma vez só (sem log por chamada); sem o arquivo, o rastreio segue como era.
- **Vendedoras:** a assinatura "mudou" do cartão de risco inclui os minutos em blocos de 5 (sem minutos quando já passou do corte). Efeito: um pedido seguido em risco aparece como "mudou" a cada 5 min.
- Testes: `tests/pesquisa-correcoes.test.cjs`. Decisões mantidas: definição de "cumprido" do sair hoje e feriados fora da conta.

## Central de acompanhamento: o que mudou e o que depende de dado

Evolução da tela das vendedoras (`vendedoras.html`). Nada foi removido: linha do tempo, atrasos, prioridade, histórico, bloqueio, retirada pronta e mensagem para a cliente seguem como eram. As contas e análises do SC9 não mudaram.

### O que mudou
- **Nomes das etapas** (só texto exibido; `cod` e lógica iguais): "Pedido liberado" virou **Pedido recebido**, "Aguardando nota fiscal" virou **Aguardando faturamento** e "Faturado (nota fiscal)" virou **Faturado**. A mensagem para a cliente, o `etapaDoRastreio` e o risco de hoje usam o `cod`, não o título.
- **Etapa deduzida:** quando uma etapa posterior já aconteceu, as anteriores sem confirmação própria e sem horário saem com `inferida: true` e aparecem como **"Concluída (deduzida pela etapa seguinte)"**, com visual tracejado e discreto. O horário não é inventado. Etapa com confirmação própria (separador/conferente gravado, nota fiscal emitida) continua "feita", mesmo sem horário ("Horário não registrado"). O `estado` continua `feita`, então contagem de etapas e demais regras não mudam.
- **Detalhes:** **Peças**, **Itens (linhas)** (campos `pecas` e `linhas` do rastreio, somando os armazéns) e **Data de entrada** (a data de liberação que já era mostrada).
- **Atualização automática do pedido aberto** (`vendedoras-auto.js`):
  - "Atualizado às HH:MM" em destaque (hora da última consulta que deu certo) e botão **Atualizar**.
  - Consulta sozinha a cada **90 s**, só com a aba visível e só com um pedido aberto. Aba oculta: nenhuma consulta. Ao voltar para a aba: consulta na hora (se a última foi há mais de 15 s).
  - Falha de rede, de servidor ou limite de requisições: faixa **"Sem conexão. Mostrando o que foi visto às HH:MM."** (o último resultado fica na tela), intervalo recua 90 -> 180 -> 300 s (limite 429 vai direto a 300 s) e volta a 90 s no primeiro sucesso. Nunca duas consultas ao mesmo tempo. O antigo poll fixo de 60 s deste pedido saiu; as consultas ficam bem abaixo do limite do servidor (`vc`, 120 por minuto por IP).
  - **Banda:** `GET /api/vendedoras/pedido` agora manda `ETag` (hash do corpo) e responde **304 sem corpo** a `If-None-Match` quando nada mudou. A atualização automática e o botão usam isso (e `auto=1`, que não entra no registro de consultas do acesso). Sem a chave do link não há 304.

### O que depende de dado (não implementado)
- **Vendedora responsável / "só os seus pedidos":** não foi feito. Na planilha SC9 (aba SC9, cabeçalho na linha 3) as colunas **Vendedor (col. E)** e **Nome Vend. (col. F)** existem mas estão **vazias nas 42.649 linhas**; a aba SF2 tem "Vendedor 1" só com código numérico, e só para notas emitidas. Sem a vendedora preenchida no SC9 não há como ligar pedido a vendedora. Quando o SC9 passar a trazer esses campos, dá para filtrar.

## Central de gestão de prioridades

`prioridades.html` virou uma central de controle entre Comercial e Logística: a vendedora pede prioridade, o líder aprova e **encaminha a um setor**, o setor atende e registra, o líder acompanha e a vendedora recebe o retorno. Tudo dentro do sistema atual (mesma lista `prioridades-vendedoras.json`, mesmas rotas, mesmo painel). Análise completa: tabela "pedido do Arthur × existia × faltava" feita antes de codar (resumo abaixo).

### O que já existia (e foi mantido)
Pedido de prioridade da vendedora com protocolo, reforço, histórico que só cresce, painel com filtros/gaveta, resposta e comentário interno, retorno público sem nomes da equipe, conclusão automática ao despachar. Nenhum dado, status ou função foi removido ou renomeado.

### O que foi acrescentado
- **Faixa de 9 indicadores clicáveis** (+ "Com pendência" e "Precisam de você"): novas, aguardando minha análise, aguardando encaminhamento, encaminhadas, em atendimento, aguardando retorno, concluídas, recusadas, atrasadas. O número vem de `GET /api/gestao/resumo` e a lista que abre usa a mesma regra (`gestao-core.js`, igual no servidor e no navegador).
- **Encaminhar solicitação** (na gaveta): 6 setores (Separação, Conferência, Faturamento, Expedição, Estoque / Almoxarifado, Coordenação / Gerência). O sistema **sugere** o setor pela etapa do pedido (separação/em separação → Separação; separado → Conferência; conferido → Faturamento; faturado → Expedição; despachado ou bloqueado → Coordenação; pedido fora do SC9 → sem sugestão), mas a decisão é humana, pede confirmação e grava o sugerido x o escolhido. Redistribuir exige motivo. Não encaminha sem aprovar (há "Aprovar e encaminhar" num passo só, registrando os dois).
- **Fila do setor** ("Minha fila do setor"): pedido, motivo, justificativa, quem solicitou, etapa ao vivo; ações aceitar, informar andamento, observação, pendência, devolver ao líder e finalizar. Cada ação grava login e horário.
- **11 status** (os 6 antigos continuam): `recebida`=Nova solicitação, `em_analise`=Aguardando análise do Estoque, `aprovada`, `nao_aprovada`=Recusada, **novos** `aguardando_encaminhamento` (setor devolveu), `encaminhada`, `aguardando_aceite` (encaminhada a um responsável nomeado), `com_pendencia`, `aguardando_retorno`; `em_atendimento` e `concluida` já existiam. Concluir exige confirmação e texto de conclusão (a vendedora lê).
- **Acompanhamento dos setores**: cartões por setor (fila, atendimento, pendência, mais antiga parada há X, atrasadas) e tabela com filtros por setor, responsável, vendedora, número do pedido, prioridade, data e status; "parada há" vem da última movimentação real.
- **Mensagens por solicitação** com autor, horário e canal: "a vendedora e o setor" ou "só líder e setor". Nada fictício. O comentário interno antigo continua só do líder.
- **Notificações internas** (sino): nova solicitação, aceite, pendência, concluída, devolvida, resposta da vendedora, atrasada (líder); encaminhada a mim/ao meu setor (setor). Derivadas do histórico, sem fila gravada; "lida" é guardada no navegador. A vendedora continua com o selo "Resposta nova" (agora também para aprovada/encaminhada/em atendimento/concluída).
- **Retorno da vendedora** (Minhas solicitações): recebida, aprovada/recusada (com horário), setor responsável, situação em linguagem simples, última atualização, justificativa, conclusão, pergunta da logística e campo para ela responder (`POST /api/vendedoras/prioridade/resposta`, só a dona). Nunca leva nome de quem atendeu, observação do setor, pendência, prazo ou comentário interno.
- **Indicadores de tempo** (cinco): solicitação→análise, aprovação→encaminhamento, aguardando aceite, atendimento, total. Calculados dos marcos gravados em `gestao{}`; em solicitações antigas, do histórico real; onde falta marco não há número.
- **Prazos configuráveis** (aba "Prazos e setores", só o administrador grava): em **horas corridas** (não há calendário de expediente cadastrado; horas úteis seriam inventar regra), por prioridade e por etapa/setor. **Sem prazo configurado = sem alerta de atraso**, e a tela diz isso. O relógio para em "aguardando retorno do solicitante".

### Perfis e como o administrador configura
- **Líder / administrador**: administrador ou quem tem o acesso "Ocorr." (como já era). Vê tudo, aprova, encaminha, redistribui.
- **Responsável do setor**: o perfil **`gestao_setor`** existe só no servidor (a lista de caixinhas da tela "Acessos" fica no `bundle.js`, que não foi tocado, então ele não aparece lá). Passo a passo: (1) o administrador **cria o acesso** em Acessos escolhendo uma tela sem dado sensível (ex.: "Análise de gaveta"); (2) em `prioridades.html` → "Prazos e setores" → "Responsáveis de cada setor", escolhe a pessoa e salva: o servidor **concede o perfil `gestao_setor`**; (3) se a pessoa ainda tiver telas/dados do SC9, a aba mostra um aviso com a lista (ex.: "Controle 02→01") e a caixinha **"Limitar o acesso desta pessoa só à central de prioridades"**; ao salvar, o acesso dela fica só com `gestao_setor` e `/api/controle`, `/api/saldo` e as demais rotas do SC9 passam a responder 403 para ela. Ela entra por `prioridades.html` com o mesmo usuário e senha e só vê a fila do próprio setor (rotas `/api/gestao/setor` e `/api/gestao/acao`; setor A recebe "não encontrada" em solicitação do setor B). Editar as telas da pessoa na tela de Acessos **não tira** o perfil (o servidor preserva). Quem é responsável mas também tem "Ocorrências" é líder e vê todos os setores (a aba avisa). Limite conhecido: poucas rotas antigas aceitam "qualquer operador logado" (ex.: `/api/pedido-info`); elas já eram assim e não foram alteradas.
- **Vendedora**: como sempre, pelo link dela.
- Quem é líder e também responsável de setor ganha a aba "Minha fila do setor".

### Regras garantidas (testadas)
Prioridade não altera a fila de separação (nenhuma rota escreve no SC9 nem no Protheus); toda prioridade passa por aprovação antes do encaminhamento; encaminhamento registrado; setor não vê nem altera outro setor; conclusão só com confirmação + texto, **com ou sem setor** (também pela API/status); reabrir uma concluída devolve ao líder (limpa o setor, registra no histórico e ela sai da fila do setor); histórico imutável (não existe rota de apagar); quem só reforçou o pedido de outra vendedora não recebe a pergunta da logística, o "aguarda você" nem o texto da conclusão; linhas com setor não são concluídas sozinhas ao despachar (o sistema só avisa no histórico, porque conclusão exige o responsável); linhas bloqueadas e as contas do SC9 não foram tocadas.

### Dados e rede (banda baixa)
Novo objeto `prioridades-gestao.json` (prazos, responsáveis, últimas 100 alterações). Campos novos na solicitação são aditivos (`gestao{}`, `etapaInicial`, `setor`/`canal` no histórico). `GET /api/prioridades` agora responde ETag/304; `/api/gestao/resumo|setor|tempos|config` também. Relógio do resumo e da lista: 60 s, só com a aba visível (o da lista era 20 s). **ETag/304 de verdade:** o que muda com o relógio ("parado há", horas decorridas, "mais antiga parada") não vai mais no corpo; o servidor manda só marcos fixos (`desde`, `parado`, `maisAntigaEm`) e o navegador conta o tempo (atualiza o texto a cada minuto sem baixar nada). Medido (30 solicitações, 1 consulta por minuto durante 1 hora, relógio simulado): antes, **0 de 60** respostas eram 304 (lista 1.733 KB/h, resumo 395 KB/h, fila do setor 522 KB/h); agora **59 de 60** (40, 18 e 20 KB/h). Resultado: sem mudança real, a mesma resposta (304) minutos depois; só muda quando uma solicitação muda ou passa do prazo. A lista "já finalizadas" traz as 300 mais recentes e mostra "Mostrando 300 de N" com **"Mostrar mais 300"** (`GET /api/prioridades?demais=600`, teto 3.000), nunca tudo de uma vez. Limites de taxa: 180 leituras e 60 gravações por minuto por usuário; vendedora, 20 respostas em 10 min.

### Arquivo e retenção (nada se perde)
- **Arquivo mensal:** passou de ~4.000 solicitações, as **concluídas/recusadas mais antigas** (nunca as ativas) saem da lista (`prioridades-vendedoras.json`) até sobrar ~3.000 e são **acrescentadas** a `prioridades-arquivo-AAAA-MM.json` (mês da última atualização; formato `{ mes, atualizadoEm, linhas: [solicitação completa, igual à da lista], eventos: [...] }`; sempre append: junta por id, não repete evento e não sobrescreve). O arquivo é gravado **antes** da lista: se algo cair no meio, sobra cópia, nunca falta.
- **Retenção:** a regra antiga de 60 dias (finalizadas sem encaminhamento) continua, mas agora **arquiva em vez de apagar**. As encaminhadas a um setor ficam na lista até a regra de tamanho. A leitura aceita até 20.000 linhas gravadas (nunca corta); só **criar** é recusado em 5.000, e o arquivamento mantém a lista longe disso.
- **Histórico por solicitação:** passou de 400 eventos, os mais antigos (menos o "criado") vão para o arquivo do mês (`eventos`) e a solicitação ganha um marcador "N eventos antigos arquivados". A vendedora não vê o marcador.
- **Consulta:** `GET /api/gestao/tempos?dias=N` (até 180) lê a lista **e** os meses do arquivo que o período toca. `GET /api/gestao/arquivo?mes=AAAA-MM[&pagina=N]` (líder) lista o mês (100 por página) e `&id=...` traz uma solicitação inteira com os eventos antigos. Ainda não há tela para o arquivo (próximos passos).

### O que ficou para depois
E-mail, WhatsApp e rastreio de transportadora: **não ligados** (nada externo). Para plugar depois: `notificacoes()` em `gestao-servidor.js` já devolve cada evento (tipo, pedido, texto, destinatário lógico); basta um envio por canal autorizado ao gravar o evento em `aplicarGestao`. Próximos passos: tela para consultar o arquivo mensal (hoje só pela API), caixinha nativa do perfil `gestao_setor` na tela "Acessos" quando o `bundle.js` puder ser alterado, relatório CSV dos cinco tempos por setor, horas úteis (depende de o Arthur definir o expediente).

## Distribuição de pedidos por separador (`/distribuicao.html`)

O líder logístico bipa **todos** os pedidos do dia, escolhe quais separadores estão trabalhando e o sistema **divide** os pedidos entre eles, de forma equilibrada, e **vincula** cada pedido a um separador. Assim passa a ser possível responder "com quem está o pedido?". Análise completa e parecer de viabilidade: `docs/distribuicao-analise.md`.

**Onde fica.** Página própria (`/distribuicao.html`), com login próprio, como o Fechamento do dia (administrador e perfil `distribuicao`). Há um atalho no fim da **Operação** do SC9 (ver *Onde fica cada tela*), além dos atalhos na Expedição, na Central de prioridades e na tela "Separador do dia". O `bundle.js` não é alterado (o teste de hash prova que o SC9 não muda).

**Como usar (passo a passo)**
1. Entrar em `/distribuicao.html`. A aba **Distribuir** abre com o campo de bipagem.
2. Bipar (ou colar uma lista de) pedidos e apertar **Enter**. Cada pedido aparece com linhas, peças, grupo de prioridade, prazo de saída e o histórico (etapa em que está). Pedidos com problema aparecem com aviso: não encontrado, de outro armazém ou bloqueado (nunca são distribuídos); já separado, já despachado ou já vinculado (só entram se o líder marcar de propósito).
3. Ao lado ficam todos os separadores, com a capacidade de cada um. Marcar quem está trabalhando hoje.
4. **Ctrl+Enter** (ou "Distribuir") mostra a **prévia**: pedidos de cada separador, peças, linhas, % da capacidade, horário estimado de término e avisos. Dá para **mover** um pedido de um separador para outro. Nada é gravado ainda.
5. **Confirmar vínculo** grava tudo de uma vez (ou nada). A aba **Fila de cada separador** mostra a lista de quem recebeu o quê, com copiar, imprimir e CSV, e o botão **Redistribuir os pedidos de X** (quando alguém faltou).
6. O campo "Com quem está o pedido?" responde pelo número do pedido: separador de hoje, dias anteriores, reatribuições e histórico.

**Como o equilíbrio é feito** (determinístico: mesma entrada, mesmo resultado; um pedido nunca é dividido)
- Ordem de entrada: corte de saída (grupos com corte primeiro; os sem corte entram depois), depois prioridade do grupo (Retira 04, Retira 02, Retira 03, Brasil, São Paulo), depois pedidos maiores primeiro.
- Cada pedido vai para o separador em que a carga relativa fica menor depois de recebê-lo. Carga relativa = média ponderada de peças ÷ capacidade em peças e linhas ÷ capacidade em linhas, mais uma parcela que equilibra os grupos de prioridade (ninguém fica só com Retira 04, por exemplo).
- **Peças e linhas são duas restrições separadas**, cada uma com sua meta e seu teto. Pedido que não cabe vira "não alocado", com o motivo (`maior_que_capacidade` ou `sem_capacidade`) e uma sugestão (faltam cerca de N separadores, ou passar para o próximo dia útil). Para confirmar acima do teto é preciso marcar o aceite explicitamente.
- Pedidos que já têm vínculo no dia contam como carga do separador.
- **Corte de saída (decisão da diretoria, revisada)**: Retira 02, 03 e 04 têm corte às **16:00**; Brasil e São Paulo às **18:00**; os demais grupos **não têm corte de horário** (entram na ordem normal de prioridade, sem urgência por horário e sem alerta de "perto do corte"). Cada grupo é editável pelo administrador na aba "Capacidade e histórico": hora própria ou caixa "Sem corte". Configuração padrão antiga (16:00 para todos, ou 18:00 para todos) que nunca teve edição de corte no histórico passa ao padrão novo (`cortesVersao` 3); o que o administrador editou é mantido. O limite da Saída p/ Expedição e do "Em risco hoje" (16h/17h) é outro assunto e não mudou.

**Capacidade padrão, calculada do histórico real (não é chute)**
- Base: a produção de todos os separadores, em peças e linhas por dia de separação (fim da separação), só armazém Cambuci, só dias úteis com produção, só dias completos (hoje fica de fora). Linhas com bloqueio de crédito/estoque diferente de vazio/10 são descartadas. Janela padrão: **30 dias úteis**.
- Métrica: **média diária** de cada separador na janela (mínimo de 3 dias trabalhados para entrar no ranking). O ranking é feito separadamente por peças e por linhas.
- **Padrão para todos = média do top 3** (peças e linhas, cada uma com o seu top 3), regra confirmada pelo Arthur ("top 3 para todos"). **Meta** = essa média; **teto** = **+10%** (documentado também como o melhor dia do top 3, mostrado ao lado para comparação).
- Capacidade individual **não** é o padrão: existe apenas como ajuste manual opcional por pessoa (**Ajustar**, com "Voltar ao padrão"). O botão **Recalcular pelo histórico** reaplica a regra com a janela escolhida (padrão 30 dias úteis). Sem nenhum histórico, o sistema parte de 800 peças / 350 linhas (teto 400), só até haver dados.
- O ranking completo (por pessoa) aparece só na aba "Capacidade e histórico", dentro do sistema; ele **não** é registrado aqui porque este repositório é público e o ranking traz nomes e produção de pessoas. Com o SC9 de 30/11/2026 (janela de 30 dias úteis, 21/10 a 30/11, só Cambuci):
  - **Top 3 por peças:** média **1.115 peças/dia**, teto 1.227.
  - **Top 3 por linhas:** média **263 linhas/dia**, teto 290.
  - Média de todos os separadores: 410 peças e 104 linhas por dia.
  - Diferença para a conferência feita à mão: ela inclui 2.605 peças do armazém "2" em 27/11 (não é Cambuci) e o domingo 29/11, que a regra de dias úteis exclui. Linhas e peças não andam juntas (quem lidera em peças não lidera em linhas), por isso são duas restrições.

**Produtividade extra (leve)**: planejado × efetivamente separado por pessoa (a partir da saída/fim de separação do próprio SC9, sem coleta nova); alerta de carga acima da capacidade; alerta de pedidos perto do prazo sem separador; redistribuição quando alguém falta; horário estimado de término (só quando há ritmo histórico suficiente: mediana de peças e linhas por hora em dias com 2h ou mais e pelo menos 3 desses dias).

**Quem acessa.** Administrador e o perfil **`distribuicao`** (mesmo mecanismo do `gestao_setor`). A concessão é feita **só pelo administrador**, no painel único **Acessos de Distribuição e Conferência** (aba "Capacidade e histórico" daqui e aba "Metas e acessos" da Conferência de erros; rota `/api/acessos-qualidade`): lista os acessos internos ativos com caixas "Distribuição" e "Conferência de erros", cada mudança vale na hora (por pessoa e perfil, sem "salvar tudo") e fica na auditoria (`acessos-qualidade-auditoria.json`: quem, quando, o quê). Padrão sugerido: **Distribuição = liderança da expedição/separação + administrador**; **Conferência (registrar) = conferentes**; painel "Qualidade da separação" e "Desempenho por separador" = **somente administrador**; **vendedora nunca** (as rotas respondem 401/403 e o rastreio público não traz o separador). Retirar o último perfil de uma pessoa é recusado (desative o acesso em "Acessos"). A tela "Acessos" do `bundle.js` não conhece o perfil novo, mas **preserva** o perfil ao salvar.

**Andamento do dia** (aba própria da Distribuição; administrador e perfil `distribuicao`). Mostra, para o total e para cada separador, quantos pedidos foram **distribuídos**, **separados** (fim de pick no SC9), **conferidos**, **saíram** (Saída p/ Expedição), **PRONTOS** e **FALTAM**, mais peças e linhas pendentes, pedidos **atrasados em relação ao corte do grupo** e a lista dos pedidos que faltam (filtro por separador e CSV).
- **Definições (legenda na tela):** separado = todas as linhas Cambuci do pedido com fim de pick; conferido = conferência concluída no SC9; saiu = saída registrada na Saída p/ Expedição (ou já despachado); **pronto = separado e conferido, ou saiu**; **faltam = distribuídos − prontos**. Só a **saída** prova que o pedido foi para a expedição; "pronto" é a leitura do SC9. Pedidos bloqueados (crédito/estoque) e de outro armazém ficam fora da conta e aparecem apenas como "fora da conta". Pedido distribuído que ainda não está no SC9 aparece como **"aguardando SC9"** (conta em faltam). Atrasado = não pronto depois do corte do grupo (dia útil, hoje); "a vencer" = faltam até 120 min para o corte.
- **Sem separador designado:** pedidos Cambuci liberados nos últimos 5 dias, sem fim de pick, sem bloqueio e fora da distribuição de hoje.
- **Atualização automática:** a tela mostra "SC9 de HH:MM" e avisa se o SC9 tem mais de 2 h em horário de trabalho (segunda a sexta, 06:00 às 19:00). Ela consulta a rota `GET /api/distribuicao/andamento` (mesmo snapshot, ETag e 304) a cada **90 s**, só com a aba visível, e ao voltar para a aba se passaram mais de 30 s; novo SC9 carregado = números novos sem recarregar. Botão **Atualizar** força a leitura. Nenhum arquivo novo do SC9 e nenhuma leitura do snapshot inteiro no navegador.
- **"Com quem está o pedido?"** também mostra a etapa (separado, conferido, saiu, pronto, bloqueado). Em campo vazio, **Enter** com lista e separadores marcados gera a prévia.

**Pedidos de dias anteriores no Andamento (carry-over).** O que foi bipado e vinculado não é apagado nem zerado na virada do dia (os vínculos ficam em `distribuicao-AAAA-MM-DD.json`, só acrescentando). O **Andamento do dia** passa a incluir, além de hoje, os pedidos distribuídos nos **7 dias anteriores que ainda não estão finalizados**, marcados como "de DD/MM" e contados em "distribuídos (hoje + dias anteriores pendentes)". Um pedido redistribuído hoje aparece uma vez, com o separador de hoje; o de dia anterior só entra se está na base do SC9, é de Cambuci e sem bloqueio; ao ficar pronto (separado e conferido) sai da lista de pendentes. O ETag acompanha a versão dos dias anteriores, então continua dando 304 quando nada muda. Quando um pedido distribuído fica pronto, o Despacho é avisado (ver *Aviso do Despacho*).

**Programar para outro dia (data de trabalho).** No topo das abas Distribuir, Andamento, Fila e Histórico há o seletor **Data de trabalho**: **Hoje** (padrão), **Amanhã / Próximo dia útil** e **Outra data** (qualquer data de hoje até 60 dias à frente). Sexta, sábado e domingo levam para a segunda (feriados ainda não são conhecidos: use "Outra data"). Depois do primeiro corte (16:00 por padrão) a aba Distribuir mostra uma sugestão discreta de "Programar para amanhã".
- **Como usar.** Escolha a data, bipe ou cole os pedidos, marque os presentes e use **Programar para DD/MM** (Ctrl+Enter) e **Confirmar programação**. Os pedidos já bipados hoje (ou os da lista "sem separador designado" do Andamento) vão para a data escolhida com **um clique, sem bipar de novo** (botões "Enviar a lista para ..." e "Enviar estes N para ...").
- **Onde fica gravado.** O arquivo do **dia de trabalho** (`distribuicao-AAAA-MM-DD.json`) recebe o vínculo, com a data de trabalho (`dataTrabalho`), a hora do bipe (`em`) e a marca de programado (`programado`, `programadoEm`). Só acrescenta: trocar de separador, remover e marcar presença viram eventos novos. O índice `distribuicao-programacao.json` (só acrescenta datas) evita ler dezenas de arquivos. Vínculos antigos, sem `dataTrabalho`, valem para o dia do arquivo (= dia do bipe).
- **Presentes por data.** O líder marca hoje quem estará amanhã (**Salvar presentes de DD/MM**, ou junto com a distribuição). Sem registro, o sistema **sugere a seleção do último dia** (e mantém a marcação que o líder já tinha feito); é sempre editável. Cada marcação diferente da última é um registro novo.
- **Prévia na data certa.** A capacidade, a carga já recebida e o aviso de corte são os da data escolhida; em dia futuro o término estimado parte do início do expediente (08:00). O pedido que já tem separador em outra data aparece com um aviso (sem bloquear).
- **Ajustar até o dia chegar.** Na **Fila** da data: mover o pedido para outro separador (Reatribuir...), **acrescentar** pedidos (nova distribuição na mesma data) e **Remover** da programação **com justificativa curta**: o vínculo sai da fila, mas fica guardado inteiro em `removidos` e no histórico como evento novo ("remoção", com quem tinha o pedido e a justificativa). Para o dia de hoje continua valendo reatribuir.
- **Andamento e Fila.** Filtram pela data de trabalho. O **Andamento de hoje não conta o que está programado para outro dia** (nem o pedido pendente de dias anteriores que foi reprogramado), e o pedido programado também sai da lista "sem separador designado". Quando o dia chega, os programados aparecem no início do dia, marcados "programado em DD/MM" e contados em "programados em dias anteriores para este dia". O carry-over de 7 dias continua e não duplica: o vínculo da data de trabalho vale.
- **Programação.** Nova aba com cada data futura: pedidos, peças e linhas por separador e quem estará presente (rota `GET /api/distribuicao/programacao`, com ETag/304).
- **Com quem está o pedido?** Mostra "Programado para DD/MM com <separador>" (ou a remoção da programação, com a justificativa).
- **Aviso do Despacho.** Só dispara quando o pedido **finaliza** (separado e conferido ou com saída); programar não avisa o Despacho.
- **Rotas novas/ampliadas.** `dataTrabalho` em validar, prévia, confirmar, reatribuir e remover; `?dia=` em config, estado e andamento; `POST /presentes`, `POST /remover` (só dia futuro, justificativa obrigatória) e `GET /programacao`. Mesmo acesso de antes (administrador e perfil `distribuicao`). Testes: `tests/distribuicao-programar.test.cjs`.

**Desempenho por separador (só administrador).** Aba dentro da página **Conferência de erros** (rota `GET /api/desempenho/painel?dias=&peso=`, só administrador: 401 sem sessão, 403 para qualquer outro perfil, inclusive `distribuicao` e `conferencia_erros`; a CSV sai pela mesma tela). Nada disso aparece para separadores, conferentes, vendedoras ou outros perfis da Distribuição.
- **Por pessoa e por dia:** pedidos, linhas e **volume**. O SC9 **não tem campo de volumes** (o parser não guarda embalagens/volumes; só a Expedição registra volumes à mão), então **volume = peças liberadas**, dito na tela e no PR. Se o campo passar a existir, basta trocar a fonte do volume.
- **Média por dia trabalhado** na janela escolhida (padrão **30 dias úteis**), contando só dias com produção; ficam fora linhas e pedidos bloqueados, outro armazém, fins de semana e hoje.
- **Índice de produtividade (fórmula exibida na tela):** referência = média do **top 3** de cada métrica (pedidos, linhas, peças; mínimo de 3 dias trabalhados), a mesma da capacidade da Distribuição; componente = média diária da pessoa ÷ referência; **produtividade = 100 × média dos 3 componentes**.
- **Desempenho = (1 − p) × produtividade + p × qualidade**, com p padrão de **30%** (ajustável de 0 a 50% na tela). O índice de qualidade vem da taxa de erro da medição e só entra com amostra suficiente (**mínimo 30** pedidos conferidos; abaixo de **100** a tela avisa "amostra pequena"); sem amostra, vale só a produtividade e o índice de qualidade não é mostrado.
- **Ranking e detalhe por dia**, com exportação CSV (resumo e por dia). Só leitura: os números são apoio à conversa de acompanhamento, não substituem a avaliação da liderança.

**Dados e consumo de rede** (preocupação central)
- Um arquivo por dia no Supabase Storage, `distribuicao-AAAA-MM-DD.json`, mais `distribuicao-config.json`, pelos mesmos `objLoad`/`objSave` (com o cache do #163) e dentro de `comFila`. O histórico só cresce; nada é apagado. Limites: 3.000 vínculos/dia, 12.000 eventos, 400 lotes, 500 pedidos por lote.
- `GET estado` e `GET config` usam **ETag/304** (chave = dia, versão e hora do snapshot): se nada mudou, a resposta é só o 304. A tela só atualiza a cada 120 s, e só com a aba visível e nas abas Fila e Histórico. A bipagem valida com um POST pequeno (em lote ao colar uma lista); a prévia é calculada no servidor, e o "mover" é recalculado no navegador com o mesmo núcleo (`distribuicao-core.js`), sem ir ao servidor.
- Nenhum polling agressivo, nenhum arquivo novo do SC9, nada de ler o snapshot inteiro no navegador.

**Arquivos**: `distribuicao-core.js` (regras puras, usado no servidor e no navegador), `distribuicao-store.js` (persistência e limites), `distribuicao-servidor.js` (rotas `/api/distribuicao/*`), `distribuicao.html`, `distribuicao-ui.js`, `distribuicao.css`; painel de acessos: `acessos-qualidade.js` (rota e auditoria) e `acessos-qualidade-ui.js`. Testes: `tests/distribuicao-core.test.cjs`, `tests/distribuicao-servidor.test.cjs` e `tests/acessos-qualidade.test.cjs`.

**Fica para depois**: aprendizado do ritmo por tipo de pedido (hoje só mediana geral); caixinha do perfil na tela "Acessos" (depende de alterar o `bundle.js`); escolher o grupo de corte por horário real de caminhão; avisos por e-mail/WhatsApp (não há canal ligado).

## Recebimento Expedição: nome da transportadora, ordem e numeração 01, 02, 03... (`transportadoras.js`)

- **Nome, não código.** `transportadoras.js` é a fonte única (módulo puro, no servidor e no navegador): código do SC5/SC9/Entrega (com zeros à esquerda ou ".0") vira o nome: **2 = Brasil, 4 = Retira 01, 5 = Retira 02, 6 = Retira 03, 7 = Retira 04, 10023 = São Paulo, 10057 = Emergência, 10085 = TCS**. Código fora da tabela aparece como "Transportadora N" (nunca um número solto, nunca erro). Nome digitado de outro jeito ("RETIRA 2", "SAO PAULO") vira o nome padrão. Vale na planilha de entrega, nos filtros, na lista de saída impressa, no manifesto, no Fechamento do dia e na troca de transportadora (que agora oferece sempre Retira 02, 03, 04, Brasil, São Paulo e TCS). Dados antigos guardados com o código são traduzidos na leitura (nada é regravado). A tabela de `server.js` (`TRANSP_NOMES`), do Consolidado e os grupos da Distribuição são conferidos em `tests/transportadoras.test.cjs` para não divergirem; o Consolidado e as planilhas já documentadas continuam com "Código N".
- **Ordem das transportadoras:** Retira 02, Retira 03, Retira 04, Brasil, São Paulo, TCS, depois Retira 01, Emergência e as demais por nome; "Sem transportadora" por último. Para mudar, edite só `ORDEM` em `transportadoras.js`.
- **Numeração.** Na tela (Planilha de entrega) há a coluna **Nº**, logo depois da caixa de seleção: 01, 02, 03... sequencial sobre a lista que está na tela (com filtro, recomeça em 01). Na impressão cada transportadora é uma folha, e a numeração **recomeça em 01 em cada folha** (a folha é assinada pela transportadora); há subtotal de pedidos e volumes por folha e, quando a lista tem mais de uma transportadora, uma **capa de resumo** com o total geral. Passa de 99 linhas: 001, 002...
- **Impressão (A4 retrato):** título, nome da transportadora em destaque, data, nº da lista, quem gerou, total e filtro; tabela com linhas zebradas, cabeçalho repetido em cada página, linha nunca cortada, espaço para assinatura/conferência e rodapé "Página X de Y" na margem da página (navegadores recentes; nos antigos fica o rodapé simples).
- **Não mudou:** o parser do SC9 (`bundle.js`). A "Tela antiga" do Recebimento (dentro do `bundle.js`) continua como estava.

### Transportadora com NOME também nos dados salvos (auditoria) e nota fiscal que entra sozinha

- **Onde o código aparecia.** Registros guardados antes do #182 ficaram com texto como `5`, `005`, `10085`, `5.0`, `5 - RETIRA 02`, `Retira 2` e, principalmente, **`Código 000007`** (o índice antigo gravava "Código " + o código do SC5 sem tirar os zeros; `nome()` só traduzia valores 100% numéricos). Isso estava no índice de pedidos, no `info` das entradas do Recebimento e da Saída, em `saiuEntrega`, `trocas` e `impressoes`, e aparecia na coluna e nos chips da Planilha de entrega, na impressão, no Fechamento, nas Entregas (POD), no manifesto e na "Tela antiga" (que só mostra o que a API devolve).
- **Como ficou.** `transportadoras.js` passou a entender `Código 000007`, `Cod. 7`, `Codigo: 07`, `Cód 000007`, `5.0 - RETIRA 02` etc. (7 = Retira 04, 2 = Brasil, 5 = Retira 02, 10085 = TCS...; sem correspondência: `Transportadora <código sem zeros>`, nunca `Código 0000...`) e ganhou `entradaComNome()`/`comNome()`. O servidor aplica o nome **na leitura** (`/api/recebimento` e `/pesquisar` inclusive "faltando"/"só no SC9", `/api/saida*` e a exportação da Saída, `pedido-info`, resumo do bipe, lista de saída, planilha, POD, painel, manifesto); a tela da Expedição, a lista impressa, o Excel/CSV e o Fechamento também normalizam ao desenhar. **Nenhum arquivo guardado é regravado** só por isso. O Consolidado traduz `Código 000007` para o nome sem mudar contagens; código desconhecido continua `Código N` lá (planilhas documentadas). Não há "reimpressão de lista salva": a lista é montada na hora a partir da planilha, então tudo o que ela mostra já passa pelo nome.
- **Nota fiscal.** Já funcionava assim e foi só conferido e coberto por teste: o pedido bipado sem nota entra como "Aguardando nota"; a cada **SC9 salvo** o servidor completa a nota (e cliente/transportadora) das entradas dos últimos 10 dias, uma vez, só onde está vazio (`reconciliarInfo`, grava só quando algo mudou, sem polling), e na leitura a nota do SC9 mais novo já aparece mesmo antes de gravar. Nota já preenchida nunca é trocada; nota `0` não vale; pedido bloqueado (fica fora de `orders`) segue sem nota. Novo: a entrada guarda `notaDoSC9 { em, base }` e a Planilha mostra no passar do mouse "Nota trazida do SC9 em DD/MM HH:MM". Testes: `tests/transportadora-salvos.test.cjs`.

### Lista de saída: ordem da seleção, folha única e contagem total do dia

- **Ordem da seleção.** As transportadoras saem na ordem em que foram escolhidas: chips de filtro na ordem em que foram clicados; com pedidos marcados, na ordem em que o primeiro pedido de cada transportadora foi marcado (a tela manda `ordem` junto com `ids`; "marcar todos" e "nada escolhido" caem na ordem fixa Retira 02, 03, 04, Brasil, São Paulo, TCS...). Com `transportadoras` o servidor usa a ordem do próprio array e **não reordena**; a ordem fixa só vale como padrão ("imprimir todas") e para o que não veio em `ordem`. Dentro de cada transportadora vale a ordem da planilha (hora do bipe). A resposta traz `ordem: "selecao" | "padrao"`. O diálogo de impressão já mostra a ordem (1., 2., 3.).
- **Folha única.** A impressão é um documento contínuo: uma só tabela, com uma linha de cabeçalho de grupo para cada transportadora (nome em destaque + pedidos e volumes do grupo), sem quebra de página entre grupos, cabeçalho da tabela repetido nas páginas seguintes e linhas que não se partem. A capa de resumo foi removida (o resumo fica no topo da própria folha). Uma transportadora só: mesma estrutura, sem cabeçalho de grupo.
- **Decisões.** *Numeração:* contínua 01, 02, 03... em toda a lista (uma sequência só; três dígitos acima de 99). *Assinatura:* como cada transportadora levava a sua folha assinada, agora cada grupo termina com uma linha compacta "Recebido por (nome) / Data e hora" (sem quebrar página), e no fim há um único bloco "Entregue por (expedição) / Data e hora". Com uma transportadora só continua o bloco de três assinaturas de antes.
- **Contagem total do dia.** O servidor devolve `totalDia` na planilha e na lista: `{ dia, pedidos, volumes, aguardandoNota, impressos, naoImpressos, trocadas, porTransportadora[{ nome, pedidos, volumes, impressos }] }`, sempre sobre TODOS os pedidos do dia (sem busca, filtro, situação nem seleção), com as transportadoras na ordem fixa. Na **tela**, o quadro "Total do dia DD/MM/AAAA" fica no topo da Planilha (pedidos, volumes, aguardando nota, já impressos, ainda não impressos, trocas e a contagem por transportadora) e não muda ao filtrar ou marcar; o que muda aparece à parte ("Filtrado: n de N · Selecionados: n"). No **papel**, o topo mostra "Total do dia ...: N pedidos · V volumes · X aguardando nota", "Nesta lista: n pedidos · v volumes" e uma linha com "nome: n" por transportadora na ordem impressa. Os números são os mesmos (mesmo `totalDia`). Testes: `tests/impressao-lista-unica.test.cjs`.

### Volume não preenchido = 1 (`volume-padrao.js`)

Volume vazio, `null`, em branco, 0 ou não numérico vale **1**, automaticamente, em todo lugar onde o volume é lido: planilha, lista impressa, totais do dia e por transportadora, chip "volumes", Entregas, Fechamento do dia, Saída, Excel/CSV e painel.

- Novo bipe grava `volumes: 1` com `volumeAuto: true`. Registro antigo sem volume é lido como 1 **sem reescrever o arquivo**. Volume realmente anotado (2, 3, 10...) nunca muda.
- Na tela o 1 aparece com um discreto "auto" (dica: "Volume padrão: 1, não informado"); no papel sai só o número. Digitar 0 na edição conta como não preenchido (fica 1, com aviso). A edição manual continua igual (1 a 999) e tira a marca "auto".
- Módulo puro compartilhado servidor/navegador (`SC9Volume`); testes em `tests/volume-padrao.test.cjs`. A lógica de pedidos bloqueados não foi tocada.

## Bot de WhatsApp (vendedoras)

O bot trata cada mensagem recebida como se fosse a própria vendedora: lê os números de pedido do texto, consulta a mesma lógica da Central das vendedoras (etapas do `rastreio.js`, "só a saída prova", faturamento antecipado, bloqueio apenas quando o número foi digitado) e registra **um item na lista de solicitações que a equipe já acompanha** (`/prioridades.html`, aba "Caixa de entrada"), em nome da vendedora cadastrada, com o selo "Via WhatsApp". Os pedidos que ainda não estão feitos são fixados pelo mecanismo de pedidos fixados que já existe (origem `whatsapp`). **Fica desligado por padrão.**

### Arquitetura

- **Um motor só** (`whatsapp-bot-servidor.js`, função `atender`, com as regras puras em `whatsapp-bot-core.js`), alimentado por quatro entradas: webhook oficial da Meta, `/api/whatsapp/ingest` (conector local), colagem manual pelo administrador e simulador.
- **Sem caixa paralela.** O item é uma solicitação do tipo `consulta_pedido` (interno: a vendedora não consegue criá-lo pelo aplicativo), com os mesmos status (recebida, em atendimento, concluída), filtros, selo de "novas", prazo (SLA) e histórico. A tela de solicitações ganhou o filtro "Origem" (Via WhatsApp, Pelo aplicativo, Simulações) e, no detalhe do item, a resposta sugerida com "Copiar resposta" e "Marcar como respondida". Não foi criada tela própria para a caixa: o fluxo existente comporta o caso. A única tela nova é a do administrador (`/whatsapp-bot.html`: estado, cadastro, limites, simulador e registro).
- **Resposta sugerida gerada na hora** a partir da situação atual do pedido (não é gravada); no item fica só o resumo (pedidos citados, tipo da mensagem, número mascarado, resultado da fixação por pedido). O texto da conversa não é guardado.
- **Fixação** pelo `pedidos-fixados` (campos aditivos `origem` e `vid`): só quando o pedido não está feito e é a primeira vez do dia daquela vendedora para ele; despachado, não localizado e repetido não fixam. Limite diário por vendedora (padrão 30, configurável) e teto de 120 dos 200 lugares da lista para o bot.
- **Auditoria** só acrescenta (`whatsapp-bot-AAAA-MM-DD.json`): hora, vendedora, número mascarado, tipo, pedidos citados, se fixou. Mensagens de saudação e de números não cadastrados aparecem apenas no registro; mídia (áudio/imagem) vira item para a equipe.
- **Tom das respostas (conversa, não formulário):** cada pedido vira uma frase de andamento montada pela etapa (sem "Situação/Etapa atual/O que falta", sem horário de coleta, sem promessa de saída, sem termo interno como Protheus ou código de bloqueio); nunca cita atraso ou prazo; se ainda não desceu para a expedição, "vou pedir prioridade" (não para cancelamento nem pedido de outra unidade). Rodapé só quando a base está velha ("Minha última atualização é de…"). Quando não sabe, **pergunta**: sem número ("De qual pedido você está falando?", por assunto: cancelar, endereço, estoque, urgência), vários assuntos, só imagem/PDF/áudio (legenda e nome do arquivo, como "PV_370142.pdf", são lidos), número que parece nota. Sem número e com pedido recente (até 2 h): consulta e avisa de qual pedido está falando; para **alterar** algo (cancelar, endereço, estoque, correção), confirma o pedido antes de anotar. "ok", "certo", 👍 não recebem resposta; "ok pode cancelar" é um pedido. Os detectores ignoram acento ("Olá", "cadê", "urgência") e negação ("não precisa cancelar").
- **Cadastro das vendedoras** em objeto próprio (`whatsapp-bot-config.json`) com ETag (`If-Match`: 428 sem o cabeçalho, 412 se desatualizado). Nome + telefone E.164 + ativa/inativa; nunca se apaga (inativar). O telefone só aparece inteiro para o administrador, no cadastro; no resto é mascarado (`+55*********78`). Número fora da lista recebe uma única vez por dia: "Oi! Este número ainda não está liberado para consultar pedidos por aqui…", sem consulta e sem item.
- **Ponto de extensão (ainda não faz):** filtrar pelos pedidos da própria vendedora. Hoje qualquer vendedora cadastrada consulta qualquer pedido, como na Central das vendedoras. Para restringir, ligar o cadastro (`vendedoras[].id`) à carteira/conta e filtrar em `atender`, depois de `acharVendedora` e antes de `ctx.rastrear`.

### Variáveis de ambiente (só os nomes; nenhum valor fica no código)

| Variável | Para quê |
| --- | --- |
| `BOT_WHATSAPP_ATIVO` | Chave geral. `1` liga. Desligado: webhook e conector respondem 404 e nada é processado ou enviado. |
| `BOT_WHATSAPP_RESPONDE` | Opcional (padrão desligado). `1` envia a resposta de volta pela API oficial; sem ela a equipe copia a resposta sugerida. |
| `WHATSAPP_VERIFY_TOKEN` | Verificação do webhook (GET). |
| `WHATSAPP_APP_SECRET` | Segredo do app Meta, para validar `X-Hub-Signature-256` (HMAC-SHA256 sobre o corpo cru, comparação em tempo constante). |
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID` | Envio pela Cloud API (só se `BOT_WHATSAPP_RESPONDE=1`). |
| `WHATSAPP_INGEST_TOKEN` | Token do conector local em `/api/whatsapp/ingest`. |
| `WHATSAPP_GRAPH_VERSION`, `WHATSAPP_GRAPH_BASE` | Opcionais: versão da Graph API (padrão `v26.0`, a vigente na documentação da Meta na data desta entrega) e endereço base (usado nos testes com um servidor falso). |

### Três formas de alimentar a Central

1. **Webhook oficial da Meta** (`GET/POST /api/whatsapp/webhook`). POST sem assinatura válida: 401. Responde 200 rápido e processa em segundo plano; idempotente pelo id da mensagem (a Meta reenvia por até 7 dias). Só mensagens de texto são tratadas (áudio e imagem pedem texto); status de entrega e mensagens de outro número da conta são ignorados.
2. **Conector local com o WhatsApp Web já logado** (`POST /api/whatsapp/ingest`). O conector agora existe em `conector-whatsapp/` (seção "Conector de WhatsApp (QR code)" abaixo); o contrato que ele usa é este. Cabeçalho `X-Ingest-Token` (ou `Authorization: Bearer`), corpo `{id, telefone, texto, hora, tipo}`, idempotente pelo `id`. Nunca dispara envio pela Meta.

   ```bash
   curl -X POST "$URL/api/whatsapp/ingest" \
     -H "Content-Type: application/json" -H "X-Ingest-Token: $WHATSAPP_INGEST_TOKEN" \
     -d '{"id":"msg-0001","telefone":"+5511900000000","texto":"como está o pedido 123456?","hora":"2026-01-01T12:00:00-03:00","tipo":"text"}'
   ```
3. **Colagem manual** em `/whatsapp-bot.html` ("Registrar mensagem real (colar)"): vira item e fixa como uma mensagem real, em nome da vendedora cadastrada.

O **simulador** (mesma tela) mostra a resposta exata e se fixaria, **sem enviar nada ao WhatsApp**. Por padrão não fixa; cria um item de teste já encerrado, com o selo "Simulação", que não conta como "nova". A fixação real é uma opção marcada de propósito.

**Riscos de cada forma.** (1) API oficial: exige número de WhatsApp Business verificado, conta e app na Meta; o número deixa de funcionar no aplicativo comum, a não ser que a "Coexistência" se aplique. (2) Conector com WhatsApp Web: bibliotecas não oficiais violam os termos do WhatsApp e **podem levar ao banimento do número**; usar com cuidado e, de preferência, em número secundário. (3) Colagem: depende de pessoa, sem risco para o número.

**Coexistência** (conferida na documentação da Meta em "Onboarding de usuários do app WhatsApp Business"): permite conectar um número que já usa o app WhatsApp Business à Cloud API e continuar usando o app nas conversas individuais, com as mensagens sincronizadas. Exige o app na versão 2.24.17 ou superior e o cadastro feito por um Solution Partner ou Tech Provider (Embedded Signup), com webhooks adicionais (`smb_message_echoes`, `history`, entre outros). Limites: vazão fixa de 20 mensagens por segundo; sem grupos, chamadas nem listas de transmissão; a conexão cai após cerca de 14 dias sem uso do celular principal. Precisa ser confirmada para o número e o país da operação antes de depender dela.

### Como ligar (passo a passo para o responsável)

1. Ter um número de WhatsApp Business verificado e uma conta na Meta for Developers (app do tipo Business com o produto WhatsApp).
2. Cadastrar as vendedoras (nome + telefone) em `/whatsapp-bot.html` e testar no simulador, ainda com tudo desligado.
3. No Render, definir `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET` e, se for o caso, `WHATSAPP_INGEST_TOKEN`; por último `BOT_WHATSAPP_ATIVO=1`.
4. No app Meta, configurar o webhook com a URL `https://<endereço do sistema>/api/whatsapp/webhook` e o mesmo token de verificação, e **assinar o campo `messages`**.
5. Só se quiser resposta automática: definir `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID` e `BOT_WHATSAPP_RESPONDE=1`. A resposta de texto só vale dentro da janela de 24 horas após a mensagem da vendedora (sem modelos de mensagem).
6. A página mostra, sem expor valores, quais variáveis estão configuradas e se cada entrada está pronta.

### Conector de WhatsApp (QR code) — `conector-whatsapp/`

Programa **separado** do servidor do SC9 (o servidor continua sem nenhuma dependência). Entra no WhatsApp Business do número real como **aparelho vinculado** (igual ao WhatsApp Web), entrega cada mensagem recebida ao SC9 (`POST /api/whatsapp/ingest`) e, no modo "responde", envia de volta a resposta que o motor do SC9 montou. O app do celular continua funcionando junto e nada é apagado. Usa o Baileys `7.2.0` (versão fixa).

**Aviso de risco.** Bibliotecas não oficiais **violam os Termos do WhatsApp** e podem levar ao bloqueio do número (e um número bloqueado não volta). O conector foi feito para reduzir esse risco, não para eliminá-lo. Por isso:

| Proteção | Como funciona |
| --- | --- |
| **Modo sombra (padrão)** | `MODO=sombra`: lê as mensagens e registra tudo na Central (item "Via WhatsApp" com a resposta sugerida, fixação), mas **não envia nada** ao WhatsApp, nem "digitando". Só com `MODO=responde` ele responde. Comece em sombra por alguns dias. |
| **Só responde** | Nunca inicia conversa, nunca envia em massa, nunca manda mídia ou link. Ignora grupos, status, canais, listas de transmissão, reações e o que o próprio celular enviou. Histórico sincronizado nunca é respondido. |
| **Só cadastradas** | Quem o SC9 não reconhece como vendedora cadastrada **não recebe resposta** (`RESPONDER_DESCONHECIDOS=1` muda isso). |
| **Ritmo humano** | Espera 2,5 a 7,5 s, mostra "digitando…" proporcional ao tamanho do texto e nunca envia duas mensagens com menos de 6 s de intervalo (no número todo). |
| **Tetos por dia** | `LIMITE_ENVIOS_DIA` (padrão 250) e `LIMITE_ENVIOS_CONTATO_DIA` (padrão 40). Estourou: para de responder e a mensagem fica na fila para o dia seguinte. |
| **Para em vez de insistir** | Se o WhatsApp desconectar o aparelho (401), recusar (403), outra instância assumir (440) ou a versão for incompatível (411), o conector **para** e avisa no log; não reconecta sozinho. Outras quedas: espera crescente (5 s até 5 min) e para depois de 12 falhas seguidas. Uma instância só (trava em arquivo). |
| **Dados mínimos no log** | Nunca registra o texto das mensagens nem o telefone inteiro (só os 4 últimos dígitos). |

**Horário comercial** (padrão segunda a sexta, 08:00 às 17:30, America/Sao_Paulo; `HORARIO_INICIO`, `HORARIO_FIM`, `HORARIO_DIAS` e `FERIADOS=AAAA-MM-DD,…`): fora do horário o conector **guarda** a mensagem numa fila em disco (sem chamar o SC9), manda **uma** mensagem de ausência por contato por janela fechada (o fim de semana inteiro é uma janela; só para quem já foi reconhecido como cadastrado; `AUSENCIA_PARA_TODOS=1` avisa qualquer um) e, ao abrir, responde a fila **em ordem**, com o mesmo ritmo. O texto padrão da ausência não promete prazo nem fala em atraso (`AUSENCIA_TEXTO` troca; `AUSENCIA_ATIVA=0` desliga). **Não deixe a mensagem de ausência do próprio app ligada junto**: o cliente receberia duas. Mensagens com mais de 72 h (`IDADE_MAXIMA_HORAS`) são ignoradas.

**Variáveis do conector** (valores só no ambiente, nunca no código):

| Variável | Para quê |
| --- | --- |
| `SC9_URL`, `WHATSAPP_INGEST_TOKEN` | Endereço do SC9 e o **mesmo** token do servidor (`WHATSAPP_INGEST_TOKEN`). O servidor também precisa de `BOT_WHATSAPP_ATIVO=1`. |
| `ENCAMINHAR_PERMITIDOS` | Telefones (só dígitos, separados por vírgula) para os quais o conector pode mandar **avisos internos** pedidos pelo SC9 (Retira e Expedição). Fora da lista o envio é recusado e registrado no log. Vazio = nenhum aviso interno. |
| `SESSAO_DIR` | Pasta da sessão do WhatsApp, da fila e do estado (padrão `./sessao`). **Precisa ser disco persistente**; sem ele cada deploy pede o QR de novo. |
| `MODO` | `sombra` (padrão) ou `responde`. |
| `PAREAMENTO_TELEFONE` | Opcional: só dígitos com o DDI (ex.: `5511999999999`, o número do WhatsApp Business). Em vez do QR, o log mostra um **código de 8 caracteres** para digitar no celular. |
| `AUSENCIA_ATIVA`, `AUSENCIA_TEXTO`, `AUSENCIA_PARA_TODOS`, `RESPONDER_DESCONHECIDOS`, `HORARIO_*`, `FERIADOS`, `LIMITE_*`, `IDADE_MAXIMA_HORAS` | Ajustes descritos acima. |

**Como colocar no ar (Render, serviço novo do tipo *Background Worker*):**
1. Repositório: o mesmo; *Root Directory* `conector-whatsapp`; *Build Command* `npm ci`; *Start Command* `node conector.js`; variável `NODE_VERSION=22`.
2. Adicione um **Disk** (1 GB basta) montado em `/var/data` e defina `SESSAO_DIR=/var/data/sessao`.
3. No **servidor do SC9** confirme `BOT_WHATSAPP_ATIVO=1` e `WHATSAPP_INGEST_TOKEN`; no worker defina `SC9_URL`, o mesmo `WHATSAPP_INGEST_TOKEN` e, para o pareamento por código, `PAREAMENTO_TELEFONE`. Deixe `MODO` sem definir (sombra).
4. Primeira vez: abra os **Logs** do worker. Aparece o QR (ou o código de pareamento). No celular: WhatsApp Business → Configurações → Aparelhos conectados → Conectar um aparelho. Quando o log disser "Conectado ao WhatsApp", mande uma mensagem de teste de um número cadastrado e confira o item na Central.
5. Depois de alguns dias em sombra (a equipe responde copiando a resposta sugerida, como hoje), troque para `MODO=responde`.
6. Para parar de vez: remova o aparelho em Aparelhos conectados no celular e suspenda o worker.

Também roda em qualquer computador com Node 20+: `cd conector-whatsapp && npm ci && SC9_URL=… WHATSAPP_INGEST_TOKEN=… node conector.js`. Os testes das regras (horário, fila, tetos, reconexão, ausência, leitura das mensagens) ficam em `tests/conector-whatsapp.test.cjs` e rodam sem WhatsApp e sem instalar o Baileys.

**Mudanças no servidor para o conector** (aditivas): `/api/whatsapp/ingest` passou a ler a legenda e o nome do arquivo também para imagem, PDF e vídeo (como o webhook oficial) e aceita `{"acao":"respondida","id":"…","item":"…"}` (só com o token do conector) para encerrar o item da Central depois que a resposta realmente saiu.

### Limites e proteções

Por número, 20 mensagens a cada 10 minutos na entrada oficial (avisa uma vez e ignora o excesso); até 5 pedidos por mensagem; corpo do webhook até 512 KB e do conector até 64 KB; simulador com 60 chamadas por minuto; 20 tentativas com token inválido a cada 10 minutos por origem. As respostas nunca repetem o texto da vendedora (só os números de pedido normalizados) e **nunca citam separador ou conferente**. Rotas do administrador: 401 sem login, 403 para quem não é administrador. A exceção ao cabeçalho `X-SC9-App` (proteção contra CSRF) vale apenas para o webhook (autenticado por assinatura) e para o conector (autenticado por token).

### O que ainda NÃO faz

Filtrar pelos pedidos de cada vendedora (ponto de extensão acima); entender áudio; enviar modelos (templates) fora da janela de 24 horas; guardar as respostas enviadas; registrar saudações como itens. **Custos:** o recebimento de mensagens não é cobrado, mas as respostas e as regras de cobrança por conversa/mensagem mudam; confirmar na tabela de preços vigente da Meta antes de ligar a resposta automática.

### Observações técnicas

O arquivo de auditoria é um por dia (se o volume crescer, pode ser fatiado por hora). `server.js` estava com fim de linha LF (não CRLF); foi mantido LF para não gerar diferença no arquivo inteiro. `bundle.js` e o parser do SC9 não foram alterados.

**Cadastro automático (opcional, desligado por padrão):** em `/whatsapp-bot.html`, a chave "Cadastrar automaticamente quem escrever" faz o bot cadastrar a pessoa que escreve pela primeira vez, com o nome do perfil do WhatsApp e o telefone de quem escreveu (sem precisar salvar nada antes). Máximo de 20 novas por dia; cada cadastro vai para o registro de alterações (telefone mascarado); "Inativar" bloqueia e a pessoa não volta sozinha. Só vale para o webhook da Meta e o conector, nunca para o simulador ou a colagem.

**Como o bot responde (a partir das conversas reais das vendedoras):** a resposta mostra só o andamento do processo (situação, etapa atual e o que falta), nunca a palavra "atraso", prazo estourado, limite diário nem controle interno. Pedido que ainda não desceu para a expedição recebe "Vou pedir prioridade para este pedido." (e é fixado para a equipe; com pedido de urgência, o item da Central sobe para urgente e a nota fixada recebe "URGENTE"). Reconhece "PV 370142" e "PV_370142.pdf", saudação por horário, e assuntos (urgência, rastreio, cobrança tipo "Conseguiu??", troca de endereço/retirada, cancelamento, estoque/transferência, pedido errado): cobrança sem número vale para o último pedido consultado (até 24 h); troca de endereço, cancelamento, estoque e pedido substituto nunca são prometidos, só registrados para a equipe. Imagem, PDF e áudio viram item na Central e o bot pede o número por escrito.

## Próximos passos

Revisão de 01/12/2026 (telas das vendedoras e do painel em 390×844 e 1440×900, mais o que as revisões de segurança deixaram para depois). Nada aqui está feito, exceto as linhas marcadas com **Feito** (detalhes na subseção "Feito em 01/12/2026", no fim desta seção). Esforço: **P** (horas), **M** (1 a 2 dias), **G** (mais que isso). Risco é o de mexer.

**Dependem de uma decisão ou informação do Arthur**

| Item | Esforço | Risco |
|---|---|---|
| "Coloca valor": falta saber de qual planilha sai a tabela Valor Mercadoria × Valor Faturado e o que são as 6 linhas. | M | Médio: são valores |
| Confirmar o significado dos códigos de bloqueio de crédito e estoque do Protheus (hoje a tela mostra o código). | P | Baixo |
| Confirmar o significado dos armazéns 30, 20, 25 e dos terminados em T. | P | Baixo |
| O link das vendedoras (sem senha) lista todos os pedidos bloqueados, com cliente e bloqueio de crédito. Manter, ou exigir login nessa lista? | P | Baixo |
| Endereço ZZ2 do TDC: segue revertido; só volta com aprovação. | M | Alto |

**Pedidos bloqueados**

| Item | Esforço | Risco |
|---|---|---|
| A lista inclui linhas que a análise descartaria de qualquer forma (produtos IP*, armazéns fora do filtro); no arquivo de Tamboré, o rótulo é "Tambore" mesmo para outro armazém. | M | Médio: é no leitor do SC9 |
| Pedido bloqueado em mais de uma filial mostra só a primeira. **Feito em 01/12/2026** (ver "Feito em 01/12/2026", abaixo). | P | Baixo |
| O número no cartão "Pedidos bloqueados (N)" baixa a lista inteira só para contar. **Feito em 01/12/2026** (ver "Feito em 01/12/2026", abaixo). | P | Baixo |
| Foco do teclado ao filtrar e consulta repetida em toques rápidos. **Feito em 01/12/2026** (ver "Feito em 01/12/2026", abaixo). | P | Baixo |

**Solicitações, conversa e anexos**

| Item | Esforço | Risco |
|---|---|---|
| Os tetos gerais do dia (anexos e mensagens) podem ser gastos por quem tem o link; reservar uma parte para quem tem login. **Feito em 01/12/2026** (ver "Feito em 01/12/2026", abaixo). | M | Baixo |
| Quem tem o link e várias solicitações pode ocupar as vagas de envio; leitores lentos ocupam as de download. | M | Médio |
| Envio em internet muito lenta é cortado aos 90 s (estimativa para PDF de 5 MB: abaixo de uns 0,6 Mbps). **Feito em 01/12/2026** (ver "Feito em 01/12/2026", abaixo). | P | Baixo |
| A lista da equipe traz todas as conversas inteiras; com o tempo, carregar a conversa só ao abrir e arquivar as antigas. | M | Médio |
| Uma queda no meio da gravação pode deixar arquivo de anexo sem registro; falta uma varredura de órfãos. | M | Médio: apaga arquivo |
| Reabertura: a resposta antiga continua aparecendo; o prazo de 1ª resposta, as marcas do lote e o dashboard não consideram a reabertura. | M | Médio: muda indicador |
| Os dados internos da foto (EXIF) são removidos só no aparelho; o PDF vai como está; não há antivírus. | G | Médio |
| Testar os anexos em produção com o Supabase real (os testes usam o disco local, com demora simulada). | P | Baixo |

**Telas**

| Item | Esforço | Risco |
|---|---|---|
| No celular, as 8 abas do painel e o topo ocupam quase a primeira tela inteira; trocar por uma barra que rola de lado ou um menu. **Feito em 01/12/2026** (ver "Feito em 01/12/2026", abaixo). | M | Baixo |
| No celular, os avisos de confirmação ainda passam por cima de botões por alguns segundos (agora no máximo 2). **Feito em 01/12/2026** (ver "Feito em 01/12/2026", abaixo). | P | Baixo |
| "Minhas solicitações" ainda oferece o "formato antigo (abas separadas)"; decidir quando tirar. | P | Baixo |

### Feito em 01/12/2026

Só o que era seguro e não depende de decisão do Arthur. Nenhuma conta ou análise do SC9 mudou: as linhas bloqueadas continuam fora de tudo.

**Pedidos bloqueados**
- **Todas as filiais.** O leitor do SC9 (`tn`, no `bundle.js`) agora guarda, no registro de bloqueio de cada pedido, a lista `fil` com todas as filiais que têm linha bloqueada (até 5, sem repetir); `arm` continua sendo a primeira, então bases salvas antes disso seguem valendo (a tela cai em `arm`). Na junção do arquivo de Tamboré as listas são somadas. A lista mostra "Filiais: Cambuci, Tambore", o filtro por filial acha o pedido em qualquer uma delas e o CSV traz todas. As linhas aceitas pelo leitor ficam **idênticas** (testado campo a campo em `tests/sc9-bloqueio.test.cjs`; em `tests/expedicao-3abas-server.test.cjs` o trecho novo foi atualizado na lista de trocas e o hash do bundle antigo continua o mesmo). Quem já tinha base salva só vê várias filiais depois de carregar o SC9 de novo.
- **Contagem leve.** `GET /api/bloqueados?contar=1` e `GET /api/vendedoras/bloqueados?contar=1` devolvem só `{ atualizadoEm, resumo: { total }, semBase }`. O cartão "Pedidos bloqueados (N)" do Início usa isso em vez de baixar a lista inteira. Mesma permissão e mesmos limites das rotas completas.
- **Teclado e toques rápidos.** Ao filtrar, o foco volta ao campo, ao motivo, à filial, ao cartão de motivo ou ao "Mostrar mais" (que leva o foco ao primeiro pedido novo). Cada consulta nova cancela a anterior (`AbortController`), a mesma consulta já a caminho não é repetida e resposta velha que chegue atrasada é ignorada. O miolo da lista marca `aria-busy` enquanto carrega.

**Solicitações**
- **Parte dos tetos reservada a quem tem login** (solicitação com `conta`): mensagens, no máximo 400 das 600 do dia sem login (`LIMITE_MENSAGENS_DIA_SEM_LOGIN`; a logística esperando resposta continua podendo ser respondida); anexos, no máximo 40 MB dos 60 MB do dia (`MAX_BYTES_SEM_LOGIN_DIA`), 240 MB dos 300 MB guardados (`MAX_TOTAL_SEM_LOGIN`) e 40 dos 60 envios por hora (`MAX_ENVIOS_SEM_LOGIN_HORA`). Os tetos gerais continuam valendo para todos.
- **Envio lento de anexo.** O prazo agora é 90 s + o tempo estimado a 0,3 Mbps pelo `Content-Length` declarado, com teto de 5 min (`prazoDoEnvioMs`; um PDF de 5 MB tem cerca de 4 min 30 s). Quem fica 45 s sem mandar nenhum byte é cortado, e a vaga é solta em qualquer corte. Sem `Content-Length` vale só o piso de 90 s. Para isso o `server.requestTimeout` subiu de 180 s para 300 s e as demais rotas com corpo ganharam o mesmo corte de 180 s por conta própria (`PRAZO_CORPO_PADRAO_MS`), então nada mais ficou mais folgado. O prazo do download de anexo continua 90 s.

**Telas**
- **Abas do painel no celular** (até 900 px): uma barra só, que rola de lado, com sombra e seta na ponta que tem mais abas, a aba ativa sempre à vista (também depois de redesenhar), `aria-current="page"` na ativa (antes `aria-pressed`), setas/Home/End movendo o foco entre as abas. No computador as abas continuam todas à vista.
- **Avisos (toasts) no celular** (até 900 px): ficam no alto da tela (não cobrem botões nem a barra de baixo das vendedoras) e somem ao toque, em qualquer tamanho de tela. A regra `.embed .toasts` do Painel da Expedição só vale agora no computador.

#### Correções da revisão independente do PR #161

- **Envio lento (slowloris).** Além do corte por silêncio (45 s sem byte), o envio de anexo tem **vazão mínima**: depois de 20 s de tolerância, o recebido precisa acompanhar 4 KB/s (`recebido >= (tempo - 20 s) x 4 KB/s`, conferido a cada poucos segundos; `vazaoInsuficiente`). Quem goteja 1 byte de vez em quando é cortado e solta a vaga. Um PDF de 5 MB a ~0,6 Mbps (~75 KB/s) e as fotos pequenas passam folgados. Além do limite de 1 envio por solicitação e de 3 no servidor, cada IP tem no máximo **2 envios ao mesmo tempo** (`MAX_ENVIOS_POR_IP`): 3 conexões de um IP não ocupam mais todas as vagas.
- **Cotas reservadas a quem tem login.** O domínio do e-mail corporativo agora é só o da Implacil: `implacil.com.br`, `.com`, `.ind.br`, `.net.br`, `.net` e `.br`, com subdomínio opcional (`mail.implacil.com.br`). Sem sufixo livre: `x@implacilfoo.com` e `x@a.implacil-x.com.br` não valem. **Contas que já existem continuam valendo** (a regra só vale ao criar acesso novo). Conta **desativada ou apagada não conta como "com login"** nas cotas de mensagens, bytes do dia e espaço guardado (`comLogin`, com a lista de logins ativos).
- **O que a reserva protege e o que não protege.** Ela protege contra quem usa **só o link** (que não esgota tudo). Ela **não** prova que a pessoa é dona do e-mail: o SC9 não manda mensagem, então quem digita um e-mail `@implacil.com.br` qualquer ainda cria acesso. **Próximo passo, não implementado:** confirmação de e-mail ou aprovação da conta pela logística antes de valer como "com login".
- **Cotas dentro da fila.** Os tetos de bytes do dia e de espaço guardado são conferidos de novo dentro da gravação (`comFila`), com a lista atual: dois envios ao mesmo tempo não passam juntos pela mesma folga.
- **Bloqueados.** Consulta idêntica em andamento há mais de 15 s deixa de bloquear a repetição e é abortada ("A consulta demorou demais"). Na tela da vendedora (itens `div`), o "Mostrar mais" leva o foco ao primeiro item novo (`tabindex="-1"`).
- **Avisos (toasts) por teclado.** O aviso tem `role="button"` e `tabindex="0"`: Enter, Espaço ou Esc o dispensam e o foco volta ao que estava antes; com o foco ou o mouse em cima ele não some sozinho. O corte de 180 s de corpo lento (`setTimeout`) agora usa `.unref()`.

Testes novos: `tests/pendencias-seguras.test.cjs` (cotas reservadas, prazo, corte de envio parado e telas) e acréscimos em `tests/bloqueados.test.cjs` e `tests/sc9-bloqueio.test.cjs`.

Ficou de fora de propósito (segue na lista acima): "coloca valor"; significado dos códigos de bloqueio e dos armazéns 30/20/25/T; login na lista de bloqueados; endereço ZZ2 do TDC; varredura que apaga anexos órfãos; indicadores de reabertura; EXIF/antivírus; arquivar conversas; "formato antigo" de Minhas. Também não foram mexidos: linhas IP* e armazéns fora do filtro na lista de bloqueados e o rótulo "Tambore" (é no leitor do SC9) e as vagas de envio/download por quem tem o link (risco médio). O topo do painel (links "Fechamento do dia", "Painel da Expedição" etc.) ainda ocupa três linhas no celular.


### Avisos internos (retirada, emergência e expedição)

- **Cliente vai retirar** (a vendedora avisa, ou o pedido é da transportadora *Retira 01*): o bot responde "passamos o aviso assim que possível", manda a mensagem ao telefone do Retira e abre item na Central. Retira 02/03/04 são correio e não disparam o aviso.
- **Emergência/carência**: se o pedido não está como emergência, o bot diz que fará uma análise e que já pede prioridade; o pedido é fixado como "EMERGÊNCIA?".
- **Pedido despachado, ou separado e conferido na expedição**: o bot informa a vendedora e pede à Expedição que verifique.
- Cada aviso é enviado **uma vez por destino e pedido a cada 3 h**.
- No servidor do SC9: `BOT_RETIRA_TELEFONE` e `BOT_EXPEDICAO_TELEFONE` (formato `+5511999999999`). Sem eles o bot só responde e anota. No worker: `ENCAMINHAR_PERMITIDOS` com os mesmos números, só dígitos.

**Aviso do fim do dia:** o bot guarda os pedidos em que pediu prioridade (só os do dia, com o telefone de quem pediu). A partir das 16:30 (correio: Retira 02/03/04) e das 17:30 (Brasil, São Paulo, TCS e demais) o conector pergunta ao SC9 e avisa a vendedora **uma vez** quando o pedido já foi despachado ou está separado e conferido para sair hoje. Sem boa notícia, não manda nada. Retira 01 não entra. Em modo sombra nada é enviado.

**Alerta para a equipe:** mensagem que o bot não entende (sem número de pedido e sem assunto reconhecido) e pedido de "dar entrada" em peça viram item **urgente** na Central, com o texto da mensagem (só nesses casos o texto é guardado, para a equipe poder ler). A vendedora recebe "passei para a equipe". Enquanto o item estiver novo, a Central toca, vibra e pisca o título da aba a cada 45 s. Pedido de entrada com número também é fixado ("ENTRADA · Solicitado por …").

**Melhorias de estabilidade e cuidado (conector):** mensagens que chegam enquanto o conector reinicia (deploy) agora são aceitas se tiverem menos de 6 h; a chamada ao SC9 espera até 70 s (partida a frio); o aviso do fim do dia só vai a quem já falou com o bot e nunca em modo sombra; avisos internos têm teto de 10 por dia por destino e não se repetem por 3 h. O bot também responde "Também estou bem" quando a vendedora responde ao "tudo bem?".

**Menu de opções (texto simples):** quando a vendedora escreve "oi" ou algo que o bot não entende e não manda pedido, o bot mostra: 1 Status · 2 Prioridade · 3 Retirada ou correio · 4 Cancelar ou voltar pedido · 5 Transferência ou troca de peça · 6 Outros. No máximo 1 vez a cada 30 minutos por pessoa e só em resposta a ela (nunca puxa conversa; sem botões do WhatsApp, que arriscam bloqueio). Escolhendo um número o bot pergunta só o que falta; ao receber o pedido aplica a opção (prioridade, retirada, cancelamento, troca de peça). "Outros" e "Transferência" só com texto vão para a Central como item urgente com o texto, e a resposta diz que vai ser analisado e que já está pedindo prioridade. Quem manda só o número do pedido recebe o status direto, sem menu. O estado "menu pendente" fica em `whatsapp-bot-confirmacoes.json` (chave `menu|telefone`, 30 min). Também: "pelo correio" vai para o aviso da Retira; "não precisa mais" é cancelamento; nota fiscal/boleto/"me liga"/mudança de itens e transferência com produto e quantidade na própria frase vão para a equipe com o texto.

**Humano na conversa:** quando alguém da equipe escreve na conversa (pelo celular ou pelo WhatsApp Web, mensagem do próprio número que não foi enviada pelo bot), o conector fica quieto nessa conversa por 1 hora depois da última fala do humano (60 min, fixo). Nesse tempo a mensagem da vendedora ainda vai para o SC9 (pedido fixado e item na Central), mas o bot não responde, não manda ausência nem aviso do fim do dia para ela. Passada 1 hora, volta a responder. Fala antiga (histórico) não pausa.

**Alerta no celular (opcional):** defina `NTFY_TOPIC` no worker com um nome longo e secreto (16 a 64 letras, números, `-` ou `_`), instale o app ntfy e assine o mesmo tópico. Se o conector parar ou ficar mais de 10 min sem conexão, chega um aviso curto (nunca mensagem, nome ou telefone), no máximo um a cada 30 min.

**Painel "O que o bot está aprendendo"** (na tela do Bot de WhatsApp, só administrador): lista os trechos de mensagens que o bot não entendeu (sem telefone nem nome) e os assuntos mais perguntados. Você escolhe o assunto e as palavras e clica em *Ensinar*; a palavra passa a valer como aquele assunto. Nada muda sozinho. Limites: 200 trechos, 50 regras, 14 dias de contagem.

**Nota fiscal e despacho nas respostas:** o bot informa só o **número da nota** (até 3; nunca cliente, valor nem a chave de 44 dígitos) e a **data do despacho** (dia/mês, vinda da planilha de Entrega). Nota emitida no fechamento do mês antes da separação não é informada enquanto o pedido não for despachado, porque não prova que está pronto. Quando a expedição bipou o pedido, a resposta diz "A expedição já confirmou que está com o pedido" (só data e hora, sem o nome de quem bipou).

**Pedido que não está na base:** se a vendedora cita um pedido que o SC9 ainda não tem (acabou de ser lançado ou a base está desatualizada), o bot também o **fixa** como prioridade ("NÃO ACHADO NO SC9 · Solicitado por …"), abre o item na Central e responde que já pediu prioridade e avisou a equipe para atualizar os dados. Só não fixa se o rastreio nem conseguiu rodar (erro).

**Números que escreveram e não estão cadastrados:** o bot continua sem responder a eles (a linha da empresa também recebe clientes), mas a tela do Bot de WhatsApp mostra no topo o número, o nome do perfil e a quantidade de mensagens (7 dias; o texto nunca é guardado), com o botão *Cadastrar como vendedora*. Depois de cadastrar, o próximo contato já é atendido.

## Leitura de imagens (opcional, desligada por padrão)
Prints do painel, pedido de venda e fotos sem legenda podem ser lidos por IA (Claude Haiku) para achar o número do pedido e ver se a imagem tem a ver com o trabalho.
- Servidor SC9: `BOT_VISAO=1` e `ANTHROPIC_API_KEY` (segredo; só no Render). Opcionais: `BOT_VISAO_LIMITE_DIA` (padrão 40 imagens/dia), `BOT_VISAO_MODELO`.
- Conector: `LER_IMAGENS=1` (baixa a imagem ≤ 1,5 MB, só em memória, e manda junto ao SC9).
- Legenda com número de pedido não gasta IA. Imagem irrelevante (meme, foto pessoal) é ignorada. Resposta duvidosa, teto do dia ou erro: vale o aviso antigo ("não consigo abrir imagem").
- O conteúdo da imagem é só dado: a IA devolve JSON, validado no servidor; nada da imagem vira resposta direta.

## Pedido que ainda não estava no SC9
Se a vendedora pede retirada ou cobra um pedido que ainda não aparece na base, o bot guarda (só do dia, sem telefone) e o conector pergunta ao SC9 a cada 15 min, em horário comercial (`acao: reverificar`). Quando o pedido aparece, o Retira/Expedição recebe o aviso (uma vez; mesmos limites e `ENCAMINHAR_PERMITIDOS` dos outros avisos internos).

## Abastecimento, sugestão, avisos de etapa e resposta da equipe (bot de WhatsApp)

- **Menu:** abre dizendo que o bot é um protótipo para facilitar a comunicação com a logística. Opção 5 = *Abastecimento de estoque ou troca de peça* (a vendedora manda só **produto e quantidade**; a logística vê onde tem saldo), 6 = Outros, 7 = Sugestão. O pedido de abastecimento e a sugestão chegam na Central como alerta, com o prefixo `ABASTECIMENTO:` / `SUGESTÃO:`.
- **Resposta da equipe:** quando a equipe responde (resposta ou mensagem da logística) um item criado pelo bot, o conector (a cada 5 min, 08:00–18:05) encaminha o texto à vendedora, uma única vez por resposta (`acao: 'respostas_equipe'`; telefone guardado 3 dias em `whatsapp-bot-respostas.json`). Para avisar "sem saldo" ou "transferido" basta responder o item na Central.
- **Avisos de etapa:** para os pedidos em que ela pediu prioridade, o bot avisa a cada avanço (separado, conferido, na expedição, despachado) até o despacho, numa única mensagem por vendedora por rodada. O ponto de partida é a etapa em que o pedido estava quando ela pediu; Retira 01 não entra. Mudou o conector: precisa de novo deploy do worker.
- **Fixados:** pedido fixado por cancelamento (nota começa com `CANCELAR ·`) aparece em vermelho com a etiqueta "🚫 CANCELAR".
- **Acompanhamento até o despacho:** o pedido em que ela pediu prioridade continua fixado e acompanhado mesmo que passe da data prevista; a vendedora é avisada a cada etapa e no despacho (até 15 dias; o telefone sai da lista quando despacha). Avisos proativos só em dia útil, no horário de atendimento.
- **Diário de 7 dias:** cada mensagem de vendedora cadastrada gera uma linha na tabela `bot_diario` do Supabase (texto limpo, intenções, pedidos, resposta e desfecho; sem telefone nem nome). O servidor apaga o que passa de 7 dias (no máximo 1 vez por hora). Uma análise agendada toda terça às 04:00 lê a tabela e propõe melhorias.

### Proteção do número e segurança (conector)
- Aviso que o bot começa sozinho (etapa do pedido, resposta da equipe) só vai a quem falou com o bot nas últimas 24 h (`JANELA_PROATIVO_HORAS`) e no máximo 6 por contato por dia (`LIMITE_PROATIVO_CONTATO_DIA`); o teto geral por contato caiu para 15/dia (`LIMITE_ENVIOS_CONTATO_DIA`).
- Reconexão com espera aleatória (±20%); a contagem de falhas só zera depois de 2 min de conexão estável; 515 repetido 3x seguidas e código 500 fazem o conector parar. Depois de cada reconexão há 2 min de modo quieto.
- Ao abrir o atendimento, a fila só começa a ser respondida de 3 a 12 min depois; avisos proativos usam intervalo aleatório de 4 a 7 min.
- Número não reconhecido guarda no máximo 3 mensagens na fila; o conector não segue redirecionamentos, força https fora de localhost e só baixa imagem de quem já é conhecido; sessões `auth-encerrada-*` somem após 7 dias.
- Servidor: o token certo do conector nunca é bloqueado pelo limite de falhas; `respondida` só fecha item do bot ainda não assumido; pedido que não está na base só é fixado se ela escreveu "pedido" (ou veio do menu); texto da equipe enviado à vendedora não leva link.
