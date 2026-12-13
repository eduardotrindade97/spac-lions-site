// Motor do torneio: tabelas de grupo, ranking único e resolução automática dos
// confrontos de mata-mata (ex.: "4º do ranking", "Venc. Quarta 1").
// É lógica pura (sem DOM nem Firebase), usada pelo site e pelo painel.
//
// Referências (campos refA/refB de cada jogo):
//   @rank:N        N-ésimo colocado da categoria (ranking único no Masculino, tabela no Feminino)
//   @g:G:P         P-ésimo colocado do grupo G (Vets, Universitário)
//   @seg:1|2       melhor (1) ou pior (2) segundo colocado entre os grupos (Universitário)
//   @w:CHAVE       vencedor do jogo CHAVE      @l:CHAVE  perdedor do jogo CHAVE
//   @lo:N          N-ésimo melhor perdedor das oitavas (pelo ranking geral)

export const PTS = { v:3, e:2, d:1 };   // vitória 3, empate 2, derrota 1
// Saldo de pontos: sem limite por jogo. Todos os pontos marcados contam (ex.: um 71×0 vale +71 no saldo).

const isRef = s => typeof s === 'string' && s.startsWith('@');

export function refLabel(ref, byKey){
  if(!isRef(ref)) return ref || 'A definir';
  const [k, a, b] = ref.slice(1).split(':');
  if(k === 'rank') return `${a}º do ranking`;
  if(k === 'g') return `${b}º do Grupo ${a}`;
  if(k === 'seg') return a === '1' ? 'Melhor 2º colocado' : 'Pior 2º colocado';
  if(k === 'lo') return a === '5' ? 'Pior perdedor das oitavas' : `${a}º melhor perdedor das oitavas`;
  if(k === 'w' || k === 'l'){
    const m = byKey && byKey[a];
    let r = m ? (m.rotulo || a) : a;
    r = /^Oitavas · /.test(r) ? r.replace(/^Oitavas · /, 'Oitavas ') : r.replace(' · ', ' ');
    return (k === 'w' ? 'Venc. ' : 'Perd. ') + r;
  }
  return 'A definir';
}

