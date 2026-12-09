// SPAC Lions Kids 2026 — aba separada do site (conteúdo do PDF "Spac_Lions_Kids_2026_V3").
// Dados fixos: não passam pelo Firebase. Para mudar horário, regra ou texto, edite KIDS abaixo.

const KIDS = {
  data: 'Domingo, 13 de dezembro de 2026',
  local: ['Club SPAC · Unidade Santo Amaro', 'Av. Atlântica, 1.448', 'Socorro · São Paulo/SP', 'CEP 04768-100'],
  mapa: 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent('Av. Atlântica, 1448, Socorro, São Paulo - SP, 04768-100'),
  // As 3 equipes que disputam todas as categorias (M7, M9 e M11).
  equipes: [
    { id: 'spac', nome: 'SPAC', logo: 'assets/logos/spac.png' },
    { id: 'leoes', nome: 'Leões', logo: 'assets/logos/leoes.png' },
    { id: 'ura', nome: 'URA', logo: 'assets/logos/ura.png' }
  ],
  // Quem é A, B e C em cada categoria. Definido pela organização: A = SPAC, B = Leões, C = URA.
  // Se uma categoria ficar null, os jogos dela mostram "Equipe A × Equipe B".
  sorteio: {
    m7: { A: 'spac', B: 'leoes', C: 'ura' },
    m9: { A: 'spac', B: 'leoes', C: 'ura' },
    m11: { A: 'spac', B: 'leoes', C: 'ura' }
  },
  cats: [
    {
      id: 'm7', tag: 'M7', nome: 'Touch', modal: 'Sem contato', cor: '#7ddba3',
      lead: 'Primeiros passos no rugby, com Touch',
      campo: '40\u00a0×\u00a025\u00a0m', tempo: '2 tempos de 4 min', bola: 'nº\u00a03',
      jogos: [['10h00', '10h10', 'A', 'B', '10 min'], ['10h20', '10h30', 'C', 'A', '10 min'], ['10h40', '10h50', 'B', 'C', '20 min']],
      premio: ['10h55', 'Medalhas de participação'],
      regras: [
        'Sem contato. Toque leve com as duas mãos, abaixo dos ombros, preferencialmente na linha de cintura.',
        '5 toques: depois, a posse passa ao adversário.',
        'Proibido segurar, empurrar, chutar ou mergulhar no try.',
        'Sem placar e sem classificação.'
      ],
      premiacao: ['Medalha de participação', 'Todos os atletas recebem medalha. Sem placar e sem classificação.']
    },
    {
      id: 'm9', tag: 'M9', nome: 'Contato adaptado', modal: 'Contato adaptado', cor: '#f2cf5a',
      lead: 'Mais bola, mais passe, mais jogo coletivo, com contato adaptado',
      campo: '40\u00a0×\u00a025\u00a0m', tempo: '2 tempos de 5 min', bola: 'nº\u00a03',
      jogos: [['11h10', '11h22', 'A', 'B', '13 min'], ['11h35', '11h47', 'C', 'A', '13 min'], ['12h00', '12h12', 'B', 'C', '18 min']],
      premio: ['12h15', 'Medalhas de participação'],
      regras: [
        'Tackle abaixo da cintura, com 1 defensor por tackle.',
        'Tackle, segurar e camisetar, válido na linha de cintura (desde que não ofereça risco à integridade física ao adversário).',
        'Sem scrum, line-out, maul ou chute.',
        'Sem placar e sem classificação.'
      ],
      premiacao: ['Medalha de participação', 'Todos os atletas recebem medalha. Sem placar e sem classificação.']
    },
    {
      id: 'm11', tag: 'M11', nome: 'Tackle', modal: 'Tackle', cor: '#f0836a',
      lead: 'Os maiores do torneio, com tackle',
      campo: '50\u00a0×\u00a035\u00a0m', tempo: '2 tempos de 6 min', bola: 'nº\u00a04',
      jogos: [['12h30', '12h44', 'A', 'B', '16 min'], ['13h00', '13h14', 'C', 'A', '16 min'], ['13h30', '13h44', 'B', 'C', '6 min']],
      premio: ['13h50', 'Medalhas por colocação e encerramento'],
      regras: [
        'Tackle abaixo da cintura, com 1 defensor por tackle.',
        'Ruck com até 2 jogadores por equipe.',
        'Sem scrum, line-out, maul.',
        'Vitória 3 pontos, empate 2, derrota 1.',
        'Desempate: confronto direto e saldo de tries.'
      ],
      premiacao: ['Medalhas por colocação', 'Ouro, prata e bronze para 1º, 2º e 3º lugar, e todos os atletas das três equipes são premiados.']
    }
  ],
  historia: [
    ['1888', 'Fundação do São Paulo Athletic Club pela comunidade britânica, com Charles Miller'],
    ['1891', 'Primeiro jogo de rugby registrado no Brasil, disputado pelo SPAC'],
    ['1964', 'Sede do Campeonato Sul-Americano de Rugby'],
    ['Hoje', 'Super 12, Campeonato Paulista e categorias de base da FPR']
  ]
};

