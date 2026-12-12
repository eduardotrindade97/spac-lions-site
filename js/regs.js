// Regulamentos visuais: uma "one page" por categoria (aba Regulamento).
// Tudo desenhado em SVG/HTML simples, sem imagem externa.

const C = { blue:'#5b8fe6', gold:'#f2c35a', silver:'#cfd8e8', bronze:'#dc9a66', shield:'#56d6cc' };

function tree(n, c){
  const W = 240, H = n === 8 ? 150 : n === 4 ? 96 : 70, lx = 14, gap = n === 8 ? 18 : 24, top = n === 8 ? 8 : n === 4 ? 16 : 12;
  const cols = Math.log2(n), stepX = (W - 60) / cols;
  let s = `<svg viewBox="0 0 ${W} ${H}" aria-hidden="true">`;
  let cur = []; for(let i = 0; i < n; i++) cur.push(top + i * gap + (n === 2 ? 12 : 0));
  let x = lx;
  cur.forEach(y => s += `<circle cx="${x}" cy="${y}" r="5" fill="${c}" opacity=".55"/>`);
  for(let k = 0; k < cols; k++){
    const nx = x + stepX, next = [];
    for(let i = 0; i < cur.length; i += 2){
      const m = (cur[i] + cur[i + 1]) / 2;
      s += `<path d="M${x} ${cur[i]}H${x + stepX / 2}V${cur[i + 1]}H${x}M${x + stepX / 2} ${m}H${nx}" fill="none" stroke="${c}" stroke-width="1.6" opacity=".8"/>`;
      next.push(m);
    }
    x = nx; cur = next;
    cur.forEach(y => s += `<circle cx="${x}" cy="${y}" r="${k === cols - 1 ? 9 : 5.5}" fill="${c}" opacity="${k === cols - 1 ? 1 : .8}"/>`);
  }
  return s + '</svg>';
}
function tri(c){
  return `<svg viewBox="0 0 240 96" aria-hidden="true"><path d="M120 12L56 84H184Z" fill="none" stroke="${c}" stroke-width="1.6" opacity=".8"/><circle cx="120" cy="12" r="9" fill="${c}"/><circle cx="56" cy="84" r="9" fill="${c}"/><circle cx="184" cy="84" r="9" fill="${c}"/></svg>`;
}
// todos contra todos: n pontos num círculo, todas as cordas ligadas
function ring(n, c, size = 260){
  const r = size / 2 - 18, cx = size / 2, cy = size / 2;
  const pt = i => [cx + r * Math.sin(2 * Math.PI * i / n), cy - r * Math.cos(2 * Math.PI * i / n)];
  let s = `<svg viewBox="0 0 ${size} ${size}" style="max-width:${size}px;margin-inline:auto" aria-hidden="true">`;
  for(let i = 0; i < n; i++) for(let j = i + 1; j < n; j++){
    const a = pt(i), b = pt(j);
    s += `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="${c}" stroke-width="1.3" opacity=".45"/>`;
  }
  for(let i = 0; i < n; i++){ const p = pt(i); s += `<circle cx="${p[0]}" cy="${p[1]}" r="11" fill="${c}"/>`; }
  return s + '</svg>';
}
// série de 3 jogos, sempre disputados
function series3(c){
  return `<svg viewBox="0 0 300 110" aria-hidden="true">
    <path d="M46 55H128M172 55H254" stroke="${c}" stroke-width="1.6" opacity=".6" fill="none"/>
    <circle cx="46" cy="55" r="26" fill="${c}"/><circle cx="150" cy="55" r="26" fill="${c}"/>
    <circle cx="254" cy="55" r="26" fill="${c}"/>
    <text x="46" y="63" text-anchor="middle" font-size="26" font-weight="700" fill="#10131c">1</text>
    <text x="150" y="63" text-anchor="middle" font-size="26" font-weight="700" fill="#10131c">2</text>
    <text x="254" y="63" text-anchor="middle" font-size="26" font-weight="700" fill="#10131c">3</text>
    <text x="254" y="104" text-anchor="middle" font-size="13" letter-spacing="2" fill="#7f92b6">SE NECESSÁRIO</text></svg>`;
}
function d(n, cls = ''){ return Array.from({ length: n }, () => `<i class="${cls}"></i>`).join(''); }
const U = '<u></u>';