export function createEngine(teams, matches, opts){
  // opts.draw: { 'Categoria|Time': n } ordem do sorteio (menor = melhor); último critério de desempate
  // chaves normalizadas (sem acento, maiúscula ou espaço extra) e com os nomes antigos, para o sorteio nunca cair em ordem alfabética
  const nk = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const AL = { 'spac b':'spac baa baas', 'spac convidados':'spac baa baas', 'spac guests':'spac baa baas', 'wellington ratos':'wellington', 'spac rugby':'spac', 'spac baa-baas':'spac baa baas' };
  const dk = (c, n) => { const k = nk(n); return nk(c) + '|' + (AL[k] || k); };
  const draw = {};
  Object.entries((opts && opts.draw) || {}).forEach(([k, v]) => { const i = k.indexOf('|'); draw[dk(k.slice(0, i), k.slice(i + 1))] = v; });
  const drawOf = t => { const v = draw[dk(t.categoria, t.name)]; return v == null ? 9999 : v; };
  const teamById = {}, teamByName = {};
  teams.forEach(t => { teamById[t.id] = t; teamByName[t.categoria + '|' + t.name] = t; });
  const byKey = {};
  matches.forEach(m => { if(m.key) byKey[m.key] = m; });
  const cache = {};

  function direct(m, side){
    const id = side === 'A' ? m.teamAId : m.teamBId;
    const nm = side === 'A' ? m.teamAName : m.teamBName;
    if(id && teamById[id]) return teamById[id];
    if(nm && !isRef(nm) && teamByName[m.categoria + '|' + nm]) return teamByName[m.categoria + '|' + nm];
    return null;
  }

  // ordena por pontos, vitórias, saldo de pontos e pontos marcados; empate que sobrar é resolvido sozinho:
  // confronto direto (empate entre 2 times do mesmo grupo) e, por fim, a ordem do sorteio.
  function settle(list, base, h2h){
    const L = list.slice().sort((x, y) => base(x, y) || drawOf(x.team) - drawOf(y.team) || x.team.name.localeCompare(y.team.name));
    const out = [];
    for(let i = 0; i < L.length;){
      let j = i + 1;
      while(j < L.length && !base(L[i], L[j])) j++;
      let run = L.slice(i, j);
      run.forEach(r => { r.tied = false; r.tb = null; });
      if(run.length > 1){
        const same = run.every(r => r.grupo === run[0].grupo);
        if(run.length === 2 && same && h2h && h2h(run[0], run[1]) !== 0){
          if(h2h(run[0], run[1]) < 0) run = [run[1], run[0]];
          run.forEach(r => { r.tb = 'confronto direto'; });
        } else run.forEach(r => { r.tb = 'sorteio'; });
      }
      out.push(...run); i = j;
    }
    return out;
  }

  // ---- tabelas de grupo ----
  function tables(cat){
    if(cache['t' + cat]) return cache['t' + cat];
    const gm = matches.filter(m => m.categoria === cat && m.fase === 'grupo');
    const rows = {};
    teams.filter(t => t.categoria === cat).forEach(t => {
      const g = t.grupo || 'Único';
      (rows[g] = rows[g] || {})[t.id] = { team:t, id:t.id, grupo:g, j:0, v:0, e:0, d:0, pf:0, pc:0, saldo:0, pts:0 };
    });
    let total = 0, done = 0;
    gm.forEach(m => {
      if(m.cond) return;               // jogo condicional (série melhor de 3) não conta na tabela
      total++;
      if(m.status !== 'encerrado' || m.scoreA == null || m.scoreB == null) return;
      done++;
      const a = direct(m, 'A'), b = direct(m, 'B');
      if(!a || !b) return;
      const g = a.grupo || 'Único';
      const ra = rows[g] && rows[g][a.id], rb = rows[g] && rows[g][b.id];
      if(!ra || !rb) return;
      ra.j++; rb.j++;
      ra.pf += m.scoreA; ra.pc += m.scoreB; rb.pf += m.scoreB; rb.pc += m.scoreA;
      const s = m.scoreA - m.scoreB;
      ra.saldo += s; rb.saldo -= s;
      if(m.scoreA > m.scoreB){ ra.v++; ra.pts += PTS.v; rb.d++; rb.pts += PTS.d; }
      else if(m.scoreB > m.scoreA){ rb.v++; rb.pts += PTS.v; ra.d++; ra.pts += PTS.d; }
      else { ra.e++; rb.e++; ra.pts += PTS.e; rb.pts += PTS.e; }
    });
    const base = (x, y) => y.pts - x.pts || y.v - x.v || y.saldo - x.saldo || y.pf - x.pf;
    // confronto direto: >0 se x venceu y no jogo entre eles
    const h2h = (x, y) => {
      for(const m of gm){
        if(m.cond || m.status !== 'encerrado' || m.scoreA == null || m.scoreB == null) continue;
        const a = direct(m, 'A'), b = direct(m, 'B');
        if(!a || !b) continue;
        if(a.id === x.id && b.id === y.id) return Math.sign(m.scoreA - m.scoreB);
        if(a.id === y.id && b.id === x.id) return Math.sign(m.scoreB - m.scoreA);
      }
      return 0;
    };
    const out = {};
    Object.keys(rows).sort().forEach(g => {
      const list = settle(Object.values(rows[g]), base, h2h);
      out[g] = list;
    });
    return cache['t' + cat] = { groups: out, total, done, complete: total > 0 && done === total, base, h2h };
  }

  // ---- ranking único (todos os grupos da categoria juntos) ----
  function ranking(cat){
    if(cache['r' + cat]) return cache['r' + cat];
    const t = tables(cat);
    const all = [].concat(...Object.values(t.groups));
    const sorted = settle(all, t.base, t.h2h);
    // ranking travado pela organização: cada time guarda a posição fixa (rankFixo) e nada mais a muda
    const locked = all.some(r => Number.isInteger(r.team.rankFixo));
    let order = sorted;
    if(locked){
      const live = new Map(sorted.map((r, i) => [r.id, i]));
      const key = r => Number.isInteger(r.team.rankFixo) ? r.team.rankFixo : 1000 + live.get(r.id);
      order = sorted.slice().sort((x, y) => key(x) - key(y));
    }
    const list = order.map((r, i) => ({ ...r, pos: i + 1, ...(locked ? { tied:false, tb:null, locked:true } : {}) }));
    return cache['r' + cat] = { list, complete: t.complete || locked, locked };
  }

  function result(m){
    if(!m || m.status !== 'encerrado' || m.scoreA == null || m.scoreB == null || m.scoreA === m.scoreB) return null;
    const sd = sides(m), a = sd.A.team, b = sd.B.team;
    if(!a || !b) return null;
    return m.scoreA > m.scoreB ? { w:a, l:b } : { w:b, l:a };
  }

  // ---- triangulares da fase final (Universitário): Ouro e Prata, 3 times, todos contra todos ----
  function triangular(cat, fase){
    const ck = 'tri' + fase + cat;
    if(cache[ck] !== undefined) return cache[ck];
    const gm = matches.filter(m => m.categoria === cat && m.fase === fase);
    if(!gm.length) return cache[ck] = null;
    const rows = {};
    gm.forEach(m => { const sd = sides(m); [sd.A.team, sd.B.team].forEach(t => { if(t && !rows[t.id]) rows[t.id] = { team:t, id:t.id, grupo:fase, j:0, v:0, e:0, d:0, pf:0, pc:0, saldo:0, pts:0 }; }); });
    let done = 0;
    const fin = m => m.status === 'encerrado' && m.scoreA != null && m.scoreB != null;
    gm.forEach(m => {
      if(!fin(m)) return;
      const sd = sides(m), a = sd.A.team, b = sd.B.team;
      if(!a || !b || !rows[a.id] || !rows[b.id]) return;
      done++;
      const ra = rows[a.id], rb = rows[b.id];
      ra.j++; rb.j++;
      ra.pf += m.scoreA; ra.pc += m.scoreB; rb.pf += m.scoreB; rb.pc += m.scoreA;
      const s = m.scoreA - m.scoreB;
      ra.saldo += s; rb.saldo -= s;
      if(m.scoreA > m.scoreB){ ra.v++; ra.pts += PTS.v; rb.d++; rb.pts += PTS.d; }
      else if(m.scoreB > m.scoreA){ rb.v++; rb.pts += PTS.v; ra.d++; ra.pts += PTS.d; }
      else { ra.e++; rb.e++; ra.pts += PTS.e; rb.pts += PTS.e; }
    });
    const h2h = (x, y) => {
      for(const m of gm){
        if(!fin(m)) continue;
        const sd = sides(m), a = sd.A.team, b = sd.B.team;
        if(!a || !b) continue;
        if(a.id === x.id && b.id === y.id) return Math.sign(m.scoreA - m.scoreB);
        if(a.id === y.id && b.id === x.id) return Math.sign(m.scoreB - m.scoreA);
      }
      return 0;
    };
    const list = settle(Object.values(rows), tables(cat).base, h2h);
    const complete = done === gm.length;
    return cache[ck] = { fase, rows:list, total:gm.length, done, complete, ready:list.length === 3, champion: complete && list.length ? list[0].team : null };
  }

  function oitavasLosers(cat){
    const oit = matches.filter(m => m.categoria === cat && m.fase === 'oitavas');
    if(oit.length === 0) return null;
    const res = oit.map(m => result(m));
    if(res.some(r => !r)) return null;
    const rk = ranking(cat).list;
    return res.map(r => r.l).sort((a, b) => rk.findIndex(x => x.id === a.id) - rk.findIndex(x => x.id === b.id));
  }

  function resolve(cat, ref){
    if(!isRef(ref)) return teamByName[cat + '|' + ref] || null;
    const [k, a, b] = ref.slice(1).split(':');
    if(k === 'rank'){
      const t = tables(cat);
      const multi = Object.keys(t.groups).length > 1;
      if(!t.complete && !(multi && ranking(cat).locked)) return null;
      const list = multi ? ranking(cat).list : Object.values(t.groups)[0];
      const r = list && list[parseInt(a, 10) - 1];
      return r ? r.team : null;
    }
    if(k === 'g'){
      const t = tables(cat);
      if(!t.complete) return null;
      const r = t.groups[a] && t.groups[a][parseInt(b, 10) - 1];
      return r ? r.team : null;
    }
    if(k === 'seg'){
      // melhor/pior 2º colocado entre os grupos: pontos, vitórias, saldo, pontos marcados e, por fim, a ordem do sorteio
      const t = tables(cat);
      if(!t.complete) return null;
      const sec = Object.values(t.groups).map(l => l[1]).filter(Boolean).map(r => ({ ...r }));
      if(sec.length < 2) return null;
      const L = settle(sec, t.base, null);
      return (a === '1' ? L[0] : L[L.length - 1]).team;
    }
    if(k === 'w' || k === 'l'){
      const r = result(byKey[a]);
      return r ? (k === 'w' ? r.w : r.l) : null;
    }
    if(k === 'lo'){
      const l = oitavasLosers(cat);
      return l ? (l[parseInt(a, 10) - 1] || null) : null;
    }
    return null;
  }

  // lado A ou B de um jogo: { team, label, clash }
  function side(m, s){
    const key = 'side' + m.id + s;
    if(cache[key]) return cache[key];
    let team = direct(m, s);
    const ref = s === 'A' ? m.refA : m.refB;
    if(!team && ref) team = resolve(m.categoria, ref);
    const raw = s === 'A' ? m.teamAName : m.teamBName;
    const label = team ? team.name : (ref ? refLabel(ref, byKey) : (raw || 'A definir'));
    return cache[key] = { team, label };
  }

  // Oitavas: se o ranking colocar dois times do mesmo grupo frente a frente, a chave se ajusta sozinha.
  // Trocam-se os lados B entre os jogos, com o menor deslocamento possível, até ninguém enfrentar o próprio grupo.
  function oitavasPlan(cat){
    const ck = 'plan' + cat;
    if(cache[ck] !== undefined) return cache[ck];
    let plan = null;
    const oit = matches.filter(m => m.categoria === cat && m.fase === 'oitavas').sort((x, y) => (x.key || '').localeCompare(y.key || ''));
    if(oit.length > 1 && oit.every(m => m.refA && m.refB)){
      const A = oit.map(m => resolve(cat, m.refA)), B = oit.map(m => resolve(cat, m.refB));
      if(A.every(Boolean) && B.every(Boolean)){
        const clash = (a, b) => a.grupo && a.grupo === b.grupo;
        if(A.some((a, i) => clash(a, B[i]))){
          const idx = oit.map((_, i) => i);
          const perms = a => a.length < 2 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map(p => [x, ...p]));
          let best = null;
          for(const p of perms(idx)){
            if(!p.every((j, i) => !clash(A[i], B[j]))) continue;
            const c = p.reduce((n, j, i) => n + Math.abs(j - i), 0);
            if(!best || c < best.c) best = { c, p };
          }
          if(best){ plan = {}; oit.forEach((m, i) => { plan[m.id] = { A:A[i], B:B[best.p[i]], moved: best.p[i] !== i }; }); }
          else plan = false;       // sem solução possível: a mesa decide
        }
        // times gravados à mão no painel que não batem com o ajuste: a mesa assumiu a chave, o ajuste sai
        if(plan && oit.some(m => { const p = plan[m.id], a = direct(m, 'A'), b = direct(m, 'B'); return (a && a.id !== p.A.id) || (b && b.id !== p.B.id); })) plan = false;
      }
    }
    return cache[ck] = plan;
  }

  // devolve os dois lados, já com o ajuste automático do cruzamento de oitavas
  function sides(m){
    let A = side(m, 'A'), B = side(m, 'B');
    if(m.fase === 'oitavas'){
      const plan = oitavasPlan(m.categoria);
      if(plan && plan[m.id]){
        const p = plan[m.id];
        A = { team:p.A, label:p.A.name, swapped:p.moved }; B = { team:p.B, label:p.B.name, swapped:p.moved };
      } else if(!plan && !m.teamAId && !m.teamBId && A.team && B.team && A.team.grupo && A.team.grupo === B.team.grupo){
        A = { team:null, label:'A definir (mesmo grupo)' }; B = { team:null, label:'A definir (mesmo grupo)' };
      }
    }
    return { A, B };
  }

  // série melhor de 3 (M17/F15)
  function series(cat){
    const gm = matches.filter(m => m.categoria === cat && m.fase === 'grupo').sort((x, y) => (x.key || '').localeCompare(y.key || ''));
    if(!gm.length) return null;
    const A = direct(gm[0], 'A'), B = direct(gm[0], 'B');
    const w = { a:0, b:0 };
    gm.forEach(m => {
      if(m.status !== 'encerrado' || m.scoreA == null || m.scoreB == null || m.scoreA === m.scoreB) return;
      if(m.scoreA > m.scoreB) w.a++; else w.b++;
    });
    const decided = w.a >= 2 || w.b >= 2;
    return { A, B, wins:w, decided, winner: decided ? (w.a >= 2 ? A : B) : null, games: gm };
  }

  // posição de cada time no ranking da categoria (para escrever o confronto real das oitavas)
  function rankPos(cat, team){
    const t = tables(cat);
    if(!t.complete || !team) return null;
    const list = Object.keys(t.groups).length > 1 ? ranking(cat).list : Object.values(t.groups)[0];
    const i = (list || []).findIndex(r => r.team && r.team.id === team.id);
    return i < 0 ? null : i + 1;
  }
  // rótulo do jogo: nas oitavas ajustadas (dois times do mesmo grupo), mostra as posições reais, não as da chave original
  function labelOf(m){
    if(m && m.fase === 'oitavas' && m.rotulo){
      const plan = oitavasPlan(m.categoria), p = plan && plan[m.id];
      if(p && p.moved){
        const ra = rankPos(m.categoria, p.A), rb = rankPos(m.categoria, p.B);
        if(ra && rb) return `Oitavas · ${ra}º × ${rb}º · ajustado`;
      }
    }
    return (m && m.rotulo) || '';
  }
  return { tables, ranking, triangular, side, sides, series, resolve, direct, byKey, labelOf };
}