const MEDAL = '<svg class="ico" viewBox="0 0 24 24"><circle cx="12" cy="15" r="5"/><path d="M9 3h6l-1.5 6.2M9 3l1.5 6.2"/><path d="M12 13v4"/></svg>';
const PIN = '<svg class="ico" viewBox="0 0 24 24"><path d="M12 21s7-7.1 7-12a7 7 0 1 0-14 0c0 4.9 7 12 7 12Z"/><circle cx="12" cy="9" r="2.3"/></svg>';

const TABS = [['jogos', 'Jogos'], ['regras', 'Regras'], ['info', 'Informações']];

function hero() {
  return `
  <section class="kids-hero">
    <img class="kh-img" src="assets/kids/hero.jpg" width="1000" height="542" fetchpriority="high" alt="Crianças jogando rugby no SPAC Lions Kids">
    <div class="kh-body">
      <div class="eyebrow">Club SPAC · Santo Amaro</div>
      <h1 class="big kh-title">Lions Kids <span>2026</span></h1>
      <p class="kh-sub">Um domingo de rugby para a garotada</p>
      <div class="kh-chips">${KIDS.cats.map(c => `<span class="kchip" style="--kc:${c.cor}"><i></i>${c.tag} · ${c.nome}</span>`).join('')}</div>
    </div>
  </section>
  <div class="kfacts">
    <div class="kf gold"><b>13.12</b><span>domingo, 13 de dezembro</span></div>
    <div class="kf"><b>10h</b><span>primeiro jogo da primeira categoria</span></div>
    <div class="kf"><b>7 × 7</b><span>sete jogadores de cada equipe em campo</span></div>
    <div class="kf"><b>Grátis</b><span>inscrição das equipes em 2026</span></div>
  </div>`;
}

const eq = id => KIDS.equipes.find(e => e.id === id);
const crestK = e => `<span class="crest"><img src="${e.logo}" alt="" loading="lazy"></span>`;

// Nome da equipe no jogo: com sorteio feito mostra escudo e nome; sem sorteio, "Equipe A".
function side(c, letter) {
  const s = KIDS.sorteio[c.id], e = s && eq(s[letter]);
  return e ? `<span class="kt">${crestK(e)}${e.nome}</span>` : `Equipe\u00a0${letter}`;
}

function equipesRow() {
  return `
  <section class="keq" aria-label="As três equipes">
    <p class="keq-h">As 3 equipes · todas as categorias</p>
    <div class="keq-g">${KIDS.equipes.map((e, i) => `<div class="keq-t">${crestK(e)}<b>${e.nome}</b><small>Equipe\u00a0${'ABC'[i]}</small></div>`).join('')}</div>
  </section>`;
}

function tabJogos() {
  return `
  ${equipesRow()}
  <p class="kcap">Campo único, jogos em sequência · horários previstos</p>
  ${KIDS.cats.map(c => `
  <section class="kcat" style="--kc:${c.cor}">
    <header class="kcat-h">
      <span class="kcat-tag">${c.tag}</span>
      <div><h3>${c.nome}</h3><p>${c.tempo} · ${c.campo} · bola\u00a0${c.bola}</p></div>
    </header>
    ${c.jogos.map((g, i) => `
    <div class="kg">
      <div class="kg-t"><b>${g[0]}</b><small>até ${g[1]}</small></div>
      <div class="kg-m"><span class="kg-n">Jogo ${i + 1}</span><span class="kg-v">${side(c, g[2])} <i>×</i> ${side(c, g[3])}</span><small class="kg-i">intervalo de ${g[4]} até o próximo</small></div>
    </div>`).join('')}
    <div class="kg kg-aw">
      <div class="kg-t"><b>${c.premio[0]}</b></div>
      <div class="kg-m"><span class="kg-n">Premiação</span><span class="kg-v">${c.premio[1]}</span></div>
      <div class="kg-r">${MEDAL}</div>
    </div>
  </section>`).join('')}
  <div class="knote">
    <p>Cada jogo inclui 2 tempos e 2 minutos de intervalo.</p>
    <p>Em todas as categorias: Equipe A é o SPAC, Equipe B os Leões e Equipe C a URA.</p>
    <p>Com 3 equipes, quem joga duas vezes seguidas descansa o intervalo entre os jogos.</p>
  </div>`;
}

function tabRegras() {
  return `
  ${KIDS.cats.map(c => `
  <section class="kcat krule" style="--kc:${c.cor}">
    <header class="kcat-h">
      <span class="kcat-tag">${c.tag}</span>
      <div><h3>${c.nome}</h3><p>${c.lead}</p></div>
    </header>
    <div class="kspec">
      <span><small>Campo</small>${c.campo}</span>
      <span><small>Tempo de jogo</small>${c.tempo}</span>
      <span><small>Em campo</small>7 por equipe</span>
      <span><small>Bola</small>${c.bola}</span>
    </div>
    <ul class="klist">${c.regras.map(r => `<li>${r}</li>`).join('')}</ul>
  </section>`).join('')}
  <div class="kmini">
    <div class="kbox"><h4>3 equipes por categoria</h4><p>Todas as equipes se enfrentam. Cada equipe joga 2 vezes.</p></div>
    <div class="kbox"><h4>Todos jogam</h4><p>Cada atleta joga pelo menos metade do tempo da equipe.</p></div>
    <div class="kbox"><h4>Segurança</h4><p>Protetor bucal no contato, sem joias e sem travas de metal.</p></div>
  </div>`;
}

