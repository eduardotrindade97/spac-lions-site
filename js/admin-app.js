// Central do Organizador — painel simples para o dia do torneio.
// Foco: abrir o jogo, lançar pontos em 2 toques, encerrar. O resto fica em Avisos, Elencos e Ajustes.
import { createEngine, refLabel, syncSchedule, fieldDelays, GRACE_MIN, reconcileMatches, matchUsed } from "./engine.js";
import { collection, doc, addDoc as _addDoc, updateDoc as _updateDoc, setDoc as _setDoc, deleteDoc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { signInWithEmailAndPassword, createUserWithEmailAndPassword, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { db, auth, CATS } from "./firebase-init.js";

const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const DAY = { '2026-12-12':'Sáb', '2026-12-13':'Dom' };
const FIELD = { 'Grand Stand':'Main Ground', 'Campo 2':'Lions Field' };
const FIELD_N = { 'Grand Stand':'Campo 1', 'Campo 2':'Campo 2' };
const fieldH = c => { const k = normCampo(c); return FIELD[k] ? `${esc(FIELD[k])} <small class="cn">(${FIELD_N[k]})</small>` : ''; };
const CAT_SHORT = { 'Masculino Adulto':'Masculino', 'Feminino Adulto':'Feminino', 'Vets':'Vets +35', 'Universitário Masculino':'Universitário', 'Juvenil M17':'M17', 'Juvenil F15':'F15', 'Juvenil M13':'M13' };
const SCORE_TYPES = [
  { id:'try', label:'Try', pts:5 },
  { id:'conversao', label:'Conversão', pts:2 },
  { id:'penal', label:'Penal', pts:3 },
  { id:'drop', label:'Drop', pts:3 },
  { id:'penal_try', label:'Penal try', pts:5 }
];
const TIPO_LABEL = { try:'Try', conversao:'Conversão', penal:'Penal', drop:'Drop', penal_try:'Penal try' };

let TEAMS = [], MATCHES = [], RAWM = [], ANN = [], SCORERS = [], SUMS = [], EVENTS = [];
let ENG = null;
const lbl = m => (ENG && ENG.labelOf ? ENG.labelOf(m) : (m && m.rotulo)) || '';   // rótulo do jogo (oitavas ajustadas mostram as posições reais)
const ui = { tab:'jogos', day:null, cat:'all', field:null, tcat:null, open:null, side:'A', sumFilter:'elenco', sumCat:'all', sumOpen:null, sumEdit:null, picker:null, confirm:null, edit:null, editBusy:false };

// ---------- utilidades ----------
function normCampo(c){
  const k = String(c || '').trim().toLowerCase().replace(/\s+/g, '');
  if(['campo1', 'grandstand', 'grandground', 'mainground'].includes(k)) return 'Grand Stand';
  if(['campo2', 'lionsfield'].includes(k)) return 'Campo 2';
  return c || '';
}
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const ALIAS = { 'spac b':'SPAC Baa-Baas', 'spac convidados':'SPAC Baa-Baas', 'spac guests':'SPAC Baa-Baas', 'wellington ratos':'Wellington', 'spac rugby':'SPAC', 'spac':'SPAC' };
const byTime = (a, b) => (a.data || '').localeCompare(b.data || '') || (a.horario || '').localeCompare(b.horario || '');
const hm = ts => ts ? new Date(ts).toLocaleTimeString('pt-BR', { hour:'2-digit', minute:'2-digit' }) : '--:--';
function toTs(data, horario){
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(horario || '').trim());
  if(!m || !data) return null;
  const d = new Date(data + 'T00:00:00-03:00'); d.setHours(+m[1], +m[2], 0, 0); return d.getTime();
}

// ---------- horário previsto x relógio real ----------
let TIMING = { out:{}, fields:{} };
const FIELD_LBL = { 'Grand Stand':'Campo 1', 'Campo 2':'Campo 2' };
function calcTiming(){ TIMING = fieldDelays(MATCHES, m => toTs(m.data, m.horario), m => normCampo(m.campo), Date.now()); }
function timeInfo(m){
  const sched = toTs(m.data, m.horario); if(sched == null) return null;
  if(m.status === 'ao_vivo' && m.startedAt){
    const d = Math.round((m.startedAt - sched) / 60000);
    return d <= 0 ? { k:'ok', t:'Começou no horário' } : d <= GRACE_MIN ? { k:'tol', t:`Começou +${d} min · dentro da folga` } : { k:'late', t:`Começou +${d} min · agenda ajustada` };
  }
  if(m.status === 'agendado'){
    const t = TIMING.out[m.id]; if(!t) return null;
    if(!t.next) return t.delayMin > GRACE_MIN && t.estimatedTs ? { k:'tol', t:`Prev. ${hm(t.estimatedTs)}` } : null;
    const d = Math.round((Date.now() - sched) / 60000);
    if(d < 0) return { k:'ok', t: -d <= 60 ? `Faltam ${-d} min` : `Previsto ${m.horario}` };
    if(d === 0) return { k:'ok', t:'No horário' };
    return d <= GRACE_MIN ? { k:'tol', t:`+${d} min · dentro da folga` } : { k:'late', t:`Agenda +${t.delayMin} min` };
  }
  return null;
}
function startMsg(m){ const s = toTs(m.data, m.horario); if(s == null) return 'Jogo iniciado'; const d = Math.round((Date.now() - s) / 60000); return d <= 0 ? 'Jogo iniciado · no horário' : d <= GRACE_MIN ? `Jogo iniciado · +${d} min, dentro da folga` : `Jogo iniciado · +${d} min, agenda ajustada`; }
function agendaBar(){
  const rows = [];
  Object.entries(TIMING.fields).forEach(([f, v]) => {
    const n = FIELD_LBL[f] || f;
    if(v.shiftMin > 0) rows.push(`<div class="ab late"><b>${n}: agenda +${v.shiftMin} min</b><span>Os próximos jogos deste campo devem começar mais tarde. O site atualiza os horários quando você toca em Iniciar.</span></div>`);
    else if(v.lagMin > 0) rows.push(`<div class="ab tol"><b>${n}: +${v.lagMin} min</b><span>Dentro da folga de ${GRACE_MIN} min. Os horários seguem como no cronograma.</span></div>`);
  });
  return rows.length ? rows.join('') : '<div class="ab ok"><b>Agenda no horário</b><span>Nenhum campo precisa de ajuste agora.</span></div>';
}
function timeChip(m){ const i = timeInfo(m); return i ? `<em class="tm ${i.k}">${esc(i.t)}</em>` : ''; }
function crest(t){
  if(!t) return '<span class="cr none"></span>';
  const src = t.logoUrl ? (/^(data:|https?:)/.test(t.logoUrl) ? t.logoUrl : '../' + t.logoUrl) : '';
  return src ? `<span class="cr"><img src="${esc(src)}" alt=""></span>` : `<span class="cr">${esc((t.name || '').slice(0, 2).toUpperCase())}</span>`;
}
let SEED = null, SCHED = null;
let REC = { matches:[], dupes:[], orphans:[], adopted:[] };
// nome normalizado do time de um jogo (pelo cadastro; sem cadastro, pelo nome gravado)
const nameOfM = (m, s) => { const t = TEAMS.find(x => x.id === m['team' + s + 'Id']); const n = t ? t.name : m['team' + s + 'Name']; return n ? norm(ALIAS[norm(n)] || n) : ''; };
function rebuild(){
  // um jogo por vaga do cronograma: repetidos e jogos do cronograma antigo saem da lista e da classificação
  REC = reconcileMatches(RAWM, SCHED && SCHED.matches, nameOfM);
  MATCHES = syncSchedule(REC.matches, SCHED && SCHED.matches);
  const gr = (SCHED && SCHED.groups) || {};
  const gof = (cat, name) => { const g = gr[cat]; if(!g) return null; for(const k in g) if(g[k].includes(name)) return k; return null; };
  const teams = TEAMS.map(t => ({ ...t, grupo: gof(t.categoria, t.name) || t.grupo }));   // o cronograma oficial manda no grupo
  const draw = {};
  Object.keys(gr).forEach(cat => Object.keys(gr[cat]).forEach((g, gi) => gr[cat][g].forEach((n, pi) => { draw[cat + '|' + n] = pi * 100 + gi; })));
  ENG = createEngine(teams, MATCHES.map(m => ({ ...m, cond:false, refA:m.refA || null, refB:m.refB || null })), { draw });
}
const sides = m => ENG.sides({ ...m, refA:m.refA || null, refB:m.refB || null });
function toast(msg, undo){
  const el = $('toast'); el.hidden = false;
  el.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button id="toastUndo">Desfazer</button>' : ''}`;
  if(undo) $('toastUndo').onclick = async () => { el.hidden = true; await undo(); };
  clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, undo ? 7000 : 3200);
}
async function act(fn, ok){
  try{ const r = await fn(); if(ok) toast(ok); return r; }
  catch(e){ console.error(e); toast('Não consegui salvar: ' + (e.message || 'erro de conexão')); }
}
// botão de dois toques para ações que apagam
function twoTap(btn, run){
  btn.onclick = () => {
    if(btn.dataset.armed){ run(); return; }
    btn.dataset.armed = '1'; btn.dataset.txt = btn.textContent; btn.textContent = 'Toque de novo para confirmar'; btn.classList.add('armed');
    setTimeout(() => { if(btn.isConnected){ delete btn.dataset.armed; btn.textContent = btn.dataset.txt; btn.classList.remove('armed'); } }, 3500);
  };
}

// ---------- login: uma senha da organização + nome de quem está usando ----------
const BOARD_EMAIL = 'lionsboard@spaclions.app';   // a senha digitada é a senha desta conta (nunca fica no código)
const OPK = 'spacOp';
let OP = '', OPFIELD = 'all', WHO = '', booted = false;
try{ const o = JSON.parse(localStorage.getItem(OPK) || 'null'); if(o && o.name){ OP = o.name; OPFIELD = o.field || 'all'; } }catch(e){}
// toda gravação do painel leva o nome de quem fez, para controle interno
const stamp = () => ({ ultimoPor:OP || WHO, ultimoEm:Date.now() });
const updateDoc = (ref, data) => _updateDoc(ref, { ...data, ...stamp() });
const addDoc = (ref, data) => _addDoc(ref, { ...data, criadoPor:OP || WHO, ...stamp() });
const setDoc = (ref, data) => _setDoc(ref, { ...data, ...stamp() }, { merge:true });
async function doLogin(email, pass){
  $('loginMsg').textContent = 'Entrando…';
  try{ await signInWithEmailAndPassword(auth, email, pass); }
  catch(e){ $('loginMsg').textContent = 'Senha incorreta.'; }
}
// senha da organização: se a conta ainda não existe, o primeiro acesso a cria com a senha digitada
async function boardLogin(){
  const p = $('loginPass').value;
  if(!p){ $('loginMsg').textContent = 'Digite a senha.'; return; }
  $('loginMsg').textContent = 'Entrando…';
  try{ await signInWithEmailAndPassword(auth, BOARD_EMAIL, p); return; }catch(e){}
  if(p.length < 6){ $('loginMsg').textContent = 'Senha incorreta.'; return; }
  try{ await createUserWithEmailAndPassword(auth, BOARD_EMAIL, p); }   // 1º acesso: cria a conta e já entra
  catch(e){ $('loginMsg').textContent = e && e.code === 'auth/email-already-in-use' ? 'Senha incorreta.' : 'Não consegui entrar: ' + ((e && e.code) || 'erro'); }
}
$('loginBtn').onclick = boardLogin;
$('loginEmailBtn').onclick = () => { const u = $('loginEmail').value.trim(); if(!u){ $('loginMsg').textContent = 'Digite o e-mail.'; return; } doLogin(u, $('loginPass').value); };
$('firstBtn').onclick = async () => {
  const p = $('loginPass').value;
  if(p.length < 6){ $('loginMsg').textContent = 'Digite acima a senha que a organização vai usar (mínimo 6 caracteres) e toque de novo.'; return; }
  $('loginMsg').textContent = 'Criando o acesso…';
  try{ await createUserWithEmailAndPassword(auth, BOARD_EMAIL, p); }
  catch(e){ $('loginMsg').textContent = e && e.code === 'auth/email-already-in-use' ? 'O acesso já existe. Digite a senha e toque em Entrar.' : 'Não consegui criar o acesso: ' + ((e && e.code) || 'erro'); }
};
$('loginPass').addEventListener('keydown', e => { if(e.key === 'Enter') $('loginBtn').click(); });
// nome de quem está usando e campo que cuida
let whoField = OPFIELD;
function showWho(){
  $('app').hidden = true; $('login').hidden = true; $('who').hidden = false;
  $('whoName').value = OP; whoField = OPFIELD || 'all';
  document.querySelectorAll('#whoField [data-wf]').forEach(b => b.classList.toggle('on', b.dataset.wf === whoField));
}
document.querySelectorAll('#whoField [data-wf]').forEach(b => b.onclick = () => { whoField = b.dataset.wf; document.querySelectorAll('#whoField [data-wf]').forEach(x => x.classList.toggle('on', x === b)); });
$('whoGo').onclick = () => {
  const n = $('whoName').value.trim();
  if(n.length < 2){ $('whoMsg').textContent = 'Escreva seu nome.'; return; }
  OP = n; OPFIELD = whoField; ui.field = whoField;
  try{ localStorage.setItem(OPK, JSON.stringify({ name:OP, field:OPFIELD })); }catch(e){}
  enter();
};
$('whoOut').onclick = () => signOut(auth);
$('whoName').addEventListener('keydown', e => { if(e.key === 'Enter') $('whoGo').click(); });
function enter(){
  $('login').hidden = true; $('who').hidden = true; $('app').hidden = false;
  if(!booted){ booted = true; boot(); } render();
}
onAuthStateChanged(auth, user => {
  if(!user){ $('login').hidden = false; $('who').hidden = true; $('app').hidden = true; WHO = ''; return; }
  WHO = user.email || '';
  if(!OP) showWho(); else enter();
});
setInterval(() => { if(ui.tab === 'jogos' && !ui.open && !$('app').hidden && !document.activeElement?.matches?.('input,select,textarea')) render(); }, 30000);
function boot(){
  loadStatic().then(() => { rebuild(); render(); });
  const sub = (n, set) => onSnapshot(collection(db, n), snap => { set(snap.docs.map(d => ({ id:d.id, ...d.data() }))); rebuild(); render(); }, err => console.error(n, err));
  sub('teams', v => TEAMS = v); sub('matches', v => { RAWM = v; }); sub('announcements', v => ANN = v);
  sub('scorers', v => SCORERS = v); sub('sumulas', v => SUMS = v); sub('matchEvents', v => EVENTS = v);
}

