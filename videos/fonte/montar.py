#!/usr/bin/env python3
"""Monta os capítulos do vídeo das vendedoras a partir das telas de gravar.cjs.

Uso:  python3 videos/fonte/montar.py <pasta-dos-quadros> --voz <caminho/pt_BR-faber-medium.onnx> [--nova-versao]
Só ACRESCENTA: um capítulo cujo MP4 (NN-id-vVERSAO.mp4) já existe não é tocado. Para regravar, aumente a "versao" no roteiro.json
(ou use --nova-versao, que aumenta a de TODOS): sai um arquivo novo, o antigo fica na pasta e o capitulos.json passa a apontar para o novo.
Tudo de uma vez (telas + voz + vídeos): videos/fonte/regravar.sh
Precisa de: ffmpeg, playwright (Python) e piper-tts (narração).
"""
import argparse, base64, datetime, html, json, os, re, shutil, subprocess, tempfile, wave
from pathlib import Path
from playwright.sync_api import sync_playwright

FONTE = Path(__file__).resolve().parent
VIDEOS = FONTE.parent
L, A, FPS = 720, 1280, 30
TELA_W, TELA_H = 390, 844          # tela do celular capturada (CSS px)
CORTE_H = 680                      # pedaço da tela que aparece no vídeo
ESCALA = 1000 / CORTE_H
CAPA = 'capa-v3.jpg'   # a capa lista os capítulos: se a lista mudar, troque o nome (capa-v3.jpg...)
# Voz: piper pt_BR-faber-medium, ritmo calmo (length-scale 1.05) e pouco ruído (articula melhor, palavras menos coladas)
PIPER = ['--length-scale', '1.05', '--noise-scale', '0.45', '--noise-w-scale', '0.5', '--sentence-silence', '0.3']
PAUSA_INICIO, PAUSA_FIM, MIN_CENA = 0.30, 0.70, 3.2

CSS = """*{margin:0;padding:0;box-sizing:border-box}body{width:720px;height:1280px;overflow:hidden;background:#0f2466;font-family:Inter,'Liberation Sans',system-ui,sans-serif;color:#fff}
.cab{height:104px;padding:14px 32px 0}.cab small{display:flex;justify-content:space-between;font-size:19px;color:#b9ccff;font-weight:600}.cab h1{font-size:36px;margin-top:6px;letter-spacing:-.01em}
.tela{position:absolute;left:%(x)dpx;top:252px;width:%(w)dpx;height:1000px;overflow:hidden;border-radius:26px;background:#fff;box-shadow:0 0 0 4px rgba(255,255,255,.18)}
.tela img{position:absolute;left:0;width:%(w)dpx}.anel{position:absolute;border:6px solid #f59e0b;border-radius:18px;box-shadow:0 0 0 3px rgba(15,36,102,.55)}
/* a legenda fica EM CIMA: os controles do player cobrem o rodapé do vídeo */
.leg{position:absolute;left:0;right:0;top:104px;height:140px;display:flex;align-items:center;justify-content:center;padding:0 30px;text-align:center;font-size:31px;line-height:1.28;font-weight:700}""" % {
    'x': round((L - TELA_W * ESCALA) / 2), 'w': round(TELA_W * ESCALA)}


def quadro(capitulo, n, total, png, cena, texto):
    alvo = cena.get('alvo')
    centro = alvo['y'] + min(alvo['height'], CORTE_H) / 2 if alvo else CORTE_H / 2
    y0 = max(0, min(TELA_H - CORTE_H, centro - CORTE_H / 2))
    anel = ''
    if alvo:
        topo, base = max(4, (alvo['y'] - y0) * ESCALA - 6), min(996, (alvo['y'] + alvo['height'] - y0) * ESCALA + 6)
        esq, dir_ = max(4, alvo['x'] * ESCALA - 6), min(TELA_W * ESCALA - 4, (alvo['x'] + alvo['width']) * ESCALA + 6)
        if base - topo > 20:
            anel = f'<div class="anel" style="left:{esq}px;top:{topo}px;width:{dir_-esq}px;height:{base-topo}px"></div>'
    img = base64.b64encode(png.read_bytes()).decode()
    return (f'<style>{CSS}</style><div class="cab"><small><span>Capítulo {n} de {total}</span><span>Dados de exemplo</span></small><h1>{html.escape(capitulo)}</h1></div>'
            f'<div class="tela"><img style="top:{-y0*ESCALA}px" src="data:image/png;base64,{img}">{anel}</div><div class="leg">{html.escape(texto)}</div>')


