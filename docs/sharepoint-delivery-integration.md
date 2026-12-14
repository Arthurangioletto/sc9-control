# Entrega online no Resumo da operação

O Resumo consulta a planilha de entrega do SharePoint e confirma a saída dos pedidos de Cambuci antes de aplicar os filtros. A presença na planilha prevalece sobre informações anteriores incompletas de NF, separação e conferência. O pedido deixa as pendências e entra em Enviados.

Essa confirmação é uma projeção de leitura: não altera a base importada, os itens, as quantidades ou os registros operacionais. Ao sair do Resumo, as outras abas mantêm a classificação da base. Indicadores, listas, gráficos e pedidos fixados do Resumo recebem a projeção; a tabela de cada indicador mantém sua exportação completa em Excel.

## Configuração local

1. Use Node 20 ou superior e execute `npm ci`.
2. Copie `sharepoint-delivery.config.example.json` para `data/sharepoint-delivery-config.json` e preencha os mesmos identificadores de aplicativo e arquivo já utilizados no teste local.
3. O campo `redirectUri` deve corresponder ao retorno registrado no Entra. O exemplo usa `http://localhost:3003/auth/callback`, já utilizado pelo protótipo. Inicie o SC9 na porta 3003 nesse caso.
4. Entre no SC9 como administrador, abra o Resumo e escolha **Conectar planilha**. A conta Microsoft precisa ter acesso à planilha configurada. A permissão continua sendo `Files.Read`, de leitura delegada.

No ambiente local, uma chave aleatória é criada em `data/sharepoint-delivery-key.txt`. Ela protege o cache de autenticação. A pasta `data` continua ignorada pelo Git.

## Configuração compartilhada

- `SHAREPOINT_DELIVERY_CONFIG_JSON`: conteúdo JSON da configuração, como alternativa ao arquivo privado. Tem precedência sobre o arquivo e facilita configurar pelo campo Environment do Render. Use os mesmos campos do exemplo e altere `redirectUri` para `https://sc9-control.onrender.com/auth/callback` no serviço oficial.
- `SHAREPOINT_DELIVERY_CONFIG`: caminho para o arquivo privado de configuração, se diferente do padrão.
- `SHAREPOINT_DELIVERY_KEY`: chave aleatória fixa com pelo menos 32 caracteres. Obrigatória em produção; mantê-la entre publicações. Pode ser gerada com `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"` e cadastrada como segredo do ambiente. Não enviar a chave para o GitHub ou para conversas.
- `redirectUri`: retorno HTTPS do SC9 publicado, registrado também no Entra. Registrar esse endereço e validar o fluxo do aplicativo são necessários antes de ativar a conexão na hospedagem.
- Os objetos `entrega-online-conexao.json` e `entrega-online-posicao.json` usam o armazenamento já configurado no SC9. O primeiro contém o cache Microsoft cifrado; o segundo guarda somente os números de pedido confirmados e os dados da consulta. Em produção, conservar o armazenamento persistente já utilizado pelo projeto. Um disco temporário sozinho não garante recuperação após uma publicação.

As credenciais, a chave, a configuração real e a planilha não entram no JavaScript servido ao navegador. Somente administrador pode conectar ou atualizar manualmente. Operadores com perfil `geral` podem consultar as confirmações; outros perfis não recebem a lista pela nova API.

## Atualização e falhas

A tela confere o estado a cada 15 segundos enquanto o Resumo está aberto. O servidor lê o arquivo no máximo uma vez por minuto, salvo atualização manual; se o eTag não mudou, não baixa o Excel novamente. Consultas simultâneas compartilham a mesma atualização. O navegador não recebe novamente a lista quando sua versão é a mesma.

Se houver falha de conexão, arquivo inválido ou pausa solicitada pela Microsoft, a última posição válida é preservada. A tela mostra a data da última leitura e o aviso. Expiração que exige intervenção pede reconexão pelo administrador. O cache cifrado e a posição persistida permitem retomar após reinício sem apagar o que já foi confirmado.

A leitura utiliza uma cópia em memória sem as definições de tabelas do Excel. Isso evita que filtros internos inconsistentes impeçam ler os pedidos; os valores das células e o arquivo original do SharePoint permanecem preservados.

## Verificações

- `tests/delivery-live.test.cjs`: confirmação antes dos filtros, isolamento das demais abas, preservação dos pedidos e quantidades e envio das linhas à tabela original.
- `tests/sharepoint-delivery.test.cjs`: atualização, eTag, falhas, reinício, segregação de configurações, pausa da Microsoft, destino de download e proteção da autenticação.
- `tests/delivery-live-server.test.cjs`: sessões, perfis, proteção das ações e ausência de exposição dos arquivos privados.
- A auditoria de 13 cenários em `experiments/sharepoint-local/audit/scenarios.cjs` usa a mesma função de projeção da integração e reabre o Excel de 63 pedidos para conferir as situações e quantidades.

Esta configuração não ativa sozinha o SharePoint no Render. A conexão compartilhada depende do arquivo de configuração, da chave persistente e da autorização Microsoft no endereço da hospedagem.

No Render oficial, cadastre `SHAREPOINT_DELIVERY_CONFIG_JSON` e `SHAREPOINT_DELIVERY_KEY`, mantenha o armazenamento persistente existente e publique a versão nova. Registre também o retorno HTTPS no aplicativo Entra, sem ampliar `Files.Read`. Depois entre no SC9 como administrador e use **Conectar planilha**. Sem essas configurações, o restante do sistema continua com as regras da base importada.
