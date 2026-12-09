// Motor do torneio: tabelas de grupo, ranking único e resolução automática dos
// confrontos de mata-mata (ex.: "4º do ranking", "Venc. Quarta 1").
// É lógica pura (sem DOM nem Firebase), usada pelo site e pelo painel.
//
// Referências (campos refA/refB de cada jogo):
//   @rank:N        N-ésimo colocado da categoria (ranking único no Masculino, tabela no Feminino)
//   @g:G:P         P-ésimo colocado do grupo G (Vets)
//   @w:CHAVE       vencedor do jogo CHAVE      @l:CHAVE  perdedor do jogo CHAVE
//   @lo:N          N-ésimo melhor perdedor das oitavas (pelo ranking geral)

export const PTS = { v:3, e:2, d:1 };   // vitória 3, empate 2, derrota 1
export const SALDO_MAX = 20;            // saldo de pontos limitado a ±20 por jogo

const isRef = s => typeof s === 'string' && s.startsWith('@');
const clampSaldo = n => Math.max(-SALDO_MAX, Math.min(SALDO_MAX, n));

export function refLabel(ref, byKey){
  if(!isRef(ref)) return ref || 'A definir';
  const [k, a, b] = ref.slice(1).split(':');
  if(k === 'rank') return `${a}º do ranking`;
  if(k === 'g') return `${b}º do Grupo ${a}`;
  if(k === 'lo') return a === '5' ? 'Pior perdedor das oitavas' : `${a}º melhor perdedor das oitavas`;
  if(k === 'w' || k === 'l'){
    const m = byKey && byKey[a];
    let r = m ? (m.rotulo || a) : a;
    r = r.replace(/^Oitavas · /, '').replace(' · ', ' ');
    return (k === 'w' ? 'Venc. ' : 'Perd. ') + r;
  }
  return 'A definir';
}

export function createEngine(teams, matches){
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
      const s = clampSaldo(m.scoreA - m.scoreB);
      ra.saldo += s; rb.saldo -= s;
      if(m.scoreA > m.scoreB){ ra.v++; ra.pts += PTS.v; rb.d++; rb.pts += PTS.d; }
      else if(m.scoreB > m.scoreA){ rb.v++; rb.pts += PTS.v; ra.d++; ra.pts += PTS.d; }
      else { ra.e++; rb.e++; ra.pts += PTS.e; rb.pts += PTS.e; }
    });
    const cmp = (x, y) => y.pts - x.pts || y.saldo - x.saldo || y.pf - x.pf;
    const out = {};
    Object.keys(rows).sort().forEach(g => {
      const list = Object.values(rows[g]).sort((x, y) => cmp(x, y) || x.team.name.localeCompare(y.team.name));
      list.forEach((r, i) => {
        const p = list[i - 1], n = list[i + 1];
        r.tied = (p && !cmp(p, r)) || (n && !cmp(r, n)) ? true : false;
      });
      out[g] = list;
    });
    return cache['t' + cat] = { groups: out, total, done, complete: total > 0 && done === total };
  }

  // ---- ranking único (todos os grupos da categoria juntos) ----
  function ranking(cat){
    if(cache['r' + cat]) return cache['r' + cat];
    const t = tables(cat);
    const all = [].concat(...Object.values(t.groups));
    const cmp = (x, y) => y.pts - x.pts || y.saldo - x.saldo || y.pf - x.pf;
    all.sort((x, y) => cmp(x, y) || x.team.name.localeCompare(y.team.name));
    const list = all.map((r, i) => ({ ...r, pos: i + 1,
      tied: ((all[i - 1] && !cmp(all[i - 1], r)) || (all[i + 1] && !cmp(r, all[i + 1]))) ? true : false }));
    return cache['r' + cat] = { list, complete: t.complete };
  }

  function result(m){
    if(!m || m.status !== 'encerrado' || m.scoreA == null || m.scoreB == null || m.scoreA === m.scoreB) return null;
    const a = side(m, 'A').team, b = side(m, 'B').team;
    if(!a || !b) return null;
    return m.scoreA > m.scoreB ? { w:a, l:b } : { w:b, l:a };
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
      if(!t.complete) return null;
      const list = Object.keys(t.groups).length > 1 ? ranking(cat).list : Object.values(t.groups)[0];
      const r = list && list[parseInt(a, 10) - 1];
      return r && !r.tied ? r.team : null;
    }
    if(k === 'g'){
      const t = tables(cat);
      if(!t.complete) return null;
      const r = t.groups[a] && t.groups[a][parseInt(b, 10) - 1];
      return r && !r.tied ? r.team : null;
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

  // devolve os dois lados já tratando o cruzamento de oitavas dentro do mesmo grupo
  function sides(m){
    let A = side(m, 'A'), B = side(m, 'B');
    if(m.fase === 'oitavas' && A.team && B.team && A.team.grupo && A.team.grupo === B.team.grupo && !m.teamAId && !m.teamBId){
      A = { team:null, label:'A definir (mesmo grupo)' };
      B = { team:null, label:'A definir (mesmo grupo)' };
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

  return { tables, ranking, side, sides, series, resolve, direct, byKey };
}

// Horários do cronograma oficial valem para jogos que ainda não começaram e não foram editados à mão.
export function syncSchedule(dbMatches, staticMatches){
  const by = {}; (staticMatches || []).forEach(s => { by[s.key] = s; });
  return dbMatches.map(m => {
    const s = m.key && by[m.key];
    if(!s || m.status !== 'agendado' || m.startedAt || m.horarioEditado) return m;
    return { ...m, horario:s.horario, campo:s.campo, data:s.data };
  });
}
