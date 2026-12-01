# Vídeo "Veja como usar o aplicativo" (área das vendedoras)

Aparece no topo da aba **Início** de `vendedoras.html`, em um cartão que a vendedora pode fechar (a escolha fica no aparelho, em `localStorage`, chave `sc9v_video`). Fechado, não baixa nada. Aberto, baixa só a lista e a capa; o vídeo só quando ela toca em um capítulo ou no play.

**Regra:** só acrescentar. Nunca apagar nem gravar por cima de um MP4 que já foi publicado.

## Onde está cada coisa

| Arquivo | Para quê |
|---|---|
| `videos/capitulos.json` | lista dos capítulos (`id`, `titulo`, `arquivo`, `duracao` em segundos, `data`, `texto` = transcrição) e a capa (`poster`) |
| `videos/NN-id-vN.mp4` | um arquivo por capítulo (720x1280, H.264 + AAC, narração e legenda gravada na imagem) |
| `videos/capa-v1.jpg` | capa mostrada antes do play |
| `videos/fonte/roteiro.json` | roteiro: capítulos, cenas, legenda (`texto`) e, se a pronúncia pedir, `fala` |
| `videos/fonte/gravar.cjs` | abre o app em um servidor local, com dados fictícios, e fotografa as telas reais (390x844) |
| `videos/fonte/montar.py` | monta os MP4 (legenda, destaque, narração) e atualiza o `capitulos.json` |
| `videos-servidor.js` | entrega **só** o `capitulos.json` e o que ele lista, com `Range`. Capítulo novo não precisa mexer no servidor |
| `vendedoras-video.js` | o cartão |

## O que cada capítulo cobre (gravado em 01/12/2026, sobre o PR #159)

1. **Acompanhar um pedido**: aba Acompanhar, situação e etapas, mensagem pronta para a cliente.
2. **O que você precisa?**: um ou vários pedidos, cartões de assunto, opção apagada com o motivo, pedidos que ficam de fora, protocolo.
3. **Transferência de peça**: filial e armazém de origem e destino, busca com saldo, quantidade e lote, revisão e confirmação.
4. **Minhas solicitações**: selo "Resposta nova", leitura da resposta, "Pedir de novo".
5. **Conversa e anexos**: "Aguardando você", resposta na conversa, anexo de PDF ou foto, reabrir (7 dias, 2 vezes).
6. **Pedido bloqueado**: lista de bloqueados, busca e filtros, o que significa e com quem falar (financeiro ou estoque).

Não há capítulo sobre: Exportar, criar acesso (Entrar), modelos rápidos e os formulários antigos.

Se uma tela mudar e um capítulo ficar errado, regrave o capítulo (veja abaixo).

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