// O cronograma oficial vale para todos os jogos, inclusive os que já começaram ou terminaram: o horário/campo
// guardado no banco pode estar desatualizado (trocas feitas depois da primeira carga) e o jogo apareceria no
// lugar errado da agenda. Só o que foi editado à mão no painel (horarioEditado) fica como está.
// O início real do jogo (startedAt) é outro campo e nunca é alterado aqui.
export function syncSchedule(dbMatches, staticMatches){
  const by = {}; (staticMatches || []).forEach(s => { by[s.key] = s; });
  return dbMatches.map(m => {
    const s = m.key && by[m.key];
    if(!s || m.horarioEditado) return m;
    return { ...m, horario:s.horario, campo:s.campo, data:s.data, ...(s.rotulo ? { rotulo:s.rotulo } : {}) };
  });
}


// ---------- ajuste automático do horário ----------
// Cada jogo tem 6 min de folga (slot de 20 min para 14 de jogo; Vets 25 para 19). Um jogo só muda de horário
// quando o anterior, no mesmo campo, começou com mais de 6 min de diferença: sobra o que passar da folga.
// Intervalos grandes (almoço) também absorvem. `now` (opcional) usa o relógio real: o próximo jogo que
// ainda não começou não pode ter horário previsto no passado.
export const GRACE_MIN = 6;
const DUR = cat => cat === 'Vets' ? 19 : 14;
export function fieldDelays(matches, tsOf, campoOf, now){
  const out = {}, fields = {}, by = {};
  matches.forEach(m => { const f = campoOf(m); (by[f] = by[f] || []).push(m); });
  Object.entries(by).forEach(([f, arr]) => {
    const list = arr.filter(m => tsOf(m) != null).sort((a, b) => tsOf(a) - tsOf(b));
    let prevStart = null, prevDur = 0, prevDay = null, firstOpen = true, lag = 0, shiftNext = 0, nextId = null;
    list.forEach(m => {
      const sched = tsOf(m), day = m.data, dur = DUR(m.categoria) * 60000;
      if(prevDay !== day){ prevStart = null; prevDay = day; }
      let start, real = false;
      if(m.startedAt){ start = m.startedAt; real = true; }
      else if(m.horarioManual){ start = m.horarioManual; real = true; }
      else if(m.status === 'encerrado'){ start = sched; real = true; }
      else {
        start = prevStart == null ? sched : Math.max(sched, prevStart + prevDur);
        if(firstOpen){
          if(now){ const nm = Math.floor(now / 60000) * 60000; if(start < nm) start = nm; }
          firstOpen = false; nextId = m.id; shiftNext = Math.max(0, Math.round((start - sched) / 60000));
        }
      }
      const d = Math.max(0, Math.round((start - sched) / 60000));
      out[m.id] = { delayMin:d, estimatedTs:start, real, next: nextId === m.id };
      if(real && m.status !== 'encerrado') lag = d; else if(real) lag = Math.max(lag, 0);
      prevStart = start; prevDur = dur;
    });
    const live = list.filter(m => m.status === 'ao_vivo' && m.startedAt).pop();
    fields[f] = { lagMin: live ? out[live.id].delayMin : 0, shiftMin: shiftNext, nextId };
  });
  return { out, fields };
}

