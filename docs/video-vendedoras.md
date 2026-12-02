# Vídeo "Veja como usar o aplicativo" (área das vendedoras)

Aparece no topo da aba **Início** de `vendedoras.html`, em um cartão que a vendedora pode fechar (a escolha fica no aparelho, em `localStorage`, chave `sc9v_video`). Fechado, não baixa nada. Aberto, baixa só a lista e a capa; o vídeo só quando ela toca em um capítulo ou no play.

**Regra:** só acrescentar. Nunca apagar nem gravar por cima de um MP4 que já foi publicado.

## Onde está cada coisa

| Arquivo | Para quê |
|---|---|
| `videos/capitulos.json` | lista dos capítulos (`id`, `titulo`, `arquivo`, `duracao` em segundos, `data`, `texto` = transcrição) e a capa (`poster`) |
| `videos/NN-id-vN.mp4` | um arquivo por capítulo (720x1280, H.264 + AAC mono, narração e legenda gravada na imagem). Os `-v1` a `-v4` das versões anteriores continuam na pasta, sem uso |
| `videos/capa-v3.jpg` | capa mostrada antes do play (lista os capítulos) |
| `videos/fonte/regravar.sh` | roda tudo de uma vez (telas + voz + MP4) |
| `videos/fonte/roteiro.json` | roteiro: capítulos, cenas, legenda (`texto`) e, se a pronúncia pedir, `fala` |
| `videos/fonte/gravar.cjs` | abre o app em um servidor local, com dados fictícios, e fotografa as telas reais (390x844) |
| `videos/fonte/montar.py` | monta os MP4 (legenda, destaque, narração) e atualiza o `capitulos.json` |
| `videos-servidor.js` | entrega **só** o `capitulos.json` e o que ele lista, com `Range`. Capítulo novo não precisa mexer no servidor |
| `vendedoras-video.js` | o cartão |

## O que cada capítulo cobre (versão 5 do vídeo, 9 capítulos, gravados sobre a main com os PRs #168, #169, #171 e #173)

**Regra do #173 (vale para qualquer fala nova):** só a saída ("desceu para a expedição", planilha Saída p/ Expedição) prova que o pedido está separado, conferido, na expedição e pronto para despacho. A nota fiscal sozinha não prova nada (o fechamento do mês fatura tudo antes). Nunca diga "faturado = pronto" nem "pronto" sem a saída.

