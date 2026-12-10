// FAQ do torneio: página de dúvidas frequentes do SPAC Lions SVNS 2026.
// Conteúdo fixo (não usa o Firebase). Para mudar um texto, edite FAQ abaixo.

const ICO = {
  pin: '<svg class="ico" viewBox="0 0 24 24"><path d="M12 21s7-7.1 7-12a7 7 0 1 0-14 0c0 4.9 7 12 7 12Z"/><circle cx="12" cy="9" r="2.3"/></svg>',
  kit: '<svg class="ico" viewBox="0 0 24 24"><rect x="5" y="4" width="14" height="17" rx="2.5"/><path d="M9 4V3h6v1"/><path d="M9 11h6M9 15h4"/></svg>',
  food: '<svg class="ico" viewBox="0 0 24 24"><path d="M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10"/><path d="M17 3c-2 1.5-3 4-3 7h3v11"/></svg>',
  where: '<svg class="ico" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5 5-2Z"/></svg>',
  clock: '<svg class="ico" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  live: '<svg class="ico" viewBox="0 0 24 24"><rect x="3" y="6" width="13" height="12" rx="2.5"/><path d="m16 10 5-3v10l-5-3"/></svg>',
  mug: '<svg class="ico" viewBox="0 0 24 24"><path d="M6 4h9v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4Z"/><path d="M15 8h2a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-2"/><path d="M9 8v8M12 8v8"/></svg>',
  chev: '<svg class="ico" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>'
};

const maps = q => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q);

const FAQ = {
  rapido: [['7h', 'O clube abre, sábado e domingo'], ['Grátis', 'Entrada para atletas e convidados'], ['R$ 30', 'Estacionamento no clube']],
  secoes: [
    {
      id: 'chegada', ico: 'pin', t: 'Chegada', dica: 'Abre às 7h · entrada franca · estacionamento',
      itens: [
        'O clube abre às <b>7h</b>, sábado e domingo',
        'Portão da <b>Av. Antônio Veríssimo Alves, 196</b> (Socorro)',
        'Entrada franca para atletas e convidados',
        'Estacionamento no clube: <b>R$ 30</b>, pago direto ao clube (vagas limitadas). Também há vagas na rua'
      ],
      mapa: ['Como chegar', maps('Av. Antônio Veríssimo Alves, 196, Socorro, São Paulo - SP')]
    },
    {
      id: 'kit', ico: 'kit', t: 'Kit', dica: 'Ficha de inscrição e kit no Quiosque',
      itens: ['Entregue a ficha de inscrição no <b>Quiosque</b> e retire o kit do time (frutas, água, Bitez e MaisMu)']
    },
    {
      id: 'comida', ico: 'food', t: 'Comida e bebida', dica: 'Praça de alimentação · rolha · barracas',
      itens: [
        'Praça de alimentação com a <b>COA Parrilla</b> (hambúrguer, choripan e churrasco)',
        'Rolha: destilado <b>R$ 100</b> por garrafa · lata de cerveja <b>R$ 25</b> por unidade (apresentar de manhã no Quiosque)',
        'Barracas só nos espaços destinados',
        'Proibido: animais, caixa de som, instrumentos, rojões e venda de produtos ou comida'
      ]
    },
    {
      id: 'onde', ico: 'where', t: 'Onde encontrar', dica: 'Vestiários · aquecimento · médico e fisio',
      itens: [
        'Vestiários: ao lado do <b>Lions Field</b> (campo 2). Há banheiros também atrás da Churrasqueira',
        'Aquecimento: fundo dos campos e campinho de futebol (exceto domingo de manhã, Lions Kids)',
        'Médico e fisio: ambulância e equipe durante todos os jogos. Recuperação no Player\'s Lounge'
      ]
    },
    {
      id: 'jogos', ico: 'clock', t: 'Jogos', dica: 'Pontualidade · sorteio de bola e lado',
      itens: [
        'Esteja pronto <b>5 min antes</b> do jogo e libere o campo rápido quando acabar',
        'Sorteio de bola/lado: capitão ou staff na mesa de arbitragem, no intervalo do jogo anterior. Sem representante, a outra equipe escolhe'
      ]
    },
    {
      id: 'domingo', ico: 'live', t: 'Domingo', dica: 'Main Ground ao vivo · fotos',
      itens: [
        'Jogos do <b>Main Ground</b> (campo 1) ao vivo',
        'Fotógrafos oficiais (fotos à venda depois)',
        'Pode levar seu próprio fotógrafo'
      ]
    },
    {
      id: '3-tempo', ico: 'mug', t: '3º tempo', dica: 'Pulseiras · R$ 20 · van grátis',
      itens: [
        'Sábado: Vets no <b>Keep Walking</b>, com música ao vivo e premiação',
        'Domingo: premiação no SPAC e festa no <b>ADC Eletropaulo</b> (Rua Peixe Vivo, 155), a 5 min do clube',
        'Atletas: pulseira para os inscritos do elenco + 3 de comissão (<b>17</b> nos sevens, <b>21</b> nos Vets)',
        'Amigos, convidados e familiares: <b>R$ 20</b> por pessoa',
        'Van grátis do SPAC até as <b>20h</b>, logo após a premiação',
        'Estacionamento no local, pago na chegada: carro <b>R$ 25</b> · moto <b>R$ 10</b> · ônibus/van <b>R$ 50</b>'
      ],
      mapa: ['Como chegar à festa', maps('Rua Peixe Vivo, 155, Jardim Santa Helena, São Paulo - SP')]
    }
  ]
};