function tabInfo() {
  return `
  <div class="kinfo">
    <section class="kbox kwhere">
      <h4>Onde</h4>
      <p class="kbig">${KIDS.local.map(l => `<span>${l}</span>`).join('')}</p>
      <a class="kbtn" href="${KIDS.mapa}" target="_blank" rel="noopener">${PIN}Abrir no Google Maps</a>
    </section>
    <section class="kbox">
      <h4>Quando</h4>
      <p class="kbig"><span>Domingo, 13.12.2026</span><span>1º jogo da 1ª categoria às 10h</span></p>
    </section>
    <section class="kbox">
      <h4>Inscrição</h4>
      <p class="kbig"><span>Gratuita neste ano</span><span>Sem custo para as equipes</span></p>
    </section>
  </div>

  <div class="sechead sm"><h2>O que está incluso</h2></div>
  <div class="kinc">
    <div class="kbox yes"><h4>Incluso</h4><ul class="kchecks"><li>Inscrição gratuita para as equipes</li><li>Medalhas</li><li>Arbitragem</li></ul></div>
    <div class="kbox no"><h4>Não incluso</h4><ul class="kchecks"><li>Alimentação</li></ul></div>
  </div>
  <p class="kp">Inscrição, medalhas e arbitragem ficam por conta da organização. A alimentação não está inclusa: cada equipe deve se programar para o dia do torneio.</p>

  <div class="sechead sm"><h2>Premiação por categoria</h2></div>
  <div class="kaw-wrap">
    <div class="kaw-list">
      ${KIDS.cats.map(c => `<div class="kaw" style="--kc:${c.cor}"><span class="kcat-tag">${c.tag}</span><div><h4>${c.premiacao[0]}</h4><p>${c.premiacao[1]}</p></div></div>`).join('')}
    </div>
    <figure class="kfig"><img src="assets/kids/podio.jpg" width="800" height="447" loading="lazy" alt="Crianças comemorando no pódio com medalhas"></figure>
  </div>
  <p class="kstrong"><b>Todo atleta sai com medalha.</b> O mais importante é jogar, aprender e se divertir.</p>

  <div class="sechead sm"><h2>O que levamos para o campo</h2></div>
  <div class="kvals">
    <div class="kbox"><h4>Diversão</h4><p>A criança no centro. Jogar é o mais importante.</p></div>
    <div class="kbox"><h4>Segurança</h4><p>Respeito às regras e cuidado com cada atleta.</p></div>
    <div class="kbox"><h4>Fair Play</h4><p>Respeito ao árbitro, ao adversário e aos companheiros.</p></div>
    <div class="kbox"><h4>Família</h4><p>Pais e responsáveis presentes, torcendo junto.</p></div>
  </div>
  <figure class="kfig wide"><img src="assets/kids/familia.jpg" width="800" height="447" loading="lazy" alt="Pai e filha passando a bola de rugby, com famílias ao fundo"></figure>
  <p class="kwr"><b>Valores da World Rugby</b><span>Integridade</span><span>Paixão</span><span>Solidariedade</span><span>Disciplina</span><span>Respeito</span></p>

  <div class="sechead sm"><h2>SPAC: o berço do rugby no Brasil</h2><span class="sub">a história por trás dos Lions</span></div>
  <ol class="ktl">${KIDS.historia.map(h => `<li><b>${h[0]}</b><span>${h[1]}</span></li>`).join('')}</ol>

  <section class="kcta">
    <img src="assets/kids/leao.webp" width="520" height="654" loading="lazy" alt="Mascote leão do SPAC Lions acenando com uma bola de rugby">
    <div>
      <h3>Venha jogar rugby com a gente!</h3>
      <p>SPAC Lions Kids 2026</p>
      <p>Domingo, 13 de dezembro · 10h · M7 · M9 · M11</p>
    </div>
  </section>`;
}

export function renderKids(el, tab) {
  const t = TABS.some(x => x[0] === tab) ? tab : 'jogos';
  const body = t === 'regras' ? tabRegras() : t === 'info' ? tabInfo() : tabJogos();
  el.innerHTML = `<div class="kids">${hero()}
    <div class="seg">${TABS.map(x => `<button class="${t === x[0] ? 'on' : ''}" data-go="#/kids/${x[0]}">${x[1]}</button>`).join('')}</div>
    <div class="kbody">${body}</div>
    <p class="kfoot">SPAC · Desde 1888 · O berço do rugby no Brasil</p>
  </div>`;
}
