# Vídeo "Veja como usar o aplicativo" (área das vendedoras)

Aparece no topo da aba **Início** de `vendedoras.html`, em um cartão que a vendedora pode fechar (a escolha fica no aparelho, em `localStorage`, chave `sc9v_video`). Fechado, não baixa nada. Aberto, baixa só a lista e a capa; o vídeo só quando ela toca em um capítulo ou no play.

**Regra:** só acrescentar. Nunca apagar nem gravar por cima de um MP4 que já foi publicado.

## Onde está cada coisa

| Arquivo | Para quê |
|---|---|
| `videos/capitulos.json` | lista dos capítulos (`id`, `titulo`, `arquivo`, `duracao` em segundos, `data`, `texto` = transcrição) e a capa (`poster`) |
| `videos/NN-id-vN.mp4` | um arquivo por capítulo (720x1280, H.264 + AAC mono, narração e legenda gravada na imagem). Os `-v1` da primeira versão continuam na pasta, sem uso |
| `videos/capa-v2.jpg` | capa mostrada antes do play (lista os capítulos) |
| `videos/fonte/regravar.sh` | roda tudo de uma vez (telas + voz + MP4) |
| `videos/fonte/roteiro.json` | roteiro: capítulos, cenas, legenda (`texto`) e, se a pronúncia pedir, `fala` |
| `videos/fonte/gravar.cjs` | abre o app em um servidor local, com dados fictícios, e fotografa as telas reais (390x844) |
| `videos/fonte/montar.py` | monta os MP4 (legenda, destaque, narração) e atualiza o `capitulos.json` |
| `videos-servidor.js` | entrega **só** o `capitulos.json` e o que ele lista, com `Range`. Capítulo novo não precisa mexer no servidor |
| `vendedoras-video.js` | o cartão |

## O que cada capítulo cobre (versão 2 do vídeo, 10 capítulos)

1. **Como fazer o seu cadastro**: botão Entrar, aba "Criar meu acesso", nome, e-mail da Implacil, login, código (mínimo seis caracteres) e repetir o código, "Criar meu acesso", "Já tenho acesso" e o que fazer se esquecer o código (pedir à expedição para redefinir). Não existe "código de uso único" no aplicativo: o código é o que a própria vendedora cria.
2. **Acompanhar um pedido**: aba Acompanhar, situação e etapas, mensagem pronta para a cliente.
3. **Prazo de saída de hoje**: aviso "Atenção ao prazo de hoje", "Provável saída hoje, na coleta" e o mesmo aviso em "Pedidos que você acompanha".
4. **Pronto para retirar**: pedido de retirada já na expedição com nota fiscal e a mensagem para a cliente.
5. **O que você precisa?**: um ou vários pedidos, cartões de assunto, opção apagada com o motivo, pedidos que ficam de fora, protocolo.
6. **Transferência de peça**: filial e armazém de origem e destino, busca com saldo, quantidade e lote, "Para quando" (opcional), revisão e confirmação.
7. **Minhas solicitações**: selo "Resposta nova", leitura da resposta, "Pedir de novo".
8. **Conversa e anexos**: "Aguardando você", resposta na conversa, anexo de PDF ou foto, reabrir (sete dias, duas vezes).
9. **Lista de pedidos bloqueados**: busca e filtros por motivo e filial; pedido com linhas em mais de uma filial.
10. **Consultar um pedido bloqueado**: selo "Bloqueado", motivo (crédito ou estoque), quem procurar, "Linhas bloqueadas" e o aviso de bloqueio parcial.

Não há capítulo sobre: Exportar, modelos rápidos e os formulários antigos. Não existe "mensagem pronta para a cliente" no pedido bloqueado (só no andamento e na retirada), por isso o vídeo não promete isso.

**Pendências ao gravar (leia antes de regravar):**
- As telas desta versão foram gravadas ANTES da revisão de usabilidade da página das vendedoras. Depois que a interface nova estiver na `main`, regrave tudo com `bash videos/fonte/regravar.sh --nova-versao` (e ajuste, em `gravar.cjs`, os seletores que a tela nova mudou).
- O capítulo 2 (Acompanhar um pedido) deve ser regravado depois que a branch `feat/rastreio-central` entrar na `main` (os nomes das etapas mudam para "Pedido recebido", "Aguardando faturamento", "Faturado", e etapas deduzidas aparecem como "Concluída (deduzida...)").