// ---------- reconciliação do banco com o cronograma oficial ----------
// Jogo "usado" = já começou, tem placar, histórico ou horário editado à mão.
export const matchUsed = m => !!m && (m.status !== 'agendado' || !!m.startedAt || m.scoreA != null || m.scoreB != null || !!m.horarioEditado || !!(m.hist && m.hist.length));
// Garante um jogo por vaga do cronograma:
//  - dois documentos com a mesma key (sincronizou duas vezes): fica o que tem mais andamento, o outro vira "dupes";
//  - documento de cronograma antigo (key que não existe mais): sai da lista e da classificação ("orphans");
//  - se ele já tem lançamentos e o confronto é o mesmo de um jogo oficial ainda não jogado, vira esse jogo ("adopted"),
//    para o resultado não se perder.
// nameOf(doc, 'A'|'B') devolve o nome do time normalizado ('' se não houver).
export function reconcileMatches(dbm, st, nameOf){
  const out = { matches:dbm.slice(), dupes:[], orphans:[], adopted:[] };
  if(!st || !st.length) return out;
  const sKey = {}; st.forEach(s => { sKey[s.key] = s; });
  const wt = m => (m.status === 'encerrado' ? 3 : m.status === 'ao_vivo' ? 2 : matchUsed(m) ? 1 : 0) * 1000 + ((m.hist && m.hist.length) || 0);
  const byKey = {}, nokey = [];
  dbm.forEach(m => { if(!m.key){ nokey.push(m); return; } (byKey[m.key] = byKey[m.key] || []).push(m); });
  const kept = {};
  Object.keys(byKey).forEach(k => { const l = byKey[k].slice().sort((a, b) => wt(b) - wt(a)); kept[k] = l[0]; l.slice(1).forEach(x => out.dupes.push(x)); });
  const claimed = {}, adoptedDocs = [], replaced = new Set();
  Object.keys(kept).filter(k => !sKey[k]).forEach(k => {
    const m = kept[k];
    if(matchUsed(m)){
      const pm = [nameOf(m, 'A'), nameOf(m, 'B')].filter(Boolean).sort().join('|');
      if(pm.split('|').length === 2){
        const hit = st.find(s => s.categoria === m.categoria && !claimed[s.key] && !(kept[s.key] && matchUsed(kept[s.key]))
          && !String(s.a).startsWith('@') && !String(s.b).startsWith('@')
          && [nameOf({ teamAName:s.a }, 'A'), nameOf({ teamBName:s.b }, 'B')].filter(Boolean).sort().join('|') === pm);
        if(hit){
          claimed[hit.key] = true;
          adoptedDocs.push({ ...m, key:hit.key, categoria:hit.categoria, fase:hit.fase, rotulo:hit.rotulo, data:hit.data, horario:hit.horario, campo:hit.campo, cond:!!hit.cond, __adoptedFrom:k });
          out.adopted.push({ orig:m, from:k, to:hit.key, doc:adoptedDocs[adoptedDocs.length - 1] });
          if(kept[hit.key]){ out.dupes.push(kept[hit.key]); replaced.add(hit.key); }
          replaced.add(k);
          return;
        }
      }
    }
    out.orphans.push(m); replaced.add(k);
  });
  out.matches = nokey.concat(Object.keys(kept).filter(k => !replaced.has(k)).map(k => kept[k]), adoptedDocs);
  return out;
}
