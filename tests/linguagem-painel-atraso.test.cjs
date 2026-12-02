const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Linguagem do painel de atraso (Histórico de Atraso, Geral lançado × expedido): corporativa, impessoal e precisa.
// Só lê o texto dos arquivos de tela; não executa nada.
const ARQUIVOS = ['atraso-painel-ui.js', 'atraso-painel.js', 'atraso-geral.js', 'atraso-historico-ui.js', 'atraso-historico-xlsx.js', 'atraso-historico.js', 'historico-atraso.js', 'historico-atraso.html'];
const ler = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

// textos entre aspas (simples, duplas ou crase) de cada linha que não é comentário: é o que pode aparecer na tela
function textosExibidos(src) {
  const out = [];
  src.split('\n').forEach((l, i) => {
    if (/^\s*(\/\/|\/\*|\*)/.test(l)) return;
    const re = /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g; let m;
    while ((m = re.exec(l))) { const t = m[1] || m[2] || m[3] || ''; if (/[a-záéíóúãõç]{3}/i.test(t)) out.push({ linha: i + 1, t }); }
  });
  return out;
}

test('painel de atraso: nenhum arquivo de tela usa "a gente", "nós" ou "fazemos"', () => {
  for (const f of ARQUIVOS) {
    const src = ler(f);
    assert.doesNotMatch(src, /a gente/i, f + ' contém "a gente"');
    assert.doesNotMatch(src, /\bnós\b/i, f + ' contém "nós"');
    assert.doesNotMatch(src, /\bfazemos\b|\bfizemos\b|\bconseguimos\b/i, f + ' contém verbo na 1ª pessoa do plural');
  }
});

test('painel de atraso: "feito/feitos/feita/feitas" não é rótulo de coluna, título nem legenda (usar "expedido(s)")', () => {
  for (const f of ARQUIVOS) {
    for (const { linha, t } of textosExibidos(ler(f))) assert.doesNotMatch(t, /\bfeit[oa]s?\b/i, f + ':' + linha + ' → ' + t);
  }
});

test('painel de atraso: nada de gíria ou frase coloquial nos textos exibidos', () => {
  const proibidos = [/\bdá para\b/i, /\bnão dá\b/i, /\bhora extra\b/i, /\bpuxar? a média\b/i, /\bsó sai\b/i, /\bfica para a semana\b/i, /\bconsegue entregar\b/i, /\bcaiu para\b/i, /\bNão consegui\b/i, /\bNão entendi\b/i, /\bNão deu para\b/i, /\bBaixei\b/i, /\bfoto\b/i, /\bfotos\b/i, /\bsozinho\b/i, /\bapagados?\b(?! (?:a|da|de) )/i, /\bpeça (?:um|ao)\b/i];
  for (const f of ARQUIVOS) {
    for (const { linha, t } of textosExibidos(ler(f))) for (const re of proibidos) assert.doesNotMatch(t, re, f + ':' + linha + ' → ' + t);
  }
});

test('Geral lançado × expedido: a legenda define "Enviado" (Cambuci × filiais) e responde se é peça lançada × feita ou despachada', () => {
  const ui = ler('atraso-painel-ui.js');
  assert.ok(ui.includes('Enviado: Cambuci e Tamboré = pedido registrado na planilha de Entrega; demais filiais = pedido com nota fiscal emitida (mesma regra do Consolidado)'), 'definição de Enviado na legenda');
  assert.ok(ui.includes('A comparação refere-se a liberação × envio, não a peças separadas ou conferidas.'), 'a legenda diz o que a tela compara');
  assert.ok(ui.includes('Lançado: pedidos e peças liberados no SC9 no período. Expedido: pedidos com status Enviado.'));
  // a regra do Consolidado continua a mesma (a legenda descreve o que o código faz)
  const cons = ler('consolidado.js');
  assert.match(cons, /Cambuci e Tamboré = Enviado se está na Entrega/);
  assert.match(cons, /Filiais \(BH, CE, DF e RJ\) = Enviado só precisa de NF/);
});

test('Geral lançado × expedido: termos padronizados (expedido, pendente, semana regular, semana de pico, capacidade)', () => {
  const ui = ler('atraso-painel-ui.js');
  for (const t of ['Pedidos expedidos', 'Peças expedidas', '% pedidos expedidos', '% peças expedidas', 'Excluindo picos', 'Incluindo picos', 'Impacto do volume: ', 'volume regular', 'foram expedidos ', 'A capacidade de expedição em semana regular é de ', 'excede a capacidade', 'Sem semanas de pico no período. ', 'pendentes', "' expedido'"]) assert.ok(ui.includes(t), 'falta: ' + t);
  assert.ok(!ui.includes('Sem os picos') && !ui.includes('Com tudo'), 'rótulos antigos do seletor de média');
});