function hero(eyebrow, l1, l2, stats){
  return `<header>
    <div class="stats">${stats.map(s => `<div class="stat"><b>${s[0]}</b><span>${s[1]}</span></div>`).join('')}</div></header>`;
}
function sec(h, sub, body){
  return `<section class="sec"><div class="sechead"><h2>${h}</h2><span class="sub">${sub}</span></div>${body}</section>`;
}
function rules(extra){
  return `<div class="rules"><span><b>3</b>vitória</span><span><b>2</b>empate</span><span><b>1</b>derrota</span><span>${extra || `Desempate: vitórias, saldo de pontos (sem limite por jogo), pontos marcados, confronto direto e ordem do sorteio`}</span></div>`;
}
function legend(items){
  return `<div class="legend">${items.map(i => `<span><i style="${i[0]}"></i>${i[1]}</span>`).join('')}</div>`;
}
function rows(list){
  return `<div class="rows">${list.map(r => `<div class="row"><div class="who">${r[0]}<small>${r[1]}</small></div><div class="dots">${r[2]}</div><div class="tot">${r[3]}<small>jogos</small></div></div>`).join('')}</div>`;
}
const L_SAT = ['background:var(--blue)', 'jogo de sábado'], L_SUN = ['background:var(--gold)', 'jogo de domingo'];
const EVENT = 'SPAC Lions SVNS 2026 · 12 e 13 de dezembro';

// ---------- Masculino Adulto ----------
function ruler(){
  const W = 900, X0 = 30, DX = 60, Y = 250, R = 17, x = n => X0 + (n - 1) * DX;
  let s = `<svg viewBox="0 0 ${W} 330" role="img" aria-label="Ranking de 1º a 15º com os cruzamentos das oitavas">`;
  [[4, 13], [5, 12], [6, 11], [7, 10], [8, 9]].forEach((p, i) => {
    const a = x(p[0]), b = x(p[1]), rx = (b - a) / 2, ry = Math.min(rx * .6, 175);
    s += `<path d="M${a} ${Y - R - 4} A${rx} ${ry} 0 0 1 ${b} ${Y - R - 4}" fill="none" stroke="#5b8fe6" stroke-width="2" opacity="${.95 - i * .12}"/>`;
  });
  s += `<path d="M${x(14)} ${Y - R - 4} A30 22 0 0 1 ${x(15)} ${Y - R - 4}" fill="none" stroke="#56d6cc" stroke-width="2"/>`;
  for(let n = 1; n <= 15; n++){
    const c = n <= 3 ? '#f2c35a' : n <= 13 ? '#5b8fe6' : '#56d6cc', tc = n <= 3 || n >= 14 ? '#10131c' : '#fff';
    s += `<circle cx="${x(n)}" cy="${Y}" r="${R}" fill="${c}"/><text x="${x(n)}" y="${Y + 6}" text-anchor="middle" font-size="19" font-weight="700" fill="${tc}">${n}</text>`;
  }
  const zone = (a, b, c, t) => { const xa = x(a) - R, xb = x(b) + R; return `<path d="M${xa} ${Y + 36}V${Y + 42}H${xb}V${Y + 36}" fill="none" stroke="${c}" stroke-width="1.5"/><text x="${(xa + xb) / 2}" y="${Y + 66}" text-anchor="middle" font-size="17" letter-spacing="2" fill="${c}">${t}</text>`; };
  return s + zone(1, 3, '#f2c35a', 'OURO DIRETO') + zone(4, 13, '#5b8fe6', 'OITAVAS: MELHOR × PIOR') + zone(14, 15, '#56d6cc', 'SHIELD') + '</svg>';
}
function cup(k, t, n, svg, p, s){ return `<div class="cup ${k}"><h3>${t}</h3><div class="n">${n}</div>${svg}<p>${p}<small>${s}</small></p></div>`; }

