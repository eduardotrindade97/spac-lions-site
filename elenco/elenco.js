import { db } from '../js/firebase-init.js';
import { collection, addDoc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { createEngine, syncSchedule } from '../js/engine.js';

const CATS = [
  { cat:'Masculino Adulto', l1:'Masculino', l2:'Adulto', c:'#5b8fe6' },
  { cat:'Feminino Adulto', l1:'Feminino', l2:'Adulto', c:'#e8768f' },
  { cat:'Vets', l1:'Vets', l2:'+35', c:'#8cb7ff' },
  { cat:'Universitário Masculino', l1:'Universitário', l2:'Masculino', c:'#56d6cc' },
];   // os juvenis (M17, F15, M13) não usam esta página
// squad = máximo de atletas na lista · game = quantos entram por jogo · min = mínimo para enviar · sup = vagas de suplente
// Vets (flex): até 25 atletas numa lista só, 18 por jogo (rodízio livre); não usa o bloco de suplentes.
const CFG = { def:{ squad:14, game:12, sup:2 }, 'Vets':{ squad:25, game:18, min:15, sup:0, flex:true } };
const cfgOf = cat => CFG[cat] || CFG.def;
const minOf = cfg => cfg.min || cfg.game;
const DAY = { '2026-12-12':'Sáb', '2026-12-13':'Dom' };
const ALIAS = { 'SPAC B':'SPAC Baa-Baas', 'SPAC Convidados':'SPAC Baa-Baas', 'SPAC Guests':'SPAC Baa-Baas', 'Wellington Ratos':'Wellington', 'Spac Rugby':'SPAC', 'Spac':'SPAC', 'SPAC Rugby':'SPAC' };
const nrm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const $ = id => document.getElementById(id);
const FIELD = { 'Grand Stand':'Main Ground', 'Campo 2':'Lions Field' };

let STATIC = null, SEED = [], TEAMS_DB = [], MATCHES_DB = [], SUMULAS = [];
let TEAMS = [], MATCHES = [], ENG = null;
const S = { cat:null, teamId:null, tab:'elenco', done:false, gameKey:null, sel:null, editAll:false, err:'', errF:[] };
try{ const r = JSON.parse(localStorage.getItem('spacElenco') || 'null'); if(r){ S.cat = r.cat || null; S.teamId = r.teamId || null; } }catch(e){}
const save = () => { try{ localStorage.setItem('spacElenco', JSON.stringify({ cat:S.cat, teamId:S.teamId })); }catch(e){} };
const draftKey = id => 'spacDraft|' + id;
const loadDraft = id => { try{ return JSON.parse(localStorage.getItem(draftKey(id)) || 'null'); }catch(e){ return null; } };
const saveDraft = (id, d) => { try{ localStorage.setItem(draftKey(id), JSON.stringify(d)); }catch(e){} };
const clearDraft = id => { try{ localStorage.removeItem(draftKey(id)); }catch(e){} };

function parseAtl(raw){ const m = String(raw || '').trim().match(/^(.*?)\s*(?:[—–-]|#)\s*(\d{1,3})\s*$/); return m ? { name:m[1].trim(), number:m[2] } : { name:String(raw || '').trim(), number:'' }; }
// lista colada do WhatsApp: uma linha por atleta, número no fim ("Nome (APELIDO) - 44"); linhas com "+" no começo são suplentes
function parseList(raw){
  const out = { tit:[], sup:[], skipped:[] };
  String(raw || '').replace(/[\u200b-\u200f\u2060\ufeff]/g, '').split(/\r?\n/).forEach(line => {
    let s = line.replace(/\u00a0/g, ' ').trim(); if(!s) return;
    let isSup = false; const m = s.match(/^\+\s*\d*\s*[:.)\-–—]?\s*(.*)$/);
    if(m){ isSup = true; s = m[1]; }
    s = s.replace(/\*([^*]+)\*/g, '($1)').replace(/[*_~]/g, '').replace(/\s+/g, ' ').trim();
    const trail = x => { const t = x.match(/^(.*\D)\s*[—–\-#:]?\s*(\d{1,3})\s*$/); return t && /[A-Za-zÀ-ÿ]/.test(t[1]) ? { name:t[1], num:t[2] } : null; };
    const lead = x => { const t = x.match(/^(\d{1,3})\s*[—–\-.):]\s*(.*[A-Za-zÀ-ÿ].*)$/); return t ? { name:t[2], num:t[1] } : null; };
    // "1. Nome - 10": o 1 é só a ordem da lista; "13. Nome" (sem número no fim): o 13 é a camisa
    const r = trail(s.replace(/^\d{1,2}\s*[.)]\s+/, '')) || trail(s) || lead(s);
    let name = r ? r.name : '', num = r ? r.num : '';
    name = name.replace(/[\s\-–—#:,;]+$/, '').replace(/\s*n[º°]\.?$/i, '').replace(/[\s\-–—#:,;]+$/, '').trim();
    if(!name || !num){ out.skipped.push(line.trim()); return; }
    (isSup ? out.sup : out.tit).push({ name, number:String(parseInt(num, 10)) });
  });
  return out;
}
const normAtl = a => typeof a === 'string' ? parseAtl(a) : { name:a.name || '', number:String(a.number || ''), ...(a.suplente ? { suplente:true } : {}) };
const sameTeamDoc = (s, t) => s.teamId === t.id || (s.categoria === t.categoria && nrm(s.teamName || '') === nrm(t.name));
const elencoOf = t => { const l = SUMULAS.filter(s => sameTeamDoc(s, t) && (s.tipo === 'elenco' || (!s.tipo && s.status === 'aprovada'))).sort((x, y) => (y.createdAt || 0) - (x.createdAt || 0)); return l[0] ? { ...l[0], atletas:(l[0].atletas || []).map(normAtl) } : null; };
const lineupOf = (t, key) => { const l = SUMULAS.filter(s => s.tipo === 'jogo' && sameTeamDoc(s, t) && s.matchKey === key).sort((x, y) => (y.createdAt || 0) - (x.createdAt || 0)); return l[0] ? { ...l[0], atletas:(l[0].atletas || []).map(normAtl) } : null; };
const byTime = (a, b) => (a.data || '').localeCompare(b.data || '') || (a.horario || '').localeCompare(b.horario || '');

function groupOf(cat, name){ const g = STATIC && STATIC.groups && STATIC.groups[cat]; if(!g) return null; for(const k in g) if(g[k].includes(name)) return k; return null; }
function rebuild(){
  const seedBy = {}; SEED.forEach(t => { seedBy[t.categoria + '|' + nrm(t.name)] = t; });
  const IDMAP = {}, seen = {}, dbTeams = [];
  TEAMS_DB.forEach(t => { const n = ALIAS[t.name] || t.name, k = t.categoria + '|' + nrm(n); if(!seen[k]){ seen[k] = t; dbTeams.push(t); return; } const keep = seen[k]; IDMAP[t.id] = keep.id; if(!keep.logoUrl && t.logoUrl) keep.logoUrl = t.logoUrl; });
  const fix = id => IDMAP[id] || id;
  let base;
  if(dbTeams.length){
    base = dbTeams.map(t => { const raw = ALIAS[t.name] || t.name, sd = seedBy[t.categoria + '|' + nrm(raw)]; return { ...t, name: sd ? sd.name : raw, logoUrl: t.logoUrl || (sd && sd.logoUrl) || null }; });
    const have = new Set(base.map(t => t.categoria + '|' + nrm(t.name)));
    SEED.forEach(t => { if(!have.has(t.categoria + '|' + nrm(t.name))) base.push({ ...t, id:'seed|' + t.categoria + '|' + t.name }); });
  } else base = SEED.map(t => ({ ...t, id:'seed|' + t.categoria + '|' + t.name }));
  TEAMS = base.map(t => ({ ...t, grupo: t.grupo || groupOf(t.categoria, t.name) }));
  if(MATCHES_DB.length) MATCHES = syncSchedule(MATCHES_DB.map(m => ({ ...m, teamAId:fix(m.teamAId), teamBId:fix(m.teamBId), refA:m.refA || null, refB:m.refB || null })), STATIC && STATIC.matches);
  else MATCHES = ((STATIC && STATIC.matches) || []).map(m => ({ id:'static|' + m.key, key:m.key, categoria:m.categoria, fase:m.fase, rotulo:m.rotulo, data:m.data, horario:m.horario, campo:m.campo, cond:false, status:'agendado', scoreA:null, scoreB:null, refA:m.a.startsWith('@') ? m.a : null, refB:m.b.startsWith('@') ? m.b : null, teamAName:m.a.startsWith('@') ? null : m.a, teamBName:m.b.startsWith('@') ? null : m.b }));
  const draw = {}, gr = (STATIC && STATIC.groups) || {};
  Object.keys(gr).forEach(cat => Object.keys(gr[cat]).forEach((g, gi) => gr[cat][g].forEach((n, pi) => { draw[cat + '|' + n] = pi * 100 + gi; })));
  MATCHES = MATCHES.map(m => m.cond ? { ...m, cond:false } : m);
  try{ ENG = createEngine(TEAMS, MATCHES, { draw }); }catch(e){ ENG = null; }
}
const teamGames = t => ENG ? MATCHES.filter(m => { const s = ENG.sides(m); return (s.A.team && s.A.team.id === t.id) || (s.B.team && s.B.team.id === t.id); }).sort(byTime) : [];

const crest = (t, sm) => t && t.logoUrl ? `<span class="crest${sm ? ' sm' : ''}"><img src="${esc(t.logoUrl.startsWith('http') || t.logoUrl.startsWith('data:') ? t.logoUrl : '../' + t.logoUrl)}" alt=""></span>` : `<span class="crest${sm ? ' sm' : ''}">${esc(((t && t.name) || '').slice(0, 2).toUpperCase())}</span>`;
function toast(m){ const t = $('toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 3200); }
const go = patch => { Object.assign(S, patch); save(); render(true); window.scrollTo({ top:0 }); };

let sig = '';
function render(force){
  const app = $('app'); if(!STATIC || !SEED.length) return;
  if(S.cat && !CATS.some(c => c.cat === S.cat)){ S.cat = null; S.teamId = null; save(); }   // escolha antiga guardada no aparelho (ex.: Juvenil)
  let team = S.teamId ? TEAMS.find(t => t.id === S.teamId) : null;
  if(team && !CATS.some(c => c.cat === team.categoria)){ team = null; S.cat = null; save(); }
  if(S.teamId && !team) S.teamId = null;
  const st = JSON.stringify([S.cat, S.teamId, S.tab, S.done, S.gameKey, S.err, S.editAll]);
  const s2 = st + '|' + SUMULAS.length + '|' + TEAMS.length;
  if(!force && s2 === sig && app.innerHTML) return;
  if(!force && app.contains(document.activeElement) && /INPUT/.test(document.activeElement.tagName)) return;
  sig = s2;
  const step = !S.cat ? 1 : !S.teamId ? 2 : 3;
  document.querySelectorAll('#steps i').forEach((i, k) => i.classList.toggle('on', k < step));
  $('back').hidden = step === 1;
  $('back').onclick = () => { if(S.done) return go({ done:false }); if(S.tab === 'jogo' && S.teamId) return go({ tab:'elenco', gameKey:null, sel:null }); step === 3 ? go({ teamId:null, done:false, err:'', editAll:false }) : go({ cat:null }); };
  if(step === 1) return viewCats(app);
  if(step === 2) return viewTeams(app);
  return S.done ? viewDone(app, team) : S.tab === 'jogo' ? viewJogo(app, team) : viewForm(app, team);
}

function viewCats(app){
  const sent = c => TEAMS.filter(t => t.categoria === c && elencoOf(t)).length, tot = c => TEAMS.filter(t => t.categoria === c).length;
  app.innerHTML = `<div class="view"><p class="eyebrow">SPAC Lions SVNS 2026</p><h1>Envio de <em>elenco</em></h1>
    <p class="lead">Cadastre os atletas do seu time em 3 passos rápidos. Os nomes valem para todos os jogos do torneio.</p>
    <div class="facts"><div class="fact"><b>14</b><span>inscritos</span></div><div class="fact"><b>+2</b><span>suplentes</span></div><div class="fact"><b>12</b><span>por jogo</span></div></div>
    <p class="eyebrow">1 · Escolha a categoria</p>
    <div class="cats">${CATS.map(c => `<button class="cat${c.l1.length > 10 ? ' long' : ''}" style="--c:${c.c}" data-c="${esc(c.cat)}"><b>${esc(c.l1)}</b><span>${esc(c.l2)}</span><small class="${sent(c.cat) === tot(c.cat) && tot(c.cat) ? 'ok' : ''}">${sent(c.cat)} de ${tot(c.cat)} elencos</small></button>`).join('')}</div></div>`;
  app.querySelectorAll('[data-c]').forEach(b => b.onclick = () => go({ cat:b.dataset.c, teamId:null, tab:'elenco', done:false, err:'' }));
}
function viewTeams(app){
  const ci = CATS.find(c => c.cat === S.cat) || { l1:S.cat, l2:'', c:'#5b8fe6' };
  const ts = TEAMS.filter(t => t.categoria === S.cat).sort((a, b) => a.name.localeCompare(b.name));
  app.innerHTML = `<div class="view" style="--accent:${ci.c}"><p class="eyebrow">2 · Escolha o seu time</p><h1>${esc(ci.l1)} <em>${esc(ci.l2)}</em></h1><p class="lead">Toque no escudo do seu time.</p>
    <div class="teams">${ts.map(t => `<button class="team" data-t="${esc(t.id)}">${crest(t)}<b>${esc(t.name)}</b>${elencoOf(t) ? '<em>✓ elenco enviado</em>' : '<em class="no">aguardando elenco</em>'}</button>`).join('') || '<p class="empty">Nenhum time cadastrado nesta categoria.</p>'}</div></div>`;
  app.querySelectorAll('[data-t]').forEach(b => b.onclick = () => go({ teamId:b.dataset.t, tab:'elenco', done:false, err:'', editAll:false }));
}
function head(team){ const ci = CATS.find(c => c.cat === team.categoria) || { l1:team.categoria, l2:'' }; return `<div class="hero">${crest(team)}<div><b>${esc(team.name)}</b><span>${esc(ci.l1)} ${esc(ci.l2)}</span></div></div>`; }

function viewForm(app, team){
  const cfg = cfgOf(team.categoria), el = elencoOf(team), lock = !!el && !S.editAll, nT = cfg.squad;
  const dr = !el || S.editAll ? loadDraft(team.id) : null;
  // inscritos e suplentes ficam em blocos separados, mesmo que o tamanho do elenco mude entre um envio e outro
  const pad = (arr, n) => Array.from({ length:n }, (_, i) => arr[i] || { name:'', number:'' });
  const oldN = dr && dr.rows ? (dr.nT || Math.max(0, dr.rows.length - cfg.sup)) : nT;  // rascunho antigo não guardava nT
  const rows = !cfg.sup ? pad(dr && dr.rows ? dr.rows : (el ? el.atletas : []), nT)   // sem bloco de suplentes: todos os atletas (inclusive suplentes de envios antigos) na mesma lista
    : dr && dr.rows ? [...pad(dr.rows.slice(0, oldN), nT), ...pad(dr.rows.slice(oldN), cfg.sup)]
    : [...pad(el ? el.atletas.filter(a => !a.suplente) : [], nT), ...pad(el ? el.atletas.filter(a => a.suplente) : [], cfg.sup)];
  const rowH = (r, i, sup) => `<div class="row${sup ? ' sup' : ''}${S.errF.includes(i) ? ' bad' : ''}"><i>${i + 1}</i><input class="sn" placeholder="${sup ? 'Nome do suplente' : 'Nome do jogador'}" value="${esc(r.name)}" autocomplete="off" autocapitalize="words"${!sup && lock ? ' readonly' : ''}><input class="sj n" inputmode="numeric" maxlength="3" placeholder="Nº" value="${esc(r.number)}"${!sup && lock ? ' readonly' : ''}></div>`;
  app.innerHTML = `<div class="view">${head(team)}
    ${el ? `<div class="tabs"><button class="on">Elenco</button><button data-tab="jogo">Escalar o jogo</button></div>` : '<p class="eyebrow">3 · Cadastre o elenco</p>'}
    <div class="progress"><span><b id="pc">0</b> ${cfg.flex ? 'atletas · máximo ' + nT : 'de ' + nT + ' inscritos'}</span><span id="pm"></span></div><div class="pbar"><i id="pb"></i></div>
    ${lock ? '' : `<div class="pasterow"><button type="button" class="link" id="paste">Colar lista do WhatsApp</button></div>
    <div class="pastebox" id="pbox" hidden><textarea id="ptxt" rows="9" spellcheck="false" placeholder="Matheus Pires - 44&#10;Lucca Pistori (ARNOLD) - 15&#10;…&#10;+1: Pedro Manzini - 421"></textarea><p class="hint">Cole a lista, um atleta por linha, com o número no fim. Linhas que começam com + entram como suplentes.</p><button type="button" class="btn" id="pgo">Preencher o formulário</button><button type="button" class="btn ghost" id="pcx">Cancelar</button></div>
    <div class="okmsg" id="pnote" hidden></div>`}
    <div class="sec"><b>${cfg.flex ? 'Atletas' : 'Inscritos'}</b><span>${cfg.flex ? 'até ' + nT : nT + ' atletas'}${lock ? ' · <button class="link" id="unl">' + (cfg.flex ? 'editar elenco' : 'editar inscritos') + '</button>' : ''}</span></div>
    <div class="rows${lock ? ' lock' : ''}">${rows.slice(0, nT).map((r, i) => rowH(r, i, false)).join('')}</div>
    ${cfg.sup ? `<div class="sec sup"><b>Suplentes</b><span>${cfg.sup} vagas · livres para troca</span></div>
    <div class="rows">${rows.slice(nT).map((r, i) => rowH(r, nT + i, true)).join('')}</div>` : ''}
    <div class="fld${S.errF.includes('resp') ? ' bad' : ''}"><label>Responsável pelo time</label><input id="resp" placeholder="Nome de quem está enviando" value="${esc((dr && dr.resp) || (el && el.responsavel) || '')}"></div>
    <div class="fld"><label>WhatsApp (opcional)</label><input id="tel" inputmode="tel" placeholder="(11) 90000-0000" value="${esc((dr && dr.tel) || (el && el.telefone) || '')}"></div>
    ${S.err ? `<div class="err">${esc(S.err)}</div>` : ''}
    <p class="lead" style="margin-top:18px;font-size:13px">${cfg.flex ? 'Cadastre quantos atletas quiser, até ' + nT + '. A cada jogo, o time escolhe os ' + cfg.game + ' da súmula (opcional). Você pode atualizar a lista a qualquer momento.' : el ? 'Os suplentes podem ser trocados a qualquer momento, inclusive do 1º para o 2º dia.' : 'Depois de enviar, os suplentes continuam editáveis.'}</p></div>
    <div class="dock"><div><button class="btn" id="send">${el ? 'Atualizar elenco' : 'Enviar elenco'}</button></div></div>`;
  const names = [...app.querySelectorAll('.sn')], nums = [...app.querySelectorAll('.sj')];
  const upd = () => { const n = names.slice(0, nT).filter((x, i) => x.value.trim() && nums[i].value.trim()).length; $('pc').textContent = n; $('pb').style.width = Math.min(100, Math.round(n / (cfg.flex ? cfg.game : nT) * 100)) + '%'; $('pm').textContent = n >= minOf(cfg) ? '✓ mínimo atingido' : 'faltam ' + (minOf(cfg) - n) + ' para o mínimo'; };
  const draft = () => saveDraft(team.id, { nT, rows:names.map((x, i) => ({ name:x.value, number:nums[i].value })), resp:$('resp').value, tel:$('tel').value });
  app.querySelectorAll('input').forEach(i => i.addEventListener('input', () => { upd(); draft(); }));
  nums.forEach(n => n.addEventListener('input', () => { n.value = n.value.replace(/\D/g, '').slice(0, 3); }));
  upd();
  const pb = $('paste');
  if(pb){
    const note = (html, bad) => { const n = $('pnote'); n.className = 'okmsg' + (bad ? ' bad' : ''); n.innerHTML = html; n.hidden = false; n.scrollIntoView({ block:'center', behavior:'smooth' }); };
    pb.onclick = () => { $('pbox').hidden = false; pb.hidden = true; $('ptxt').focus(); };
    $('pcx').onclick = () => { $('pbox').hidden = true; pb.hidden = false; };
    $('pgo').onclick = () => {
      const r = parseList($('ptxt').value), nS = cfg.sup; let tit = r.tit.slice(), sup = r.sup.slice(), drop = 0;
      if(!nS){ tit = tit.concat(sup); sup = []; }                                            // categoria sem bloco de suplentes: lista única
      else if(!sup.length && tit.length > nT){ sup = tit.slice(nT); tit = tit.slice(0, nT); }  // sobrou além dos inscritos: vai para os suplentes
      if(tit.length > nT){ drop += tit.length - nT; tit = tit.slice(0, nT); }
      if(sup.length > nS){ drop += sup.length - nS; sup = sup.slice(0, nS); }
      if(!tit.length && !sup.length){ $('pbox').hidden = false; pb.hidden = true; return note('Não encontrei nenhum atleta. Use uma linha por atleta, com o número no fim, por exemplo: João Silva - 10', true); }
      const blank = { name:'', number:'' }, all = [...tit, ...Array(nT - tit.length).fill(blank), ...sup, ...Array(nS - sup.length).fill(blank)];
      names.forEach((n, i) => { n.value = all[i].name; nums[i].value = all[i].number; });
      upd(); draft(); $('pbox').hidden = true; pb.hidden = false;
      let msg = `✓ Lista preenchida: <b>${tit.length}</b> ${cfg.flex ? 'atletas' : 'inscritos'}${nS ? ` + <b>${sup.length}</b> suplente${sup.length === 1 ? '' : 's'}` : ''}. Confira os nomes e toque em “${el ? 'Atualizar elenco' : 'Enviar elenco'}”.`;
      if(r.skipped.length) msg += `<br><small>Ignorei ${r.skipped.length === 1 ? 'a linha sem número' : r.skipped.length + ' linhas sem número'}: ${r.skipped.slice(0, 3).map(x => '“' + esc(x) + '”').join(', ')}${r.skipped.length > 3 ? '…' : ''}</small>`;
      if(drop) msg += `<br><small>${drop} atleta${drop === 1 ? '' : 's'} a mais não couberam (limite de ${nT}${nS ? ' + ' + nS + ' suplentes' : ''}).</small>`;
      note(msg, false);
    };
  }
  const tb = app.querySelector('[data-tab]'); if(tb) tb.onclick = () => go({ tab:'jogo', gameKey:null, sel:null });
  const unl = $('unl'); if(unl) unl.onclick = () => { S.editAll = true; render(true); };
  $('send').onclick = async () => {
    const at = names.map((n, i) => ({ name:n.value.trim(), number:nums[i].value.trim(), ...(i >= nT ? { suplente:true } : {}) })).filter(a => a.name || a.number);
    const resp = $('resp').value.trim(), tel = $('tel').value.trim();
    const fail = (m, f) => { S.err = m; S.errF = f || []; render(true); const x = document.querySelector('.row.bad,.fld.bad,.err'); if(x) x.scrollIntoView({ block:'center', behavior:'smooth' }); };
    if(at.some(a => !a.name || !a.number)){ const ix = []; names.forEach((n, i) => { const nm = n.value.trim(), nu = nums[i].value.trim(); if((nm || nu) && !(nm && nu)) ix.push(i); }); return fail('Todo atleta precisa de nome e número da camisa.', ix); }
    const dup = {}; at.forEach(a => { dup[a.number] = (dup[a.number] || 0) + 1; });
    if(Object.values(dup).some(v => v > 1)){ const ix = []; names.forEach((n, i) => { if(dup[nums[i].value.trim()] > 1) ix.push(i); }); return fail('Há dois atletas com o mesmo número de camisa.', ix); }
    if(at.filter(a => !a.suplente).length < minOf(cfg)) return fail(cfg.flex ? `Cadastre pelo menos ${minOf(cfg)} atletas.` : `Cadastre pelo menos ${cfg.game} inscritos (os suplentes ficam à parte).`);
    if(!resp) return fail('Informe o nome do responsável.', ['resp']);
    $('send').disabled = true; $('send').textContent = 'Enviando…';
    try{
      await addDoc(collection(db, 'sumulas'), { tipo:'elenco', atletas:at, responsavel:resp, telefone:tel, status:'ativa', teamId:team.id, teamName:team.name, categoria:team.categoria, createdAt:Date.now() });
      clearDraft(team.id); S.err = ''; S.errF = []; S.editAll = false; go({ done:true });
    }catch(e){ console.error(e); $('send').disabled = false; $('send').textContent = 'Enviar elenco'; fail('Não foi possível enviar agora. Confira a internet e tente de novo.'); }
  };
}
function viewDone(app, team){
  const el = elencoOf(team), cfg = cfgOf(team.categoria);
  const ins = el ? el.atletas.filter(a => !a.suplente) : [], sup = el ? el.atletas.filter(a => a.suplente) : [];
  app.innerHTML = `<div class="view done"><div class="check"><svg viewBox="0 0 24 24"><path d="M5 12.500l4.500 4.500L19 7.500"/></svg></div>
    <p class="eyebrow">Tudo certo</p><h1>Elenco <em>enviado</em></h1><p class="lead">${esc(team.name)} já está inscrito no torneio. A organização recebeu os ${ins.length} inscritos${sup.length ? ' e ' + sup.length + ' suplentes' : ''}.</p>
    <div class="sum"><ol>${ins.map(a => `<li><b>${esc(a.number)}</b><span>${esc(a.name)}</span><small></small></li>`).join('')}${sup.map(a => `<li><b>${esc(a.number)}</b><span>${esc(a.name)}</span><small>suplente</small></li>`).join('')}</ol></div>
    <p class="lead" style="font-size:14px">Escalar os ${cfg.game} de cada jogo é opcional. Sem escalação, valem os ${ins.length} inscritos.</p></div>
    <div class="dock"><div><button class="btn" id="d1">Escalar um jogo (opcional)</button><button class="btn ghost" id="d2">${cfg.flex ? 'Editar o elenco' : 'Trocar suplentes ou editar'}</button></div></div>`;
  $('d1').onclick = () => go({ done:false, tab:'jogo', gameKey:null, sel:null });
  $('d2').onclick = () => go({ done:false, tab:'elenco' });
}
function viewJogo(app, team){
  const cfg = cfgOf(team.categoria), el = elencoOf(team);
  if(!el){ app.innerHTML = `<div class="view">${head(team)}<p class="empty">Cadastre o elenco primeiro.</p></div>`; return; }
  const ins = el.atletas.map((a, i) => ({ a, i })).filter(x => !cfg.sup || !x.a.suplente), need = Math.min(cfg.game, ins.length);
  const games = teamGames(team).filter(m => m.status !== 'encerrado'), gk = m => m.key || m.id;
  const g = games.find(m => gk(m) === S.gameKey);
  const opp = m => { const s = ENG.sides(m); return s.A.team && s.A.team.id === team.id ? s.B.label : s.A.label; };
  if(g && !S.sel){ const prev = lineupOf(team, gk(g)); S.sel = new Set(prev ? ins.filter(x => prev.atletas.some(p => p.name === x.a.name && p.number === x.a.number)).map(x => x.i) : ins.slice(0, need).map(x => x.i)); }
  app.innerHTML = `<div class="view">${head(team)}<div class="tabs"><button data-tab="elenco">Elenco</button><button class="on">Escalar o jogo</button></div>
    <p class="lead" style="margin-top:0"><b>Opcional.</b> Sem escalação, valem os ${ins.length} inscritos em todos os jogos. Para definir os ${cfg.game} de um jogo, escolha-o e marque quem entra.</p>
    <div class="games">${games.map(m => `<button class="game${S.gameKey === gk(m) ? ' on' : ''}" data-g="${esc(gk(m))}"><b>${esc(DAY[m.data] || '')} ${esc(m.horario || '')}</b><span>vs ${esc(opp(m))}</span><small>${esc(FIELD[m.campo] || m.campo || '')}${m.rotulo ? ' · ' + esc(m.rotulo) : ''}</small>${lineupOf(team, gk(m)) ? '<em>escalação enviada ✓</em>' : '<em class="no">valem os inscritos</em>'}</button>`).join('') || '<p class="empty">Nenhum jogo definido por enquanto. Os do mata-mata aparecem quando o time se classificar.</p>'}</div>
    ${g ? `<div class="count" id="cnt"></div><div class="chk">${ins.map(x => `<label class="ck${S.sel.has(x.i) ? ' on' : ''}"><input type="checkbox" data-k="${x.i}"${S.sel.has(x.i) ? ' checked' : ''}><i>${esc(x.a.number)}</i><span>${esc(x.a.name)}</span></label>`).join('')}</div></div><div class="dock"><div><button class="btn" id="sj">Enviar escalação</button></div></div>` : '</div>'}`;
  const tb = app.querySelector('[data-tab]'); if(tb) tb.onclick = () => go({ tab:'elenco', gameKey:null, sel:null });
  app.querySelectorAll('[data-g]').forEach(b => b.onclick = () => { S.gameKey = b.dataset.g; S.sel = null; render(true); window.scrollTo({ top:app.querySelector('#cnt') ? 0 : 99999, behavior:'smooth' }); });
  if(!g) return;
  const cnt = $('cnt'), upd = () => { const n = S.sel.size; cnt.innerHTML = `<b>${n}</b> de ${need} selecionados${n === need ? ' ✓' : n > need ? ' · tire ' + (n - need) : ' · faltam ' + (need - n)}`; cnt.classList.toggle('ok', n === need); $('sj').disabled = n !== need; };
  app.querySelectorAll('[data-k]').forEach(c => c.onchange = () => { const i = +c.dataset.k; c.checked ? S.sel.add(i) : S.sel.delete(i); c.closest('.ck').classList.toggle('on', c.checked); upd(); });
  upd();
  $('sj').onclick = async () => {
    $('sj').disabled = true;
    try{
      await addDoc(collection(db, 'sumulas'), { tipo:'jogo', matchKey:gk(g), matchLabel:`${DAY[g.data] || ''} ${g.horario || ''} · vs ${opp(g)}`, data:g.data, horario:g.horario || '', opp:opp(g), atletas:[...S.sel].sort((x, y) => x - y).map(i => el.atletas[i]), teamId:team.id, teamName:team.name, categoria:team.categoria, createdAt:Date.now() });
      toast('Escalação enviada ✓'); S.gameKey = null; S.sel = null; render(true); window.scrollTo({ top:0 });
    }catch(e){ console.error(e); toast('Não foi possível enviar agora.'); $('sj').disabled = false; }
  };
}

const boot = () => { rebuild(); render(); };
fetch('../data/tournament.json?v=' + Date.now(), { cache:'no-store' }).then(r => r.json()).then(j => { STATIC = j; boot(); });
fetch('../data/seed-teams.json?v=' + Date.now(), { cache:'no-store' }).then(r => r.json()).then(j => { SEED = j; boot(); });
onSnapshot(collection(db, 'teams'), s => { TEAMS_DB = s.docs.map(d => ({ id:d.id, ...d.data() })); boot(); });
onSnapshot(collection(db, 'matches'), s => { MATCHES_DB = s.docs.map(d => ({ id:d.id, ...d.data() })); boot(); });
onSnapshot(collection(db, 'sumulas'), s => { SUMULAS = s.docs.map(d => ({ id:d.id, ...d.data() })); boot(); });