1. **Como fazer o seu cadastro**: o cadastro é opcional; botão Entrar, aba "Criar meu acesso", nome, e-mail da Implacil, login, código (mínimo seis caracteres), repetir o código, "Criar meu acesso", aba "Já tenho acesso" e o que fazer se esquecer o código (pedir à expedição para redefinir). Não existe "código de uso único": o código é o que a própria vendedora cria.
2. **Acompanhar um pedido** (refeito no #171 e na versão 5; cerca de 1 min 22 s, 13 cenas): primeira tela e "Consultar pedido"; número do pedido e situação em destaque, num **pedido normal em andamento** (900101: "O pedido está sendo conferido e ainda não desceu para a expedição"); "Andamento do pedido" com as etapas (8 ou 9 passos) em ordem pelo horário real; verde (terminou), azul (em andamento) e cinza (ainda não aconteceu); a frase de uma linha sob cada etapa e, no computador, "O que significa cada etapa"; **pedido com nota emitida antes da separação e sem saída** (900108, fechamento do mês: "Nota fiscal emitida" logo depois de "Recebido", situação "A nota fiscal já foi emitida (faturamento do fechamento do mês), mas o pedido ainda precisa ser separado, conferido e levado para a expedição" e o aviso com o mesmo recado): a nota não significa que está pronto; **pedido que já desceu para a expedição** (900106: "Pronto para despacho" e a etapa "Na expedição" concluída), com a frase "só a etapa Na expedição quer dizer que o pedido está pronto"; "Última atualização", "Atualizar acompanhamento" e a mensagem pronta para a cliente em "Mais opções". O vídeo não fala em "oito etapas": são 8 ou 9, conforme o caso.
3. **Solicitar prioridade**: botão "Solicitar prioridade", motivo e nível (Normal, Alta, Urgente), "Enviar solicitação", "Número para acompanhar", "Ver em Minhas solicitações" e, ao tocar na solicitação, o bloco **Andamento** (decisão da logística, "Setor responsável", "Situação").
4. **Pedir ajuda**: um ou vários pedidos, cartões de assunto, opção apagada com o motivo, pedidos que ficam de fora, o aviso por etapa (com a separação já registrada: "pode não dar tempo, a logística vai avaliar o caso"), protocolo.
5. **Transferência de peças**: filial e armazém de origem e destino, busca com saldo, quantidade e lote, "Para quando" (opcional), revisão e confirmação.
6. **Minhas solicitações**: selo "Resposta nova", leitura da resposta, "Pedir de novo"; nas prioridades, "Por quê" (não aprovada) e "Solicitação concluída" com o que foi feito.
7. **Conversa e anexos**: "Aguardando você", resposta na conversa, anexo de PDF ou foto, reabrir (sete dias, duas vezes).
8. **Consultar um pedido bloqueado**: o bloqueio só aparece quando ela digita o número do pedido e toca em "Consultar pedido"; selo "Bloqueado", crédito ou estoque (quem procurar), "Linhas bloqueadas", "Código do bloqueio" e o aviso de bloqueio parcial. Não cita lista de bloqueados nem "Ver todos os bloqueados" (a lista foi desligada para as vendedoras no #169).
9. **Retirada e prazo de hoje**: "Pronto para retirar" (mensagem em "Mais opções"), "Atenção ao prazo de hoje" e "Pronto para despacho" (só com a saída registrada e a nota fiscal: pedido separado, conferido e na expedição, aguardando a coleta da transportadora após as 18h). "Pronto para retirar" também só com a saída. O aviso de prazo mostra o que falta (900104: "falta separar"; 900110: "falta conferir e descer para a expedição").

Não há capítulo sobre: Exportar, modelos rápidos, "Pedidos que você acompanha", "Ver histórico" e os formulários completos. O pedido bloqueado não tem "mensagem pronta para a cliente" (só o andamento e a retirada têm), por isso o vídeo não promete isso.

**Quando a tela mudar:** rode `bash videos/fonte/regravar.sh --nova-versao` (regrava telas, voz e vídeos de uma vez) e ajuste em `gravar.cjs` os seletores que a tela nova mudou. Confira também a fala: ela cita os nomes dos botões.

## Como a fala é feita (e como evitar fala embolada)

- Voz: **piper `pt_BR-faber-medium`** (voz brasileira offline, dados CC0), `length-scale 1,05` (ritmo calmo), `noise-scale 0,45` e `noise-w-scale 0,5` (articula melhor, palavras menos coladas) e 0,3 s de pausa entre frases (`PIPER` no `montar.py`). Áudio mono, AAC 40 kbit/s.
- A pontuação conduz a pausa da voz: escreva frases curtas e completas (sujeito e verbo), com ponto final. Nada de telegrama ("Só libera o que cabe na etapa").
- O texto de `texto` é a legenda na tela e a transcrição; o de `fala` (opcional) é só o que a voz lê. Use `fala` para escrever como se lê: "WhatsApp" vira "uótisáp", "PDF" vira "pê dê éfe", "Implacil" vira "Implacíl". Números por extenso ("seis", "dezesseis horas"), nada de siglas internas.
- Palavras que a voz engole: começo de frase com "Só uma..." (soa "soma"), "Em Linhas..." (soa "Linhas"), "com o selo" (soa "com seu"). Troque a palavra ou reescreva a frase; confira com transcrição automática (faster-whisper) comparando o áudio com o `texto`.
- Os nomes de botões e abas na fala são os EXATOS da tela (Entrar, Criar meu acesso, Já tenho acesso, Acompanhar, Consultar pedido, Copiar mensagem para a cliente, Consultar pedido, Pedir de novo...). Mudou o botão no aplicativo, mude no roteiro.

## Preparar a máquina (uma vez)

```bash
# Node 18+, ffmpeg, Playwright com Chromium (Node e Python)
pip install piper-tts
bash videos/fonte/regravar.sh        # baixa a voz sozinho na primeira vez (fora do repositório, em /tmp/sc9-vozes)
```

Voz à mão, sem o script: `python3 -m piper.download_voices pt_BR-faber-medium` (dados da voz em CC0, ver MODEL_CARD). O modelo de voz (~60 MB) **não** vai para o repositório.

## Acrescentar um capítulo

1. Confira no app que a função existe e como ela aparece. Não grave o que não existe.
2. Em `videos/fonte/roteiro.json`, **no fim** da lista, crie o capítulo (`id` novo, `titulo`, `"versao": 1`, `cenas` com `img`, `texto`). Frases curtas; capítulo de 10 a 20 s.
3. Em `videos/fonte/gravar.cjs`, acrescente as capturas com `foto('<img>', '<o que destacar>', '<o que fica no alto>')`. Use **somente dados fictícios** (os do bloco `BASE`). Nunca aponte o script para produção.
4. Capture e monte:

```bash
NODE_PATH=$(npm root -g) node videos/fonte/gravar.cjs /tmp/quadros
python3 videos/fonte/montar.py /tmp/quadros --voz /caminho/pt_BR-faber-medium.onnx
```

O `montar.py` **pula** os capítulos cujo MP4 já existe (reconhece por `id` + `versao`, o número no começo do nome não importa), grava só o novo e atualiza o `capitulos.json` a cada capítulo, na ordem do roteiro. Não mude o `id` de um capítulo. Capítulo tirado do roteiro sai do `capitulos.json` e da capa (o MP4 antigo continua na pasta, sem uso). A capa comporta até uns 12 capítulos.

O `gravar.cjs` refaz **todas** as capturas: se uma tela antiga mudou e o script parar nela, ajuste aquele passo (isso não regrava MP4 antigo).

5. **Assista** ao vídeo novo e olhe as telas em `/tmp/quadros`. Confira que o destaque está no lugar certo.
6. `node --test tests/*.test.cjs`, branch e PR.

Na tela do pedido, o `gravar.cjs` cria o pedido fictício 900108 (nota do dia 28 ou depois, emitida antes da separação, sem saída) para a cena do fechamento do mês, e o 900110 (separação registrada, sem conferência nem saída) para o aviso de prazo. Detalhes: os capítulos antigos mostram "Capítulo N de M" com o total da época; isso não é atualizado (para atualizar, só regravando). A capa lista os capítulos: para uma capa nova, troque `CAPA` no `montar.py` para `capa-v3.jpg` e rode o `montar.py` (a antiga fica).

## Regravar um capítulo

Aumente a `versao` dele no `roteiro.json` (ou use `--nova-versao` para todos) e rode `bash videos/fonte/regravar.sh` (ou os dois comandos acima). Sai um arquivo novo (`...-v2.mp4`), o antigo continua na pasta e a entrada do `capitulos.json` passa a apontar para o novo. Não reaproveite nome: os aparelhos guardam o MP4 por até um ano (cache imutável).

## Tamanho

Os 9 capítulos mais a capa somam cerca de 5,5 MiB (limite do teste: 6 MiB; por isso o `montar.py` usa `crf 29` e áudio AAC de 40 kbit/s) (cada capítulo 0,3 a 1,5 MB; o aparelho só baixa o capítulo em que ela toca; nomes com `-vN` têm cache de um ano e imutável no servidor). O teste `tests/video-vendedoras.test.cjs` reprova se o que está em uso passar de 6 MB.