function masculino(){
  return hero(EVENT, 'Masculino', 'Adulto', [['15', 'times'], ['4', 'taças'], ['5–6', 'jogos por time']]) +
  sec('Sábado', 'Grupos e oitavas', `
    <p class="lead"><b>5 grupos de 3</b>, todos contra todos. Cada time joga 2 vezes. Os 15 times viram um ranking único, e as oitavas cruzam o melhor com o pior. Se o ranking colocar dois times do mesmo grupo frente a frente, a chave se ajusta sozinha com a menor troca possível. A tabela ordena por pontos, depois vitórias, depois saldo; o que sobrar de empate sai por pontos marcados, confronto direto e ordem do sorteio.</p>
    <div class="scroll"><div class="ruler">${ruler()}</div></div>${rules()}`) +
  sec('Domingo', 'As quatro taças', `<div class="cups">
    ${cup('ouro', 'Ouro', '<b>8 times</b> · quartas, semis, final', tree(8, C.gold), '1º, 2º e 3º do ranking entram direto. Mais os 5 vencedores das oitavas.', 'Tem jogo de 3º lugar.')}
    ${cup('prata', 'Prata', '<b>4 times</b> · semis, final', tree(4, C.silver), 'Os 4 perdedores das quartas do Ouro.', 'Tem jogo de 3º lugar.')}
    ${cup('bronze', 'Bronze', '<b>4 times</b> · semis, final', tree(4, C.bronze), 'Os 4 melhores perdedores das oitavas. Semifinais: 1º × 4º e 2º × 3º.', 'Tem jogo de 3º lugar.')}
    ${cup('shield', 'Shield', '<b>3 times</b> · triangular', tri(C.shield), 'O 5º perdedor das oitavas, o 14º e o 15º. Todos contra todos, 2 jogos por time.', 'O jogo 14º × 15º de sábado vale como confronto direto no desempate.')}
  </div>`) +
  sec('Jogos por time', 'Sempre 5 ou 6', legend([L_SAT, ['border:1.5px dashed var(--blue)', 'só quem jogou a oitava'], L_SUN]) +
    rows([
      ['1º ao 3º do ranking', 'Entram direto no Ouro', d(2) + U + d(3, 'o'), '5'],
      ['Venceram a oitava', 'Seguem no Ouro', d(3) + U + d(3, 'o'), '6'],
      ['Perderam as quartas do Ouro', 'Vão para a Prata', d(2) + '<i class="h"></i>' + U + d(1, 'o') + d(2, 'p'), '5 ou 6'],
      ['Perderam a oitava (4 melhores)', 'Vão para o Bronze', d(3) + U + d(2, 'b'), '5'],
      ['5º perdedor, 14º e 15º', 'Vão para o Shield', d(3) + U + d(2, 's'), '5']])) +
  `<div class="foot">Sábado 21 jogos · Domingo 19 jogos · Main Ground e Lions Field</div>`;
}

// ---------- Feminino Adulto ----------
function feminino(){
  return hero(EVENT, 'Feminino', 'Adulto', [['6', 'times'], ['5', 'rodadas'], ['6', 'jogos por time']]) +
  sec('Sábado e domingo', 'Todos contra todos', `
    <div class="split"><div class="steps">
      <div class="step"><b>1</b><p><strong>Sábado:</strong> rodadas 1, 2 e 3. Os 6 times jogam em cada rodada (3 jogos).</p></div>
      <div class="step"><b>2</b><p><strong>Domingo:</strong> rodadas 4 e 5. Cada time enfrenta as 5 adversárias uma única vez.</p></div>
      <div class="step"><b>3</b><p><strong>Encerramento:</strong> no fim do domingo, no Main Ground, o 3º e o 4º jogam pelo 3º lugar e o 1º e o 2º decidem o título, logo antes da final do Masculino. O 5º e o 6º jogam a disputa de 5º lugar no Lions Field.</p></div>
    </div>${ring(6, C.blue)}</div>${rules()}`) +
  sec('Fim de torneio', 'Domingo', `<div class="cups c2">
    ${cup('ouro', 'Final, 3º e 5º lugar', '<b>6 times</b> · três jogos únicos', tree(2, C.gold), 'O 1º e o 2º da tabela jogam a final. O 3º e o 4º jogam pelo 3º lugar, e o 5º e o 6º pelo 5º lugar. Final e 3º lugar vêm no fim do dia, antes da final do Masculino.', 'Todos os times encerram com 6 jogos.')}
    ${cup('blue', 'Tabela', '<b>6 times</b> · pontos corridos', ring(6, C.blue, 150), 'A classificação soma pontos de todas as rodadas: vitória 3, empate 2, derrota 1.', 'Desempate: vitórias, saldo de pontos (sem limite por jogo), pontos marcados, confronto direto e ordem do sorteio.')}
  </div>`) +
  sec('Jogos por time', 'Seis para todos', legend([['background:var(--blue)', 'rodada de sábado'], L_SUN]) + rows([
    ['1º e 2º da tabela', 'Chegam à final', d(3) + U + d(2, 'o') + d(1, 'o'), '6'],
    ['3º e 4º da tabela', 'Disputam o 3º lugar', d(3) + U + d(2, 'o') + d(1, 'o'), '6'],
    ['5º e 6º da tabela', 'Disputam o 5º lugar', d(3) + U + d(2, 'o') + d(1, 'o'), '6']])) +
  `<div class="foot">Sábado 9 jogos · Domingo 9 jogos · Main Ground e Lions Field</div>`;
}