Se uma tela mudar e um capítulo ficar errado, regrave o capítulo (veja abaixo).

## Como a fala é feita (e como evitar fala embolada)

- Voz: **piper `pt_BR-faber-medium`** (voz brasileira offline, dados CC0), `length-scale 1,05` (ritmo calmo), `noise-scale 0,45` e `noise-w-scale 0,5` (articula melhor, palavras menos coladas) e 0,3 s de pausa entre frases (`PIPER` no `montar.py`). Áudio mono, AAC 56 kbit/s.
- A pontuação conduz a pausa da voz: escreva frases curtas e completas (sujeito e verbo), com ponto final. Nada de telegrama ("Só libera o que cabe na etapa").
- O texto de `texto` é a legenda na tela e a transcrição; o de `fala` (opcional) é só o que a voz lê. Use `fala` para escrever como se lê: "WhatsApp" vira "uótisáp", "PDF" vira "pê dê éfe", "Implacil" vira "Implacíl". Números por extenso ("seis", "dezesseis horas"), nada de siglas internas.
- Palavras que a voz engole: começo de frase com "Só uma..." (soa "soma"), "Em Linhas..." (soa "Linhas"), "com o selo" (soa "com seu"). Troque a palavra ou reescreva a frase; confira com transcrição automática (faster-whisper) comparando o áudio com o `texto`.
- Os nomes de botões e abas na fala são os EXATOS da tela (Entrar, Criar meu acesso, Já tenho acesso, Acompanhar, Consultar pedido, Copiar mensagem para a cliente, Pedidos bloqueados...). Mudou o botão no aplicativo, mude no roteiro.

## Preparar a máquina (uma vez)

```bash
# Node 18+, ffmpeg, Playwright com Chromium (Node e Python)
pip install piper-tts
python3 -m piper.download_voices pt_BR-faber-medium   # rode fora do repositório; dados da voz em CC0 (ver MODEL_CARD)
```

O modelo de voz (~60 MB) **não** vai para o repositório.

## Acrescentar um capítulo

1. Confira no app que a função existe e como ela aparece. Não grave o que não existe.
2. Em `videos/fonte/roteiro.json`, **no fim** da lista, crie o capítulo (`id` novo, `titulo`, `"versao": 1`, `cenas` com `img`, `texto`). Frases curtas; capítulo de 10 a 20 s.
3. Em `videos/fonte/gravar.cjs`, acrescente as capturas com `foto('<img>', '<o que destacar>', '<o que fica no alto>')`. Use **somente dados fictícios** (os do bloco `BASE`). Nunca aponte o script para produção.
4. Capture e monte:

```bash
NODE_PATH=$(npm root -g) node videos/fonte/gravar.cjs /tmp/quadros
python3 videos/fonte/montar.py /tmp/quadros --voz /caminho/pt_BR-faber-medium.onnx
```

O `montar.py` **pula** os capítulos cujo MP4 já existe (reconhece por `id` + `versao`, o número no começo do nome não importa), grava só o novo e atualiza o `capitulos.json` a cada capítulo, na ordem do roteiro. Não mude o `id` de um capítulo e não tire capítulo do roteiro (a entrada dele continua na lista). A capa comporta até uns 9 capítulos.

O `gravar.cjs` refaz **todas** as capturas: se uma tela antiga mudou e o script parar nela, ajuste aquele passo (isso não regrava MP4 antigo).

5. **Assista** ao vídeo novo e olhe as telas em `/tmp/quadros`. Confira que o destaque está no lugar certo.
6. `node --test tests/*.test.cjs`, branch e PR.

Detalhes: os capítulos antigos mostram "Capítulo N de M" com o total da época; isso não é atualizado (para atualizar, só regravando). A capa lista os capítulos: para uma capa nova, troque `poster` no `capitulos.json` para `capa-v2.jpg` e rode o `montar.py` (a antiga fica).

## Regravar um capítulo

Aumente a `versao` dele no `roteiro.json` e rode os dois comandos. Sai um arquivo novo (`...-v2.mp4`), o antigo continua na pasta e a entrada do `capitulos.json` passa a apontar para o novo. Não reaproveite nome: os aparelhos guardam o MP4 por até 1 dia.

## Tamanho

Os 6 capítulos mais a capa somam cerca de 2,5 MB. O teste `tests/video-vendedoras.test.cjs` reprova se o que está em uso passar de 6 MB.