def capa(titulos):
    itens = ''.join(f'<li><b>{i}</b>{html.escape(t)}</li>' for i, t in enumerate(titulos, 1))
    folga = 12 if len(titulos) <= 8 else 8 if len(titulos) <= 10 else 5   # cabe até uns 12 capítulos
    return (f'<style>{CSS}h2{{font-size:58px;line-height:1.12;padding:110px 56px 0}}p{{font-size:28px;color:#b9ccff;padding:18px 56px 0}}ol{{list-style:none;padding:36px 56px 0}}'
            f'li{{font-size:30px;font-weight:700;display:flex;align-items:center;gap:20px;padding:{folga}px 0;border-top:1px solid rgba(255,255,255,.16)}}li b{{width:52px;height:52px;border-radius:16px;background:#fff;color:#1d4ed8;display:grid;place-items:center;font-size:25px;flex:none}}</style>'
            f'<h2>Veja como usar o aplicativo</h2><p>Para vendedoras · Central de Pedidos</p><ol>{itens}</ol>')


def rodar(*cmd):
    subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', *map(str, cmd)], check=True)


def duracao_de(mp4):
    r = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(mp4)], capture_output=True, text=True, check=True)
    return round(float(r.stdout), 1)


def salvar(manifesto, atual, ordem):
    # ordem do roteiro. Troca atômica: nunca fica pela metade.
    atual['capitulos'].sort(key=lambda c: ordem.get(c['id'], len(ordem)))
    novo = manifesto.with_suffix('.json.tmp')
    novo.write_text(json.dumps(atual, ensure_ascii=False, indent=2) + '\n', 'utf-8')
    os.replace(novo, manifesto)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('quadros', type=Path)
    ap.add_argument('--voz', type=Path, required=True, help='modelo .onnx do piper (voz pt_BR-faber-medium, dados CC0)')
    ap.add_argument('--data', default=datetime.date.today().isoformat())
    ap.add_argument('--nova-versao', action='store_true', help='aumenta a "versao" de todos os capítulos do roteiro.json (regrava tudo em arquivos novos)')
    arg = ap.parse_args()
    if arg.nova_versao:
        texto = (FONTE / 'roteiro.json').read_text('utf-8')
        texto = re.sub(r'("versao":\s*)(\d+)', lambda m: m.group(1) + str(int(m.group(2)) + 1), texto)
        (FONTE / 'roteiro.json').write_text(texto, 'utf-8')
    roteiro = json.loads((FONTE / 'roteiro.json').read_text('utf-8'))
    cenas = json.loads((arg.quadros / 'cenas.json').read_text('utf-8'))
    manifesto = VIDEOS / 'capitulos.json'
    atual = json.loads(manifesto.read_text('utf-8')) if manifesto.exists() else {'poster': CAPA, 'capitulos': []}
    atual['poster'] = CAPA
    ordem = {c['id']: i for i, c in enumerate(roteiro)}
    # capítulo tirado do roteiro sai da LISTA (e da capa); o MP4 antigo continua na pasta, sem uso
    atual['capitulos'] = [c for c in atual['capitulos'] if c['id'] in ordem]
    por_id = {c['id']: c for c in atual['capitulos']}

    def registrar(cap, nome, dur):
        entrada = {'id': cap['id'], 'titulo': cap['titulo'], 'arquivo': nome, 'duracao': round(dur, 1), 'data': arg.data, 'texto': [c['texto'] for c in cap['cenas']]}
        if cap['id'] in por_id:
            por_id[cap['id']].update(entrada)
        else:
            atual['capitulos'].append(entrada); por_id[cap['id']] = entrada
        salvar(manifesto, atual, ordem)  # a cada capítulo: se o próximo falhar, este não se perde

    with sync_playwright() as p, tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        pagina = p.chromium.launch().new_page(viewport={'width': L, 'height': A})

        def desenhar(conteudo, destino, **kw):
            pagina.set_content(conteudo, wait_until='load')
            pagina.evaluate('document.fonts.ready.then(()=>true)')
            pagina.screenshot(path=str(destino), **kw)

        for n, cap in enumerate(roteiro, 1):
            nome = f"{n:02d}-{cap['id']}-v{cap['versao']}.mp4"
            # quem identifica o capítulo é id + versão; o NN do nome é só a posição na época em que foi gravado
            padrao = re.compile(r'\d+-' + re.escape(f"{cap['id']}-v{cap['versao']}") + r'\.mp4')
            existente = next((x.name for x in sorted(VIDEOS.glob('*.mp4')) if padrao.fullmatch(x.name)), None)
            if existente:
                if por_id.get(cap['id'], {}).get('arquivo') != existente:
                    registrar(cap, existente, duracao_de(VIDEOS / existente))
                print('mantido (já existe):', existente)
                continue
            partes, audios, total = [], [], 0
            for i, cena in enumerate(cap['cenas']):
                chave = f"{cap['id']}-{i}"
                png = tmp / f'{chave}.png'
                desenhar(quadro(cap['titulo'], n, len(roteiro), arg.quadros / f"{cena['img']}.png", cenas[cena['img']], cena['texto']), png)
                voz = tmp / f'{chave}.wav'
                subprocess.run(['python3', '-m', 'piper', '-m', str(arg.voz), '-f', str(voz), *PIPER],
                               input=cena.get('fala', cena['texto']), text=True, check=True, capture_output=True)
                with wave.open(str(voz)) as w:
                    fala = w.getnframes() / w.getframerate()
                dur = round(max(MIN_CENA, PAUSA_INICIO + fala + PAUSA_FIM) * FPS) / FPS
                parte = tmp / f'{chave}.mp4'
                rodar('-framerate', FPS, '-i', png, '-vf', f'format=yuv420p,loop=-1:1,trim=duration={dur:.4f},fade=t=in:st=0:d=0.25:color=0x0f2466',
                      '-r', FPS, '-c:v', 'libx264', '-crf', '29', '-preset', 'medium', '-tune', 'stillimage', '-profile:v', 'main', '-level', '3.1', '-pix_fmt', 'yuv420p', parte)
                som = tmp / f'{chave}-a.wav'
                rodar('-i', voz, '-af', f'adelay={round(PAUSA_INICIO * 1000)}:all=1,aresample=44100,apad,atrim=duration={dur:.4f}', '-ac', '1', som)
                partes.append(parte); audios.append(som); total += dur
            for lista, arquivos in (('v.txt', partes), ('a.txt', audios)):
                (tmp / lista).write_text(''.join(f"file '{x}'\n" for x in arquivos))
            novo = tmp / f'final-{nome}'  # fora do repositório: uma falha não deixa MP4 pela metade em videos/
            rodar('-f', 'concat', '-safe', '0', '-i', tmp / 'v.txt', '-f', 'concat', '-safe', '0', '-i', tmp / 'a.txt', '-map', '0:v', '-map', '1:a',
                  '-c:v', 'copy', '-c:a', 'aac', '-b:a', '40k', '-af', 'loudnorm=I=-17:TP=-2:LRA=11', '-ar', '44100', '-shortest', '-movflags', '+faststart', novo)
            shutil.move(novo, VIDEOS / nome)
            registrar(cap, nome, total)
            print('gravado:', nome, round(total, 1), 's')

        if not (VIDEOS / atual['poster']).exists():
            desenhar(capa([c['titulo'] for c in atual['capitulos']]), VIDEOS / atual['poster'], type='jpeg', quality=82)
    salvar(manifesto, atual, ordem)
    print('total:', round(sum(c['duracao'] for c in atual['capitulos']), 1), 's')


if __name__ == '__main__':
    main()