// ---------- Vets +35 ----------
function vets(){
  return hero(EVENT, 'Vets', '+35', [['6', 'times'], ['11', 'jogos no sábado'], ['3–4', 'jogos por time']]) +
  sec('Sábado', 'Grupos e fase final no mesmo dia', `
    <div class="split"><div class="steps">
      <div class="step"><b>1</b><p><strong>Grupos A e B</strong> com 3 times cada. Todos contra todos: 2 jogos por time.</p></div>
      <div class="step"><b>2</b><p><strong>Semifinais cruzadas:</strong> 1º do A × 2º do B e 1º do B × 2º do A.</p></div>
      <div class="step"><b>3</b><p><strong>Final e 3º lugar</strong> entre os times das semifinais.</p></div>
      <div class="step"><b>4</b><p><strong>5º lugar:</strong> os terceiros colocados de cada grupo se enfrentam em jogo único.</p></div>
    </div>
    <svg viewBox="0 0 300 220" aria-hidden="true">
      <g fill="${C.blue}"><circle cx="30" cy="40" r="9"/><circle cx="30" cy="70" r="9"/><circle cx="30" cy="100" r="9"/></g>
      <g fill="${C.shield}"><circle cx="30" cy="140" r="9"/><circle cx="30" cy="170" r="9"/><circle cx="30" cy="200" r="9"/></g>
      <text x="48" y="76" font-size="20" fill="#b4c3df" letter-spacing="2">GRUPO A</text><text x="48" y="176" font-size="20" fill="#b4c3df" letter-spacing="2">GRUPO B</text>
      <path d="M150 55H190V85M150 155H190V125" fill="none" stroke="${C.gold}" stroke-width="1.6" opacity=".8"/>
      <path d="M190 105H235" stroke="${C.gold}" stroke-width="1.6" fill="none"/>
      <circle cx="190" cy="85" r="7" fill="${C.gold}" opacity=".8"/><circle cx="190" cy="125" r="7" fill="${C.gold}" opacity=".8"/><circle cx="245" cy="105" r="11" fill="${C.gold}"/>
      <text x="262" y="111" font-size="16" fill="#f2c35a" letter-spacing="1">FINAL</text>
    </svg></div>${rules()}`) +
  sec('Jogos por time', 'Três ou quatro, tudo no sábado', legend([['background:var(--blue)', 'fase de grupos'], ['background:var(--gold)', 'fase final']]) + rows([
    ['1º e 2º de cada grupo', 'Semifinal, depois final ou 3º lugar', d(2) + U + d(2, 'o'), '4'],
    ['3º de cada grupo', 'Disputam o 5º lugar', d(2) + U + d(1, 'o'), '3']])) +
  `<div class="foot">Sábado 11 jogos · Main Ground e Lions Field</div>`;
}