// ---------- navegação ----------
$('nav').onclick = e => {
  const b = e.target.closest('[data-t]'); if(!b) return;
  ui.tab = b.dataset.t; ui.open = null; ui.picker = null; render();
  window.scrollTo(0, 0);
};

// ---------- render ----------
function keepInputs(fn){
  const saved = {}; document.querySelectorAll('#view input,#view textarea,#ov input,#ov textarea,#ov select').forEach(el => { if(el.id) saved[el.id] = el.value; });
  const act = document.activeElement && document.activeElement.id;
  fn();
  Object.entries(saved).forEach(([id, v]) => { const el = $(id); if(el && v !== '' && el.tagName !== 'SELECT') el.value = v; });
  if(act && $(act) && $(act).tagName !== 'SELECT') $(act).focus();
}
function render(){ keepInputs(draw); }
function draw(){
  if($('app').hidden) return;
  if(!ENG) rebuild();
  document.querySelectorAll('#nav [data-t]').forEach(b => b.classList.toggle('on', b.dataset.t === ui.tab));
  const live = MATCHES.filter(m => m.status === 'ao_vivo').length;
  $('topLive').innerHTML = live ? `<i class="dot live"></i>${live} ao vivo` : '';
  const [eSent, eTot] = sumStats(elencoGroups());
  $('nbSum').hidden = !eTot; $('nbSum').textContent = eSent + '/' + eTot;
  $('topTitle').textContent = { jogos:'Jogos', tabelas:'Tabelas e grupos', avisos:'Avisos', sumulas:'Elencos', ajustes:'Ajustes' }[ui.tab];
  $('view').innerHTML = ui.tab === 'jogos' ? vJogos() : ui.tab === 'tabelas' ? vTabelas() : ui.tab === 'avisos' ? vAvisos() : ui.tab === 'sumulas' ? vSumulas() : vAjustes();
  bind();
  drawOverlay();
}

