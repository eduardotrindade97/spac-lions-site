import {
  collection, doc, addDoc, updateDoc, onSnapshot, query, where, getDocs
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { db, EVENT_DATE } from "./firebase-init.js";
import { syncSchedule, createEngine, fieldDelays, reconcileMatches } from "./engine.js";
import { REGS } from "./regs.js";
import { renderKids } from "./kids.js";
import { renderFaq } from "./faq.js";

// ---------- categorias e campos ----------
const CATS_UI = [
  { slug:'masculino',     cat:'Masculino Adulto',        tab:'Masculino',     l1:'Masculino',     l2:'Adulto' },
  { slug:'feminino',      cat:'Feminino Adulto',         tab:'Feminino',      l1:'Feminino',      l2:'Adulto' },
  { slug:'vets',          cat:'Vets',                    tab:'Vets +35',      l1:'Vets',          l2:'+35' },
  { slug:'universitario', cat:'Universitário Masculino', tab:'Universitário', l1:'Universitário', l2:'Masculino' },
  { slug:'m17',           cat:'Juvenil M17',             tab:'M17',           l1:'Juvenil',       l2:'M17' },
  { slug:'f15',           cat:'Juvenil F15',             tab:'F15',           l1:'Juvenil',       l2:'F15' },
  { slug:'m13',           cat:'Juvenil M13',             tab:'M13',           l1:'Juvenil',       l2:'M13' }
];
const CATS = CATS_UI.map(c => c.cat);
const FIELDS = ['Grand Stand', 'Campo 2'];
const FIELD_NAME = { 'Grand Stand':'Main Ground', 'Campo 2':'Lions Field' };
const DAY_NAME = { '2026-12-12':'Sáb', '2026-12-13':'Dom' };
const DAY_LONG = { '2026-12-12':'Sábado 12/12', '2026-12-13':'Domingo 13/12' };

// ---------- estado ----------
let TEAMS_DB = [], MATCHES_DB = [], ANNOUNCEMENTS = [], SCORERS = [], EVENTS = [];
let STATIC = null, SEED = [];
let TEAMS = [], MATCHES = [], ENG = null, DELAYS = {}, FIELD_LAG = {};
const rot = m => (ENG && ENG.labelOf ? ENG.labelOf(m) : (m && m.rotulo)) || '';   // rótulo do jogo (oitavas ajustadas mostram as posições reais)
let filters = { agDay:'all', agCat:'all', agCampo:'all', agTeam:null, artCat:'all', muralCat:'all' };
let crestTargetTeamId = null;

// ---------- utilidades ----------
function esc(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function normalizeCampo(campo){
  const k = String(campo || '').trim().toLowerCase().replace(/\s+/g, '');
  if(['campo1','grandstand','grandground','mainground'].includes(k)) return 'Grand Stand';
  if(['campo2','lionsfield'].includes(k)) return 'Campo 2';
  return campo || '';
}
const fieldName = c => FIELD_NAME[normalizeCampo(c)] || c || '';
const FIELD_NUM = { 'Grand Stand':'Campo 1', 'Campo 2':'Campo 2' };
// nome do campo + número, em letra pequena e discreta (já com HTML)
const isStream = m => m && m.data === '2026-12-13' && normalizeCampo(m.campo) === 'Grand Stand';   // só o domingo, só o Main Ground
const tvTag = m => isStream(m) ? '<span class="tv">Transmissão</span>' : '';
const fieldHtml = c => { const k = normalizeCampo(c); return FIELD_NAME[k] ? `${esc(FIELD_NAME[k])} <small class="cn">(${FIELD_NUM[k]})</small>` : esc(c || ''); };
function fmtTime(ts){ return ts ? new Date(ts).toLocaleString('pt-BR', { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }) : ''; }
function fmtHM(ts){ return ts ? new Date(ts).toLocaleTimeString('pt-BR', { hour:'2-digit', minute:'2-digit' }) : '--:--'; }
function matchTimestamp(dataStr, horarioStr){
  if(!dataStr || !horarioStr) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(horarioStr).trim());
  if(!m) return null;
  const d = new Date(dataStr + 'T00:00:00-03:00');
  d.setHours(parseInt(m[1], 10), parseInt(m[2], 10), 0, 0);
  return d.getTime();
}
const byTime = (a, b) => (a.data || '').localeCompare(b.data || '') || (a.horario || '').localeCompare(b.horario || '');
function teamName(id, fallback){ const t = TEAMS.find(t => t.id === id); return t ? t.name : (fallback || 'A definir'); }

// Atraso acumulado por campo: usa o início real (startedAt) dos jogos já começados
// e projeta o horário dos próximos no mesmo campo.
function computeFieldDelays(){
  const r = fieldDelays(MATCHES, m => matchTimestamp(m.data, m.horario), m => normalizeCampo(m.campo));
  FIELD_LAG = r.fields;
  return r.out;
}

// ---------- dados efetivos: Firestore manda; sem Firestore, usa os dados estáticos ----------
function groupOf(cat, name){
  const g = STATIC && STATIC.groups && STATIC.groups[cat];
  if(!g) return null;
  for(const k in g) if(g[k].includes(name)) return k;
  return null;
}
function rebuild(){
  // nomes antigos que ainda podem existir no Firebase
  const nrm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const ALIAS = { 'SPAC B':'SPAC Baa-Baas', 'SPAC Convidados':'SPAC Baa-Baas', 'SPAC Guests':'SPAC Baa-Baas', 'Wellington Ratos':'Wellington', 'Spac Rugby':'SPAC', 'Spac':'SPAC', 'SPAC Rugby':'SPAC' };
  const seedBy = {}; SEED.forEach(t => { seedBy[t.categoria + '|' + nrm(t.name)] = t; });
  let base;
  // times repetidos no Firebase (mesmo nome e categoria) viram um só; jogos e pontuadores apontam para o que ficou
  const IDMAP = {};
  const dbTeams = (() => {
    const seen = {}, out = [];
    TEAMS_DB.forEach(t => {
      const n = ALIAS[t.name] || t.name, k = t.categoria + '|' + nrm(n);
      if(!seen[k]){ seen[k] = t; out.push(t); return; }
      const keep = seen[k];
      IDMAP[t.id] = keep.id;
      if(!keep.logoUrl && t.logoUrl) keep.logoUrl = t.logoUrl;
      if(!keep.grupo && t.grupo) keep.grupo = t.grupo;
    });
    return out;
  })();
  const fix = id => IDMAP[id] || id;
  if(dbTeams.length){
    base = dbTeams.map(t => { const raw = ALIAS[t.name] || t.name; const sd = seedBy[t.categoria + '|' + nrm(raw)]; const name = sd ? sd.name : raw;
      // escudo do cadastro oficial vence um caminho antigo da pasta de escudos (ex.: placeholder); upload manual (data URL) nunca é trocado
      const own = t.logoUrl, off = sd && sd.logoUrl;
      const logoUrl = (own && !(off && /^assets\/logos\//.test(own) && own !== off)) ? own : (off || own || null);
      return { ...t, name, logoUrl }; });
    // times do cadastro oficial que ainda não existem no Firebase aparecem mesmo assim
    const have = new Set(base.map(t => t.categoria + '|' + nrm(t.name)));
    SEED.forEach(t => { if(!have.has(t.categoria + '|' + nrm(t.name))) base.push({ ...t, id:'seed|' + t.categoria + '|' + t.name }); });
  } else base = SEED.map(t => ({ ...t, id:'seed|' + t.categoria + '|' + t.name }));
  TEAMS = base.map(t => ({ ...t, grupo: groupOf(t.categoria, t.name) || t.grupo }));   // o cronograma oficial manda no grupo
  if(MATCHES_DB.length){
    let dbm = MATCHES_DB.map(m => ({ ...m, teamAId:fix(m.teamAId), teamBId:fix(m.teamBId), refA:m.refA || null, refB:m.refB || null }));
    const st = (STATIC && STATIC.matches) || [];
    if(st.length){
      // um jogo por vaga do cronograma: documentos repetidos e jogos de cronograma antigo saem da lista e da classificação
      // (se o jogo antigo já tinha resultado e o confronto é o mesmo de um jogo oficial, ele passa a ser esse jogo)
      const tName = (m, s) => { const t = TEAMS.find(x => x.id === m['team' + s + 'Id']); const n = t ? t.name : m['team' + s + 'Name']; return n ? nrm(ALIAS[n] || n) : ''; };
      dbm = reconcileMatches(dbm, st, tName).matches;
      const have = new Set(dbm.map(m => m.key).filter(Boolean));
      // jogo do cronograma oficial que ainda não foi criado no Firebase aparece mesmo assim
      st.filter(s => !have.has(s.key)).forEach(s => dbm.push({
        id:'static|' + s.key, key:s.key, categoria:s.categoria, fase:s.fase, rotulo:s.rotulo, data:s.data, horario:s.horario, campo:s.campo, cond:!!s.cond,
        status:'agendado', scoreA:null, scoreB:null, refA:s.a.startsWith('@') ? s.a : null, refB:s.b.startsWith('@') ? s.b : null,
        teamAName:s.a.startsWith('@') ? null : s.a, teamBName:s.b.startsWith('@') ? null : s.b }));
    }
    MATCHES = syncSchedule(dbm, st);
  } else {
    MATCHES = ((STATIC && STATIC.matches) || []).map(m => ({
      id:'static|' + m.key, key:m.key, categoria:m.categoria, fase:m.fase, rotulo:m.rotulo, data:m.data,
      horario:m.horario, campo:m.campo, cond:!!m.cond, status:'agendado', scoreA:null, scoreB:null,
      refA:m.a.startsWith('@') ? m.a : null, refB:m.b.startsWith('@') ? m.b : null,
      teamAName:m.a.startsWith('@') ? null : m.a, teamBName:m.b.startsWith('@') ? null : m.b }));
  }
  // ordem do sorteio (último critério de desempate): posição no grupo e, depois, a letra do grupo
  const draw = {};
  const gr = (STATIC && STATIC.groups) || {};
  Object.keys(gr).forEach(cat => Object.keys(gr[cat]).forEach((g, gi) => gr[cat][g].forEach((n, pi) => { draw[cat + '|' + n] = pi * 100 + gi; })));
  MATCHES = MATCHES.map(m => m.cond ? { ...m, cond:false } : m);
  ENG = createEngine(TEAMS, MATCHES, { draw });
  // jogo 3 da série melhor de 3 some quando a série já foi decidida
  MATCHES = MATCHES.filter(m => {
    if(!m.cond) return true;
    const s = ENG.series(m.categoria);
    return !(s && s.decided && m.status === 'agendado');
  });
  DELAYS = computeFieldDelays();
}

// ---------- peças visuais ----------
function crest(team){
  if(!team) return '<span class="crest none"><svg viewBox="0 0 24 24"><path d="M12 3l7 2.5v6c0 4.2-2.8 7.4-7 9.5-4.2-2.100-7-5.300-7-9.500v-6z"/></svg></span>';
  if(team.logoUrl) return `<span class="crest"><img src="${esc(team.logoUrl)}" alt=""></span>`;
  return `<span class="crest">${esc((team.name || '').slice(0, 2).toUpperCase())}</span>`;
}
function sideHtml(s, right){
  const go = s.team ? ` data-team="${esc(s.team.categoria + '|' + s.team.name)}" role="link" tabindex="0"` : '';
  return `<div class="tm${right ? ' r' : ''}${s.team ? ' lk' : ' pend'}"${go}>${crest(s.team)}<span>${esc(s.label)}</span></div>`;
}
// jogo iniciado "sem placar": a organização marca que o jogo começou, mas o placar ainda não está sendo acompanhado
const scOf = (m, started, k) => (started && !m.semPlacar) ? (m['score' + k] ?? 0) : null;
const LIVE_TAG = '<span class="tag live"><span class="dot live"></span>Ao vivo</span>';
const statusTags = m => {
  if(m.status === 'ao_vivo') return m.semPlacar ? '<span class="tag live"><span class="dot live"></span>Jogo iniciado</span><span class="tag soon">Placar em breve</span>' : LIVE_TAG;
  return (m.status === 'encerrado' && m.semPlacar) ? '<span class="tag soon">Placar em breve</span>' : '';
};
function scoreHtml(m){
  if(m.status === 'agendado') return '<div class="sc x">vs</div>';
  if(m.semPlacar) return '<div class="sc x">em breve</div>';
  return `<div class="sc">${m.scoreA ?? 0}<i>–</i>${m.scoreB ?? 0}</div>`;
}
const catSlug = cat => { const c = CATS_UI.find(x => x.cat === cat); return c ? c.slug : 'x'; };
// uma linha de time: escudo, nome e (se já começou) o placar. Quem ganhou fica em destaque; quem perdeu, apagado.
function teamLine(s, score, win){
  const go = s.team ? ` data-team="${esc(s.team.categoria + '|' + s.team.name)}" role="link" tabindex="0"` : '';
  return `<div class="tl${s.team ? ' lk' : ' pend'}${win === true ? ' win' : win === false ? ' lose' : ''}"${go}>${crest(s.team)}<span>${esc(s.label)}</span>${score != null ? `<b class="pt">${score}</b>` : ''}</div>`;
}
function matchRow(m, o = {}){
  const s = ENG.sides(m);
  const live = m.status === 'ao_vivo', done = m.status === 'encerrado', started = live || done;
  const d = DELAYS[m.id];
  let when = esc(m.horario || '--:--');
  let small = o.day ? (DAY_NAME[m.data] || '') : '';
  if(m.status === 'agendado' && d && d.delayMin > 0 && d.estimatedTs){
    small = `<span class="late">prev. ${fmtHM(d.estimatedTs)}</span>`;
  } else if(live && m.startedAt){
    small = `início ${fmtHM(m.startedAt)}`;
  }
  const decided = done && m.scoreA != null && m.scoreB != null && m.scoreA !== m.scoreB;
  const wa = decided ? m.scoreA > m.scoreB : null, wb = decided ? m.scoreB > m.scoreA : null;
  const fk = normalizeCampo(m.campo);
  const info = [rot(m) ? esc(rot(m)) : '', (o.field !== false && m.campo) ? `<span class="fl"><i class="fdot ${fk === 'Grand Stand' ? 'f1' : 'f2'}"></i>${fieldHtml(m.campo)}</span>` : ''].filter(Boolean).join('') + (isStream(m) ? tvTag(m) : '');
  return `<div class="m k-${catSlug(m.categoria)}${live ? ' live' : ''}${done ? ' done' : ''}${o.lead ? ' lead' : ''}" data-mid="${esc(m.id)}">
    <div class="when">${when}${small ? `<small>${small}</small>` : ''}</div>
    <div class="teams">${teamLine(s.A, scOf(m, started, 'A'), wa)}${teamLine(s.B, scOf(m, started, 'B'), wb)}</div>
    ${(live || o.cat || info || (done && m.semPlacar)) ? `<div class="meta">${statusTags(m)}${o.cat ? `<span class="ctag">${esc(catShort(m.categoria))}</span>` : ''}${info}</div>` : ''}</div>`;
}
function catShort(cat){ const c = CATS_UI.find(c => c.cat === cat); return c ? c.tab : cat; }

function winnerOf(m){
  if(!m || m.status !== 'encerrado' || m.scoreA == null || m.scoreB == null || m.scoreA === m.scoreB) return null;
  const s = ENG.sides(m);
  return (m.scoreA > m.scoreB ? s.A : s.B).team || null;
}

// ---------- MEU TIME ----------
function getMyTeam(){ try{ return localStorage.getItem('spac_myteam') || ''; }catch(e){ return ''; } }
const agTeamVal = () => filters.agTeam === null ? getMyTeam() : filters.agTeam;   // vazio = todos; null = segue o Meu time
function setMyTeam(v){ try{ v ? localStorage.setItem('spac_myteam', v) : localStorage.removeItem('spac_myteam'); }catch(e){} }
function teamSheetInit(){
  if(document.getElementById('teamSheet')) return;
  const d = document.createElement('div'); d.className = 'sheet'; d.id = 'teamSheet';
  d.innerHTML = `<div class="sheet-box tsheet"><div class="sheet-head"><h3 id="tsTitle">Escolha seu time</h3><button class="sheet-close" id="tsClose" aria-label="Fechar">&times;</button></div>
    <input class="tsq" id="tsQ" type="search" placeholder="Buscar time…" autocomplete="off" autocapitalize="off" enterkeyhint="search"><div class="tslist" id="tsList"></div></div>`;
  document.body.appendChild(d);
  const close = () => d.classList.remove('open');
  d.addEventListener('click', e => { if(e.target === d) close(); });
  document.getElementById('tsClose').onclick = close;
  document.addEventListener('keydown', e => { if(e.key === 'Escape') close(); });
}
function openTeamSheet(o){
  teamSheetInit();
  const d = document.getElementById('teamSheet'), list = document.getElementById('tsList'), q = document.getElementById('tsQ');
  document.getElementById('tsTitle').textContent = o.title || 'Escolha seu time';
  const draw = () => {
    const term = nrm(q.value);
    let html = o.allLabel && !term ? `<button class="tsrow all${!o.cur ? ' on' : ''}" data-v=""><span class="tsall">★</span><b>${esc(o.allLabel)}</b>${!o.cur ? '<i>✓</i>' : ''}</button>` : '';
    CATS_UI.forEach(c => {
      const ts = TEAMS.filter(t => t.categoria === c.cat && (!term || nrm(t.name).includes(term))).sort((x, y) => x.name.localeCompare(y.name, 'pt-BR'));
      if(!ts.length) return;
      html += `<div class="tscat">${esc(c.tab)}</div>` + ts.map(t => { const v = t.categoria + '|' + t.name; return `<button class="tsrow${o.cur === v ? ' on' : ''}" data-v="${esc(v)}">${crest(t)}<b>${esc(t.name)}</b>${o.cur === v ? '<i>✓</i>' : ''}</button>`; }).join('');
    });
    list.innerHTML = html || '<p class="empty">Nenhum time encontrado.</p>';
    list.querySelectorAll('[data-v]').forEach(b => b.onclick = () => { d.classList.remove('open'); o.onPick(b.dataset.v); });
  };
  q.value = ''; q.oninput = draw; draw();
  d.classList.add('open');
  setTimeout(() => { const on = list.querySelector('.tsrow.on'); if(on) list.scrollTop = Math.max(0, on.offsetTop - 80); }, 30);
}
const teamBtnHtml = (cur, id, ph, cls = '') => { const t = cur ? TEAMS.find(t => t.categoria + '|' + t.name === cur) : null; return `<button class="teambtn ${cls}" id="${id}" type="button">${t ? crest(t) : '<span class="tb-ico">★</span>'}<span class="tb-t"><b>${esc(t ? t.name : ph)}</b>${t ? `<small>${esc(catShort(t.categoria))}</small>` : ''}</span><i>${t ? 'Trocar' : 'Escolher'}</i></button>`; };
function teamOptions(sel){
  const opts = TEAMS.slice().sort((x, y) => x.name.localeCompare(y.name, 'pt-BR')).map(t => { const v = t.categoria + '|' + t.name; return `<option value="${esc(v)}"${sel === v ? ' selected' : ''}>${esc(t.name)} · ${esc(catShort(t.categoria))}</option>`; });
  return `<option value="">Escolha seu time…</option>` + opts.join('');
}
function myMatches(v){
  const [cat, name] = v.split('|');
  return MATCHES.filter(m => { if(m.categoria !== cat) return false; const s = ENG.sides(m); return s.A.label === name || s.B.label === name; }).sort(byTime);
}

// ---------- INÍCIO ----------
function renderCountdown(){
  const diff = EVENT_DATE - new Date();
  const el = document.getElementById('countRow');
  if(diff <= 0){ el.innerHTML = '<div><b>Hoje</b><span>é dia de rugby</span></div>'; return; }
  const days = Math.floor(diff / 86400000), hrs = Math.floor((diff % 86400000) / 3600000);
  el.innerHTML = `<div><b>${days}</b><span>${days === 1 ? 'dia' : 'dias'}</span></div><div><b>${hrs}</b><span>${hrs === 1 ? 'hora' : 'horas'}</span></div>`;
}
function lagBanner(){
  const el = document.getElementById('lagBox'); if(!el) return;
  const rows = Object.entries(FIELD_LAG || {}).filter(([f, v]) => v.shiftMin > 0).map(([f, v]) => `<div class="lagnote"><b>${fieldHtml(f)}: horários +${v.shiftMin} min</b><span>Os próximos jogos deste campo começam um pouco depois do previsto.</span></div>`);
  el.innerHTML = rows.join('');
}
// "em 35 min" / "em 1h20" quando o jogo é hoje e está perto
function etaText(m){
  if(!m || m.status !== 'agendado' || !m.data || !m.horario) return '';
  const d = DELAYS[m.id], hm = (d && d.delayMin > 0 && d.estimatedTs) ? null : m.horario;
  const t = new Date(m.data + 'T' + (hm || fmtHM(d.estimatedTs)) + ':00');
  const min = Math.round((t - new Date()) / 60000);
  if(isNaN(min) || min < 0 || min > 240) return '';
  if(min < 2) return 'começando';
  return min < 60 ? `em ${min} min` : `em ${Math.floor(min / 60)}h${min % 60 ? String(min % 60).padStart(2, '0') : ''}`;
}

// ---------- feed da Início: Ao vivo · Próximos · Resultados, em cartões que deslizam ----------
let feedSel = null, feedKey = '';
const FEED_TABS = { live:'Ao vivo', next:'Próximos', done:'Resultados' };
function feedCard(m, kind){
  const s = ENG.sides(m), slug = catSlug(m.categoria);
  const live = m.status === 'ao_vivo', done = m.status === 'encerrado', started = live || done;
  const d = DELAYS[m.id], late = !started && d && d.delayMin > 0 && d.estimatedTs;
  const decided = done && m.scoreA != null && m.scoreB != null && m.scoreA !== m.scoreB;
  const wa = decided ? m.scoreA > m.scoreB : null, wb = decided ? m.scoreB > m.scoreA : null;
  const eta = kind === 'next' && !late ? etaText(m) : '';
  const sub = late ? `<span class="late">prev. ${fmtHM(d.estimatedTs)}</span>` : (live && m.startedAt ? `início ${fmtHM(m.startedAt)}` : esc(DAY_NAME[m.data] || ''));
  const fk = normalizeCampo(m.campo);
  return `<article class="fc k-${slug}${live ? ' live' : ''}${done ? ' done' : ''}" data-mid="${esc(m.id)}" data-go="#/c/${slug}/jogos">
    <div class="fc-top"><span class="fc-cat">${esc(catShort(m.categoria))}</span><span class="fc-time">${esc(m.horario || '--:--')}</span></div>
    <div class="fc-sub">${statusTags(m)}<span>${sub}</span>${eta ? `<span class="eta">${eta}</span>` : ''}</div>
    <div class="fc-teams">${teamLine(s.A, scOf(m, started, 'A'), wa)}${teamLine(s.B, scOf(m, started, 'B'), wb)}</div>
    <div class="fc-foot"><span class="fl"><i class="fdot ${fk === 'Grand Stand' ? 'f1' : 'f2'}"></i>${fieldHtml(m.campo)}</span>${rot(m) ? `<span class="fc-rot">${esc(rot(m))}</span>` : ''}${isStream(m) ? tvTag(m) : ''}</div></article>`;
}
function renderFeed(){
  const sec = document.getElementById('feedSec'); if(!sec) return;
  const lists = {
    live: MATCHES.filter(m => m.status === 'ao_vivo').sort(byTime),
    next: MATCHES.filter(m => m.status === 'agendado').sort(byTime).slice(0, 8),
    done: MATCHES.filter(m => m.status === 'encerrado').sort((x, y) => byTime(y, x)).slice(0, 8)
  };
  const avail = Object.keys(lists).filter(k => lists[k].length);
  sec.style.display = avail.length ? '' : 'none';
  if(!avail.length) return;
  const tab = (feedSel && avail.includes(feedSel)) ? feedSel : avail[0];
  // com jogo ao vivo, o feed sobe para o topo (antes de "Meu time"); senão, fica logo depois
  const mineEl = document.getElementById('mine'), liveFirst = lists.live.length > 0 && !!mineEl;
  if(mineEl){
    // só mexe no DOM se a ordem mudou (mover o elemento zeraria a rolagem do carrossel)
    if(liveFirst){ if(mineEl.previousElementSibling !== sec) mineEl.before(sec); }
    else if(mineEl.nextElementSibling !== sec) mineEl.after(sec);
    // "Próximos jogos" (duoSec) fica sempre no topo; Meu time e o feed vêm depois
    sec.classList.remove('first'); mineEl.classList.remove('first');
  }
  const rail = document.getElementById('feedRail'), tabs = document.getElementById('feedTabs');
  document.getElementById('feedTitle').textContent = avail.length === 1 ? ({ live:'Ao vivo', next:'Próximos jogos', done:'Resultados' })[tab] : 'Jogos';
  tabs.style.display = avail.length > 1 ? '' : 'none';
  tabs.innerHTML = avail.map(k => `<button type="button" role="tab" aria-selected="${k === tab}" class="${k === tab ? 'on' : ''}${k === 'live' ? ' lv' : ''}" data-feed="${k}">${k === 'live' ? '<i class="dot live"></i>' : ''}${FEED_TABS[k]}<b>${k === 'live' ? lists.live.length : ''}</b></button>`).join('');
  const prev = rail.scrollLeft, same = feedKey === tab;
  const endLabel = tab === 'done' ? 'Todos os jogos' : 'Todos os horários';
  rail.className = 'feed' + (same ? '' : ' anim');
  rail.innerHTML = lists[tab].map(m => feedCard(m, tab)).join('') + (tab === 'live' ? '' : `<button type="button" class="fc end" data-go="#/horarios"><span>${endLabel}</span><i>→</i><small>os dois campos lado a lado</small></button>`);
  rail.scrollLeft = same ? prev : 0;
  feedKey = tab;
  feedBar();
}
function feedBar(){
  const rail = document.getElementById('feedRail'), bar = document.getElementById('feedBar'); if(!rail || !bar) return;
  const sw = rail.scrollWidth, cw = rail.clientWidth;
  if(sw <= cw + 4){ bar.style.visibility = 'hidden'; return; }
  bar.style.visibility = '';
  const i = bar.firstElementChild, w = cw / sw * 100;
  i.style.width = w + '%'; i.style.left = (rail.scrollLeft / sw * 100) + '%';
}
// "Próximos jogos": os 2 próximos de cada campo lado a lado (e o jogo que está rolando), com previsão de horário
function nxCell(m, showDay){
  const s = ENG.sides(m), live = m.status === 'ao_vivo', d = DELAYS[m.id];
  const late = !live && d && d.delayMin > 0 && d.estimatedTs;
  const t = live ? (m.startedAt ? fmtHM(m.startedAt) : (m.horario || '--:--')) : (late ? fmtHM(d.estimatedTs) : (m.horario || '--:--'));
  const sub = live ? '<small class="nx-own">início</small>' : (late ? `<small class="nx-own">tab. ${esc(m.horario)}</small>` : '');
  return `<div class="hc nx k-${catSlug(m.categoria)}${live ? ' live' : ''}" data-mid="${esc(m.id)}" data-go="#/c/${catSlug(m.categoria)}/jogos">
    <div class="nx-t"><b class="nx-h${late ? ' late' : ''}">${esc(t)}</b>${sub}${showDay ? `<span class="nx-d">${esc(DAY_NAME[m.data] || '')}</span>` : ''}</div>
    <div class="hm"><span class="ctag">${esc(catShort(m.categoria))}</span>${statusTags(m)}</div>
    ${rot(m) ? `<div class="hp">${esc(rot(m))}</div>` : ''}
    ${teamLine(s.A, live ? scOf(m, true, 'A') : null, null)}${teamLine(s.B, live ? scOf(m, true, 'B') : null, null)}${isStream(m) ? tvTag(m) : ''}</div>`;
}
function renderDuo(){
  const sec = document.getElementById('duoSec'); if(!sec) return;
  sec.style.display = MATCHES.length ? '' : 'none';
  if(!MATCHES.length) return;
  const up = MATCHES.filter(m => m.status === 'ao_vivo' || m.status === 'agendado').sort(byTime);
  const per = FIELDS.map(f => {
    const l = up.filter(x => normalizeCampo(x.campo) === f);
    return { f, games:[...l.filter(x => x.status === 'ao_vivo').slice(0, 1), ...l.filter(x => x.status === 'agendado').slice(0, 2)] };
  });
  const days = new Set(per.flatMap(p => p.games.map(m => m.data)));
  const col = ({ f, games }) => {
    const n = f === 'Grand Stand' ? 1 : 2;
    return `<div class="nxc"><div class="nxc-h"><i class="fdot f${n}"></i><span>${esc(FIELD_NAME[f])} <small>(Campo ${n})</small></span></div>${games.length ? games.map(m => nxCell(m, days.size > 1)).join('') : '<div class="nx-none">Sem jogos pela frente</div>'}</div>`;
  };
  sec.innerHTML = `<div class="sechead sm"><h2>Próximos jogos</h2><button class="linkbtn" data-go="#/horarios" aria-label="Ver os horários completos">Ver tudo →</button></div>
    <div class="nxs">${per.map(col).join('')}</div>`;
}

function renderInicio(){
  renderCountdown();
  lagBanner();
  const mine = document.getElementById('mine');
  if(mine){
    const cur = getMyTeam(), t = cur ? TEAMS.find(x => x.categoria + '|' + x.name === cur) : null;
    if(!t){
      mine.innerHTML = `<div class="sechead sm"><h2>Meu time</h2></div>
        <button class="mycta" id="mineSel" type="button"><span class="tb-ico">★</span><span class="tb-t"><b>Escolha seu time</b><small>seus jogos e horários em um toque</small></span><i>Escolher</i></button>`;
    } else {
      const ms = myMatches(cur), up = ms.filter(m => m.status !== 'encerrado'), dn = ms.filter(m => m.status === 'encerrado');
      const nx = up[0];
      let spot = '<p class="empty small">Sem jogos pela frente por enquanto.</p>';
      if(nx){
        const s = ENG.sides(nx), eta = etaText(nx), liveNow = nx.status === 'ao_vivo';
        spot = `<div class="mine-spot k-${catSlug(nx.categoria)}" data-mid="${esc(nx.id)}">
          <div class="ms-top"><span class="eyebrow">${liveNow ? 'Jogando agora' : 'Seu próximo jogo'}</span>${eta ? `<span class="eta">${eta}</span>` : ''}</div>
          <div class="ms-when"><b>${esc(nx.horario || '')}</b><span>${esc(DAY_LONG[nx.data] || '')}</span></div>
          <div class="ms-vs">${sideHtml(s.A)}<div class="sc x">vs</div>${sideHtml(s.B, true)}</div>
          <div class="ms-foot"><span class="fl"><i class="fdot ${normalizeCampo(nx.campo) === 'Grand Stand' ? 'f1' : 'f2'}"></i>${fieldHtml(nx.campo)}</span>${rot(nx) ? `<span class="sep">·</span><span>${esc(rot(nx))}</span>` : ''}</div></div>`;
      }
      const rest = up.slice(1, 4), last = dn.slice(-1);
      mine.innerHTML = `<div class="sechead sm"><h2>Meu time</h2><button class="linkbtn" id="mineSel" type="button">Trocar</button></div>
        <div class="mine-id" data-team="${esc(cur)}" role="link" tabindex="0">${crest(t)}<div><b>${esc(t.name)}</b><small>${esc(catShort(t.categoria))}${t.grupo ? ' · Grupo ' + esc(t.grupo) : ''}</small></div><i>Ver time →</i></div>
        ${spot}
        ${rest.length || last.length ? `<div class="mlist mine-more">${rest.map(m => matchRow(m, { day:true })).join('')}${last.map(m => matchRow(m, { day:true })).join('')}</div>` : ''}
        ${up.length > 4 ? `<button class="linkbtn more" data-team="${esc(cur)}">Todos os jogos do ${esc(t.name)} →</button>` : ''}`;
    }
    document.getElementById('mineSel').onclick = () => openTeamSheet({ cur: cur, allLabel: cur ? 'Limpar meu time' : '', onPick: v => { setMyTeam(v); filters.agTeam = null; renderInicio(); } });
  }
  renderFeed();
  renderDuo();

  document.getElementById('catGrid').innerHTML = CATS_UI.map(c => {
    const n = TEAMS.filter(t => t.categoria === c.cat).length;
    const days = [...new Set(MATCHES.filter(m => m.categoria === c.cat).map(m => DAY_NAME[m.data]))];
    const dias = days.length === 2 ? 'sáb e dom' : (days[0] ? (days[0] === 'Sáb' ? 'sábado' : 'domingo') : '');
    const cr = TEAMS.filter(t => t.categoria === c.cat && t.logoUrl).slice(0, 5).map(t => crest(t)).join('');
    return `<button class="catcard cc-${c.slug}" data-go="#/c/${c.slug}/grupos"><div class="cc-top"><h3>${c.l1}<span>${c.l2}</span></h3><i class="cc-arrow">→</i></div><div class="cc-crests">${cr}</div><p>${n} times${dias ? ' · ' + dias : ''}</p></button>`;
  }).join('');
}

// ---------- filtros: dia em controle segmentado + pílulas (time, categoria, campo) ----------
const CHEV = '<svg class="chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg>';
function daySeg(cur, attr){
  return `<div class="seg2" role="group" aria-label="Dia">${[['2026-12-12', 'Sáb 12/12'], ['2026-12-13', 'Dom 13/12'], ['all', 'Os dois dias']].map(([v, l]) => `<button type="button" class="${cur === v ? 'on' : ''}" ${attr}="${v}">${l}</button>`).join('')}</div>`;
}
function pillSel(allLabel, cur, opts, attr, short){
  const on = cur !== 'all', hit = opts.find(o => o[0] === cur);
  return `<label class="pill${on ? ' on' : ''}"><span>${esc(on && hit ? hit[1] : short)}</span>${CHEV}<select ${attr} aria-label="${esc(allLabel)}"><option value="all">${esc(allLabel)}</option>${opts.map(o => `<option value="${esc(o[0])}"${o[0] === cur ? ' selected' : ''}>${esc(o[1])}</option>`).join('')}</select></label>`;
}
function teamPill(cur, id){
  const t = cur ? TEAMS.find(x => x.categoria + '|' + x.name === cur) : null;
  return `<button class="pill team${t ? ' on' : ''}" id="${id}" type="button">${t ? crest(t) : '<i class="pi">★</i>'}<span>${t ? esc(t.name) : 'Time'}</span>${CHEV}</button>`;
}
const LEGEND = () => `<div class="legend noprint" aria-label="Cores das categorias">${CATS_UI.filter(c => !['f15', 'm13'].includes(c.slug)).map(c => `<span class="k-${c.slug}"><i></i>${esc(c.slug === 'm17' ? 'Juvenis' : c.tab)}</span>`).join('')}</div>`;

// ---------- AGENDA ----------
function dayEnd(day){
  const ms = MATCHES.filter(m => m.data === day && m.horario); if(!ms.length) return '';
  const mx = Math.max(...ms.map(m => { const [h, mi] = m.horario.split(':').map(Number); return h * 60 + mi + (m.categoria === 'Vets' ? 25 : 20); }));
  return String(Math.floor(mx / 60)).padStart(2, '0') + ':' + String(mx % 60).padStart(2, '0');
}
function renderAgendaRules(){
  const el = document.getElementById('agendaRules'), el2 = document.getElementById('horRules'); if(!el && !el2) return;
  const html = `<details class="rules-box"><summary>Como montamos o cronograma</summary><ul>
    <li><b>Duração:</b> 20 minutos por jogo de sevens e 25 minutos por jogo do Vets (10 a side), do início de um jogo ao início do próximo no mesmo campo.</li>
    <li><b>Descanso:</b> nenhum time entra em campo com menos de 60 minutos de descanso entre o fim de um jogo e o começo do seguinte. Isso vale também entre as fases: quem avança ou cai (oitavas, quartas, semifinais) só volta a jogar depois dos 60 minutos. Testamos o cronograma contra 3.000 combinações de resultados.</li>
    <li><b>Exceção, Universitário:</b> com 6 times, dois triangulares e 12 jogos no domingo, alguns times voltam a campo com 40 minutos de descanso (por exemplo, nas últimas rodadas do Ouro e do Prata). É a única categoria com essa exceção.</li>
    <li><b>Sem choque:</b> nenhum time joga duas partidas ao mesmo tempo, nem em campos diferentes.</li>
    <li><b>Sem buracos:</b> cada campo joga em sequência, sem intervalos vazios entre os jogos.</li>
    <li><b>Pausa:</b> no sábado, cada campo para 30 minutos por volta do meio-dia. No domingo não há pausa, porque são muitos times, categorias e jogos.</li>
    <li><b>Campos:</b> os cabeças de chave (SPAC, Cruzeirinho, Golden Caps e Cansaders no Masculino; SPAC e PSP no Vets) jogam os jogos de grupo no Main Ground. No domingo, todas as semifinais, finais e disputas de 3º lugar também são no Main Ground.</li>
    <li><b>Domingo no Main Ground:</b> os 15 últimos jogos do campo são só os decisivos: todas as semifinais, finais e disputas de 3º lugar do Masculino, o 3º lugar e a final do Feminino e o primeiro jogo do Ouro do Universitário (13:00). Antes disso entram as quartas do Ouro, jogos do Feminino e poucos jogos do Universitário e do Juvenil. O resto fica no Lions Field. O dia fecha com a final do Masculino Ouro.</li>
    <li><b>Time da casa:</b> o SPAC Rugby (Masculino Adulto) joga seus dois jogos de grupo no Main Ground, o primeiro no fim da manhã e o segundo no começo da tarde.</li>
    <li><b>Primeiro jogo:</b> os campos abrem às 08:00 e ninguém espera mais de cerca de 3h pelo primeiro jogo.</li>
    <li><b>Tabelas automáticas:</b> a classificação sai sozinha pelos placares. A classificação segue pontos, depois vitórias, depois saldo de pontos; o que sobrar de empate sai por pontos marcados, confronto direto e, por fim, pela ordem do sorteio. Se as oitavas colocarem dois times do mesmo grupo frente a frente, a chave se ajusta sozinha com a menor troca possível.</li>
    <li><b>Atrasos:</b> se um jogo atrasar, os horários previstos dos seguintes no mesmo campo são atualizados aqui, e a organização pode encurtar a pausa.</li>
    <li><b>Fim:</b> os dois dias terminam até as 17:00. Previsão: sábado ${dayEnd('2026-12-12')} e domingo ${dayEnd('2026-12-13')}.</li></ul></details>`;
  if(el) el.innerHTML = html; if(el2) el2.innerHTML = html;
}
function agendaRowsFlat(){
  return MATCHES.slice().sort(byTime).map(m => {
    const s = ENG.sides(m);
    const placar = (m.status === 'agendado' || m.semPlacar) ? '' : (m.scoreA ?? 0) + ' x ' + (m.scoreB ?? 0);
    const st = (m.semPlacar && m.status === 'ao_vivo') ? 'Jogo iniciado' : ({ agendado:'', ao_vivo:'Ao vivo', encerrado:'Encerrado' }[m.status] ?? '');
    return [DAY_LONG[m.data] || m.data, m.horario || '', fieldName(m.campo), catShort(m.categoria), rot(m), s.A.label, s.B.label, placar, st, FIELD_NUM[normalizeCampo(m.campo)] || ''];
  });
}
function downloadAgenda(){
  const head = ['Dia','Horário','Campo','Categoria','Fase','Time A','Time B','Placar','Situação'];
  const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const csv = '\ufeffsep=;\r\n' + [head, ...agendaRowsFlat()].map(r => r.map(q).join(';')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type:'text/csv;charset=utf-8' }));
  const l = document.createElement('a'); l.href = url; l.download = 'SPAC-Lions-SVNS-2026-agenda-completa.csv';
  document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const CAT_TINT = { 'Masculino':'#bcd0ec', 'Vets +35':'#dcebf9', 'Feminino':'#f6d3d3', 'Universitário':'#d7ecd9', 'M17':'#e2daf3', 'F15':'#fbe0ec', 'M13':'#fcf0c6' };
// nome da fase para a imagem da agenda: só jogos de mata-mata (grupos ficam em branco)
function phaseLabel(r){
  const s = String(r || '');
  if(/^Grupo |^Rodada |^Jogo \d+$/.test(s) || /^Jogo \d+ ?\(/.test(s)) return '';
  if(/^Oitavas/.test(s)) return 'Oitavas de final';
  let m;
  if((m = /^(Ouro|Prata|Bronze|Shield) · Quarta/.exec(s))) return m[1] + ' · Quarta de final';
  if((m = /^(Ouro|Prata|Bronze) · Semifinal/.exec(s))) return m[1] + ' · Semifinal';
  if((m = /^(Ouro|Prata|Bronze) · Final/.exec(s))) return m[1] + ' · Final';
  if((m = /^(Ouro|Prata|Bronze) · 3º lugar/.exec(s))) return m[1] + ' · 3º lugar';
  if(/^Shield · Rodada/.test(s)) return s;
  if(/^14º × 15º/.test(s)) return 'Shield · 14º × 15º';
  if(/^Semifinal/.test(s)) return 'Semifinal';
  if(/^Final/.test(s)) return 'Final';
  if(/^Disputa de 3º/.test(s) || /^3º lugar/.test(s)) return '3º lugar';
  if(/^5º lugar/.test(s)) return '5º lugar';
  return '';
}
function saveAgendaJpeg(){
  const rows = agendaRowsFlat(); if(!rows.length) return;
  const F = 'Helvetica, Arial, sans-serif';
  const PW = 595, M = 28, GAP = 14, CW = (PW - 2 * M - GAP) / 2, TW = 36, BASE = 30, EXTRA = 13;
  const LONG = { M17:'Juvenil M17', F15:'Juvenil F15', M13:'Juvenil M13' }, lg = k => LONG[k] || k;
  const days = ['Sábado 12/12', 'Domingo 13/12'], fields = [['Main Ground', 'Campo 1'], ['Lions Field', 'Campo 2']];
  const ms = document.createElement('canvas').getContext('2d');
  const wd = (t, font) => { ms.font = font; return ms.measureText(t).width; };
  // um jogo = uma linha; confronto quebra em 2 linhas só se não couber, nada é cortado
  const mk = r => {
    const sw = r[7] ? wd(r[7], '700 9px ' + F) + 12 : 0, maxw = CW - TW - 14 - sw, t = r[5] + '  x  ' + r[6];
    let ls = [r[5], 'x  ' + r[6]], sz = 8.6;
    for(const s of [9, 8.6, 8.2, 7.8]) if(wd(t, '400 ' + s + 'px ' + F) <= maxw){ ls = [t]; sz = s; break; }
    return { r, ls, sz, h: BASE + (ls.length > 1 ? EXTRA : 0) };
  };
  const blocks = days.map(d => {
    const L = rows.filter(r => r[0] === d);
    const cols = fields.map(([fn, fc]) => { const lst = L.filter(r => r[2] === fn).map(mk); return { fn, fc, lst, ht: lst.reduce((s, o) => s + o.h, 0) }; });
    return { d, n: L.length, cols, ht: Math.max(...cols.map(c => c.ht)) };
  }).filter(b => b.n);
  const cats = Object.keys(CAT_TINT).filter(k => rows.some(r => r[3] === k));
  const HEAD = 62, FOOT = 46;
  const H = Math.ceil(M + HEAD + blocks.reduce((s, b) => s + 82 + b.ht, 0) + FOOT);
  const S = Math.min(3, Math.sqrt(14e6 / (PW * H)));
  const c = document.createElement('canvas'); c.width = Math.round(PW * S); c.height = Math.round(H * S);
  const x = c.getContext('2d'); x.scale(S, S); x.textBaseline = 'alphabetic';
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, PW, H);
  const txt = (t, px, y, font, color, al) => { x.font = font; x.fillStyle = color; x.textAlign = al || 'left'; x.fillText(t, px, y); x.textAlign = 'left'; };
  // cabeçalho + legenda
  let y = M + 22;
  txt('SPAC Lions SVNS 2026', M, y, '700 22px ' + F, '#111');
  txt('Tabela de jogos', PW - M, y, '400 10px ' + F, '#777', 'right');
  y += 24; let lx = M;
  cats.forEach(k => { x.fillStyle = CAT_TINT[k]; x.fillRect(lx, y - 8.7, 11, 11); txt(lg(k), lx + 15, y, '400 8.2px ' + F, '#444'); lx += 15 + wd(lg(k), '400 8.2px ' + F) + 14; });
  y = M + HEAD;
  blocks.forEach(b => {
    x.fillStyle = '#111'; x.fillRect(M, y, PW - 2 * M, 1.6);
    const dt = b.d.toUpperCase(); txt(dt, M, y + 26, '700 17px ' + F, '#111');
    txt(b.n + ' jogos · 2 campos', M + wd(dt, '700 17px ' + F) + 10, y + 25.5, '400 9px ' + F, '#777');
    b.cols.forEach((col, ci) => {
      const x0 = M + ci * (CW + GAP), hy = y + 50;
      txt(col.fn.toUpperCase(), x0, hy, '700 12.5px ' + F, '#111');
      txt('(' + col.fc + ')', x0 + wd(col.fn.toUpperCase(), '700 12.5px ' + F) + 6, hy, '400 8px ' + F, '#8d8d8d');
      txt(col.lst.length + ' jogos', x0 + CW, hy, '400 8.2px ' + F, '#777', 'right');
      x.fillStyle = '#111'; x.fillRect(x0, y + 56, CW, 1);
      let ry = y + 60;
      col.lst.forEach(o => {
        const r = o.r, tx = x0 + TW + 8;
        x.fillStyle = CAT_TINT[r[3]] || '#f4f4f4'; x.fillRect(x0, ry + 1.5, CW, o.h - 3);
        txt(r[1], x0 + 6, ry + o.h / 2 + 4, '700 11px ' + F, '#111');
        const cat = lg(r[3]); txt(cat, tx, ry + 11, '400 7.4px ' + F, '#444');
        const ph = phaseLabel(r[4]);
        if(ph){
          const px0 = tx + wd(cat, '400 7.4px ' + F) + 3, room = x0 + CW - 6 - px0; let ps = 7.8;
          while(ps > 6.2 && wd('· ' + ph, '700 ' + ps + 'px ' + F) > room) ps -= 0.2;
          txt('· ' + ph, px0, ry + 11, '700 ' + ps + 'px ' + F, '#111');
        }
        o.ls.forEach((ln, i) => txt(ln, tx, ry + 22.5 + i * 10.5, '400 ' + o.sz + 'px ' + F, '#111'));
        if(r[7]) txt(r[7], x0 + CW - 8, ry + 22.5, '700 9px ' + F, r[8] === 'Ao vivo' ? '#c0392b' : '#111', 'right');
        ry += o.h;
      });
    });
    y += 82 + b.ht;
  });
  txt('Horários previstos (jogos de 20 min; Vets 25 min). Nos mata-matas, os times são definidos conforme os resultados.', M, H - 26, '400 7.6px ' + F, '#777');
  txt('Horários e placares atualizados em tempo real: spac-lions-site.vercel.app', M, H - 14, '400 7.6px ' + F, '#777');
  c.toBlob(b => {
    const url = URL.createObjectURL(b);
    const l = document.createElement('a'); l.href = url; l.download = 'SPAC-Lions-SVNS-2026-tabela-de-jogos.jpg';
    document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
  }, 'image/jpeg', 0.92);
}
function renderAgenda(){
  renderAgendaRules();
  const sv = document.getElementById('agendaJpg'); if(sv) sv.onclick = saveAgendaJpeg;
  const dl = document.getElementById('agendaDl'); if(dl) dl.onclick = downloadAgenda;
  const f = document.getElementById('agendaFilters');
  const catOpts = CATS_UI.map(c => [c.cat, c.tab]), campoOpts = FIELDS.map(x => [x, FIELD_NAME[x]]);
  f.innerHTML = daySeg(filters.agDay, 'data-day') +
    `<div class="pills">${teamPill(agTeamVal(), 'agTeamBtn')}${pillSel('Todas as categorias', filters.agCat, catOpts, 'data-fs="agCat"', 'Categoria')}${pillSel('Os dois campos', filters.agCampo, campoOpts, 'data-fs="agCampo"', 'Campo')}</div>`;
  f.querySelectorAll('[data-day]').forEach(b => b.onclick = () => { filters.agDay = b.dataset.day; renderAgenda(); });
  f.querySelectorAll('[data-fs]').forEach(s => s.onchange = () => { filters[s.dataset.fs] = s.value; renderAgenda(); });
  document.getElementById('agTeamBtn').onclick = () => openTeamSheet({ title:'Filtrar por time', cur:agTeamVal(), allLabel:'Todos os times', onPick: v => { filters.agTeam = v; renderAgenda(); } });

  let list = MATCHES.slice();
  if(filters.agDay !== 'all') list = list.filter(m => m.data === filters.agDay);
  if(filters.agCat !== 'all') list = list.filter(m => m.categoria === filters.agCat);
  if(filters.agCampo !== 'all') list = list.filter(m => normalizeCampo(m.campo) === filters.agCampo);
  if(agTeamVal()){ const ids = new Set(myMatches(agTeamVal()).map(m => m.id)); list = list.filter(m => ids.has(m.id)); }
  list.sort(byTime);
  const active = filters.agDay !== 'all' || filters.agCat !== 'all' || filters.agCampo !== 'all' || !!agTeamVal();
  document.getElementById('agendaSum').innerHTML = `<span><b>${list.length}</b> ${list.length === 1 ? 'jogo' : 'jogos'}${active ? ' com os filtros' : ''}</span>${active ? '<button class="linkbtn" id="agClear" type="button">Limpar filtros</button>' : LEGEND()}`;
  const clr = document.getElementById('agClear');
  if(clr) clr.onclick = () => { filters.agDay = 'all'; filters.agCat = 'all'; filters.agCampo = 'all'; filters.agTeam = ''; renderAgenda(); };
  let last = null, html = '';
  list.forEach(m => {
    if(m.data !== last){ last = m.data; html += `<tr class="dh"><td colspan="5">${DAY_LONG[m.data] || m.data}</td></tr>`; }
    const s = ENG.sides(m), d = DELAYS[m.id];
    const started = m.status !== 'agendado', decided = m.status === 'encerrado' && m.scoreA != null && m.scoreB != null && m.scoreA !== m.scoreB;
    const h = (m.status === 'agendado' && d && d.delayMin > 0 && d.estimatedTs) ? `${esc(m.horario)}<small class="late">prev. ${fmtHM(d.estimatedTs)}</small>` : esc(m.horario || '--:--');
    const fk = normalizeCampo(m.campo), fl = `<span class="fl"><i class="fdot ${fk === 'Grand Stand' ? 'f1' : 'f2'}"></i>${fieldHtml(m.campo)}</span>`;
    html += `<tr class="k-${catSlug(m.categoria)}${m.status === 'ao_vivo' ? ' live' : ''}" data-mid="${esc(m.id)}"><td class="h">${h}${statusTags(m)}</td>
      <td class="f">${fl}${tvTag(m)}</td><td class="c"><span class="ctag">${esc(catShort(m.categoria))}</span>${rot(m) ? ' · ' + esc(rot(m)) : ''}</td>
      <td class="g"><div class="teams">${teamLine(s.A, scOf(m, started, 'A'), decided ? m.scoreA > m.scoreB : null)}${teamLine(s.B, scOf(m, started, 'B'), decided ? m.scoreB > m.scoreA : null)}</div></td>
      <td class="x">${statusTags(m)}<span class="ctag">${esc(catShort(m.categoria))}</span>${rot(m) ? `<span>${esc(rot(m))}</span>` : ''}${fl}${tvTag(m)}</td></tr>`;
  });
  NOW_LIST = list;
  document.getElementById('agendaBody').innerHTML = html || '<tr><td colspan="5" class="empty">Nenhum jogo com esses filtros.</td></tr>';
}

// ---------- CATEGORIA ----------
function groupCard(title, rows, played){
  return `<div class="gcard"><h3>${title}</h3><table class="tbl"><tr><th>Time</th><th>J</th><th>V</th><th>E</th><th>D</th><th>Sld</th><th>Pts</th></tr>
    ${rows.map((r, i) => `<tr class="${r.team.name === 'SPAC' ? 'home' : ''}"><td class="n"><div class="lk" data-team="${esc(r.team.categoria + '|' + r.team.name)}"><span class="pos">${played ? i + 1 : '·'}</span>${crest(r.team)}<span>${esc(r.team.name)}</span></div></td>
    <td>${r.j}</td><td>${r.v}</td><td>${r.e}</td><td>${r.d}</td><td>${r.saldo > 0 ? '+' : ''}${r.saldo}</td><td class="p">${r.pts}</td></tr>`).join('')}</table></div>`;
}
function stageBlock(cls, title, ms){
  if(!ms.length) return '';
  return `<div class="stage ${cls}${title ? '' : ' plain'}">${title ? `<h3>${title}</h3>` : ''}<div class="mlist">${ms.map(m => matchRow(m, { field:true, day:true })).join('')}</div></div>`;
}
function champBox(label, m){
  const w = winnerOf(m);
  return w ? `<div class="champ">${crest(w)}<div><span class="eyebrow">${label}</span><b>${esc(w.name)}</b></div></div>` : '';
}
function champTeam(label, team){
  return team ? `<div class="champ">${crest(team)}<div><span class="eyebrow">${label}</span><b>${esc(team.name)}</b></div></div>` : '';
}
function renderGroups(c){
  const cat = c.cat;
  const t = ENG.tables(cat);
  const keys = Object.keys(t.groups);
  const ms = MATCHES.filter(m => m.categoria === cat);
  const nonGroup = ms.filter(m => m.fase !== 'grupo' || /^MA-EX$/.test(m.key || '')).sort(byTime);
  let html = '';
  if(c.slug === 'm17' || c.slug === 'f15'){
    const s = ENG.series(cat);
    if(!s) return '<p class="empty">Série ainda não cadastrada.</p>';
    const A = { team:s.A, label:s.A ? s.A.name : '—' }, B = { team:s.B, label:s.B ? s.B.name : '—' };
    const w = s.decided ? `<div class="champ">${crest(s.winner)}<div><span class="eyebrow">Campeão da série</span><b>${esc(s.winner.name)}</b></div></div>` : '';
    return w + `<div class="series">${sideHtml(A)}<div class="w">${s.wins.a} – ${s.wins.b}<small>3 jogos</small></div>${sideHtml(B, true)}</div>
      <div class="stage"><h3>Jogos da série</h3><div class="mlist">${s.games.filter(g => MATCHES.includes(g) || !g.cond).map(g => matchRow(MATCHES.find(x => x.id === g.id) || g, {})).join('')}</div></div>`;
  }
  if(c.slug === 'masculino'){
    html += champBox('Campeão do Ouro', ms.find(m => m.key === 'MA-OF')) + champBox('Campeão da Prata', ms.find(m => m.key === 'MA-PF')) + champBox('Campeão do Bronze', ms.find(m => m.key === 'MA-BF'));
  } else if(c.slug === 'feminino'){ html += champBox('Campeã', ms.find(m => m.key === 'FA-F')); }
  else if(c.slug === 'vets'){ html += champBox('Campeão', ms.find(m => m.key === 'VE-F')); }
  else if(c.slug === 'universitario'){ const o = ENG.triangular(cat, 'ouro'), p = ENG.triangular(cat, 'prata'); html += champTeam('Campeão do Ouro', o && o.champion) + champTeam('Campeão da Prata', p && p.champion); }

  if(keys.length === 0 || keys.every(k => !t.groups[k].length)) return html + '<p class="empty">Nenhum time cadastrado nessa categoria ainda.</p>';
  const multi = keys.length > 1;
  html += `<div class="sec"><p class="gcap">Vitória 3 · Empate 2 · Derrota 1</p>
    <div class="groups">${keys.map(k => groupCard(multi ? `<small>GRUPO</small><em>${k}</em>` : 'Tabela', t.groups[k], t.done > 0)).join('')}</div></div>`;

  if(c.slug === 'masculino'){
    const r = ENG.ranking(cat);
    const played = t.done > 0;
    html += `<div class="sec"><div class="sechead sm"><h2>Ranking único</h2><span class="sub">${r.locked ? '🔒 travado' : t.complete ? 'definido' : 'parcial'}</span></div>`;
    if(!played) html += '<p class="empty">O ranking dos 15 times aparece assim que os primeiros jogos de grupo terminarem. Os 3 primeiros vão direto às quartas do Ouro; do 4º ao 13º jogam as oitavas; 14º e 15º vão ao Shield.</p>';
    else html += `<div class="rank"><table class="tbl"><tr><th>Time</th><th>Pts</th><th>Sld</th><th>PM</th><th style="text-align:left">Destino</th></tr>
      ${r.list.map(x => { const z = x.pos <= 3 ? ['ouro', 'Ouro direto'] : x.pos <= 13 ? ['oit', 'Oitavas'] : ['sh', 'Shield']; return `<tr><td class="n"><div class="lk" data-team="${esc(x.team.categoria + '|' + x.team.name)}"><span class="pos">${x.pos}</span>${crest(x.team)}<span>${esc(x.team.name)}</span></div></td><td class="p">${x.pts}</td><td>${x.saldo > 0 ? '+' : ''}${x.saldo}</td><td>${x.pf}</td><td style="text-align:left"><span class="chipz ${z[0]}">${z[1]}</span></td></tr>`; }).join('')}</table></div>
      <p class="note">Desempate: vitórias, saldo de pontos (sem limite por jogo), pontos marcados, confronto direto e ordem do sorteio. ${r.locked ? 'Ranking travado pela organização: não muda mais.' : t.complete ? 'Tudo é calculado sozinho.' : 'O ranking só vale depois dos 15 jogos de grupo.'}</p>`;
    html += '</div>';
  }

  if(c.slug === 'universitario'){
    const tri = (k, nome) => {
      const T = ENG.triangular(cat, k);
      if(!T) return '';
      return T.ready ? groupCard(`<small>TAÇA</small>${nome}`, T.rows, T.done > 0)
        : `<div class="gcard"><h3><small>TAÇA</small>${nome}</h3><p class="empty">Os 3 times entram aqui quando os grupos terminarem.</p></div>`;
    };
    html += `<div class="sec"><div class="sechead sm"><h2>Fase final</h2><span class="sub">dois triangulares · os times entram sozinhos</span></div>
      <p class="gcap">Ouro: 1º de cada grupo e o melhor 2º. Prata: o pior 2º e o 3º de cada grupo.</p>
      <div class="groups">${tri('ouro', 'Ouro')}${tri('prata', 'Prata')}</div>
      <div class="stages tri">${stageBlock('ouro', 'Ouro', nonGroup.filter(m => m.fase === 'ouro'))}${stageBlock('prata', 'Prata', nonGroup.filter(m => m.fase === 'prata'))}</div></div>`;
  }
  if(nonGroup.length && c.slug !== 'universitario'){
    const pick = f => nonGroup.filter(f);
    let stages = '';
    if(c.slug === 'masculino'){
      const tag = m => /^Ouro/.test(m.rotulo) ? 'ouro' : /^Prata/.test(m.rotulo) ? 'prata' : /^Bronze/.test(m.rotulo) ? 'bronze' : (m.fase === 'oitavas' ? 'oit' : 'shield');
      stages = stageBlock('oit', 'Oitavas · sábado', pick(m => tag(m) === 'oit')) + stageBlock('ouro', 'Ouro', pick(m => tag(m) === 'ouro')) +
        stageBlock('prata', 'Prata', pick(m => tag(m) === 'prata')) + stageBlock('bronze', 'Bronze', pick(m => tag(m) === 'bronze')) +
        stageBlock('shield', 'Shield', pick(m => tag(m) === 'shield'));
    } else {
      stages = stageBlock('ouro', '', nonGroup);
    }
    html += `<div class="sec"><div class="sechead sm"><h2>Fase final</h2><span class="sub">os times entram sozinhos conforme os resultados</span></div><div class="stages">${stages}</div></div>`;
  }
  return html;
}
function renderCronoCat(c){
  const ms = MATCHES.filter(m => m.categoria === c.cat).sort(byTime);
  if(!ms.length) return '<p class="empty">Os jogos desta categoria aparecem aqui.</p>';
  let last = null, html = '';
  ms.forEach(m => { if(m.data !== last){ last = m.data; html += `<div class="dayhead">${DAY_LONG[m.data] || m.data}</div>`; } html += matchRow(m, {}); });
  return `<div class="mlist">${html}</div>`;
}
// ---------- CHAVEAMENTO (mata-mata visual) ----------
// Cada "taça" vira uma chave: as folhas são os primeiros jogos e cada rodada seguinte fica no meio dos jogos
// que a alimentam (referências @w:). Perdedores (@l:) e 3º/5º lugar ficam abaixo da final. Categorias sem
// chave de verdade (triangulares, série) viram uma lista por taça.
const BK_CARD_H = 86, BK_SLOT = 100, BK_COL_W = 224, BK_GAP = 38;
function bkTaca(m){
  const r = String(m.rotulo || '');
  const mm = r.match(/^(Ouro|Prata|Bronze|Shield)\b/i);
  if(mm) return mm[1][0].toUpperCase() + mm[1].slice(1).toLowerCase();
  if(m.fase === 'oitavas') return 'Ouro';
  if(m.fase === 'shield') return 'Shield';
  if(m.fase === 'ouro') return 'Ouro';
  if(m.fase === 'prata') return 'Prata';
  return 'Fase final';
}
const BK_FASE = { oitavas:'Oitavas', quartas:'Quartas', semi:'Semifinais', final:'Final', terceiro:'Final' };
function bkCard(m, x, y){
  const s = ENG.sides(m);
  const live = m.status === 'ao_vivo', done = m.status === 'encerrado', started = live || done;
  const decided = done && m.scoreA != null && m.scoreB != null && m.scoreA !== m.scoreB;
  const wa = decided ? m.scoreA > m.scoreB : null, wb = decided ? m.scoreB > m.scoreA : null;
  const d = DELAYS[m.id];
  const hora = (m.status === 'agendado' && d && d.delayMin > 0 && d.estimatedTs) ? fmtHM(d.estimatedTs) : (m.horario || '--:--');
  const fk = normalizeCampo(m.campo);
  const lab = rot(m).replace(/^(Ouro|Prata|Bronze|Shield)\s*·\s*/i, '');
  const st = live ? (m.semPlacar ? 'iniciado' : 'ao vivo') : '';
  return `<div class="bkc${live ? ' live' : ''}${done ? ' done' : ''}" style="left:${x}px;top:${y}px" data-mid="${esc(m.id)}">
    <div class="bkh"><span>${esc(DAY_NAME[m.data] || '')} ${esc(hora)}</span><span class="bkf"><i class="fdot ${fk === 'Grand Stand' ? 'f1' : 'f2'}"></i>${fk === 'Grand Stand' ? 'Main' : 'Lions'}</span></div>
    ${teamLine(s.A, scOf(m, started, 'A'), wa)}${teamLine(s.B, scOf(m, started, 'B'), wb)}
    <div class="bkl">${esc(lab)}${st ? ` · <b>${st}</b>` : ''}</div></div>`;
}
function bkTree(list){
  const by = {}; list.forEach(m => { by[m.key] = m; });
  const feeders = m => [m.refA, m.refB].map(r => { const q = String(r || '').match(/^@w:(.+)$/); return q && by[q[1]] ? by[q[1]] : null; }).filter(Boolean);
  const losers = m => [m.refA, m.refB].map(r => { const q = String(r || '').match(/^@l:(.+)$/); return q && by[q[1]] ? by[q[1]] : null; }).filter(Boolean);
  const root = list.find(m => m.fase === 'final' && feeders(m).length);
  if(!root) return null;
  const pos = new Map(); let leaf = 0;
  (function place(m){
    if(pos.has(m.key)) return pos.get(m.key);
    const f = feeders(m);
    let y, col;
    if(!f.length){ y = leaf++; col = 0; }
    else { const ps = f.map(place); y = ps.reduce((s, p) => s + p.y, 0) / ps.length; col = Math.max(...ps.map(p => p.col)) + 1; }
    const p = { y, col, m }; pos.set(m.key, p); return p;
  })(root);
  // jogos que ficam abaixo da chave (3º lugar, 5º lugar...) na coluna da final
  const rest = list.filter(m => !pos.has(m.key)).sort(byTime);
  let extra = pos.get(root.key).y + 1.15;
  rest.forEach(m => { const l = losers(m); const col = l.length && l.every(x => pos.has(x.key)) ? Math.max(...l.map(x => pos.get(x.key).col)) + 1 : pos.get(root.key).col; pos.set(m.key, { y:extra, col, m }); extra += 1.15; });
  const items = [...pos.values()];
  const cols = Math.max(...items.map(i => i.col)) + 1;
  const names = Array.from({ length:cols }, (_, c) => { const fs = items.filter(i => i.col === c).map(i => i.m.fase); const f = fs.find(x => x !== 'terceiro') || fs[0]; return BK_FASE[f] || 'Rodada'; });
  return { items, cols, names, rows: Math.max(...items.map(i => i.y)) + 1 };
}
function bkLinks(t){
  const byKey = new Map(t.items.map(i => [i.m.key, i]));
  let d = '';
  t.items.forEach(i => {
    [i.m.refA, i.m.refB].forEach(r => {
      const q = String(r || '').match(/^@w:(.+)$/); const f = q && byKey.get(q[1]); if(!f) return;
      const x1 = f.col * (BK_COL_W + BK_GAP) + BK_COL_W, y1 = f.y * BK_SLOT + BK_CARD_H / 2;
      const x2 = i.col * (BK_COL_W + BK_GAP), y2 = i.y * BK_SLOT + BK_CARD_H / 2, mx = x1 + BK_GAP / 2;
      d += `M${x1} ${y1}H${mx}V${y2}H${x2}`;
    });
  });
  return d;
}
function bkTaca1(nome, list){
  const t = bkTree(list);
  if(!t){
    const ord = list.slice().sort(byTime);
    return `<section class="bks bk-${nome.toLowerCase().replace(/\s+/g, '')}"><h3 class="bkt"><i></i>${esc(nome)}</h3><div class="bklist">${ord.map(m => matchRow(m, { cat:false })).join('')}</div></section>`;
  }
  const W = t.cols * BK_COL_W + (t.cols - 1) * BK_GAP, H = (t.rows - 1) * BK_SLOT + BK_CARD_H;
  const head = t.names.map((n, c) => `<span style="left:${c * (BK_COL_W + BK_GAP)}px;width:${BK_COL_W}px">${esc(n)}</span>`).join('');
  return `<section class="bks bk-${nome.toLowerCase().replace(/\s+/g, '')}"><h3 class="bkt"><i></i>${esc(nome)}</h3>
    <div class="bkscroll"><div class="bkcols" style="width:${W}px">${head}</div>
    <div class="bkbox" style="width:${W}px;height:${H}px"><svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true"><path d="${bkLinks(t)}"/></svg>${t.items.map(i => bkCard(i.m, i.col * (BK_COL_W + BK_GAP), i.y * BK_SLOT)).join('')}</div></div></section>`;
}
function renderChave(c){
  const ko = MATCHES.filter(m => m.categoria === c.cat && m.fase && m.fase !== 'grupo');
  if(!ko.length) return '<p class="empty">O chaveamento aparece aqui quando a fase final desta categoria for definida.</p>';
  const groups = {}; ko.forEach(m => { (groups[bkTaca(m)] = groups[bkTaca(m)] || []).push(m); });
  const ordem = ['Ouro', 'Prata', 'Bronze', 'Shield', 'Fase final'];
  const nomes = Object.keys(groups).sort((x, y) => ordem.indexOf(x) - ordem.indexOf(y));
  const jump = nomes.length > 1 ? `<div class="bkjump">${nomes.map(n => `<button data-bkgo="${esc(n)}" class="bkj-${n.toLowerCase().replace(/\s+/g, '')}">${esc(n)}</button>`).join('')}</div>` : '';
  // a dica de deslizar só vale quando alguma taça é desenhada como árvore; triangular e jogo único são lista
  const temArvore = nomes.some(n => !!bkTree(groups[n]));
  const nota = temArvore ? 'Os confrontos se preenchem sozinhos conforme os resultados. Deslize para os lados para ver as próximas fases.' : 'Os confrontos se preenchem sozinhos conforme os resultados.';
  return `${jump}<p class="bknote">${nota}</p>${nomes.map(n => bkTaca1(n, groups[n])).join('')}`;
}
function renderCat(slug, tab){
  const c = CATS_UI.find(x => x.slug === slug);
  const v = document.getElementById('catView');
  if(!c){ v.innerHTML = '<p class="empty">Categoria não encontrada.</p>'; return; }
  const teams = TEAMS.filter(t => t.categoria === c.cat);
  const ms = MATCHES.filter(m => m.categoria === c.cat);
  const days = [...new Set(ms.map(m => m.data))].sort().map(d => DAY_NAME[d]);
  const dias = days.length === 2 ? 'Sáb e Dom' : (days[0] === 'Sáb' ? 'Sábado' : days[0] ? 'Domingo' : '');
  const temKo = ms.some(m => m.fase && m.fase !== 'grupo');
  const tabs = [['grupos', c.slug === 'm17' || c.slug === 'f15' ? 'Série' : 'Grupos']].concat(temKo ? [['chave', 'Chaveamento']] : [], [['jogos', 'Cronograma'], ['regras', 'Regulamento']]);
  const body = tab === 'chave' && temKo ? renderChave(c) : tab === 'jogos' ? renderCronoCat(c) : tab === 'regras' ? `<div class="reg">${REGS[slug]()}</div>` : renderGroups(c);
  v.innerHTML = `<div class="cathead k-${slug}"><h1 class="big"><i class="kbar"></i>${c.l1}<span>${c.l2}</span></h1>
    <p class="facts2">${teams.length} times<i>·</i>${ms.length} jogos${dias ? `<i>·</i>${dias}` : ''}</p></div>
    <div class="seg">${tabs.map(t => `<button class="${tab === t[0] ? 'on' : ''}" data-go="#/c/${slug}/${t[0]}">${t[1]}</button>`).join('')}</div>${body}`;
  // no celular as abas podem rolar de lado: deixa a aba atual visível
  const sg = v.querySelector('.seg'), on = sg && sg.querySelector('button.on');
  if(sg && on && sg.scrollWidth > sg.clientWidth) sg.scrollLeft = Math.max(0, on.offsetLeft - (sg.clientWidth - on.offsetWidth) / 2);
}


// ---------- PÁGINA DO TIME ----------
const TIPO = { try:'try', conversao:'conv.', penal_try:'penal try', drop:'drop', penal:'penal' };
function eventsOf(matchId, teamId){
  const by = {};
  EVENTS.filter(e => e.matchId === matchId && e.playerName && (!teamId || e.teamId === teamId)).sort((x, y) => (x.createdAt || 0) - (y.createdAt || 0)).forEach(e => {
    const o = by[e.playerName] || (by[e.playerName] = { name:e.playerName, pts:0, tipos:{} });
    o.pts += e.pontos || 0; o.tipos[e.tipo] = (o.tipos[e.tipo] || 0) + 1;
  });
  return Object.values(by).sort((x, y) => y.pts - x.pts);
}
function scorersLine(list){
  return list.map(o => `<span class="sp"><b>${esc(o.name)}</b> ${Object.entries(o.tipos).map(([t, n]) => (n > 1 ? n + ' ' : '') + (TIPO[t] || t)).join(', ')}</span>`).join('');
}
// ---------- ELENCO na página do time ----------
// Leitura pontual e sob demanda (nada de listener): 1 consulta por categoria, guardada em memória e
// renovada no máximo a cada 2 min. Um visitante que abre 2 times da mesma categoria faz uma consulta só.
const ROSTER = {};
const ROSTER_TTL = 120000;
const ROSTER_ALIAS = { 'SPAC B':'SPAC Baa-Baas', 'SPAC Convidados':'SPAC Baa-Baas', 'SPAC Guests':'SPAC Baa-Baas', 'Wellington Ratos':'Wellington', 'Spac Rugby':'SPAC', 'Spac':'SPAC', 'SPAC Rugby':'SPAC' };
const rosterKey = s => nrm(ROSTER_ALIAS[s] || s);
const ROSTER_PART = new Set(['da', 'de', 'do', 'das', 'dos', 'e']);
function prettyAtl(n){
  n = String(n || '').replace(/\s+/g, ' ').trim();
  if(n && n === n.toUpperCase() && n !== n.toLowerCase()) n = n.toLowerCase();
  return n.split(' ').map((w, i) => {
    const core = w.replace(/^[^A-Za-zÀ-ÿ]+/, '');
    if(!core || core !== core.toLowerCase() || (i && ROSTER_PART.has(core))) return w;
    const k = w.search(/[A-Za-zÀ-ÿ]/);
    return w.slice(0, k) + w.charAt(k).toUpperCase() + w.slice(k + 1);
  }).join(' ');
}
function loadRoster(cat){
  const r = ROSTER[cat] || (ROSTER[cat] = { docs:[], at:0, state:'idle', p:null });
  if(r.p || (r.at && Date.now() - r.at < ROSTER_TTL)) return;
  r.state = r.state === 'ok' ? 'ok' : 'loading';
  r.p = getDocs(query(collection(db, 'sumulas'), where('categoria', '==', cat)))
    .then(snap => { r.docs = snap.docs.map(d => ({ id:d.id, ...d.data() })).filter(s => s.tipo === 'elenco' || (!s.tipo && s.status === 'aprovada')); r.state = 'ok'; })
    .catch(() => { if(r.state !== 'ok') r.state = 'err'; })
    .then(() => { r.at = Date.now(); r.p = null; paintRoster(); });
}
// atletas do time em ordem de camisa (0, 1, 2… 420, 777); sem número no fim; empate por nome
function rosterOf(t){
  const r = ROSTER[t.categoria];
  if(!r || r.state === 'idle' || r.state === 'loading') return { state:'loading' };
  if(r.state === 'err') return { state:'err' };
  const l = r.docs.filter(s => s.teamId === t.id || rosterKey(s.teamName || '') === rosterKey(t.name)).sort((x, y) => (y.createdAt || 0) - (x.createdAt || 0))[0];
  if(!l) return { state:'none' };
  const list = (l.atletas || []).map(a => typeof a === 'string' ? { name:a, number:'' } : { name:a.name || '', number:String(a.number == null ? '' : a.number).trim(), suplente:!!a.suplente })
    .filter(a => a.name.trim());
  const num = a => /^\d+$/.test(a.number) ? parseInt(a.number, 10) : Infinity;
  list.sort((x, y) => num(x) - num(y) || String(x.number).localeCompare(String(y.number)) || prettyAtl(x.name).localeCompare(prettyAtl(y.name), 'pt-BR'));
  return { state:'ok', list };
}
function rosterHtml(t){
  const r = rosterOf(t);
  if(r.state === 'loading') return '<div class="rs-skel" aria-busy="true"><i></i><i></i><i></i><i></i></div>';
  if(r.state === 'err') return '<p class="empty small">Não foi possível carregar o elenco agora. Tente de novo em instantes.</p>';
  if(r.state === 'none' || !r.list.length) return '<p class="empty small">O elenco aparece aqui assim que o time enviar.</p>';
  return `<div class="rslist">${r.list.map(a => `<div class="rs-row${a.suplente ? ' sup' : ''}"><span class="rs-n${a.number === '' ? ' nn' : ''}">${a.number === '' ? '–' : esc(a.number)}</span><span class="rs-t">${esc(prettyAtl(a.name))}${a.suplente ? '<small>suplente</small>' : ''}</span></div>`).join('')}</div>`;
}
let ROSTER_TEAM = null;
function paintRoster(){
  const box = document.getElementById('teamRoster'); if(!box || !ROSTER_TEAM) return;
  box.innerHTML = rosterHtml(ROSTER_TEAM);
  const n = document.getElementById('teamRosterN'), r = rosterOf(ROSTER_TEAM);
  if(n) n.textContent = r.state === 'ok' && r.list.length ? r.list.length + ' atletas' : '';
}

function renderTeam(cat, name){
  const v = document.getElementById('teamView');
  const t = TEAMS.find(x => x.categoria === cat && x.name === name);
  if(!t){ v.innerHTML = '<p class="empty">Time não encontrado.</p>'; return; }
  const c = CATS_UI.find(x => x.cat === cat) || {};
  const tb = ENG.tables(cat);
  let row = null, gk = null;
  Object.keys(tb.groups).forEach(k => tb.groups[k].forEach((r, i) => { if(r.team.id === t.id){ row = r; gk = { k, pos:i + 1, n:tb.groups[k].length }; } }));
  const ms = MATCHES.filter(m => { if(m.categoria !== cat) return false; const s = ENG.sides(m); return (s.A.team && s.A.team.id === t.id) || (s.B.team && s.B.team.id === t.id); }).sort(byTime);
  const live = ms.filter(m => m.status === 'ao_vivo'), up = ms.filter(m => m.status === 'agendado'), done = ms.filter(m => m.status === 'encerrado');
  const sc = SCORERS.filter(s => s.teamId === t.id && (s.points || 0) > 0).sort((x, y) => (y.points || 0) - (x.points || 0));
  const card = m => { const e = (m.status === 'agendado') ? [] : eventsOf(m.id, t.id); return `<div class="mwrap">${matchRow(m, { day:true })}${e.length ? `<div class="sps"><span class="eyebrow">Pontuadores</span>${scorersLine(e)}</div>` : ''}</div>`; };
  const nxt = up[0];
  v.innerHTML = `<button class="back" data-go="#/c/${c.slug || 'masculino'}/grupos">← ${esc(c.l1 || '')} ${esc(c.l2 || '')}</button>
    <div class="thero"><div class="tcrest">${crest(t)}</div><div><div class="eyebrow">${esc(cat)}${gk && Object.keys(tb.groups).length > 1 ? ' · Grupo ' + esc(gk.k) : ''}</div><h1 class="big">${esc(t.name)}</h1></div></div>
    ${row && row.j > 0 ? `<div class="tstats"><div><b>${row.j}</b><span>jogos</span></div><div><b>${row.v}</b><span>vitórias</span></div><div><b>${row.e}</b><span>empates</span></div><div><b>${row.d}</b><span>derrotas</span></div><div><b>${row.saldo > 0 ? '+' : ''}${row.saldo}</b><span>saldo</span></div><div class="gold"><b>${row.pts}</b><span>pontos</span></div></div>` : ''}
    ${live.length ? `<div class="sec"><div class="sechead sm"><h2>Ao vivo</h2></div><div class="mlist">${live.map(card).join('')}</div></div>` : ''}
    <div class="sec" id="rosterSec"><div class="sechead sm"><h2>Elenco</h2><span class="sub" id="teamRosterN"></span></div><div id="teamRoster"></div></div>
    <div class="sec"><div class="sechead sm"><h2>Próximos jogos</h2><span class="sub">${up.length ? up.length + (up.length > 1 ? ' jogos' : ' jogo') : ''}</span></div>
      <div class="mlist">${up.map(card).join('') || '<p class="empty">Nenhum jogo pela frente por enquanto. Os próximos confrontos aparecem aqui assim que as fases forem definidas.</p>'}</div></div>
    <div class="sec"><div class="sechead sm"><h2>Resultados</h2></div>
      <div class="mlist">${done.slice().reverse().map(card).join('') || '<p class="empty">Os resultados aparecem aqui assim que os jogos terminarem.</p>'}</div></div>
    <div class="sec"><div class="sechead sm"><h2>Pontuadores</h2><span class="sub">pontos no torneio</span></div>
      ${sc.map((s, i) => `<div class="art-row"><span class="r">${i + 1}</span><div>${esc(s.name)}</div><span class="p">${s.points || 0}</span></div>`).join('') || '<p class="empty">Os pontuadores aparecem aqui assim que a súmula começar a ser lançada.</p>'}</div>`;
  ROSTER_TEAM = t; paintRoster(); loadRoster(t.categoria);
}

// ---------- ARTILHARIA e TIMES ----------
function filterChips(el, key, allLabel){
  el.innerHTML = [`<button class="chip${filters[key] === 'all' ? ' on' : ''}" data-v="all">${allLabel}</button>`].concat(CATS_UI.map(c => `<button class="chip${filters[key] === c.cat ? ' on' : ''}" data-v="${esc(c.cat)}">${esc(c.tab)}</button>`)).join('');
  el.querySelectorAll('button').forEach(b => b.onclick = () => { filters[key] = b.dataset.v; route(); });
}
function renderArtilharia(){
  filterChips(document.getElementById('artCatFilter'), 'artCat', 'Todas');
  let list = SCORERS.slice();
  if(filters.artCat !== 'all'){ const ids = TEAMS.filter(t => t.categoria === filters.artCat).map(t => t.id); list = list.filter(s => ids.includes(s.teamId)); }
  list.sort((a, b) => (b.points || 0) - (a.points || 0));
  document.getElementById('artList').innerHTML = list.map((s, i) => `<div class="art-row"><span class="r">${i + 1}</span><div>${esc(s.name)}<small>${esc(teamName(s.teamId))}</small></div><span class="p">${s.points || 0}</span></div>`).join('') || '<p class="empty">Nenhum ponto registrado ainda.</p>';
}
function renderMural(){
  filterChips(document.getElementById('muralCatFilter'), 'muralCat', 'Todas');
  let list = TEAMS.slice();
  if(filters.muralCat !== 'all') list = list.filter(t => t.categoria === filters.muralCat);
  list.sort((a, b) => a.name.localeCompare(b.name));
  const el = document.getElementById('muralGrid');
  el.innerHTML = list.map(t => `<div class="mural-card lk" data-team="${esc(t.categoria + '|' + t.name)}">${crest(t)}<div class="mural-name">${esc(t.name)}</div><div class="mural-cat">${esc(catShort(t.categoria))}</div>${String(t.id).startsWith('seed|') ? '' : `<button class="mural-upload" data-upload-crest="${t.id}">${t.logoUrl ? 'trocar escudo' : 'enviar escudo'}</button>`}</div>`).join('') || '<p class="empty">Nenhum time cadastrado ainda.</p>';
  el.querySelectorAll('[data-upload-crest]').forEach(b => b.onclick = () => openCrestSheet(b.dataset.uploadCrest));
}
// Link da transmissão: documento 'announcements/transmissao' ({tipo:'transmissao', url, ativo}), editado pelo painel.
// Só aceita https:// para o botão nunca abrir javascript: ou outro esquema.
const LIVE_URL_DEFAULT = '';
const isAviso = a => a && a.tipo !== 'transmissao';
function liveUrl(){
  const d = ANNOUNCEMENTS.find(a => a.tipo === 'transmissao');
  const u = String(d ? (d.ativo === false ? '' : d.url || '') : LIVE_URL_DEFAULT).trim();
  return /^https:\/\/[^\s"'<>]+$/i.test(u) ? u : '';
}
function renderLive(){
  const el = document.getElementById('livePill'); if(!el) return;
  const u = liveUrl();
  if(u){ if(el.getAttribute('href') !== u) el.setAttribute('href', u); el.hidden = false; }
  else { el.hidden = true; el.setAttribute('href', '#'); }
}
function renderAvisos(){
  const sorted = ANNOUNCEMENTS.filter(isAviso).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const item = a => `<div class="ann"><div class="t">${fmtTime(a.createdAt)} · LIONS BOARD</div><div class="x">${esc(a.text)}</div></div>`;
  document.getElementById('annList').innerHTML = sorted.map(item).join('') || '<p class="empty">Nenhum aviso publicado ainda.</p>';
  const top = document.getElementById('annTop');
  if(top){
    const n = sorted[0], fresh = n && (Date.now() - (n.createdAt || 0) < 24 * 3600000);
    top.innerHTML = fresh ? `<div class="annbar"><div class="ab-h"><span>Aviso · LIONS BOARD</span><time>${fmtTime(n.createdAt)}</time></div><div class="ab-x">${esc(n.text)}</div>${sorted.length > 1 ? '<button class="linkbtn" data-go="#/avisos">Ver todos os avisos →</button>' : ''}</div>` : '';
  }
}

// ---------- navegação (hash) ----------
function buildTabs(active){
  const tabs = [{ h:'#/', l:'Início', k:'inicio' }].concat(CATS_UI.map(c => ({ h:`#/c/${c.slug}/grupos`, l:c.tab, k:c.slug })));
  tabs.push({ h:'#/kids/jogos', l:'Kids', k:'kids', x:' ktab' });
  document.getElementById('cats').innerHTML = tabs.map(t => `<button class="cat-tab${t.x || ''}${t.k === active ? ' on' : ''}" data-go="${t.h}">${t.l}</button>`).join('');
  { const cs = document.getElementById('cats'), on = cs.querySelector('.on'); if(on) cs.scrollTo({ left: on.offsetLeft - (cs.clientWidth - on.offsetWidth) / 2, behavior:'smooth' }); }
  const on = document.querySelector('#cats .on'); if(on && on.scrollIntoView) on.scrollIntoView({ block:'nearest', inline:'center' });
}
const CAMPO_SLUG = { main:'Grand Stand', lions:'Campo 2' };
function buildSubnav(active){
  const items = [{ h:'#/horarios', l:'Horários <small class="cn">(2 campos)</small>', k:'horarios' }, { h:'#/campo/main', l:'Main Ground <small class="cn">(Campo 1)</small>', k:'main' }, { h:'#/campo/lions', l:'Lions Field <small class="cn">(Campo 2)</small>', k:'lions' }, { h:'#/agenda', l:'Filtrar <small class="cn">(por time)</small>', k:'agenda' }];
  document.getElementById('subnav').innerHTML = items.map(t => `<button class="sub-tab${t.k === active ? ' on' : ''}" data-go="${t.h}">${t.l}</button>`).join('');
}
const hmin = h => { const [x, y] = String(h || '0:0').split(':'); return (+x || 0) * 60 + (+y || 0); };
const dayJump = () => `<div class="dayjump noprint"><span>Ir para</span>${Object.keys(DAY_LONG).map(d => `<button type="button" data-jump="d-${d}">${DAY_LONG[d]}</button>`).join('')}</div>`;
function renderCampo(slug){
  const campo = CAMPO_SLUG[slug] || CAMPO_SLUG.main;
  document.getElementById('campoTitle').innerHTML = `<i class="fdot ${campo === 'Grand Stand' ? 'f1' : 'f2'}"></i>${esc(FIELD_NAME[campo])} <small class="cn">(${FIELD_NUM[campo]})</small>`;
  const tvEl = document.getElementById('campoTv'); if(tvEl) tvEl.textContent = campo === 'Grand Stand' ? 'transmissão no domingo' : '';
  // tela sólida: sem filtros, os dois dias sempre na ordem dos horários
  document.getElementById('campoFilters').innerHTML = dayJump() + LEGEND();
  const list = MATCHES.filter(m => normalizeCampo(m.campo) === campo).sort(byTime);
  let html = '', last = null;
  list.forEach(m => {
    if(m.data !== last){ last = m.data; html += `<div class="dayhead" id="d-${esc(m.data)}">${DAY_LONG[m.data] || m.data} <small>${list.filter(x => x.data === m.data).length} jogos</small></div>`; }
    html += matchRow(m, { cat:true, field:false });
  });
  NOW_LIST = list;
  document.getElementById('campoBody').innerHTML = html ? `<div class="mlist">${html}</div>` : '<p class="empty">Nenhum jogo neste campo.</p>';
}
// ---------- HORÁRIOS: os dois campos lado a lado, sem filtros ----------
// Junta o jogo do Main Ground e o do Lions Field que começam com até 10 min de diferença na mesma linha.
function pairDay(day){
  const get = c => MATCHES.filter(m => m.data === day && normalizeCampo(m.campo) === c).sort(byTime);
  const M = get('Grand Stand'), L = get('Campo 2'), rows = []; let i = 0, j = 0;
  while(i < M.length || j < L.length){
    const a = M[i], b = L[j];
    if(a && b && Math.abs(hmin(a.horario) - hmin(b.horario)) <= 10){ rows.push({ t:hmin(a.horario) <= hmin(b.horario) ? a.horario : b.horario, a, b }); i++; j++; }
    else if(a && (!b || hmin(a.horario) < hmin(b.horario))){ rows.push({ t:a.horario, a, b:null }); i++; }
    else { rows.push({ t:b.horario, a:null, b }); j++; }
  }
  return rows;
}
function hCell(m, t){
  if(!m) return '<div class="hc empty" aria-hidden="true"></div>';
  const s = ENG.sides(m), live = m.status === 'ao_vivo', done = m.status === 'encerrado', started = live || done, d = DELAYS[m.id];
  const decided = done && m.scoreA != null && m.scoreB != null && m.scoreA !== m.scoreB;
  const own = m.horario && m.horario !== t ? `<span class="own">${esc(m.horario)}</span>` : '';
  const late = (m.status === 'agendado' && d && d.delayMin > 0 && d.estimatedTs) ? `<span class="late">prev. ${fmtHM(d.estimatedTs)}</span>` : '';
  return `<div class="hc k-${catSlug(m.categoria)}${live ? ' live' : ''}${done ? ' done' : ''}" data-mid="${esc(m.id)}">
    <div class="hm">${own}<span class="ctag">${esc(catShort(m.categoria))}</span>${statusTags(m)}${late}</div>
    ${rot(m) ? `<div class="hp">${esc(rot(m))}</div>` : ''}
    ${teamLine(s.A, scOf(m, started, 'A'), decided ? m.scoreA > m.scoreB : null)}${teamLine(s.B, scOf(m, started, 'B'), decided ? m.scoreB > m.scoreA : null)}</div>`;
}
function renderHorarios(){
  renderAgendaRules();
  const sv = document.getElementById('horJpg'); if(sv) sv.onclick = saveAgendaJpeg;
  document.getElementById('horTop').innerHTML = dayJump() + LEGEND();
  const days = [...new Set(MATCHES.map(m => m.data))].sort();
  let html = '';
  days.forEach(day => {
    const rows = pairDay(day), n = rows.reduce((k, r) => k + (r.a ? 1 : 0) + (r.b ? 1 : 0), 0);
    html += `<section class="hday" id="d-${esc(day)}">
      <div class="hhead"><div class="hd">${DAY_LONG[day] || day} <small>${n} jogos · termina ${dayEnd(day)}</small></div>
        <div class="hcols"><span></span><span><i class="fdot f1"></i>Main Ground <small class="cn">(Campo 1)</small>${MATCHES.some(m => m.data === day && isStream(m)) ? '<span class="tv">Transmissão</span>' : ''}</span><span><i class="fdot f2"></i>Lions Field <small class="cn">(Campo 2)</small></span></div></div>
      ${rows.map(r => `<div class="hrow"><div class="ht">${esc(r.t || '--:--')}</div>${hCell(r.a, r.t)}${hCell(r.b, r.t)}</div>`).join('')}
    </section>`;
  });
  NOW_LIST = MATCHES.slice().sort(byTime);
  document.getElementById('horBody').innerHTML = html || '<p class="empty">Cronograma ainda não disponível.</p>';
}
// ---------- "agora": destaca o jogo em andamento / o próximo e dá um atalho para ele ----------
let NOW_LIST = [], routeFresh = false;
const SAVED_SCROLL = {};
function nowMatch(){ return NOW_LIST.find(m => m.status === 'ao_vivo') || NOW_LIST.find(m => m.status === 'agendado') || null; }
function nowEl(){ const m = nowMatch(); if(!m) return null; return [...document.querySelectorAll('.screen.active [data-mid]')].find(e => e.dataset.mid === m.id) || null; }
function updateNow(){
  const pill = document.getElementById('nowPill'); if(!pill) return;
  const scr = document.querySelector('.screen.active'), onList = scr && (scr.id === 'screen-agenda' || scr.id === 'screen-campo' || scr.id === 'screen-horarios');
  document.querySelectorAll('.nowrow').forEach(e => e.classList.remove('nowrow'));
  const el = onList ? nowEl() : null, m = el ? nowMatch() : null;
  if(!el){ pill.classList.remove('show'); return; }
  el.classList.add('nowrow');
  const r = el.getBoundingClientRect(), hh = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hdr-h')) || 120;
  const visible = r.top > hh + 20 && r.bottom < window.innerHeight - 90;
  pill.innerHTML = `<span>${r.top < hh ? '↑' : '↓'}</span> ${m.status === 'ao_vivo' ? 'Ao vivo agora' : 'Próximo jogo'} · ${esc(m.horario || '')}`;
  pill.classList.toggle('show', !visible);
}
function scrollToNow(){ const el = nowEl(); if(!el) return; const hh = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hdr-h')) || 120; window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - hh - 70, behavior:'smooth' }); }
function show(id){ document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === 'screen-' + id)); }
let lastRouteKey = '';
function route(){
  if(lastRouteKey) SAVED_SCROLL[lastRouteKey] = window.scrollY;
  const h = location.hash || '#/';
  const [path, q] = h.slice(1).split('?');
  const p = path.split('/').filter(Boolean);
  const params = new URLSearchParams(q || '');
  let screen = p[0] || 'inicio', active = 'inicio';
  if(screen === 'c'){ screen = 'cat'; active = p[1]; }
  else if(screen === 't'){ screen = 'team'; const tc = CATS_UI.find(x => x.cat === decodeURIComponent(p[1] || '')); active = tc ? tc.slug : ''; }
  else if(screen === 'campo'){ active = ''; }
  else if(screen === 'kids'){ active = 'kids'; }
  else if(['agenda', 'horarios', 'mapa', 'times', 'artilharia', 'avisos', 'faq', 'campeoes'].includes(screen)) active = '';
  else if(screen === 'podios'){ screen = 'campeoes'; active = ''; }
  else screen = 'inicio';
  if(screen === 'agenda' && params.get('campo')) filters.agCampo = params.get('campo');
  buildTabs(active);
  document.getElementById('subnav').hidden = screen === 'kids'; document.body.classList.toggle('on-kids', screen === 'kids');
  buildSubnav(screen === 'agenda' ? 'agenda' : screen === 'horarios' ? 'horarios' : (screen === 'campo' ? (p[1] === 'lions' ? 'lions' : 'main') : ''));
  const navKey = (screen === 'inicio' || screen === 'cat') ? 'inicio' : (['horarios', 'agenda', 'campo'].includes(screen) ? 'agenda' : screen);
  document.querySelectorAll('.bnav [data-b]').forEach(b => b.classList.toggle('on', b.dataset.b === navKey));
  show(screen);
  if(screen === 'inicio') renderInicio();
  else if(screen === 'agenda') renderAgenda();
  else if(screen === 'horarios') renderHorarios();
  else if(screen === 'campo') renderCampo(p[1]);
  else if(screen === 'cat') renderCat(p[1], p[2] || 'grupos');
  else if(screen === 'kids') renderKids(document.getElementById('kidsView'), p[1] || 'jogos');
  else if(screen === 'faq') renderFaq(document.getElementById('faqView'), p[1] || '');
  else if(screen === 'team') renderTeam(decodeURIComponent(p[1] || ''), decodeURIComponent(p[2] || ''));
  else if(screen === 'campeoes') renderCampeoes();
  else if(screen === 'artilharia') renderArtilharia();
  else if(screen === 'times') renderMural();
  else if(screen === 'avisos') renderAvisos();
  if(screen === 'inicio' || screen === 'avisos') renderAvisos();
  document.body.classList.toggle('on-map', screen === 'mapa');
  // animação de entrada só quando a rota muda (não a cada atualização ao vivo)
  if(h !== lastRouteKey){ document.body.classList.add('route-anim'); clearTimeout(window.__ra); window.__ra = setTimeout(() => document.body.classList.remove('route-anim'), 1200); document.body.classList.remove('bnav-hide'); }
  const key = h;
  if(key !== lastRouteKey){
    const back = !window.__fwd && SAVED_SCROLL[key] != null;
    window.scrollTo({ top: back ? SAVED_SCROLL[key] : 0 });
    lastRouteKey = key;
    // agenda/campo: se o torneio já começou, abre direto no jogo de agora
    if(!back && (screen === 'agenda' || screen === 'campo' || screen === 'horarios') && MATCHES.some(m => m.status !== 'agendado')) requestAnimationFrame(() => { const el = nowEl(); if(el){ const hh = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hdr-h')) || 120; window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - hh - 70 }); } updateNow(); });
  }
  window.__fwd = false;
  document.querySelector('.top').classList.remove('compact'); syncHeader();
  updateNow();
}
window.addEventListener('hashchange', route);
{ const fr = document.getElementById('feedRail'); if(fr) fr.addEventListener('scroll', feedBar, { passive:true }); window.addEventListener('resize', feedBar); }
document.addEventListener('click', e => {
  const ft = e.target.closest('[data-feed]');
  if(ft){ feedSel = ft.dataset.feed; renderFeed(); return; }
  const jp = e.target.closest('[data-jump]');
  if(jp){ const el = document.getElementById(jp.dataset.jump); if(el){ const hh = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hdr-h')) || 120; window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - hh - 6, behavior:'smooth' }); } return; }
  const bj = e.target.closest('[data-bkgo]');
  if(bj){ const el = document.querySelector('.bk-' + bj.dataset.bkgo.toLowerCase().replace(/\s+/g, '')); if(el){ const hh = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hdr-h')) || 120; window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - hh - 8, behavior:'smooth' }); } return; }
  const tm = e.target.closest('[data-team]');
  if(tm && !e.target.closest('[data-upload-crest]')){ const [c, n] = tm.dataset.team.split('|'); location.hash = '#/t/' + encodeURIComponent(c) + '/' + encodeURIComponent(n); return; }
  const b = e.target.closest('[data-go]');
  if(!b) return;
  window.__fwd = true;
  document.getElementById('moreSheet').classList.remove('open');
  location.hash = b.dataset.go;
});
document.getElementById('moreBtn').onclick = () => document.getElementById('moreSheet').classList.add('open');
document.getElementById('moreBtn2').onclick = () => document.getElementById('moreSheet').classList.add('open');
document.getElementById('moreClose').onclick = () => document.getElementById('moreSheet').classList.remove('open');
// mapa: toque num campo abre a agenda daquele campo
document.querySelectorAll('.map-hotspot').forEach(btn => btn.addEventListener('click', () => {
  window.__fwd = true; location.hash = '#/campo/' + (normalizeCampo(btn.dataset.campo) === 'Campo 2' ? 'lions' : 'main');
}));
setInterval(() => { if(document.getElementById('screen-inicio').classList.contains('active')) renderCountdown(); }, 60000);

// ---------- mapa do clube: zoom e pan (arrastar, beliscar, roda do mouse, duplo toque) ----------
(function(){
  const stage = document.getElementById('mapStage');
  const canvas = document.getElementById('mapCanvas');
  const img = document.getElementById('mapImg');
  if(!stage || !canvas || !img) return;

  let scale = 1, fitScale = 1, minScale = 1, maxScale = 5;
  let tx = 0, ty = 0, naturalW = 0, naturalH = 0;

  function clamp(v,a,b){ return Math.max(a, Math.min(b, v)); }

  function constrain(){
    const sw = stage.clientWidth, sh = stage.clientHeight;
    const cw = naturalW*scale, ch = naturalH*scale;
    tx = cw <= sw ? (sw-cw)/2 : clamp(tx, sw-cw, 0);
    ty = ch <= sh ? (sh-ch)/2 : clamp(ty, sh-ch, 0);
  }
  function apply(){
    canvas.style.transform = `translate(${tx}px,${ty}px) scale(${scale})`;
  }
  function setScale(next, originX, originY){
    next = clamp(next, minScale, maxScale);
    const factor = next/scale;
    tx = originX - (originX-tx)*factor;
    ty = originY - (originY-ty)*factor;
    scale = next;
    constrain();
    apply();
  }
  // ponto de interesse inicial: o centro dos dois campos (em % da imagem)
  const FOCUS = { x:0.575, y:0.50 };
  function computeLimits(){
    const sw = stage.clientWidth, sh = stage.clientHeight;
    // "cover": a imagem sempre preenche o palco, sem faixas vazias nas bordas
    fitScale = Math.max(sw/naturalW, sh/naturalH);
    minScale = fitScale;
    maxScale = Math.max(fitScale*4, 1.6);
  }
  function reset(){
    computeLimits();
    // abre já um pouco aproximado, centrado nos campos, pra ficar legível no celular
    scale = minScale;
    tx = stage.clientWidth/2  - FOCUS.x*naturalW*scale;
    ty = stage.clientHeight/2 - FOCUS.y*naturalH*scale;
    constrain();
    apply();
  }
  function init(){
    naturalW = img.naturalWidth; naturalH = img.naturalHeight;
    if(!naturalW || !naturalH) return;
    canvas.style.width = naturalW+'px';
    canvas.style.height = naturalH+'px';
    reset();
  }
  if(img.complete && img.naturalWidth) init(); else img.addEventListener('load', init);
  // a tela do mapa começa escondida (display:none) até o usuário navegar até ela,
  // então o cálculo de fitScale acima roda com o palco com largura zero. Um
  // ResizeObserver no palco recalcula assim que ele ganha tamanho real (ao ficar
  // visível) e também em qualquer resize/mudança de orientação depois disso.
  let sized = false;
  function trySize(){
    if(!naturalW || stage.clientWidth<=0) return;
    if(!sized){ sized = true; reset(); return; }
    // já inicializado (ex.: barra do navegador mobile mudou a altura): mantém a posição do usuário
    const prevMin = minScale; computeLimits();
    scale = clamp(scale*(minScale/prevMin), minScale, maxScale);
    constrain(); apply();
  }
  if('ResizeObserver' in window){
    new ResizeObserver(trySize).observe(stage);
  } else {
    window.addEventListener('resize', trySize);
  }

  // arrastar (mouse e toque) e beliscar, via Pointer Events.
  // só vira "arrastar de verdade" (e captura o pointer) depois de um movimento mínimo,
  // assim um toque simples num campo continua dando o click normal no hotspot.
  const DRAG_THRESHOLD = 6;
  const pointers = new Map();
  let dragging = false, captured = false, downX = 0, downY = 0, lastX = 0, lastY = 0, downOnButton = false;
  let pinchStartDist = 0, pinchStartScale = 1, pinchMid = {x:0,y:0};
  let lastTapAt = 0;

  const navEl = document.querySelector('.bottom-nav');
  if(navEl) document.documentElement.style.setProperty('--navh', (navEl.offsetHeight - parseFloat(getComputedStyle(navEl).paddingBottom||0)) + 'px');
  const hint = document.getElementById('mapHint');
  function hideHint(){ if(hint) hint.classList.add('hide'); }
  stage.addEventListener('pointerdown', e=>{
    if(!naturalW) return;
    pointers.set(e.pointerId, {x:e.clientX, y:e.clientY});
    if(pointers.size===1){
      downX = lastX = e.clientX; downY = lastY = e.clientY;
      dragging = false; captured = false;
      // guarda se o toque começou num botão (zoom +/-/centralizar, ou um hotspot de
      // campo): se o usuário só tocar e soltar, deixamos o click nativo do botão
      // acontecer normalmente (sem entrar na lógica de duplo-toque pra zoom, senão um
      // toque rápido no botão de centralizar contaria como "tap" e disparava zoom à
      // toa). Mas se o toque virar um arrasto de verdade (passar do limiar abaixo),
      // ele vira pan mesmo tendo começado em cima de um hotspot — graças ao
      // setPointerCapture no pointermove, que redireciona o alvo do pointerup e por
      // tabela cancela o click nativo do botão, então arrastar a partir de um campo
      // nunca é confundido com um toque nele.
      downOnButton = !!e.target.closest('button');
    } else if(pointers.size===2){
      dragging = false;
      if(!captured){ stage.setPointerCapture(e.pointerId); captured = true; stage.classList.add('is-dragging'); }
      const pts = [...pointers.values()];
      pinchStartDist = Math.hypot(pts[0].x-pts[1].x, pts[0].y-pts[1].y);
      pinchStartScale = scale;
      const rect = stage.getBoundingClientRect();
      pinchMid = { x:(pts[0].x+pts[1].x)/2 - rect.left, y:(pts[0].y+pts[1].y)/2 - rect.top };
    }
  });
  stage.addEventListener('pointermove', e=>{
    if(!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, {x:e.clientX, y:e.clientY});
    if(pointers.size===2 && pinchStartDist>0){
      const pts = [...pointers.values()];
      const dist = Math.hypot(pts[0].x-pts[1].x, pts[0].y-pts[1].y);
      setScale(pinchStartScale*(dist/pinchStartDist), pinchMid.x, pinchMid.y);
    } else if(pointers.size===1){
      if(!dragging){
        if(Math.hypot(e.clientX-downX, e.clientY-downY) < DRAG_THRESHOLD) return;
        dragging = true; hideHint();
        if(!captured){ stage.setPointerCapture(e.pointerId); captured = true; }
        stage.classList.add('is-dragging');
      }
      const dx = e.clientX-lastX, dy = e.clientY-lastY;
      lastX = e.clientX; lastY = e.clientY;
      tx += dx; ty += dy;
      constrain(); apply();
    }
  });
  function endPointer(e){
    pointers.delete(e.pointerId);
    if(pointers.size<2) pinchStartDist = 0;
    if(pointers.size===0){ dragging = false; captured = false; stage.classList.remove('is-dragging'); }
  }
  stage.addEventListener('pointerup', e=>{
    if(!dragging && !pinchStartDist && pointers.size===1 && !downOnButton){
      const now = Date.now();
      if(now-lastTapAt < 300){
        const rect = stage.getBoundingClientRect();
        setScale(scale>fitScale*1.9 ? fitScale : fitScale*2.8, e.clientX-rect.left, e.clientY-rect.top);
      }
      lastTapAt = now;
    }
    endPointer(e);
  });
  stage.addEventListener('pointercancel', endPointer);

  // roda do mouse (desktop)
  stage.addEventListener('wheel', e=>{
    if(!naturalW) return;
    e.preventDefault(); hideHint();
    const rect = stage.getBoundingClientRect();
    const ox = e.clientX-rect.left, oy = e.clientY-rect.top;
    setScale(scale*Math.exp(-e.deltaY*(e.ctrlKey?0.01:0.0016)), ox, oy);
  }, { passive:false });

  document.getElementById('mapZoomIn')?.addEventListener('click', ()=> setScale(scale*1.4, stage.clientWidth/2, stage.clientHeight/2));
  document.getElementById('mapZoomOut')?.addEventListener('click', ()=> setScale(scale/1.4, stage.clientWidth/2, stage.clientHeight/2));
  document.getElementById('mapZoomReset')?.addEventListener('click', reset);
})();

// ---------- crest upload (sem Firebase Storage: comprime e guarda no Firestore) ----------
const crestSheet = document.getElementById('crestSheet');
function openCrestSheet(teamId){
  crestTargetTeamId = teamId;
  document.getElementById('crestTeamLabel').textContent = 'Time: ' + teamName(teamId);
  document.getElementById('crestMsg').textContent = '';
  document.getElementById('crestFile').value = '';
  crestSheet.classList.add('open');
}
document.getElementById('crestClose').onclick = ()=> crestSheet.classList.remove('open');

// Redimensiona pra um quadrado pequeno e comprime em JPEG — fica bem
// abaixo do limite de 1MB por documento do Firestore (geralmente poucos KB).
function compressImageToDataUrl(file, maxSize=160, quality=0.8){
  return new Promise((resolve, reject)=>{
    const img = new Image();
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = ()=>{
      img.onerror = reject;
      img.onload = ()=>{
        const side = Math.min(img.width, img.height);
        const sx = (img.width-side)/2, sy = (img.height-side)/2;
        const canvas = document.createElement('canvas');
        canvas.width = maxSize; canvas.height = maxSize;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, sx, sy, side, side, 0, 0, maxSize, maxSize);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}
document.getElementById('crestSubmit').onclick = async ()=>{
  const file = document.getElementById('crestFile').files[0];
  const msg = document.getElementById('crestMsg');
  if(!file || !crestTargetTeamId){ msg.textContent = 'Escolha uma imagem primeiro.'; return; }
  if(!file.type.startsWith('image/')){ msg.textContent = 'Escolha um arquivo de imagem.'; return; }
  if(file.size > 8*1024*1024){ msg.textContent = 'Imagem muito grande (máx. 8MB).'; return; }
  msg.textContent = 'Processando...';
  try{
    const dataUrl = await compressImageToDataUrl(file);
    await updateDoc(doc(db,'teams',crestTargetTeamId), { logoUrl: dataUrl });
    msg.textContent = 'Escudo enviado!';
    setTimeout(()=> crestSheet.classList.remove('open'), 900);
  }catch(e){
    msg.textContent = 'Erro ao processar a imagem. Tenta outra foto.';
    console.error(e);
  }
};
const nrm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// ---------- boot ----------
// ---------- PÓDIOS ----------
// Montado só com o que já foi lançado. Final decidida → 1º e 2º; disputa de 3º decidida → 3º; triangular completo → 1º, 2º e 3º
// pela tabela; série (M17/F15) → campeão e vice; grupo único (M13) completo → 1º, 2º e 3º. O que falta aparece como "a definir".
const CAMP_ORDEM = ['Ouro', 'Prata', 'Bronze', 'Shield', 'Pódio'];
const MEDAL = ['🥇', '🥈', '🥉'];
// Classificação oficial confirmada pela organização, quando difere da tabela calculada pelos placares lançados.
const PODIO_OFICIAL = { 'Universitário Masculino': { ouro: ['Rugby FGV', 'IBMEC', 'Leprechaus Rugby'] } };
const posFinal = (f) => (f && f.status === 'encerrado' && f.scoreA != null && f.scoreB != null && f.scoreA !== f.scoreB);
function computePodiums(){
  return CATS_UI.map(c => {
    const ms = MATCHES.filter(m => m.categoria === c.cat);
    const itens = [];
    const g3s = ms.filter(m => m.fase === 'terceiro' && /3º/.test(m.rotulo || ''));
    ms.filter(m => m.fase === 'final').forEach(f => {
      const t = bkTaca(f), nome = t === 'Fase final' ? 'Pódio' : t;
      const g3 = g3s.find(m => bkTaca(m) === t);
      let sub = '';
      if(posFinal(f)){ const s = ENG.sides(f); sub = `Final: ${s.A.label} ${f.scoreA} × ${f.scoreB} ${s.B.label}`; }
      const pos = [
        { team:ENG.resolve(c.cat, '@w:' + f.key) || null, sub },
        { team:ENG.resolve(c.cat, '@l:' + f.key) || null },
        { team:g3 ? (ENG.resolve(c.cat, '@w:' + g3.key) || null) : null }
      ];
      itens.push({ nome, pos });
    });
    ['shield', 'ouro', 'prata'].forEach(fase => {
      if(!ms.some(m => m.fase === fase)) return;
      const tr = ENG.triangular(c.cat, fase);
      if(!tr) return;
      let pos = [0, 1, 2].map(k => { const r = tr.complete && tr.rows[k]; return r ? { team:r.team, sub:`${r.pts} pts` } : { team:null }; });
      const fix = (PODIO_OFICIAL[c.cat] || {})[fase];
      if(fix && tr.complete){
        const of = fix.map(n => tr.rows.find(r => nrm(r.team.name) === nrm(n)));
        if(of.every(Boolean)) pos = of.map(r => ({ team:r.team }));
      }
      itens.push({ nome:fase === 'shield' ? 'Shield' : fase === 'ouro' ? 'Ouro' : 'Prata', pos });
    });
    if(c.slug === 'm17' || c.slug === 'f15'){
      const sr = ENG.series(c.cat);
      if(sr){
        const w = sr.decided ? sr.winner : null, l = sr.decided ? (sr.winner === sr.A ? sr.B : sr.A) : null;
        itens.push({ nome:'Pódio', pos:[{ team:w, sub:sr.decided ? `Série ${Math.max(sr.wins.a, sr.wins.b)} × ${Math.min(sr.wins.a, sr.wins.b)}` : '' }, { team:l }] });
      }
    } else if(c.slug === 'm13'){
      const t = ENG.tables(c.cat), g = Object.values(t.groups)[0] || [];
      if(g.length) itens.push({ nome:'Pódio', pos:[0, 1, 2].map(k => ({ team:t.complete && g[k] ? g[k].team : null, sub:t.complete && g[k] ? `${g[k].pts} pts` : '' })) });
    }
    itens.sort((x, y) => CAMP_ORDEM.indexOf(x.nome) - CAMP_ORDEM.indexOf(y.nome));
    return { c, itens };
  }).filter(x => x.itens.length);
}
function campText(list){
  const L = ['🏆 *PÓDIOS · SPAC Lions SVNS 2026*', ''];
  list.forEach(({ c, itens }) => itens.forEach(i => {
    L.push('*' + `${c.l1} ${c.l2}`.toUpperCase() + (i.nome === 'Pódio' ? '' : ' · ' + i.nome.toUpperCase()) + '*');
    i.pos.forEach((p, k) => L.push(`${MEDAL[k]} ${p.team ? p.team.name : 'a definir'}`));
    L.push('');
  }));
  L.push('Parabéns a todos os times! Foi um torneio lindo. 🦁🏉');
  return L.join('\n');
}
function renderCampeoes(){
  const v = document.getElementById('campView'); if(!v) return;
  const list = computePodiums();
  const itens = list.flatMap(x => x.itens);
  const total = itens.length, feitos = itens.filter(i => i.pos.every(p => p.team)).length;
  const teamLink = (c, t) => `#/t/${encodeURIComponent(c.cat)}/${encodeURIComponent(t.name)}`;
  v.innerHTML = `<div class="cathead"><h1 class="big"><i class="kbar" style="background:var(--gold)"></i>Pódios</h1>
    <p class="facts2">${feitos} de ${total} pódios completos<i>·</i>atualiza sozinho com os resultados</p></div>
    <div class="champ-actions"><button class="champ-copy" id="campCopy" type="button">Copiar pódios para o WhatsApp</button><span class="champ-ok" id="campOk" role="status" aria-live="polite"></span></div>
    <div class="champ-grid">${list.map(({ c, itens }) => `<section class="champ-cat k-${c.slug}"><h2><i></i>${esc(c.l1)} <span>${esc(c.l2)}</span></h2>
      ${itens.map(i => `<div class="pod" data-taca="${esc(i.nome)}"><h3 class="pod-h">${i.nome === 'Pódio' ? '' : `<span>${esc(i.nome)}</span>`}</h3>
        ${i.pos.map((p, k) => `<div class="pod-row p${k + 1}${p.team ? '' : ' pend'}" data-pos="${k + 1}"><span class="pm" aria-label="${k + 1}º lugar">${MEDAL[k]}</span>
          ${p.team ? `<a class="cw" href="${teamLink(c, p.team)}" data-go="${teamLink(c, p.team)}">${crest(p.team)}<b>${esc(p.team.name)}</b></a>${p.sub ? `<small>${esc(p.sub)}</small>` : ''}` : `<span class="cw pend">a definir</span>`}</div>`).join('')}
      </div>`).join('')}
    </section>`).join('')}</div>`;
  const btn = document.getElementById('campCopy');
  if(btn) btn.onclick = async () => {
    const txt = campText(computePodiums()), ok = document.getElementById('campOk');
    let done = false;
    try{ await navigator.clipboard.writeText(txt); done = true; }catch(e){
      try{ const ta = document.createElement('textarea'); ta.value = txt; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0'; document.body.appendChild(ta); ta.select(); done = document.execCommand('copy'); ta.remove(); }catch(e2){}
    }
    if(ok){ ok.textContent = done ? 'Copiado! É só colar no WhatsApp.' : 'Não consegui copiar. Segure o texto da lista e copie.'; clearTimeout(window.__co); window.__co = setTimeout(() => { ok.textContent = ''; }, 3500); }
  };
}
// aviso na Início assim que existir ao menos um pódio parcial
function renderChampBanner(){
  const el = document.getElementById('champBanner'); if(!el) return;
  let list = [];
  try{ list = computePodiums(); }catch(e){}
  const itens = list.flatMap(x => x.itens);
  el.hidden = !itens.some(i => i.pos.some(p => p.team));
  if(el.hidden) return;
  const champs = [], seen = new Set();
  itens.forEach(i => { const t = i.pos[0] && i.pos[0].team; if(t && !seen.has(t.id)){ seen.add(t.id); champs.push(t); } });
  const total = itens.length, feitos = itens.filter(i => i.pos.every(p => p.team)).length, fim = total > 0 && feitos === total;
  const eye = el.querySelector('.cc-eye'), h = el.querySelector('.cc-h'), cr = document.getElementById('champCrests'), sub = document.getElementById('champSub');
  if(eye) eye.textContent = fim ? '🏆 Torneio encerrado' : '🏆 Pódios saindo';
  if(h) h.textContent = fim ? 'Conheça os campeões' : 'Veja quem já subiu ao pódio';
  if(cr){ const max = 7, extra = champs.length - max; cr.innerHTML = champs.slice(0, max).map(t => crest(t)).join('') + (extra > 0 ? `<span class="crest more">+${extra}</span>` : ''); cr.hidden = !champs.length; }
  if(sub) sub.textContent = fim ? `${total} pódios · 1º, 2º e 3º de cada categoria` : `${feitos} de ${total} pódios definidos`;
}
function renderAll(){ rebuild(); route(); renderLive(); renderChampBanner(); }
fetch('data/tournament.json?v=' + Date.now(), { cache:'no-store' }).then(r => r.json()).then(j => { STATIC = j; renderAll(); }).catch(() => {});
fetch('data/seed-teams.json?v=' + Date.now(), { cache:'no-store' }).then(r => r.json()).then(j => { SEED = j; renderAll(); }).catch(() => {});
onSnapshot(collection(db,'teams'), snap=>{ TEAMS_DB = snap.docs.map(d=>({id:d.id, ...d.data()})); renderAll(); });
onSnapshot(collection(db,'matches'), snap=>{ MATCHES_DB = snap.docs.map(d=>({id:d.id, ...d.data()})); renderAll(); });
onSnapshot(collection(db,'announcements'), snap=>{ ANNOUNCEMENTS = snap.docs.map(d=>({id:d.id, ...d.data()})); renderAll(); });
onSnapshot(collection(db,'scorers'), snap=>{ SCORERS = snap.docs.map(d=>({id:d.id, ...d.data()})); renderAll(); });
onSnapshot(collection(db,'matchEvents'), snap=>{ EVENTS = snap.docs.map(d=>({id:d.id, ...d.data()})); renderAll(); });
renderAll();

// cabeçalho: sombra ao rolar; no celular as abas recolhem ao descer e voltam ao subir
function syncHeader(){
  const top = document.querySelector('.top'); if(!top) return;
  const compact = top.classList.contains('compact');
  const root = document.documentElement.style;
  if(!compact) root.setProperty('--hdr-full', top.offsetHeight + 'px');
  root.setProperty('--hdr-h', compact ? '0px' : top.offsetHeight + 'px');
}
(function(){
  let lastY = window.scrollY, tick = false;
  const toTop = document.getElementById('toTop');
  if(toTop) toTop.onclick = () => window.scrollTo({ top:0, behavior:'smooth' });
  const pill = document.getElementById('nowPill'); if(pill) pill.onclick = scrollToNow;
  window.addEventListener('scroll', () => {
    if(tick) return; tick = true;
    requestAnimationFrame(() => {
      const y = window.scrollY, top = document.querySelector('.top');
      if(top) top.classList.toggle('scrolled', y > 8);
      if(window.innerWidth <= 760){
        if(y > lastY + 6 && y > 120){ document.body.classList.add('bnav-hide'); if(top && !top.classList.contains('compact')){ top.classList.add('compact'); syncHeader(); } }
        else if(y < lastY - 6 || y < 120){ document.body.classList.remove('bnav-hide'); if(top && top.classList.contains('compact')){ top.classList.remove('compact'); syncHeader(); } }
      }
      if(toTop) toTop.classList.toggle('show', y > 900 && window.innerWidth <= 760);
      updateNow();
      lastY = y; tick = false;
    });
  }, { passive:true });
  window.addEventListener('resize', syncHeader);
  try{ const t0 = document.querySelector('.top'); if(t0 && window.ResizeObserver) new ResizeObserver(() => { if(!t0.classList.contains('compact')) syncHeader(); }).observe(t0); }catch(e){}
  if('scrollRestoration' in history) history.scrollRestoration = 'manual';
  setTimeout(syncHeader, 50);
})();