// ---------- Universitário ----------
function universitario(){
  return hero(EVENT, 'Universitário', 'Masculino', [['6', 'times'], ['12', 'jogos no domingo'], ['4', 'jogos por time']]) +
  sec('Domingo', 'Dois grupos e dois triangulares', `
    <div class="split"><div class="steps">
      <div class="step"><b>1</b><p><strong>2 grupos de 3</strong>, todos contra todos. Cada time joga 2 jogos, pela manhã.</p></div>
      <div class="step"><b>2</b><p>A classificação dos grupos monta <strong>dois triangulares</strong>, Ouro e Prata. Cada time joga mais 2 jogos.</p></div>
      <div class="step"><b>3</b><p><strong>Sem final:</strong> o campeão de cada taça é o líder do triangular.</p></div>
    </div>${tri(C.blue)}</div>${rules()}`) +
  sec('Depois dos grupos', 'As duas taças', `<div class="cups">
    ${cup('ouro', 'Ouro', '<b>3 times</b> · triangular', tri(C.gold), 'O 1º de cada grupo e o melhor 2º colocado. Todos contra todos, 2 jogos por time.', 'O melhor 2º sai por pontos, vitórias, saldo, pontos marcados e ordem do sorteio.')}
    ${cup('prata', 'Prata', '<b>3 times</b> · triangular', tri(C.silver), 'O pior 2º colocado e o 3º de cada grupo. Todos contra todos, 2 jogos por time.', 'Mesmo critério de desempate para escolher o pior 2º.')}
  </div>`) +
  sec('Jogos por time', 'Quatro para todos', legend([['background:var(--blue)', 'fase de grupos'], ['background:var(--gold)', 'Ouro'], ['background:var(--silver)', 'Prata']]) + rows([
    ['1º de cada grupo e o melhor 2º', 'Jogam o Ouro', d(2) + U + d(2, 'o'), '4'],
    ['Pior 2º e 3º de cada grupo', 'Jogam a Prata', d(2) + U + d(2, 'p'), '4']])) +
  `<div class="foot">Domingo 12 jogos · Main Ground e Lions Field</div>`;
}

// ---------- Juvenil M17 / F15 (melhor de 3) ----------
function melhorde3(nome, l2, times){
  return hero(EVENT, nome, l2, [['2', 'times'], ['3', 'jogos'], ['2', 'vitórias para levar']]) +
  sec('Domingo', 'Série de 3 jogos', `
    <div class="split"><div class="steps">
      <div class="step"><b>1</b><p><strong>${times}</strong> jogam uma série de 3 jogos.</p></div>
      <div class="step"><b>2</b><p>Quem vencer <strong>2 jogos</strong> leva a série.</p></div>
      <div class="step"><b>3</b><p>Os <strong>3 jogos sempre acontecem</strong>, mesmo com a série já decidida, para garantir diversão.</p></div>
    </div>${series3(C.gold)}</div>`) +
  sec('Jogos por time', 'Três jogos', legend([L_SUN]) + rows([
    ['Os dois times', 'Série completa, sempre', d(3, 'o'), '3']])) +
  `<div class="foot">Domingo · Main Ground e Lions Field</div>`;
}

// ---------- Juvenil M13 ----------
function m13(){
  return hero(EVENT, 'Juvenil', 'M13', [['3', 'times'], ['3', 'jogos no domingo'], ['2', 'jogos por time']]) +
  sec('Domingo', 'Todos contra todos, turno único', `
    <div class="split"><div class="steps">
      <div class="step"><b>1</b><p><strong>3 times</strong> se enfrentam uma única vez: 3 jogos no total.</p></div>
      <div class="step"><b>2</b><p>Cada time joga <strong>2 vezes</strong> e descansa em uma rodada.</p></div>
      <div class="step"><b>3</b><p>Vitória vale 3, empate 2 e derrota 1. Vence quem somar mais pontos.</p></div>
    </div>${tri(C.blue)}</div>${rules()}`) +
  sec('Jogos por time', 'Dois para todos', legend([L_SUN]) + rows([['Os 3 times', 'Um jogo contra cada adversário', d(2, 'o'), '2']])) +
  `<div class="foot">Domingo 3 jogos · Main Ground e Lions Field</div>`;
}

export const REGS = {
  masculino, feminino, vets, universitario,
  m17: () => melhorde3('Juvenil', 'M17', 'SPAC e URA'),
  f15: () => melhorde3('Juvenil', 'F15', 'SPAC e Pasteur'),
  m13
};