// ---------- JOGOS ----------
function matchCard(m){
  const s = sides(m), live = m.status === 'ao_vivo', done = m.status === 'encerrado';
  const sc = (live || done) ? (m.semPlacar ? '<div class="mc-sc x">sem placar</div>' : `<div class="mc-sc">${m.scoreA ?? 0}<i>–</i>${m.scoreB ?? 0}</div>`) : '<div class="mc-sc x">vs</div>';
  return `<button class="mc${live ? ' live' : ''}${done ? ' done' : ''}" data-open="${m.id}">
    <div class="mc-top"><b>${esc(m.horario || '--:--')}</b><span>${esc(DAY[m.data] || '')} · ${fieldH(m.campo)}</span><em class="chip-s">${esc(CAT_SHORT[m.categoria] || m.categoria)}</em>${live ? '<em class="chip-s lv"><i class="dot live"></i>Ao vivo</em>' : ''}${done ? '<em class="chip-s">Encerrado</em>' : ''}</div>
    <div class="mc-vs"><div class="mc-t">${crest(s.A.team)}<span class="${s.A.team ? '' : 'pend'}">${esc(s.A.label)}</span></div>${sc}<div class="mc-t">${crest(s.B.team)}<span class="${s.B.team ? '' : 'pend'}">${esc(s.B.label)}</span></div></div>
    <div class="mc-foot">${esc(lbl(m))}${timeChip(m)}<span class="lus">${lineChips(m)}</span></div></button>`;
}
function matchMini(m){
  const s = sides(m);
  return `<button class="mm" data-open="${m.id}"><div class="mm-t"><b>${esc(m.horario || '--:--')}</b><em class="chip-s">${esc(CAT_SHORT[m.categoria] || m.categoria)}</em></div>${timeChip(m)}
    <div class="mm-tm">${crest(s.A.team)}<span class="${s.A.team ? '' : 'pend'}">${esc(s.A.label)}</span></div><div class="mm-tm">${crest(s.B.team)}<span class="${s.B.team ? '' : 'pend'}">${esc(s.B.label)}</span></div>
    ${lbl(m) ? `<div class="mm-r">${esc(lbl(m))}</div>` : ''}</button>`;
}
// Aviso: o cronograma do site tem jogos que o banco ainda não tem (ou o banco guarda jogos de um cronograma antigo).
// Um toque em "Atualizar o painel" cria os jogos novos e apaga os antigos que ainda não começaram.
const isStaleDoc = m => !!(SCHED && SCHED.matches && SCHED.matches.length && m && m.key && !SCHED.matches.some(s => s.key === m.key));
const isDupeDoc = m => !!(m && REC.dupes.some(x => x.id === m.id));
// apaga um jogo que saiu do cronograma oficial junto com os lançamentos dele (e tira os pontos dos pontuadores)
async function dropStaleMatch(id){
  const m = RAWM.find(x => x.id === id); if(!m || !(isStaleDoc(m) || isDupeDoc(m))) return false;
  const evs = EVENTS.filter(e => e.matchId === id), per = {};
  evs.forEach(e => { if(e.scorerId) per[e.scorerId] = (per[e.scorerId] || 0) + (e.pontos || 0); });
  for(const [sid, p] of Object.entries(per)){ const sc = SCORERS.find(x => x.id === sid); if(sc) await updateDoc(doc(db, 'scorers', sid), { points:Math.max(0, (sc.points || 0) - p) }); }
  for(const e of evs) await deleteDoc(doc(db, 'matchEvents', e.id));
  await deleteDoc(doc(db, 'matches', id));
  return true;
}
function staleBar(){
  if(!SCHED || !SCHED.matches || !SCHED.matches.length || !RAWM.length) return '';
  const have = new Set(RAWM.map(m => m.key).filter(Boolean));
  const novos = SCHED.matches.filter(s => !have.has(s.key));
  const antigos = REC.orphans, dupes = REC.dupes, adopted = REC.adopted;
  if(!novos.length && !antigos.length && !dupes.length && !adopted.length) return '';
  const nm = m => { const s = sides(m); return esc(`${m.horario || '--:--'} · ${s.A.label} × ${s.B.label}`); };
  const pl = (n, um, varios) => n > 1 ? `${n} ${varios}` : `${n} ${um}`;
  const parts = [];
  if(dupes.length) parts.push(pl(dupes.length, 'jogo repetido', 'jogos repetidos'));
  if(adopted.length) parts.push(pl(adopted.length, 'jogo lançado no cronograma antigo (mesmo confronto do oficial)', 'jogos lançados no cronograma antigo (mesmo confronto do oficial)'));
  if(antigos.length) parts.push(pl(antigos.length, 'jogo antigo', 'jogos antigos') + ' fora do cronograma');
  if(novos.length) parts.push(pl(novos.length, 'jogo novo que ainda não está', 'jogos novos que ainda não estão') + ' no painel');
  const usadosAnt = antigos.filter(matchUsed);
  const dupeUsados = dupes.filter(m => matchUsed(m) || EVENTS.some(e => e.matchId === m.id));
  return `<div class="warn stale"><b>Tem jogo fora do lugar</b>
    <span>${parts.join(' · ')}. O site já mostra cada jogo uma vez só. Toque em Corrigir para deixar o banco igual. Nenhum jogo com placar é apagado.</span>
    <button class="big-btn go" data-syncnow>Corrigir e atualizar agora</button>
    ${adopted.length ? `<span class="mut">Estes já tinham resultado e passam a valer como o jogo oficial:</span>${adopted.map(x => `<span class="mut">• ${nm(x.orig)}</span>`).join('')}` : ''}
    ${usadosAnt.length ? `<span class="mut">Jogo${usadosAnt.length > 1 ? 's' : ''} antigo${usadosAnt.length > 1 ? 's' : ''} com lançamentos, sem jogo oficial igual (abra e toque em Apagar este jogo):</span>${usadosAnt.map(m => `<button class="big-btn sm" data-open="${m.id}">${nm(m)}</button>`).join('')}` : ''}
    ${dupeUsados.length ? `<span class="mut">Repetido${dupeUsados.length > 1 ? 's' : ''} com lançamentos (confira qual cópia vale; abra e apague a outra):</span>${dupeUsados.map(m => `<button class="big-btn sm" data-open="${m.id}">${nm(m)}</button>`).join('')}` : ''}</div>`;
}
// Corrige o banco: jogo antigo com resultado vira o jogo oficial do mesmo confronto, repetido em branco sai, e o cronograma é sincronizado
async function fixAll(){
  const adopted = REC.adopted.slice(), dupes = REC.dupes.slice();
  for(const a of adopted){ const d = a.doc; await updateDoc(doc(db, 'matches', a.orig.id), { key:d.key, categoria:d.categoria, fase:d.fase, rotulo:d.rotulo, data:d.data, horario:d.horario, campo:d.campo, cond:!!d.cond }); }
  for(const x of dupes){ if(!matchUsed(x) && !EVENTS.some(e => e.matchId === x.id)) await deleteDoc(doc(db, 'matches', x.id)); }
  await syncAll();
}
function vJogos(){
  if(!MATCHES.length) return staleBar() + `<div class="empty-state"><h2>Ainda não há jogos</h2><p>Vá em <b>Ajustes</b> e toque em “Preparar o torneio”. São dois toques e o cronograma inteiro entra.</p><button class="big-btn go" data-goto="ajustes">Ir para Ajustes</button></div>`;
  if(!ui.day){ const t = new Date().toISOString().slice(0, 10); ui.day = t === '2026-12-13' ? '2026-12-13' : '2026-12-12'; }
  if(ui.field == null) ui.field = OPFIELD || 'all';
  const list = MATCHES.filter(m => m.data === ui.day && (ui.cat === 'all' || m.categoria === ui.cat) && (ui.field === 'all' || normCampo(m.campo) === ui.field)).sort(byTime);
  const liveAll = MATCHES.filter(m => m.status === 'ao_vivo' && (ui.field === 'all' || normCampo(m.campo) === ui.field)).sort(byTime);
  const next = list.filter(m => m.status === 'agendado'), done = list.filter(m => m.status === 'encerrado');
  calcTiming();
  // próximos jogos juntos: 1 de cada campo (com botões de iniciar) e, embaixo, os campos lado a lado
  const byField = [['Grand Stand', 'Main Ground'], ['Campo 2', 'Lions Field']].filter(([f]) => ui.field === 'all' || ui.field === f)
    .map(([f]) => ({ f, games: next.filter(m => normCampo(m.campo) === f).slice(0, 3) })).filter(x => x.games.length);
  const pair = byField.map(x => x.games[0]).sort(byTime);
  const shown = new Set(byField.flatMap(x => x.games.map(m => m.id)));
  const rest = next.filter(m => !shown.has(m.id));
  const startBtns = m => (sides(m).A.team && sides(m).B.team)
    ? `<button class="big-btn go" data-quick="${m.id}">▶ Iniciar este jogo</button><button class="big-btn ns" data-quickns="${m.id}"><b>▶ Iniciar sem placar</b><span>No site: “jogo iniciado · placar em breve”</span></button>`
    : '<p class="mut">Este jogo ainda não tem os dois times definidos. Ele libera sozinho quando a fase anterior terminar.</p>';
  const lockHtml = lockBar(true);
  const nextHtml = pair.length ? `<h2 class="sh">Próximos jogos <small>um de cada campo</small></h2>${pair.map(m => `<div class="mcs">${matchCard(m)}</div>${startBtns(m)}`).join('')}
    ${byField.some(x => x.games.length > 1) ? `<h2 class="sh">Lado a lado <small>a seguir em cada campo</small></h2><div class="sbs">${byField.map(({ f, games }) => `<div class="sbc"><div class="sbc-h">${fieldH(f)}</div>${games.length > 1 ? games.slice(1).map(matchMini).join('') : '<p class="mut">Sem mais jogos neste campo.</p>'}</div>`).join('')}</div>` : ''}` : '';
  // jogos encerrados sem placar ficam numa seção própria (qualquer dia), para informar o placar depois
  const pend = MATCHES.filter(m => m.status === 'encerrado' && m.semPlacar && (ui.field === 'all' || normCampo(m.campo) === ui.field)).sort((x, y) => (x.data + (x.horario || '')).localeCompare(y.data + (y.horario || '')));
  const doneNew = done.filter(m => !m.semPlacar).sort((x, y) => (y.finishedAt || 0) - (x.finishedAt || 0));
  const lastDone = doneNew.slice(0, 3), olderDone = doneNew.slice(3).sort(byTime);
  const rc = recentChanges().filter(r => ui.field === 'all' || normCampo(r.m.campo) === ui.field);
  return `${staleBar()}<div class="chips">${[['2026-12-12', 'Sábado 12'], ['2026-12-13', 'Domingo 13']].map(([v, l]) => `<button class="chip${ui.day === v ? ' on' : ''}" data-day="${v}">${l}</button>`).join('')}</div>
    <div class="chips">${[['all', 'Os dois campos'], ['Grand Stand', 'Campo 1 · Main'], ['Campo 2', 'Campo 2 · Lions']].map(([v, l]) => `<button class="chip sm${ui.field === v ? ' on' : ''}" data-field="${v}">${l}</button>`).join('')}</div>
    <select class="sel" data-catsel aria-label="Categoria"><option value="all">Todas as categorias</option>${CATS.map(c => `<option value="${esc(c)}"${ui.cat === c ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>
    ${agendaBar()}
    <p class="sumline"><b>${liveAll.length}</b> ao vivo · <b>${next.length}</b> a seguir · <b>${done.length}</b> encerrados</p>
    ${rc.length ? `<details class="dn chg"><summary>↶ Últimas alterações <small>${rc.length}</small></summary><div class="chgl">${rc.map(({ m, e, top }) => { const s = sides(m); return `<div class="chg-r"><div><b>${esc(m.horario || '')} · ${esc(s.A.label)} × ${esc(s.B.label)}</b><span>${esc(e.x)} · ${hm(e.t)}${e.by ? ' · ' + esc(e.by) : ''}</span></div><div class="evb"><button data-open="${m.id}">Abrir</button>${top ? `<button class="x" data-undolast="${m.id}">Desfazer</button>` : ''}</div></div>`; }).join('')}</div></details>` : ''}
    ${liveAll.length ? `<h2 class="sh">Ao vivo agora</h2><div class="mcs">${liveAll.map(matchCard).join('')}</div>` : ''}
    ${pend.length ? `<h2 class="sh">Placar pendente <small>${pend.length} · toque no jogo e informe o placar</small></h2><div class="mcs">${pend.map(matchCard).join('')}</div>` : ''}
    ${lockHtml}${nextHtml}
    ${lastDone.length ? `<h2 class="sh">Últimos encerrados <small>toque para corrigir</small></h2><div class="mcs">${lastDone.map(matchCard).join('')}</div>` : ''}
    ${olderDone.length ? `<details class="dn" open><summary>Todos os outros encerrados, do primeiro ao último <small>${olderDone.length}</small></summary><div class="mcs">${olderDone.map(matchCard).join('')}</div></details>` : ''}
    ${rest.length ? `<h2 class="sh">Depois <small>${rest.length}</small></h2><div class="mcs">${rest.map(matchCard).join('')}</div>` : (!pair.length ? '<p class="mut">Nenhum jogo a seguir neste filtro.</p>' : '')}`;
}

// ---------- TRAVAR A TABELA (Masculino) ----------
const LOCK_CAT = 'Masculino Adulto';
function lockBar(compact){
  const gt = ENG.tables(LOCK_CAT);
  if(Object.keys(gt.groups).length < 2) return '';
  const r = ENG.ranking(LOCK_CAT);
  if(r.locked){
    const t0 = (r.list.find(x => x.team.rankFixoEm) || {}).team || {};
    const quem = t0.rankFixoPor ? ` por ${esc(t0.rankFixoPor)}` : '', quando = t0.rankFixoEm ? ` às ${hm(t0.rankFixoEm)}` : '';
    return compact ? '' : `<div class="lockbar on"><div><b>🔒 Tabela do Masculino travada</b><span>Travada${quem}${quando}. Nada mais muda o ranking nem as oitavas.</span></div><button class="lnk" data-unlock>Destravar</button></div>`;
  }
  if(!gt.done) return '';
  return `<div class="lockbar"><div><b>🔓 Tabela do Masculino aberta</b><span>${gt.complete ? 'Qualquer correção de placar de grupo ainda pode mudar o ranking e as oitavas.' : 'Faltam jogos de grupo. Só trave quando o ranking estiver certo.'}</span></div><button class="big-btn go sm" data-lock>🔒 Travar a tabela agora</button></div>`;
}
async function setRankLock(on){
  const rows = ENG.ranking(LOCK_CAT).list, now = Date.now(), who = OP || WHO;
  const nm = x => norm(x || '');
  await act(async () => {
    await Promise.all(rows.flatMap(r => TEAMS.filter(t => t.categoria === LOCK_CAT && nm(t.name) === nm(r.team.name)).map(t =>
      updateDoc(doc(db, 'teams', t.id), on ? { rankFixo:r.pos, rankFixoEm:now, rankFixoPor:who } : { rankFixo:null, rankFixoEm:null, rankFixoPor:null }))));
  }, on ? 'Tabela do Masculino travada' : 'Tabela do Masculino destravada');
}

// ---------- TABELAS E GRUPOS ----------
function vTabelas(){
  if(!MATCHES.length) return `<div class="empty-state"><h2>Ainda não há jogos</h2><p>Vá em <b>Ajustes</b> e toque em <b>Sincronizar tudo</b>.</p><button class="big-btn go" data-goto="ajustes">Ir para Ajustes</button></div>`;
  if(!ui.tcat || !CATS.includes(ui.tcat)) ui.tcat = CATS[0];
  const cat = ui.tcat, t = ENG.tables(cat), gn = Object.keys(t.groups);
  const row = (r, i, dest) => `<tr${dest ? ` class="dz ${dest[0]}"` : ''}><td class="n"><div class="nw"><span class="pos">${i + 1}</span>${crest(r.team)}<span class="nm">${esc(r.team.name)}</span></div>${r.tb && r.j ? `<em class="tb" title="Desempate">${esc(r.tb)}</em>` : ''}</td><td>${r.j}</td><td>${r.v}</td><td>${r.e}</td><td>${r.d}</td><td>${r.saldo > 0 ? '+' : ''}${r.saldo}</td><td><b>${r.pts}</b></td></tr>`;
  const head = d => `<tr><th>Time</th><th>J</th><th>V</th><th>E</th><th>D</th><th>Sld</th><th>Pts</th></tr>`;
  const cards = gn.map(g => `<div class="card gcard"><div class="ch"><b>${g === 'Único' ? 'Classificação' : 'Grupo ' + esc(g)}</b><span class="mut">${t.groups[g].length} times</span></div>
      <table class="gt">${head(false)}${t.groups[g].map((r, i) => row(r, i, null)).join('')}</table></div>`).join('');
  let rank = '';
  if(gn.length > 1 && cat === 'Masculino Adulto'){
    const r = ENG.ranking(cat);
    rank = `${lockBar(false)}<div class="card gcard"><div class="ch"><b>Ranking único</b><span class="mut">${ENG.ranking(cat).locked ? '🔒 travado' : t.complete ? 'definido' : 'parcial'}</span></div>
      <div class="lg"><i class="o"></i>Ouro direto (1º–3º)<i class="p"></i>Oitavas (4º–13º)<i class="s"></i>Shield (14º–16º)</div><table class="gt">${head(true)}${r.list.map((x, i) => row(x, i, x.pos <= 3 ? ['ouro', 'Ouro direto'] : x.pos <= 13 ? ['oit', 'Oitavas'] : ['shd', 'Shield'])).join('')}</table></div>`;
  }
  let tri = '';
  ['ouro', 'prata'].forEach(k => {
    const T = ENG.triangular(cat, k); if(!T) return;
    tri += `<div class="card gcard"><div class="ch"><b>Taça ${k === 'ouro' ? 'Ouro' : 'Prata'}</b><span class="mut">${T.ready ? `${T.done} de ${T.total} jogos` : 'aguardando os grupos'}</span></div>
      ${T.ready ? `<table class="gt">${head(false)}${T.rows.map((r, i) => row(r, i, null)).join('')}</table>` : '<p class="mut" style="padding:0 16px 14px">Os 3 times entram aqui quando os grupos terminarem.</p>'}</div>`;
  });
  const ko = MATCHES.filter(m => m.categoria === cat && m.fase !== 'grupo' && !m.cond).sort(byTime);
  const secs = {};
  ko.forEach(m => { const r = lbl(m); const k = r.includes(' · ') ? r.split(' · ')[0] : 'Fase final'; (secs[k] = secs[k] || []).push(m); });
  const kr = m => { const s = sides(m), live = m.status === 'ao_vivo', done = m.status === 'encerrado';
    const lr = lbl(m); const lb = lr.includes(' · ') ? lr.split(' · ').slice(1).join(' · ') : lr;
    const sc = (live || done) ? (m.semPlacar ? 'sem placar' : `${m.scoreA ?? 0} – ${m.scoreB ?? 0}`) : 'vs';
    return `<button class="kr${live ? ' live' : ''}${done ? ' done' : ''}" data-open="${m.id}"><span class="kh">${esc(DAY[m.data] || '')} ${esc(m.horario || '')}</span><span class="kl">${esc(lb)}</span><span class="kt"><span class="${s.A.team ? '' : 'pend'}">${esc(s.A.label)}</span><i>${sc}</i><span class="${s.B.team ? '' : 'pend'}">${esc(s.B.label)}</span></span></button>`; };
  const koHtml = Object.keys(secs).map(k => `<div class="card gcard"><div class="ch"><b>${esc(k)}</b></div><div class="krs">${secs[k].map(kr).join('')}</div></div>`).join('');
  return `<div class="chips scroll">${CATS.map(c => `<button class="chip sm${ui.tcat === c ? ' on' : ''}" data-tabcat="${esc(c)}">${esc(CAT_SHORT[c] || c)}</button>`).join('')}</div>
    <p class="sumline"><b>${t.done}</b> de <b>${t.total}</b> jogos de grupo encerrados · desempate: vitórias, saldo (sem limite por jogo)</p>
    ${rank}${cards}${tri}${koHtml ? `<h2 class="sh">Mata-mata e fase final</h2>${koHtml}` : ''}
    <p class="mut">Tudo se calcula sozinho pelos placares. Toque num jogo para abrir.</p>`;
}

// ---------- jogo aberto ----------
const sameTeamDoc = (s, t) => s.teamId === t.id || (s.categoria === t.categoria && norm(s.teamName || '') === norm(t.name));
const normAtl = a => typeof a === 'string' ? parseAtleta(a) : { name:a.name || '', number:String(a.number || ''), ...(a.suplente ? { suplente:true } : {}) };
function elencoDe(t){
  const l = SUMS.filter(s => sameTeamDoc(s, t) && (s.tipo === 'elenco' || (!s.tipo && s.status === 'aprovada'))).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  return l[0] ? { ...l[0], atletas:(l[0].atletas || []).map(normAtl) } : null;
}
function lineupDe(t, m){
  const key = m.key || m.id;
  const l = SUMS.filter(s => s.tipo === 'jogo' && sameTeamDoc(s, t) && s.matchKey === key).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  return l[0] ? { ...l[0], atletas:(l[0].atletas || []).map(normAtl) } : null;
}
function rosterOf(t, m){
  const lu = lineupDe(t, m), el = elencoDe(t);
  const names = (lu ? lu.atletas : el ? el.atletas : []).map(a => ({ ...a }));
  if(!lu) SCORERS.filter(s => s.teamId === t.id).forEach(s => { if(!names.some(n => n.name === s.name)) names.push({ name:s.name, number:'' }); });
  return { names, kind: lu ? 'jogo' : el ? 'elenco' : 'nenhum' };
}
function parseAtleta(raw){
  const s = String(raw || '').trim(); const m = s.match(/^(.*?)\s*(?:[—–-]|#)\s*(\d{1,3})\s*$/);
  return m ? { name:m[1].trim(), number:m[2] } : { name:s, number:'' };
}
function eventsOfMatch(id){ return EVENTS.filter(e => e.matchId === id).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)); }
function resolvedTeamId(m, side){
  const direct = side === 'A' ? m.teamAId : m.teamBId; if(direct) return direct;
  const t = sides(m)[side].team; return t ? t.id : null;
}
// ---------- histórico de alterações ----------
// Cada jogo guarda as últimas 10 alterações com o necessário para desfazer. Assim qualquer errata,
// na hora ou horas depois, volta com um toque em "Desfazer", e os lançamentos podem ser editados.
const HIST_MAX = 10;
const nz = v => v == null ? null : v;
const histPush = (m, k, x, u) => [...(m.hist || []), { t:Date.now(), by:OP || WHO || '', k, x, u:u || {} }].slice(-HIST_MAX);
const lastHist = m => (m && m.hist && m.hist.length) ? m.hist[m.hist.length - 1] : null;
const sideLbl = (m, side) => sides(m)[side].label;
const fresh = m => MATCHES.find(x => x.id === m.id) || m;
const evTxt = (e, lbl) => `+${e.pontos} ${TIPO_LABEL[e.tipo] || e.tipo}${e.playerName ? ' · ' + e.playerName : ''}${lbl ? ' (' + lbl + ')' : ''}`;
const evData = e => ({ teamSide:e.teamSide, teamId:nz(e.teamId), playerName:e.playerName || '', tipo:e.tipo, pontos:e.pontos, createdAt:e.createdAt || Date.now() });
// pontos de cada artilheiro calculados em memória: duas escritas seguidas não dependem do snapshot
function scorerBook(){
  const pts = {};
  const get = id => (id in pts) ? pts[id] : ((SCORERS.find(x => x.id === id) || {}).points || 0);
  return { get, add(id, d){ pts[id] = Math.max(0, get(id) + d); }, all:() => pts };
}
async function scorerFor(teamId, name){
  const ex = SCORERS.find(x => x.teamId === teamId && x.name === name);
  return ex ? ex.id : (await addDoc(collection(db, 'scorers'), { name, teamId, points:0 })).id;
}
// cria o lançamento, soma no artilheiro e no placar. extra(evId) = campos do jogo gravados junto (histórico etc.)
async function addEventCore(m, d, extra){
  m = fresh(m);
  const book = scorerBook(); let scorerId = null;
  if(d.playerName){ scorerId = await scorerFor(d.teamId, d.playerName); book.add(scorerId, d.pontos); await updateDoc(doc(db, 'scorers', scorerId), { points:book.get(scorerId) }); }
  const evId = (await addDoc(collection(db, 'matchEvents'), { matchId:m.id, teamSide:d.teamSide, teamId:d.teamId, playerName:d.playerName || '', tipo:d.tipo, pontos:d.pontos, scorerId, createdAt:d.createdAt || Date.now() })).id;
  const f = d.teamSide === 'A' ? 'scoreA' : 'scoreB';
  await updateDoc(doc(db, 'matches', m.id), { [f]:(m[f] || 0) + d.pontos, ...extra(evId) });
  return evId;
}
// apaga o lançamento e tira os pontos do artilheiro e do placar
async function deleteEventCore(m, ev, extra){
  m = fresh(m);
  if(ev.scorerId && SCORERS.some(x => x.id === ev.scorerId)){ const b = scorerBook(); b.add(ev.scorerId, -ev.pontos); await updateDoc(doc(db, 'scorers', ev.scorerId), { points:b.get(ev.scorerId) }); }
  const f = ev.teamSide === 'A' ? 'scoreA' : 'scoreB';
  await updateDoc(doc(db, 'matches', m.id), { [f]:Math.max(0, (m[f] || 0) - ev.pontos), ...extra });
  await deleteDoc(doc(db, 'matchEvents', ev.id));
}
// troca tipo, time ou jogador de um lançamento, acertando placar e artilheiros de uma vez
async function editEventCore(m, ev, to, extra){
  m = fresh(m);
  const tp = SCORE_TYPES.find(t => t.id === to.tipo);
  const teamId = to.side === ev.teamSide && ev.teamId ? ev.teamId : resolvedTeamId(m, to.side);
  if(!teamId) throw new Error('time do lançamento não definido');
  const book = scorerBook(); let scorerId = null;
  if(ev.scorerId && SCORERS.some(x => x.id === ev.scorerId)) book.add(ev.scorerId, -ev.pontos);
  if(to.name){ scorerId = await scorerFor(teamId, to.name); book.add(scorerId, tp.pts); }
  for(const [id, p] of Object.entries(book.all())) await updateDoc(doc(db, 'scorers', id), { points:p });
  const sc = { scoreA:m.scoreA || 0, scoreB:m.scoreB || 0 };
  const fo = ev.teamSide === 'A' ? 'scoreA' : 'scoreB', fn = to.side === 'A' ? 'scoreA' : 'scoreB';
  sc[fo] = Math.max(0, sc[fo] - ev.pontos); sc[fn] += tp.pts;
  await updateDoc(doc(db, 'matchEvents', ev.id), { teamSide:to.side, teamId, playerName:to.name || '', tipo:to.tipo, pontos:tp.pts, scorerId });
  await updateDoc(doc(db, 'matches', m.id), { ...sc, ...extra });
}
async function addPoint(m, side, tipo, name){
  m = fresh(m);
  const tp = SCORE_TYPES.find(t => t.id === tipo);
  const teamId = resolvedTeamId(m, side);
  if(!teamId){ toast('Defina primeiro quem joga neste lado.'); return; }
  const flip = m.status === 'agendado';
  const base = { [side === 'A' ? 'teamAId' : 'teamBId']:teamId };
  if(flip){ base.status = 'ao_vivo'; if(!m.startedAt) base.startedAt = Date.now(); }
  const other = side === 'A' ? 'scoreB' : 'scoreA'; if(m[other] == null) base[other] = 0;
  if(m.semPlacar){ base.semPlacar = false; if(m.scoreA == null) base.scoreA = 0; if(m.scoreB == null) base.scoreB = 0; }
  const txt = evTxt({ pontos:tp.pts, tipo, playerName:name || '' }, sideLbl(m, side));
  return addEventCore(m, { teamSide:side, teamId, playerName:name || '', tipo, pontos:tp.pts }, evId => ({ ...base, hist:histPush(m, 'pt', txt, { ev:evId, ...(flip ? { m:{ status:'agendado', startedAt:nz(m.startedAt) } } : {}) }) }));
}
// apagar lançamento. Com coalesce (o "Desfazer" logo após lançar) o ponto some do histórico; senão fica registrado e volta com Desfazer
async function undoEvent(evId, coalesce){
  const ev = EVENTS.find(x => x.id === evId); if(!ev) return false;
  const m = MATCHES.find(x => x.id === ev.matchId); if(!m) return false;
  const h = m.hist || [], last = h[h.length - 1];
  if(coalesce && last && last.k === 'pt' && last.u && last.u.ev === evId) await deleteEventCore(m, ev, { ...(last.u.m || {}), hist:h.slice(0, -1) });
  else await deleteEventCore(m, ev, { hist:histPush(m, 'ptdel', 'Apagou ' + evTxt(ev, sideLbl(m, ev.teamSide)), { e:evData(ev), ev:ev.id }) });
  return true;
}
async function changeEvent(evId, to){
  const ev = EVENTS.find(x => x.id === evId); if(!ev) return false;
  const m = MATCHES.find(x => x.id === ev.matchId); if(!m) return false;
  const old = { side:ev.teamSide, tipo:ev.tipo, name:ev.playerName || '' };
  const tp = SCORE_TYPES.find(t => t.id === to.tipo);
  const txt = 'Corrigiu para ' + evTxt({ pontos:tp.pts, tipo:to.tipo, playerName:to.name }, sideLbl(m, to.side));
  const h = m.hist || [], last = h[h.length - 1];
  // várias correções seguidas no mesmo lançamento viram uma só: Desfazer volta ao original
  const hist = (last && last.k === 'pted' && last.u && last.u.ev === ev.id && Date.now() - (last.t || 0) < 10 * 60000)
    ? [...h.slice(0, -1), { ...last, t:Date.now(), by:OP || WHO || '', x:txt }]
    : histPush(m, 'pted', txt, { ev:ev.id, old });
  await editEventCore(m, ev, to, { hist });
  return true;
}
// desfaz a última alteração do jogo, seja ela qual for
// semPlacar: o jogo vira "iniciado" no site, sem 0 × 0, e o placar entra depois (ou nunca é acompanhado ao vivo)
async function startMatch(m, semPlacar){
  m = fresh(m);
  const patch = semPlacar ? { status:'ao_vivo', startedAt:Date.now(), semPlacar:true }
    : { status:'ao_vivo', startedAt:Date.now(), scoreA:m.scoreA ?? 0, scoreB:m.scoreB ?? 0, semPlacar:false };
  return updateDoc(doc(db, 'matches', m.id), { ...patch, hist:histPush(m, 'ini', semPlacar ? 'Iniciou o jogo sem placar' : 'Iniciou o jogo', { m:{ status:'agendado', startedAt:nz(m.startedAt), scoreA:nz(m.scoreA), scoreB:nz(m.scoreB), semPlacar:nz(m.semPlacar) } }) });
}
async function undoLast(id){
  const m = MATCHES.find(x => x.id === id), e = lastHist(m); if(!e) return null;
  const rest = m.hist.slice(0, -1), u = e.u || {};
  const ev = u.ev && EVENTS.find(x => x.id === u.ev);
  if(e.k === 'pt' && ev) await deleteEventCore(m, ev, { ...(u.m || {}), hist:rest });
  else if(e.k === 'ptdel' && u.e) await addEventCore(m, u.e, nid => ({ hist:rest.map(h => (h.u && h.u.ev && h.u.ev === u.ev) ? { ...h, u:{ ...h.u, ev:nid } } : h) }));
  else if(e.k === 'pted' && ev && u.old) await editEventCore(m, ev, u.old, { hist:rest });
  else await updateDoc(doc(db, 'matches', m.id), { ...(u.m || {}), hist:rest });
  return e;
}
const undoLastToast = async id => { const e = await act(() => undoLast(id)); if(e) toast('Desfeito: ' + e.x); };
// toque no "Desfazer" do aviso de um ponto recém lançado (usa o mesmo histórico)
function recentChanges(){
  const rows = [];
  MATCHES.forEach(m => (m.hist || []).forEach((e, i, arr) => rows.push({ m, e, top:i === arr.length - 1 })));
  return rows.sort((x, y) => (y.e.t || 0) - (x.e.t || 0)).slice(0, 15);
}
function renderOverlay(){ keepInputs(drawOverlay); }
function drawOverlay(){
  const ov = $('ov');
  const m = ui.open ? (MATCHES.find(x => x.id === ui.open) || REC.orphans.concat(REC.dupes).find(x => x.id === ui.open) || null) : null;
  if(!m){ ov.hidden = true; ov.innerHTML = ''; document.body.classList.remove('lock'); return; }
  ov.hidden = false; document.body.classList.add('lock');
  if(ui.picker || ui.edit) $('toast').hidden = true;
  const s = sides(m), live = m.status === 'ao_vivo', done = m.status === 'encerrado', sched = m.status === 'agendado';
  const side = ui.side, st = s[side];
  const evs = eventsOfMatch(m.id);
  const unresolved = ['A', 'B'].filter(k => !s[k].team);
  const catTeams = TEAMS.filter(t => t.categoria === m.categoria).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  const lastH = lastHist(m);
  const grpWarn = done && m.fase === 'grupo' && MATCHES.some(x => x.categoria === m.categoria && x.fase !== 'grupo' && x.status !== 'agendado');
  const delay = (live && m.startedAt && toTs(m.data, m.horario)) ? Math.round((m.startedAt - toTs(m.data, m.horario)) / 60000) : null;
  const main = sched ? `<button class="big-btn go" data-start>▶ Iniciar jogo</button><button class="big-btn ns" data-startns><b>▶ Iniciar sem placar</b><span>No site: “jogo iniciado · placar em breve”</span></button>` : live ? `<button class="big-btn stop" data-finish>■ Encerrar jogo</button>` : `<button class="big-btn" data-reopen>Reabrir jogo</button>`;
  let conf = '';
  if(ui.confirm === 'finish') conf = m.semPlacar ? `<div class="confirm"><b>Encerrar sem placar?</b><p>O site mostra “encerrado · placar em breve”. A tabela e as chaves só contam esse jogo depois que você informar o placar.</p><div class="row2"><button class="big-btn" data-confirm-no>Voltar</button><button class="big-btn stop" data-confirm-yes>Encerrar</button></div></div>` : `<div class="confirm"><b>Encerrar com ${m.scoreA ?? 0} × ${m.scoreB ?? 0}?</b><p>${esc(s.A.label)} ${m.scoreA ?? 0} · ${m.scoreB ?? 0} ${esc(s.B.label)}. A tabela e as chaves são atualizadas na hora.</p><div class="row2"><button class="big-btn" data-confirm-no>Voltar</button><button class="big-btn stop" data-confirm-yes>Encerrar</button></div></div>`;
  ov.innerHTML = `<div class="ovbox">
    <div class="ovbar"><button class="back" data-close>← Jogos</button><span>${esc(m.horario || '')} · ${esc(DAY[m.data] || '')} · ${fieldH(m.campo)}</span></div>
    <div class="ovsub">${timeChip(m)}${esc(CAT_SHORT[m.categoria] || '')} · ${esc(lbl(m))}${m.ultimoPor ? ` · última alteração: ${esc(m.ultimoPor)} às ${hm(m.ultimoEm)}` : ''}${live ? ` · começou às ${hm(m.startedAt)}${delay > 0 ? ` (atraso de ${delay} min)` : ''}` : ''}</div>
    ${isDupeDoc(m) ? `<div class="warn"><b>Jogo repetido</b><span>Este jogo aparece duas vezes. A outra cópia é a que vale. Apague esta.</span><button class="big-btn danger" data-dropstale>Apagar este jogo</button></div>` : isStaleDoc(m) ? `<div class="warn"><b>Jogo do cronograma antigo</b><span>Este jogo não existe mais na tabela oficial. O jogo de verdade é outro: lance o resultado nele e apague este.</span><button class="big-btn danger" data-dropstale>Apagar este jogo</button></div>` : ''}
    ${unresolved.length ? `<div class="warn"><b>Times ainda não definidos.</b> ${unresolved.map(k => `<label>${k === 'A' ? 'Lado A' : 'Lado B'} (${esc(s[k].label)})<select data-setteam="${k}"><option value="">Escolher time…</option>${catTeams.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></label>`).join('')}</div>` : ''}
    <div class="board">
      <div class="bt">${crest(s.A.team)}<b>${esc(s.A.label)}</b></div>
      <div class="bs${m.semPlacar ? ' soon' : ''}">${m.semPlacar ? '<em>placar em breve</em>' : `<span>${m.scoreA ?? 0}</span><i>–</i><span>${m.scoreB ?? 0}</span>`}</div>
      <div class="bt">${crest(s.B.team)}<b>${esc(s.B.label)}</b></div>
    </div>
    ${conf || main}${sched && !conf ? (ui.quickFinal === m.id ? `<div class="confirm"><b>Já foi jogado? Lance o resultado</b><div class="row2"><label>${esc(s.A.label)}<input type="number" inputmode="numeric" id="qfA"></label><label>${esc(s.B.label)}<input type="number" inputmode="numeric" id="qfB"></label></div><div class="row2"><button class="big-btn" data-qfno>Voltar</button><button class="big-btn go" data-qfsave>Salvar e encerrar</button></div></div>` : `<button class="big-btn ns" data-qfopen><b>Já foi jogado: lançar o resultado</b><span>Informe o placar final e o jogo fica encerrado</span></button>`) : ''}
    ${lastH && !conf ? `<button class="undobar" data-undolast="${m.id}"><span>↶ Desfazer</span><b>${esc(lastH.x)}</b><i>${hm(lastH.t)}${lastH.by ? ' · ' + esc(lastH.by) : ''}</i></button>` : ''}
    ${grpWarn ? `<div class="warn"><b>Atenção:</b> este jogo é da fase de grupos e já existe jogo do mata-mata desta categoria em andamento ou encerrado. Se a correção mudar a classificação, confira os confrontos do mata-mata.</div>` : ''}
    ${m.semPlacar && !sched && !conf ? `<div class="nops"><b>${done ? 'Placar pendente' : 'Jogo sem placar'}</b><p>${done ? 'Encerrado sem placar. A tabela e as chaves só contam este jogo depois que você informar o placar final.' : 'No site aparece “jogo iniciado · placar em breve”. Quando tiver o placar (mesa de arbitragem ou depois do jogo), informe aqui e ele aparece para todo mundo.'}</p><div class="row2"><label>${esc(s.A.label)}<input type="number" inputmode="numeric" id="nsA" placeholder="0"></label><label>${esc(s.B.label)}<input type="number" inputmode="numeric" id="nsB" placeholder="0"></label></div><button class="big-btn go" data-shownps>${done ? 'Salvar placar final' : 'Mostrar placar no site'}</button><p class="mut">${done ? '' : 'Para marcar ponto a ponto, informe o placar de agora (0 e 0 se estiver começando) e os botões de pontos aparecem.'}</p></div>` : ''}
    ${done && !conf && !m.semPlacar ? `<p class="hint">Jogo encerrado. Errou ou esqueceu um ponto? Lance aqui: o placar e a tabela atualizam na hora.</p>` : ''}
    ${!conf && !m.semPlacar ? `<div class="score">
      <div class="seg2"><button class="${side === 'A' ? 'on' : ''}" data-side="A">${esc(s.A.label)}</button><button class="${side === 'B' ? 'on' : ''}" data-side="B">${esc(s.B.label)}</button></div>
      <div class="types">${SCORE_TYPES.map(t => `<button class="type${t.id === 'penal_try' ? ' wide' : ''}" data-type="${t.id}"><b>+${t.pts}</b><span>${t.label}</span></button>`).join('')}</div>
      <p class="hint">Toque no tipo de ponto de <b>${esc(st.label)}</b> e escolha quem pontuou.</p></div>` : ''}
    <h3 class="sh sm">Lançamentos</h3>
    <div class="evs">${evs.map(e => { const t = e.teamSide === 'A' ? s.A : s.B; return `<div class="ev"><div><b>+${e.pontos} ${esc(TIPO_LABEL[e.tipo] || e.tipo)}</b><span>${esc(e.playerName || 'Sem identificação')} · ${esc(t.label)} · ${hm(e.createdAt)}</span></div><div class="evb"><button data-eedit="${e.id}">Editar</button><button class="x" data-undo="${e.id}">Apagar</button></div></div>`; }).join('') || '<p class="mut">Nenhum ponto lançado ainda.</p>'}</div>
    ${(m.hist || []).length ? `<details class="more hist"><summary>Histórico deste jogo <small>${m.hist.length}</small></summary><div class="hl">${m.hist.slice().reverse().map(h => `<div><i>${hm(h.t)}</i><span>${esc(h.x)}</span>${h.by ? `<em>${esc(h.by)}</em>` : ''}</div>`).join('')}</div><p class="mut">Só a última alteração volta com “Desfazer”. Para voltar mais, desfaça uma de cada vez.</p></details>` : ''}
    <details class="more"><summary>Ajustes manuais</summary>
      <p class="mut">Placar, horário e início real. Mudar o placar aqui não altera os lançamentos de pontos; prefira editar o lançamento acima.</p>
      <div class="row2"><label>${esc(s.A.label)}<input type="number" inputmode="numeric" id="fixA" value="${m.scoreA ?? ''}"></label><label>${esc(s.B.label)}<input type="number" inputmode="numeric" id="fixB" value="${m.scoreB ?? ''}"></label></div>
      <button class="big-btn" data-fixscore>Salvar placar</button>
      <div class="row2"><label>Horário previsto<input type="text" id="fixH" inputmode="numeric" placeholder="HH:MM" value="${esc(m.horario || '')}"></label><label>Campo<select id="fixC"><option value="Grand Stand"${normCampo(m.campo) === 'Grand Stand' ? ' selected' : ''}>Main Ground</option><option value="Campo 2"${normCampo(m.campo) === 'Campo 2' ? ' selected' : ''}>Lions Field</option></select></label></div>
      <button class="big-btn" data-fixsched>Salvar horário e campo</button>
      ${live && m.startedAt ? `<label>Início real (HH:MM)<input type="text" id="fixStart" inputmode="numeric" value="${hm(m.startedAt)}"></label><button class="big-btn" data-fixstart>Salvar início real</button>` : ''}
    </details>
    ${ui.picker ? pickerHtml(m, s) : ''}
    ${ui.edit ? editHtml(m, s) : ''}
  </div>`;
  bindOverlay(m, s);
}
function pickerHtml(m, s){
  const { side, tipo } = ui.picker; const t = s[side].team; const tp = SCORE_TYPES.find(x => x.id === tipo);
  const r = t ? rosterOf(t, m) : { names:[], kind:'nenhum' };
  const note = r.kind === 'jogo' ? `Escalação do jogo · ${r.names.length} atletas` : r.kind === 'elenco' ? 'Elenco completo (o time ainda não enviou a escalação deste jogo)' : '';
  return `<div class="pk"><div class="pkbox"><div class="pkh"><div><b>+${tp.pts} ${tp.label}</b><span>${esc(s[side].label)}</span></div><button data-pkclose>Fechar</button></div>
    ${note ? `<p class="mut pknote">${esc(note)}</p>` : ''}
    <div class="pkl">${r.names.map(a => `<button data-pick="${esc(a.name)}"><i>${esc(a.number || '·')}</i>${esc(a.name)}</button>`).join('') || '<p class="mut">Este time ainda não enviou o elenco. Digite o nome abaixo ou lance sem identificar.</p>'}</div>
    <div class="pkadd"><input id="pkName" placeholder="Outro jogador (nome)"><button data-pickname>Lançar</button></div>
    <button class="skip" data-pick="">Lançar sem identificar o jogador</button></div></div>`;
}
function editHtml(m, s){
  const ev = EVENTS.find(x => x.id === ui.edit); if(!ev) return '';
  const side = ev.teamSide, t = s[side].team;
  const r = t ? rosterOf(t, m) : { names:[], kind:'nenhum' };
  const names = r.names.slice();
  if(ev.playerName && !names.some(n => n.name === ev.playerName)) names.unshift({ name:ev.playerName, number:'' });
  return `<div class="pk"><div class="pkbox">
    <div class="pkh"><div><b>Editar lançamento</b><span>${esc(evTxt(ev, s[side].label))} · ${hm(ev.createdAt)}</span></div><button data-ecl>Pronto</button></div>
    <p class="elab">Tipo de ponto</p>
    <div class="etypes">${SCORE_TYPES.map(x => `<button class="${x.id === ev.tipo ? 'on' : ''}" data-etype="${x.id}"><b>+${x.pts}</b>${x.label}</button>`).join('')}</div>
    <p class="elab">Time</p>
    <div class="seg2"><button class="${side === 'A' ? 'on' : ''}" data-eside="A">${esc(s.A.label)}</button><button class="${side === 'B' ? 'on' : ''}" data-eside="B">${esc(s.B.label)}</button></div>
    <p class="elab">Quem pontuou</p>
    <div class="pkl">${names.map(a => `<button class="${a.name === ev.playerName ? 'on' : ''}" data-epick="${esc(a.name)}"><i>${esc(a.number || '·')}</i>${esc(a.name)}</button>`).join('') || '<p class="mut">Este time ainda não enviou o elenco. Digite o nome abaixo.</p>'}</div>
    <div class="pkadd"><input id="epkName" placeholder="Outro jogador (nome)"><button data-epickname>Salvar</button></div>
    <button class="skip" data-epick="">Sem identificar o jogador</button>
    <button class="big-btn danger sm" data-edel>Apagar este lançamento</button>
  </div></div>`;
}
async function editSave(patch, close){
  const ev = EVENTS.find(x => x.id === ui.edit); if(!ev || ui.editBusy) return;
  const to = { side:ev.teamSide, tipo:ev.tipo, name:ev.playerName || '', ...patch };
  if(to.side === ev.teamSide && to.tipo === ev.tipo && to.name === (ev.playerName || '')){ if(close){ ui.edit = null; renderOverlay(); } return; }
  ui.editBusy = true; setTimeout(() => { ui.editBusy = false; }, 2500);
  const ok = await act(() => changeEvent(ev.id, to));
  ui.editBusy = false;
  if(close || !ok) ui.edit = close ? null : ui.edit;
  renderOverlay();
}
function bindOverlay(m, s){
  const ov = $('ov');
  const q = sel => ov.querySelector(sel), qa = sel => ov.querySelectorAll(sel);
  q('[data-close]').onclick = () => { ui.open = null; ui.picker = null; ui.confirm = null; render(); };
  qa('[data-side]').forEach(b => b.onclick = () => { ui.side = b.dataset.side; renderOverlay(); });
  qa('[data-type]').forEach(b => b.onclick = () => { ui.picker = { side:ui.side, tipo:b.dataset.type }; renderOverlay(); });
  const start = q('[data-start]'); if(start) start.onclick = () => act(() => startMatch(m), startMsg(m));
  const startns = q('[data-startns]'); if(startns) startns.onclick = () => act(() => startMatch(m, true), 'Jogo iniciado sem placar');
  const shn = q('[data-shownps]'); if(shn) shn.onclick = () => {
    const na = parseInt(q('#nsA').value) || 0, nb = parseInt(q('#nsB').value) || 0;
    act(() => updateDoc(doc(db, 'matches', m.id), { scoreA:na, scoreB:nb, semPlacar:false, hist:histPush(m, 'pl', `Mostrou o placar ${na} × ${nb}`, { m:{ scoreA:nz(m.scoreA), scoreB:nz(m.scoreB), semPlacar:true } }) }), `Placar no site: ${na} × ${nb}`);
  };
  qa('[data-undolast]').forEach(b => b.onclick = () => undoLastToast(b.dataset.undolast));
  qa('[data-eedit]').forEach(b => b.onclick = () => { ui.edit = b.dataset.eedit; ui.editBusy = false; renderOverlay(); });
  const ecl = q('[data-ecl]'); if(ecl) ecl.onclick = () => { ui.edit = null; renderOverlay(); };
  qa('[data-etype]').forEach(b => b.onclick = () => editSave({ tipo:b.dataset.etype }));
  qa('[data-eside]').forEach(b => b.onclick = () => editSave({ side:b.dataset.eside, name:'' }));
  qa('[data-epick]').forEach(b => b.onclick = () => editSave({ name:b.dataset.epick }, true));
  const epn = q('[data-epickname]'); if(epn) epn.onclick = () => { const v = q('#epkName').value.trim(); if(v) editSave({ name:v }, true); };
  const edl = q('[data-edel]'); if(edl) edl.onclick = async () => { const id = ui.edit; ui.edit = null; const ok = await act(() => undoEvent(id)); renderOverlay(); if(ok) toast('Lançamento apagado', () => undoLastToast(m.id)); };
  const ds = q('[data-dropstale]'); if(ds) twoTap(ds, async () => { const ok = await act(() => dropStaleMatch(m.id)); if(ok){ ui.open = null; render(); toast('Jogo antigo apagado'); } });
  const qo = q('[data-qfopen]'); if(qo) qo.onclick = () => { ui.quickFinal = m.id; renderOverlay(); };
  const qn = q('[data-qfno]'); if(qn) qn.onclick = () => { ui.quickFinal = null; renderOverlay(); };
  const qs = q('[data-qfsave]'); if(qs) qs.onclick = () => { const x = q('#qfA').value, y = q('#qfB').value; if(x === '' || y === ''){ toast('Informe o placar dos dois times'); return; } const na = parseInt(x) || 0, nb = parseInt(y) || 0; ui.quickFinal = null; act(() => updateDoc(doc(db, 'matches', m.id), { status:'encerrado', scoreA:na, scoreB:nb, semPlacar:false, finishedAt:Date.now(), hist:histPush(m, 'fim', `Lançou o resultado final ${na} × ${nb}`, { m:{ status:'agendado', scoreA:nz(m.scoreA), scoreB:nz(m.scoreB), semPlacar:nz(m.semPlacar), finishedAt:nz(m.finishedAt) } }) }), 'Resultado lançado · dá para desfazer'); };
  const fin = q('[data-finish]'); if(fin) fin.onclick = () => { ui.confirm = 'finish'; renderOverlay(); };
  const no = q('[data-confirm-no]'); if(no) no.onclick = () => { ui.confirm = null; renderOverlay(); };
  const yes = q('[data-confirm-yes]'); if(yes) yes.onclick = async () => { ui.confirm = null; if(m.semPlacar){ await act(() => updateDoc(doc(db, 'matches', m.id), { status:'encerrado', finishedAt:Date.now(), hist:histPush(m, 'fim', 'Encerrou sem placar', { m:{ status:'ao_vivo', finishedAt:nz(m.finishedAt) } }) }), 'Jogo encerrado · placar pendente'); return; }
    await act(() => updateDoc(doc(db, 'matches', m.id), { status:'encerrado', finishedAt:Date.now(), scoreA:m.scoreA ?? 0, scoreB:m.scoreB ?? 0, hist:histPush(m, 'fim', `Encerrou ${m.scoreA ?? 0} × ${m.scoreB ?? 0}`, { m:{ status:'ao_vivo', finishedAt:nz(m.finishedAt), scoreA:nz(m.scoreA), scoreB:nz(m.scoreB) } }) }), 'Jogo encerrado'); };
  const re = q('[data-reopen]'); if(re) re.onclick = () => act(() => updateDoc(doc(db, 'matches', m.id), { status:'ao_vivo', hist:histPush(m, 'reab', 'Reabriu o jogo', { m:{ status:'encerrado', finishedAt:nz(m.finishedAt) } }) }), 'Jogo reaberto');
  qa('[data-undo]').forEach(b => b.onclick = async () => { const ok = await act(() => undoEvent(b.dataset.undo)); if(ok) toast('Lançamento apagado', () => undoLastToast(m.id)); });
  qa('[data-setteam]').forEach(sel => sel.onchange = () => { if(!sel.value) return; const k = sel.dataset.setteam === 'A' ? 'teamAId' : 'teamBId'; const tn = (TEAMS.find(t => t.id === sel.value) || {}).name || ''; act(() => updateDoc(doc(db, 'matches', m.id), { [k]:sel.value, hist:histPush(m, 'tm', `Definiu o time do lado ${sel.dataset.setteam}: ${tn}`, { m:{ [k]:nz(m[k]) } }) }), 'Time definido'); });
  const fs = q('[data-fixscore]'); if(fs) fs.onclick = () => { const na = parseInt(q('#fixA').value) || 0, nb = parseInt(q('#fixB').value) || 0; act(() => updateDoc(doc(db, 'matches', m.id), { scoreA:na, scoreB:nb, semPlacar:false, hist:histPush(m, 'pl', `Placar ${m.scoreA ?? 0} × ${m.scoreB ?? 0} → ${na} × ${nb}`, { m:{ scoreA:nz(m.scoreA), scoreB:nz(m.scoreB), semPlacar:nz(m.semPlacar) } }) }), 'Placar corrigido · dá para desfazer'); };
  const fh = q('[data-fixsched]'); if(fh) fh.onclick = () => { const nh = q('#fixH').value.trim(), nc = q('#fixC').value; act(() => updateDoc(doc(db, 'matches', m.id), { horario:nh, campo:nc, horarioEditado:true, hist:histPush(m, 'hr', `Horário ${m.horario || '--'} → ${nh}${normCampo(m.campo) !== nc ? ' · campo ' + (nc === 'Grand Stand' ? 'Main Ground' : 'Lions Field') : ''}`, { m:{ horario:nz(m.horario), campo:nz(m.campo), horarioEditado:nz(m.horarioEditado) } }) }), 'Horário salvo · dá para desfazer'); };
  const fst = q('[data-fixstart]'); if(fst) fst.onclick = () => { const ts = toTs(m.data, q('#fixStart').value); if(ts == null){ toast('Use o formato HH:MM, por exemplo 09:35'); return; } act(() => updateDoc(doc(db, 'matches', m.id), { startedAt:ts, hist:histPush(m, 'ts', `Início real ${hm(m.startedAt)} → ${hm(ts)}`, { m:{ startedAt:nz(m.startedAt) } }) }), 'Início corrigido · dá para desfazer'); };
  const pc = q('[data-pkclose]'); if(pc) pc.onclick = () => { ui.picker = null; renderOverlay(); };
  const doPick = async name => {
    const { side, tipo } = ui.picker; ui.picker = null; renderOverlay();
    const tp = SCORE_TYPES.find(x => x.id === tipo);
    const id = await act(() => addPoint(m, side, tipo, name));
    if(id) toast(`+${tp.pts} ${tp.label}${name ? ' · ' + name : ''}`, () => act(() => undoEvent(id, true), 'Ponto desfeito'));
  };
  qa('[data-pick]').forEach(b => b.onclick = () => doPick(b.dataset.pick));
  const pn = q('[data-pickname]'); if(pn) pn.onclick = () => { const v = q('#pkName').value.trim(); if(v) doPick(v); };
}

// ---------- AVISOS ----------
const AVISO_PRONTOS = ['Jogos atrasados em 15 minutos.', 'Pausa para o almoço. Retomamos às 13h.', 'Atenção: troca de campo para o próximo jogo.', 'Pedimos aos times que enviem a súmula pelo site.', 'Jogo paralisado por chuva. Aguardem novas informações.'];
const liveDoc = () => ANN.find(a => a.tipo === 'transmissao');
const liveOk = u => /^https:\/\/[^\s"'<>]+$/i.test(String(u || '').trim());
function vAvisos(){
  const ld = liveDoc(), lu = ld && ld.ativo !== false ? (ld.url || '') : '';
  return `<div class="card livecfg"><div class="ch"><b>Link da transmissão</b><em class="chip-s${lu ? ' ok' : ''}">${lu ? 'No ar no site' : 'Sem link'}</em></div>
    <p class="hint">Cole o link do YouTube. Aparece no cabeçalho do site como botão "Ao vivo".</p>
    <label class="fl">Link (começa com https://)<input type="url" id="liveUrl" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://www.youtube.com/watch?v=…" value="${esc(lu)}"></label>
    <div class="row2"><button class="big-btn go" id="liveSave">Salvar link</button>${lu ? '<button class="big-btn" id="liveOff">Tirar do site</button>' : ''}</div>
    ${lu ? `<a class="hint" href="${esc(lu)}" target="_blank" rel="noopener noreferrer">Testar o link ↗</a>` : ''}</div>
    <label class="fl">Nova mensagem para todos<textarea id="annText" rows="3" placeholder="Escreva o aviso…"></textarea></label>
    <div class="chips scroll">${AVISO_PRONTOS.map((t, i) => `<button class="chip sm" data-tpl="${i}">${esc(t.slice(0, 28))}…</button>`).join('')}</div>
    <button class="big-btn go" id="annGo">Publicar aviso</button>
    <h2 class="sh">Publicados</h2>
    ${ANN.filter(a => a.tipo !== 'transmissao').sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).map(a => `<div class="card"><p>${esc(a.text)}</p><div class="cf"><span>${new Date(a.createdAt || 0).toLocaleString('pt-BR', { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' })} · no site: LIONS BOARD${a.criadoPor ? ' · feito por ' + esc(a.criadoPor) : ''}</span><button class="lnk danger" data-delann="${a.id}">Remover</button></div></div>`).join('') || '<p class="mut">Nenhum aviso publicado.</p>'}`;
}

// ---------- SÚMULAS ----------
function lineChips(m){
  const s = sides(m);
  return [s.A, s.B].map(x => x.team ? `<span class="lu ${lineupDe(x.team, m) ? 'ok' : 'no'}">${lineupDe(x.team, m) ? '✓' : '○'} ${esc(x.label)}</span>` : '').join('');
}
const fmtWhen = ts => new Date(ts || 0).toLocaleString('pt-BR', { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' });
// Um item por time da categoria (times repetidos contam uma vez), com o elenco mais recente, se já chegou.
function elencoGroups(){
  const g = {};
  TEAMS.forEach(t => { const k = t.categoria + '|' + norm(ALIAS[norm(t.name)] || t.name); (g[k] = g[k] || []).push(t); });
  const out = {}; CATS.forEach(c => out[c] = []);
  Object.values(g).forEach(list => {
    const el = list.map(elencoDe).filter(Boolean).sort((x, y) => (y.createdAt || 0) - (x.createdAt || 0))[0] || null;
    const rep = list.find(t => t.logoUrl) || list[0];
    (out[rep.categoria] = out[rep.categoria] || []).push({ id:rep.id, team:rep, name:rep.name, el });
  });
  // Juvenis não enviam elenco pela página; só aparecem aqui se algum elenco já tiver chegado.
  CATS.filter(c => /^Juvenil/.test(c)).forEach(c => { if(out[c] && !out[c].some(x => x.el)) delete out[c]; });
  Object.values(out).forEach(l => l.sort((x, y) => (!!y.el - !!x.el) || x.name.localeCompare(y.name, 'pt-BR')));
  return out;
}
const elCats = G => CATS.filter(c => G[c]);
const sumStats = G => { let s = 0, t = 0; Object.values(G).forEach(l => { t += l.length; s += l.filter(x => x.el).length; }); return [s, t]; };
const waLink = tel => { let d = String(tel || '').replace(/\D/g, ''); if(d.length < 10) return ''; if(d.length <= 11) d = '55' + d; return 'https://wa.me/' + d; };
function missingText(G){
  const lines = [];
  CATS.forEach(c => { const m = (G[c] || []).filter(x => !x.el).map(x => x.name); if(m.length) lines.push(`${CAT_SHORT[c] || c}: ${m.join(', ')}`); });
  return lines.length ? `Ainda não recebemos o elenco de:\n${lines.join('\n')}\n\nEnvio: https://spac-lions-site.vercel.app/elenco/` : '';
}
async function copyText(txt){
  try{ await navigator.clipboard.writeText(txt); return true; }catch(e){}
  try{ const ta = document.createElement('textarea'); ta.value = txt; ta.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); return ok; }catch(e){ return false; }
}
function editAtletas(ed){
  return `<div class="edats">
    <p class="mut">Troque o nome e o número direto nas linhas. <b>Sup.</b> marca suplente.</p>
    ${ed.rows.map(r => `<div class="edrow"><input class="ednum" id="ed-m-${r.k}" inputmode="numeric" maxlength="4" placeholder="Nº" value="${esc(r.number)}" aria-label="Número da camisa"><input class="edname" id="ed-n-${r.k}" maxlength="60" placeholder="Nome do atleta" value="${esc(r.name)}" aria-label="Nome do atleta"><button class="edsup${r.suplente ? ' on' : ''}" data-edsup="${r.k}" aria-pressed="${r.suplente ? 'true' : 'false'}">Sup.</button><button class="edx" data-edrm="${r.k}" aria-label="Remover atleta">✕</button></div>`).join('')}
    <button class="lnk" data-edadd>＋ Adicionar atleta</button>
    <div class="edbar"><button class="lnk" data-edcancel>Cancelar</button><button class="big-btn go sm" data-edsave>Salvar elenco</button></div>
  </div>`;
}
function vSumulas(){
  const f = ui.sumFilter;
  const G = elencoGroups(), [sent, total] = sumStats(G);
  const legacy = SUMS.filter(s => !s.tipo).length;
  const tn = id => { const t = TEAMS.find(x => x.id === id); return t ? `${t.name} · ${CAT_SHORT[t.categoria] || ''}` : 'Time'; };
  const docs = SUMS.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const lis = (arr) => `<ol class="ats">${arr.map(a => { const x = normAtl(a); return `<li>${x.number ? `<b>${esc(x.number)}</b> ` : ''}${esc(x.name)}${x.suplente ? ' <small class="mut">(suplente)</small>' : ''}</li>`; }).join('')}</ol>`;
  const del = id => `<button class="lnk danger" data-sdel="${id}">Excluir</button>`;
  const head = `<div class="chips seg3">${[['elenco', 'Elencos', ''], ['esc', 'Escalações', ''], ...(legacy ? [['antigas', 'Antigas', String(legacy)]] : [])].map(([v, l, c]) => `<button class="chip${f === v ? ' on' : ''}" data-sf="${v}">${l}${c ? `<span class="ct">${c}</span>` : ''}</button>`).join('')}</div>`;

  if(f === 'esc'){
    const nextGames = MATCHES.filter(m => m.status === 'agendado' && (sides(m).A.team || sides(m).B.team)).sort(byTime).filter(m => m.data >= '2026-12-12').slice(0, 8);
    const list = docs.filter(s => s.tipo === 'jogo');
    const card = s => `<div class="card"><div class="ch"><b>${esc(s.teamName || tn(s.teamId))}</b><em class="chip-s ok">Escalação</em></div><p class="mut">${esc(s.matchLabel || '')} · ${(s.atletas || []).length} atletas · enviada ${fmtWhen(s.createdAt)}</p>${lis(s.atletas || [])}<div class="cf"><span></span>${del(s.id)}</div></div>`;
    return `${head}
      <h2 class="sh">Próximos jogos <small>escalações</small></h2>
      <div class="card">${nextGames.map(m => `<div class="lurow"><b>${esc(DAY[m.data] || '')} ${esc(m.horario || '')}</b><span>${lineChips(m)}</span></div>`).join('') || '<p class="mut">Sem jogos com times definidos.</p>'}</div>
      ${list.map(card).join('') || '<p class="mut">Nenhuma escalação enviada ainda. Sem escalação, valem os inscritos do elenco.</p>'}`;
  }
  if(f === 'antigas'){
    const list = docs.filter(s => !s.tipo);
    const card = s => `<div class="card"><div class="ch"><b>${esc(tn(s.teamId))}</b><em class="chip-s${s.status === 'aprovada' ? ' ok' : ''}">${s.status === 'aprovada' ? 'Aprovada' : 'Pendente'} · antiga</em></div>
      <p class="mut">${DAY[s.data] || ''} · responsável: ${esc(s.responsavel || '')}${s.telefone ? ' · ' + esc(s.telefone) : ''}</p>${lis(s.atletas || [])}
      <div class="cf">${s.status === 'aprovada' ? `<button class="lnk" data-sreopen="${s.id}">Voltar para pendente</button>` : `<button class="big-btn go sm" data-sok="${s.id}">Aprovar</button>`}${del(s.id)}</div></div>`;
    return `${head}${list.map(card).join('') || '<p class="mut">Nada por aqui.</p>'}`;
  }

  // ---- Elencos: por categoria, com x/y de enviados ----
  if(!total) return `${head}<div class="card"><p class="mut">Nenhum time cadastrado ainda. Vá em <b>Ajustes</b> e toque em <b>Sincronizar tudo</b>.</p></div>`;
  if(ui.sumCat !== 'all' && !elCats(G).includes(ui.sumCat)) ui.sumCat = 'all';
  const cats = ui.sumCat === 'all' ? elCats(G) : [ui.sumCat];
  const row = x => {
    const el = x.el, open = ui.sumOpen === x.id;
    const tit = el ? el.atletas.filter(a => !a.suplente) : [], sup = el ? el.atletas.filter(a => a.suplente) : [];
    const wa = el ? waLink(el.telefone) : '';
    return `<div class="erow-w${open ? ' open' : ''}">
      <button class="erow${el ? '' : ' wait'}" ${el ? `data-sopen="${x.id}" aria-expanded="${open}"` : 'disabled'}>
        ${crest(x.team)}<span class="nm">${esc(x.name)}</span>
        ${el ? `<em class="chip-s ok">✓ ${tit.length}${sup.length ? ' + ' + sup.length : ''}</em><svg class="chev" viewBox="0 0 24 24"><path d="m7 10 5 5 5-5"/></svg>` : '<em class="chip-s">aguardando</em>'}
      </button>
      ${open && el ? `<div class="edet">
        <p class="mut">Enviado ${fmtWhen(el.createdAt)} · responsável: ${esc(el.responsavel || '—')}${el.telefone ? ' · ' + esc(el.telefone) : ''}</p>
        ${ui.sumEdit && ui.sumEdit.id === el.id ? editAtletas(ui.sumEdit) : `${lis(tit)}
        ${sup.length ? `<p class="es-sub">Suplentes</p>${lis(sup)}` : ''}
        <button class="big-btn sm edbtn" data-edit="${el.id}">✎ Trocar atleta</button>
        <div class="cf">${wa ? `<a class="lnk" href="${wa}" target="_blank" rel="noopener">Chamar no WhatsApp</a>` : '<span></span>'}${del(el.id)}</div>`}
      </div>` : ''}
    </div>`;
  };
  const block = c => { const l = G[c] || []; if(!l.length) return ''; const s = l.filter(x => x.el).length;
    return `<h3 class="sh sm es-h">${esc(CAT_SHORT[c] || c)} <small class="${s === l.length ? 'okc' : ''}">${s}/${l.length}</small></h3><div class="erows">${l.map(row).join('')}</div>`; };
  const orphans = ui.sumCat === 'all' ? SUMS.filter(s => s.tipo === 'elenco' && !TEAMS.some(t => sameTeamDoc(s, t))) : [];
  const pct = total ? Math.round(sent / total * 100) : 0;
  return `${head}
    <div class="card esum">
      <div class="es-top"><b class="es-n">${sent}<small>/${total}</small></b><span>elencos recebidos</span></div>
      <div class="es-bar"><i style="width:${pct}%"></i></div>
      ${sent < total ? '<button class="lnk" data-copymiss>Copiar lista de quem ainda não enviou</button>' : '<p class="mut">Todos os elencos foram recebidos.</p>'}
    </div>
    <div class="chips scroll">${[['all', 'Todas', sent + '/' + total], ...elCats(G).map(c => { const l = G[c] || []; return [c, CAT_SHORT[c] || c, l.filter(x => x.el).length + '/' + l.length]; })].map(([v, l, n]) => { const [s, t] = n.split('/'); return `<button class="chip sm${ui.sumCat === v ? ' on' : ''}${v !== 'all' && +t && s === t ? ' done' : ''}" data-scat="${esc(v)}">${esc(l)}<span class="ct">${n}</span></button>`; }).join('')}</div>
    ${cats.map(block).join('')}
    ${orphans.length ? `<h3 class="sh sm es-h">Sem time na lista <small>${orphans.length}</small></h3><div class="erows">${orphans.map(s => `<div class="erow-w"><div class="erow"><span class="nm">${esc(s.teamName || 'Time')} <small class="mut">${esc(CAT_SHORT[s.categoria] || s.categoria || '')}</small></span><em class="chip-s">${(s.atletas || []).length} atletas</em>${del(s.id)}</div></div>`).join('')}</div>` : ''}`;
}

// ---------- TIMES (corrigir categoria ou remover) ----------
function dupGroups(){
  const g = {}; TEAMS.forEach(t => { const k = t.categoria + '|' + norm(ALIAS[norm(t.name)] || t.name); (g[k] = g[k] || []).push(t); });
  return Object.values(g).filter(l => l.length > 1);
}
async function mergeDupes(quiet){
  let n = 0;
  for(const list of dupGroups()){
    const uses = t => MATCHES.filter(m => m.teamAId === t.id || m.teamBId === t.id).length + EVENTS.filter(e => e.teamId === t.id).length;
    const keep = list.slice().sort((x, y) => uses(y) - uses(x) || (y.logoUrl ? 1 : 0) - (x.logoUrl ? 1 : 0) || (y.grupo ? 1 : 0) - (x.grupo ? 1 : 0))[0];
    for(const t of list){
      if(t.id === keep.id) continue;
      const patch = {}; if(!keep.logoUrl && t.logoUrl) patch.logoUrl = t.logoUrl; if(!keep.grupo && t.grupo) patch.grupo = t.grupo;
      if(Object.keys(patch).length) await updateDoc(doc(db, 'teams', keep.id), patch);
      for(const m of MATCHES){
        const p = {}; if(m.teamAId === t.id) p.teamAId = keep.id; if(m.teamBId === t.id) p.teamBId = keep.id;
        if(Object.keys(p).length) await updateDoc(doc(db, 'matches', m.id), p);
      }
      for(const s of SCORERS) if(s.teamId === t.id) await updateDoc(doc(db, 'scorers', s.id), { teamId:keep.id });
      for(const e of EVENTS) if(e.teamId === t.id) await updateDoc(doc(db, 'matchEvents', e.id), { teamId:keep.id });
      for(const s of SUMS) if(s.teamId === t.id) await updateDoc(doc(db, 'sumulas', s.id), { teamId:keep.id });
      await deleteDoc(doc(db, 'teams', t.id)); t.__gone = true; n++;
    }
  }
  if(!quiet) toast(n ? `${n} time(s) repetido(s) unificado(s).` : 'Nenhum time repetido.');
}
function vTimes(){
  const official = t => SEED && SEED.some(s => s.categoria === t.categoria && norm(s.name) === norm(ALIAS[norm(t.name)] || t.name));
  const odd = SEED ? TEAMS.filter(t => !official(t)) : [];
  const row = t => `<div class="trow"><div class="tn">${crest(t)}<div><b>${esc(t.name)}</b>${SEED && !official(t) ? '<em class="chip-s lv">fora da lista oficial</em>' : ''}</div></div>
    <select data-tcat="${t.id}">${CATS.map(c => `<option value="${esc(c)}"${c === t.categoria ? ' selected' : ''}>${esc(CAT_SHORT[c])}</option>`).join('')}</select>
    <button class="lnk danger" data-tdel="${t.id}">Remover</button></div>`;
  return `<details class="card tms"${odd.length || dupGroups().length ? ' open' : ''}><summary><b>Times cadastrados</b><span class="mut">${TEAMS.length}${odd.length ? ' · ' + odd.length + ' fora da lista' : ''}</span></summary>
    <p class="mut">Mude a categoria de um time ou remova quem não joga. A mudança vale na hora para o site.</p>
    ${dupGroups().length ? `<div class="warn"><b>${dupGroups().length} time(s) cadastrado(s) mais de uma vez.</b> Unificar mantém um só, com os jogos, pontos e escudo juntos.<button class="big-btn go sm" id="mergeDup">Unificar repetidos</button></div>` : ''}
    ${(odd.length ? odd : []).length ? `<h3 class="sh sm">Fora da lista oficial</h3>${odd.map(row).join('')}<h3 class="sh sm">Todos</h3>` : ''}
    ${TEAMS.slice().sort((a, b) => a.categoria.localeCompare(b.categoria) || a.name.localeCompare(b.name, 'pt-BR')).map(row).join('') || '<p class="mut">Nenhum time ainda.</p>'}</details>`;
}

function setSetup(t){ ui.setupMsg = t; const el = $('setupMsg'); if(el) el.textContent = t; }
// ---------- AJUSTES ----------
async function loadStatic(){
  if(!SEED){ try{ SEED = await (await fetch('../data/seed-teams.json', { cache:'no-store' })).json(); } catch(e){ SEED = []; } }
  if(!SCHED){ try{ SCHED = await (await fetch('../data/tournament.json?v=' + Date.now(), { cache:'no-store' })).json(); } catch(e){ SCHED = { groups:{}, matches:[] }; } }
}
function vAjustes(){
  loadStatic().then(() => { if(ui.tab === 'ajustes' && !ui.setupShown){ ui.setupShown = true; render(); } });
  const nTeams = SEED ? SEED.length : 39, nMatches = SCHED ? SCHED.matches.length : 86;
  const haveT = SEED ? SEED.filter(t => TEAMS.some(x => x.categoria === t.categoria && norm(ALIAS[norm(x.name)] || x.name) === norm(t.name))).length : TEAMS.length;
  const haveM = SCHED ? SCHED.matches.filter(m => MATCHES.some(x => x.key === m.key)).length : MATCHES.length;
  const stale = SCHED ? SCHED.matches.filter(m => { const ex = RAWM.find(x => x.key === m.key); return ex && ex.status === 'agendado' && !ex.startedAt && !ex.horarioEditado && (ex.horario !== m.horario || normCampo(ex.campo) !== m.campo || ex.data !== m.data || ex.rotulo !== m.rotulo || !!ex.cond !== !!m.cond); }).length : 0;
  const old = SCHED ? RAWM.filter(ex => ex.key && !SCHED.matches.some(m => m.key === ex.key) && ex.status === 'agendado' && !ex.startedAt && ex.scoreA == null && ex.scoreB == null).length : 0;
  const ready = haveT >= nTeams && haveM >= nMatches && !stale && !old;
  return `<div class="card setup"><div class="ch"><b>Preparar o torneio</b><em class="chip-s${ready ? ' ok' : ''}">${ready ? 'Pronto' : 'Falta fazer'}</em></div>
    <p class="mut">Um toque deixa tudo igual ao cronograma oficial: corrige os times, cria os jogos que faltam e atualiza horários, campos e nomes. Pode tocar de novo sem medo: nada é duplicado.</p>
    <button class="big-btn go" id="syncAll">${ready ? 'Sincronizar de novo' : 'Sincronizar tudo'}</button>
    ${stale ? `<p class="mut">${stale} jogo(s) com horário desatualizado no banco.</p>` : ''}${old ? `<p class="mut">${old} jogo(s) antigo(s) no banco, que saíram do cronograma e serão removidos.</p>` : ''}
    <div class="step"><div class="sn">1</div><div class="sb"><b>Times</b><span>${haveT} de ${nTeams} cadastrados${TEAMS.length > nTeams ? ` · ${TEAMS.length} no banco` : ''}</span></div><button class="big-btn sm${haveT >= nTeams ? '' : ' go'}" id="impTeams">${haveT >= nTeams ? 'Corrigir' : 'Importar'}</button></div>
    <div class="step"><div class="sn">2</div><div class="sb"><b>Cronograma</b><span>${haveM} de ${nMatches} jogos criados</span></div><button class="big-btn sm${haveM >= nMatches ? '' : ' go'}" id="impSched"${haveT < nTeams ? ' disabled' : ''}>${haveM >= nMatches ? 'Atualizar horários' : 'Importar'}</button></div>
    <div class="login-msg" id="setupMsg">${esc(ui.setupMsg || '')}</div></div>
    <div class="card"><div class="ch"><b>Zerar placares (teste)</b></div>
      <p class="mut">Volta todos os jogos para "agendado", apaga placares, pontos lançados e artilharia. Mantém times, cronograma, elencos, escalações e avisos. Use depois de testar o painel.</p>
      <button class="big-btn danger" id="resetScores">Zerar todos os placares</button></div>
    ${vTimes()}
    <div class="card"><b>Atalhos</b><div class="links"><a class="lnk" href="../" target="_blank" rel="noopener">Abrir o site →</a><a class="lnk" href="avancado.html">Painel avançado (editar tudo) →</a></div></div>
    <div class="card"><div class="ch"><b>Você</b><span class="mut">${esc(OP)}</span></div><p class="mut">Cuida de: ${OPFIELD === 'Grand Stand' ? 'Campo 1 · Main' : OPFIELD === 'Campo 2' ? 'Campo 2 · Lions' : 'os dois campos'}. Seu nome fica registrado em cada alteração.</p><button class="big-btn" id="changeWho">Trocar nome ou campo</button><button class="big-btn" id="logout">Sair</button></div>`;
}
async function importTeams(){
  setSetup('Corrigindo a lista de times…');
  let ren = 0, add = 0, fill = 0;
  // 1) nomes antigos ou com pequenas diferenças viram o nome oficial
  for(const t of TEAMS){
    const target = SEED.find(s => s.categoria === t.categoria && norm(s.name) === norm(ALIAS[norm(t.name)] || t.name));
    if(target && target.name !== t.name){ await updateDoc(doc(db, 'teams', t.id), { name:target.name }); t.name = target.name; ren++; }
  }
  // 2) repetidos viram um só (jogos, pontos e escudo ficam juntos)
  const before = TEAMS.length; await mergeDupes(true);
  const merged = before - TEAMS.filter(t => !t.__gone).length;
  // 3) o que falta entra; escudo que falta é completado
  const live = TEAMS.filter(t => !t.__gone);
  for(const s of SEED){
    const ex = live.find(t => t.categoria === s.categoria && norm(t.name) === norm(s.name));
    if(!ex){ await addDoc(collection(db, 'teams'), { name:s.name, categoria:s.categoria, grupo:null, confirmado:true, logoUrl:s.logoUrl || null }); add++; }
    else if(s.logoUrl && (!ex.logoUrl || (/^assets\/logos\//.test(ex.logoUrl) && ex.logoUrl !== s.logoUrl))){ await updateDoc(doc(db, 'teams', ex.id), { logoUrl:s.logoUrl }); fill++; }
  }
  const extra = live.filter(t => !SEED.some(s => s.categoria === t.categoria && norm(s.name) === norm(t.name)));
  setSetup(`Lista corrigida: ${ren} renomeado(s), ${merged} repetido(s) unificado(s), ${add} novo(s)${fill ? `, ${fill} escudo(s) completado(s)` : ''}.${extra.length ? ` Atenção: ${extra.map(t => t.name).join(', ')} não está na lista oficial. Veja em Times cadastrados.` : ''}`);
}
async function resetScores(){
  setSetup('Zerando placares…');
  let n = 0;
  for(const m of RAWM){
    const dirty = (m.hist && m.hist.length) || m.status !== 'agendado' || m.scoreA != null || m.scoreB != null || m.startedAt || m.finishedAt || (m.refA && m.teamAId) || (m.refB && m.teamBId);
    if(!dirty) continue;
    const patch = { status:'agendado', scoreA:null, scoreB:null, startedAt:null, finishedAt:null, hist:[], semPlacar:null };
    if(m.refA) patch.teamAId = null;   // times do mata-mata voltam a vir do ranking
    if(m.refB) patch.teamBId = null;
    await updateDoc(doc(db, 'matches', m.id), patch); n++;
  }
  const ev = EVENTS.slice(), sc = SCORERS.slice();
  for(const e of ev) await deleteDoc(doc(db, 'matchEvents', e.id));
  for(const s of sc) await deleteDoc(doc(db, 'scorers', s.id));
  setSetup(`Placares zerados: ${n} jogo(s) voltaram a agendado, ${ev.length} lançamento(s) e ${sc.length} pontuador(es) apagados.`);
}
let SYNCING = false;
async function syncAll(){
  if(SYNCING){ toast('Já está atualizando, aguarde um instante…'); return; }
  SYNCING = true;
  try{ await syncAllRun(); } finally{ SYNCING = false; }
}
async function syncAllRun(){
  await loadStatic();
  await importTeams();
  const ok = () => SEED.every(s => TEAMS.some(x => !x.__gone && x.categoria === s.categoria && norm(ALIAS[norm(x.name)] || x.name) === norm(s.name)));
  for(let i = 0; i < 25 && !ok(); i++) await new Promise(r => setTimeout(r, 300));
  const t = ui.setupMsg;
  await importSched();
  setSetup((t ? t + ' ' : '') + ui.setupMsg);
}
async function importSched(){
  setSetup('Importando cronograma…');
  const find = (n, cat) => TEAMS.find(t => t.categoria === cat && t.name === n);
  const missing = [];
  Object.entries(SCHED.groups).forEach(([cat, gs]) => Object.values(gs).forEach(l => l.forEach(n => { if(!find(n, cat)) missing.push(n + ' (' + (CAT_SHORT[cat] || cat) + ')'); })));
  if(missing.length){ setSetup('Importe os times primeiro. Faltam: ' + [...new Set(missing)].join(', ')); return; }
  let g = 0, added = 0, upd = 0;
  for(const [cat, gs] of Object.entries(SCHED.groups)) for(const [grupo, list] of Object.entries(gs)) for(const n of list){
    const t = find(n, cat); if(t && t.grupo !== grupo){ await updateDoc(doc(db, 'teams', t.id), { grupo }); g++; }
  }
  const byKey = {}; SCHED.matches.forEach(m => { byKey[m.key] = m; });
  const have = new Set(RAWM.map(m => m.key).filter(Boolean));
  for(const m of SCHED.matches){
    if(have.has(m.key) || RAWM.some(x => x.key === m.key)){
      // já existe: atualiza horário e campo se o jogo ainda não começou
      const ex = RAWM.find(x => x.key === m.key);
      if(ex && ex.status === 'agendado' && !ex.startedAt && !ex.horarioEditado && (ex.horario !== m.horario || normCampo(ex.campo) !== m.campo || ex.data !== m.data || ex.rotulo !== m.rotulo || !!ex.cond !== !!m.cond)){
        await updateDoc(doc(db, 'matches', ex.id), { horario:m.horario, campo:m.campo, data:m.data, rotulo:m.rotulo, cond:!!m.cond }); upd++;
      }
      continue;
    }
    const isRef = x => x.startsWith('@');
    const tA = isRef(m.a) ? null : find(m.a, m.categoria), tB = isRef(m.b) ? null : find(m.b, m.categoria);
    await _setDoc(doc(db, 'matches', 'm_' + m.key), { criadoPor:OP || WHO, ...stamp(), key:m.key, categoria:m.categoria, fase:m.fase, rotulo:m.rotulo, data:m.data, horario:m.horario, campo:m.campo,
      teamAId:tA ? tA.id : null, teamBId:tB ? tB.id : null, refA:isRef(m.a) ? m.a : null, refB:isRef(m.b) ? m.b : null,
      teamAName:isRef(m.a) ? refLabel(m.a, byKey) : null, teamBName:isRef(m.b) ? refLabel(m.b, byKey) : null,
      cond:!!m.cond, status:'agendado', scoreA:null, scoreB:null });
    added++;
  }
  // jogo antigo que saiu do cronograma oficial e ainda não começou (sem placar) é removido; o que já teve jogo fica
  let del = 0;
  for(const ex of RAWM){
    if(ex.key && !byKey[ex.key] && ex.status === 'agendado' && !ex.startedAt && ex.scoreA == null && ex.scoreB == null){ await deleteDoc(doc(db, 'matches', ex.id)); del++; }
  }
  setSetup(`Cronograma: ${added} jogo(s) criado(s), ${upd} horário(s) atualizado(s), ${g} time(s) com grupo definido${del ? `, ${del} jogo(s) antigo(s) removido(s)` : ''}.`);
}

// ---------- ligações das telas ----------
function bind(){
  const v = $('view');
  v.querySelectorAll('[data-open]').forEach(b => b.onclick = () => { ui.open = b.dataset.open; ui.side = 'A'; ui.picker = null; ui.confirm = null; render(); });
  v.querySelectorAll('[data-day]').forEach(b => b.onclick = () => { ui.day = b.dataset.day; render(); });
  v.querySelectorAll('[data-syncnow]').forEach(b => b.onclick = async () => { b.disabled = true; b.textContent = 'Corrigindo…'; await act(fixAll); toast(ui.setupMsg || 'Painel atualizado'); render(); });
  v.querySelectorAll('[data-undolast]').forEach(b => b.onclick = () => undoLastToast(b.dataset.undolast));
  v.querySelectorAll('[data-tabcat]').forEach(x => x.onclick = () => { ui.tcat = x.dataset.tabcat; render(); });
  // travar / destravar o ranking do Masculino (2 toques para confirmar)
  v.querySelectorAll('[data-lock],[data-unlock]').forEach(b => b.onclick = () => {
    const on = b.hasAttribute('data-lock');
    if(b.dataset.armed !== '1'){ b.dataset.armed = '1'; const t0 = b.textContent; b.textContent = on ? 'Toque de novo para travar' : 'Toque de novo para destravar'; b.classList.add('armed'); setTimeout(() => { if(b.isConnected){ b.dataset.armed = ''; b.textContent = t0; b.classList.remove('armed'); } }, 4000); return; }
    b.disabled = true; setRankLock(on).then(() => render());
  });
  const cs = v.querySelector('[data-catsel]'); if(cs) cs.onchange = () => { ui.cat = cs.value; render(); };
  v.querySelectorAll('[data-quick]').forEach(x => x.onclick = async () => {
    const m = MATCHES.find(y => y.id === x.dataset.quick); if(!m) return;
    x.disabled = true;
    await act(() => startMatch(m), startMsg(m));
    ui.open = m.id; ui.side = 'A'; ui.picker = null; ui.confirm = null; render();
  });
  v.querySelectorAll('[data-quickns]').forEach(x => x.onclick = async () => {
    const m = MATCHES.find(y => y.id === x.dataset.quickns); if(!m) return;
    x.disabled = true;
    await act(() => startMatch(m, true), 'Jogo iniciado sem placar');
    render();
  });
  v.querySelectorAll('[data-field]').forEach(b => b.onclick = () => { ui.field = b.dataset.field; render(); });
  v.querySelectorAll('[data-cat]').forEach(b => b.onclick = () => { ui.cat = b.dataset.cat; render(); });
  v.querySelectorAll('[data-goto]').forEach(b => b.onclick = () => { ui.tab = b.dataset.goto; render(); });
  v.querySelectorAll('[data-tpl]').forEach(b => b.onclick = () => { $('annText').value = AVISO_PRONTOS[+b.dataset.tpl]; $('annText').focus(); });
  const liveSaveBtn = $('liveSave'); if(liveSaveBtn) liveSaveBtn.onclick = async () => { const u = $('liveUrl').value.trim(); if(!liveOk(u)){ toast('O link precisa começar com https://'); return; } await act(() => setDoc(doc(db, 'announcements', 'transmissao'), { tipo:'transmissao', url:u, ativo:true, text:'', createdAt:Date.now() }), 'Link no ar: o botão "Ao vivo" já aparece no site'); };
  const liveOffBtn = $('liveOff'); if(liveOffBtn) twoTap(liveOffBtn, () => act(() => setDoc(doc(db, 'announcements', 'transmissao'), { tipo:'transmissao', ativo:false }), 'Link tirado do site'));
  const ag = $('annGo'); if(ag) ag.onclick = async () => { const t = $('annText').value.trim(); if(!t){ toast('Escreva a mensagem primeiro.'); return; } await act(() => addDoc(collection(db, 'announcements'), { text:t, createdAt:Date.now(), autor:'LIONS BOARD' }), 'Aviso publicado'); $('annText').value = ''; };
  v.querySelectorAll('[data-delann]').forEach(b => twoTap(b, () => act(() => deleteDoc(doc(db, 'announcements', b.dataset.delann)), 'Aviso removido')));
  v.querySelectorAll('[data-sf]').forEach(b => b.onclick = () => { ui.sumFilter = b.dataset.sf; render(); });
  v.querySelectorAll('[data-scat]').forEach(b => b.onclick = () => { ui.sumCat = b.dataset.scat; ui.sumOpen = null; render(); });
  v.querySelectorAll('[data-sopen]').forEach(b => b.onclick = () => { ui.sumOpen = ui.sumOpen === b.dataset.sopen ? null : b.dataset.sopen; if(ui.sumEdit) ui.sumEdit = null; render(); });
  // trocar atleta: edita nome e número do elenco já enviado
  const readEd = () => { const e = ui.sumEdit; if(!e) return; e.rows.forEach(r => { const n = $('ed-n-' + r.k), m = $('ed-m-' + r.k); if(n) r.name = n.value; if(m) r.number = m.value; }); };
  v.querySelectorAll('.edrow input').forEach(i => i.oninput = readEd);
  v.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => {
    const d = SUMS.find(s => s.id === b.dataset.edit); if(!d) return;
    let k = 0; ui.sumEdit = { id:d.id, k:0, rows:(d.atletas || []).map(normAtl).map(x => ({ k:++k, name:x.name, number:x.number, suplente:!!x.suplente })) }; ui.sumEdit.k = k; render();
    const f = $('ed-n-1'); if(f) f.focus();
  });
  v.querySelectorAll('[data-edsup]').forEach(b => b.onclick = () => { readEd(); const r = ui.sumEdit.rows.find(x => x.k === +b.dataset.edsup); if(r) r.suplente = !r.suplente; render(); });
  v.querySelectorAll('[data-edrm]').forEach(b => b.onclick = () => { readEd(); ui.sumEdit.rows = ui.sumEdit.rows.filter(x => x.k !== +b.dataset.edrm); render(); });
  const eadd = v.querySelector('[data-edadd]'); if(eadd) eadd.onclick = () => { readEd(); const k = ++ui.sumEdit.k; ui.sumEdit.rows.push({ k, name:'', number:'', suplente:false }); render(); const f = $('ed-n-' + k); if(f) f.focus(); };
  const ecan = v.querySelector('[data-edcancel]'); if(ecan) ecan.onclick = () => { ui.sumEdit = null; render(); };
  const esav = v.querySelector('[data-edsave]'); if(esav) esav.onclick = async () => {
    readEd(); const e = ui.sumEdit; if(!e) return;
    const at = e.rows.map(r => ({ name:r.name.trim().replace(/\s+/g, ' '), number:String(r.number).trim(), ...(r.suplente ? { suplente:true } : {}) })).filter(x => x.name);
    if(!at.length){ toast('O elenco ficou vazio. Deixe pelo menos um atleta.'); return; }
    const cnt = {}; at.forEach(x => { if(x.number) cnt[x.number] = (cnt[x.number] || 0) + 1; });
    const rep = Object.keys(cnt).filter(n => cnt[n] > 1);
    if(rep.length){ toast('Número repetido: ' + rep.join(', ') + '. Corrija antes de salvar.'); return; }
    esav.disabled = true; let ok = true;
    await act(async () => { try{ await updateDoc(doc(db, 'sumulas', e.id), { atletas:at, editadoPor:OP || WHO, editadoEm:Date.now() }); } catch(err){ ok = false; throw err; } }, 'Elenco atualizado');
    if(ok){ ui.sumEdit = null; render(); } else esav.disabled = false;
  };
  const cm = v.querySelector('[data-copymiss]'); if(cm) cm.onclick = async () => { const t = missingText(elencoGroups()); toast(t && await copyText(t) ? 'Lista copiada. Cole no WhatsApp.' : 'Não consegui copiar.'); };
  v.querySelectorAll('[data-sok]').forEach(b => b.onclick = () => act(() => updateDoc(doc(db, 'sumulas', b.dataset.sok), { status:'aprovada' }), 'Súmula aprovada'));
  v.querySelectorAll('[data-sreopen]').forEach(b => b.onclick = () => act(() => updateDoc(doc(db, 'sumulas', b.dataset.sreopen), { status:'pendente' })));
  v.querySelectorAll('[data-sdel]').forEach(b => twoTap(b, () => act(() => deleteDoc(doc(db, 'sumulas', b.dataset.sdel)), 'Súmula excluída')));
  const cw = $('changeWho'); if(cw) cw.onclick = () => showWho();
  const rs = $('resetScores'); if(rs) twoTap(rs, () => act(resetScores));
  const sa = $('syncAll'); if(sa) sa.onclick = async () => { sa.disabled = true; await act(syncAll); sa.disabled = false; };
  const it = $('impTeams'); if(it) it.onclick = async () => { it.disabled = true; await act(importTeams); it.disabled = false; };
  const is = $('impSched'); if(is) is.onclick = async () => { is.disabled = true; await act(importSched); is.disabled = false; };
  v.querySelectorAll('[data-tcat]').forEach(s => s.onchange = () => act(() => updateDoc(doc(db, 'teams', s.dataset.tcat), { categoria:s.value, grupo:null }), 'Categoria alterada'));
  v.querySelectorAll('[data-tdel]').forEach(b => twoTap(b, () => act(() => deleteDoc(doc(db, 'teams', b.dataset.tdel)), 'Time removido')));
  const md = $('mergeDup'); if(md) md.onclick = async () => { md.disabled = true; await act(mergeDupes); };
  const lo = $('logout'); if(lo) lo.onclick = () => signOut(auth);
}
document.addEventListener('keydown', e => { if(e.key === 'Escape' && ui.open){ if(ui.picker){ ui.picker = null; renderOverlay(); } else { ui.open = null; render(); } } });