let handled = null;   // deep link já aplicado (evita rolar de novo a cada atualização do Firebase)

function secHtml(s, open) {
  return `<details class="fs" id="faq-${s.id}" data-id="${s.id}"${open ? ' open' : ''}>
    <summary>
      <span class="fs-i">${ICO[s.ico]}</span>
      <span class="fs-t"><b>${s.t}</b><small>${s.dica}</small></span>
      <span class="fs-c" aria-hidden="true">${ICO.chev}</span>
    </summary>
    <div class="fs-b">
      <ul>${s.itens.map(i => `<li>${i}</li>`).join('')}</ul>
      ${s.mapa ? `<a class="kbtn" href="${s.mapa[1]}" target="_blank" rel="noopener">${ICO.pin}${s.mapa[0]}</a>` : ''}
    </div>
  </details>`;
}

export function renderFaq(el, sec) {
  // Conteúdo fixo: monta uma vez e preserva o que a pessoa abriu quando o site atualiza ao vivo.
  if (!el.firstChild) {
    el.innerHTML = `<div class="faq">
      <header class="faq-hero">
        <p class="eyebrow">Tudo o que você precisa saber</p>
        <h1>FAQ<span>.</span></h1>
        <p class="faq-sub">SPAC Lions SVNS 2026 · 12 e 13 de dezembro</p>
      </header>
      <div class="faq-quick">${FAQ.rapido.map(q => `<div class="fq"><b>${q[0]}</b><span>${q[1]}</span></div>`).join('')}</div>
      <div class="faq-tools"><span>${FAQ.secoes.length} assuntos</span><button class="linkbtn" id="faqAll" type="button">Abrir tudo</button></div>
      <div class="faq-list">${FAQ.secoes.map((s, i) => secHtml(s, i === 0)).join('')}</div>
      <section class="faq-end">
        <h3>Bom Lions a todos!</h3>
        <p>Horários, grupos e placares ao vivo no site do torneio.</p>
        <button class="kbtn gold" type="button" data-go="#/horarios">Ver horários dos jogos</button>
      </section>
    </div>`;
    const all = el.querySelector('#faqAll'), ds = () => [...el.querySelectorAll('details.fs')];
    const sync = () => { all.textContent = ds().every(d => d.open) ? 'Fechar tudo' : 'Abrir tudo'; };
    all.addEventListener('click', () => { const open = !ds().every(d => d.open); ds().forEach(d => { d.open = open; }); sync(); });
    el.querySelector('.faq-list').addEventListener('toggle', sync, true);
    sync();
  }
  // Link direto para um assunto: #/faq/3-tempo, #/faq/chegada...
  if (sec && sec !== handled) {
    const d = el.querySelector(`details.fs[data-id="${sec.replace(/[^a-z0-9-]/gi, '')}"]`);
    if (d) {
      handled = sec; d.open = true;
      setTimeout(() => d.scrollIntoView({ block: 'start', behavior: 'smooth' }), 80);
    }
  } else if (!sec) handled = null;
}
