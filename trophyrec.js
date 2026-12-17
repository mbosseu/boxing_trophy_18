/* TrophyRec — constantes, classements, slugs (navigateur + Node). */
(function (root) {
  'use strict';

  var GYMS = [
    { id: 'minimes', label: 'Boxing Center Minimes' },
    { id: 'etats-unis', label: 'Boxing Center Etats-Unis' },
    { id: 'st-cyprien', label: 'Boxing Center Saint-Cyprien' },
    { id: 'ramonville', label: 'Boxing Center Ramonville' },
    { id: 'portet', label: 'Boxing Center Portet' },
    { id: 'moteka', label: 'Moteka Fenouillet' },
    { id: 'autre', label: 'Autre club' }
  ];

  var STANCES = [
    { id: 'orthodoxe', label: 'Droitier (orthodoxe)' },
    { id: 'southpaw', label: 'Gaucher (southpaw)' }
  ];

  // Decisions des juges (pas de KO au Trophy) : UD unanime, MD majoritaire, SD partagee.
  var METHODS = [
    { id: 'ud', label: 'Décision unanime', short: 'UD' },
    { id: 'md', label: 'Décision majoritaire', short: 'MD' },
    { id: 'sd', label: 'Décision partagée', short: 'SD' }
  ];
  // Anciennes saisies encore lisibles
  var LEGACY_METHODS = { decision: 'Décision', ko: 'KO', tko: 'TKO', abandon: 'Abandon', dq: 'Disqualification', forfeit: 'Forfait' };

  // Classement aux points (regle du club, decembre 2026) :
  //  - victoire : 100 pts en debutant, 250 en intermediaire ; nul : la moitie ; defaite : 0 ;
  //    un nul en intermediaire (125) vaut toujours plus qu'une victoire en debutant (120 au mieux) ;
  //  - decision : unanime 100 %, majoritaire 90 %, partagee 80 % ;
  //  - battre un mieux classe (plus de points avant le combat) : bonus de 20 % (UD), 15 % (MD), 10 % (SD) ;
  //    tenir le nul face a un mieux classe : bonus de 10 % ;
  //  - un combat se joue au niveau le plus haut des deux boxeurs ;
  //  - un classement par discipline et tableau (H/F), dans le poids du dernier combat,
  //    avec le bilan de tous les combats de la discipline ;
  //  - l'admin peut imposer la categorie ou la place d'un boxeur (trophyrec_rank_overrides).
  var LEVEL_WIN = { 'Débutant': 100, 'Intermédiaire': 250 };
  var METHOD_FACTOR = { ud: 1, md: 0.9, sd: 0.8 };
  var UPSET_BONUS = { ud: 0.2, md: 0.15, sd: 0.1 };
  var DRAW_UPSET_BONUS = 0.1;
  var START_RATING = 0;
  var LEVELS = ['Débutant', 'Intermédiaire'];

  var RESULTS = [
    { id: 'a_win', label: 'Victoire A' },
    { id: 'b_win', label: 'Victoire B' },
    { id: 'draw', label: 'Nul' },
    { id: 'nc', label: 'Sans décision' }
  ];

  var SEED_COACHES = [
    { name: 'Mehdi', gym_id: 'minimes' },
    { name: 'Pascal', gym_id: 'ramonville' },
    { name: 'Dadi', gym_id: 'st-cyprien' },
    { name: 'Valentin', gym_id: 'portet' },
    { name: 'Sebastien', gym_id: 'etats-unis' }
  ];

  function slugify(text) {
    return String(text || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 80);
  }

  function gymLabel(id) {
    var g = GYMS.find(function (x) { return x.id === id; });
    return g ? g.label : (id || '—');
  }

  // Club ecrit a la main a l'inscription (« Portet », « Porter », « Boxing center st cyprien »...) -> salle Boxing Center
  var GYM_PATTERNS = [
    ['portet', /porte[tr]/],
    ['minimes', /minime/],
    ['st-cyprien', /cyprien/],
    ['etats-unis', /etats?[\s-]*unis?/],
    ['ramonville', /ramonville/],
    ['moteka', /moteka/]
  ];
  function gymIdFromText(text) {
    var t = String(text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (!t || /boxing club|usr|toulousain|aucamville/.test(t)) return null; // autres clubs
    for (var i = 0; i < GYM_PATTERNS.length; i++) {
      if (GYM_PATTERNS[i][1].test(t)) return GYM_PATTERNS[i][0];
    }
    return null;
  }
  function resolveGymId(f) {
    if (!f) return '';
    if ((!f.gym_id || f.gym_id === 'autre') && f.gym_other) return gymIdFromText(f.gym_other) || 'autre';
    return f.gym_id || '';
  }

  function methodLabel(id) {
    var m = METHODS.find(function (x) { return x.id === id; });
    return m ? m.label : (LEGACY_METHODS[id] || id || '—');
  }

  function methodShort(id) {
    var m = METHODS.find(function (x) { return x.id === id; });
    return m ? m.short : (id === 'decision' ? 'DEC' : String(id || '').toUpperCase());
  }

  function stanceLabel(id) {
    var s = STANCES.find(function (x) { return x.id === id; });
    return s ? s.label : (id || '—');
  }

  function divisionKey(bout) {
    return [bout.discipline || '', bout.sexe || '', bout.categorie_poids || bout.categoriePoids || ''].join('|');
  }

  function divisionLabel(key) {
    var p = String(key || '').split('|');
    return [p[0], p[1], p[2]].filter(Boolean).join(' · ') || 'Division';
  }

  function normLevel(v) {
    var s = String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (/interm/.test(s)) return 'Intermédiaire';
    if (/debut/.test(s)) return 'Débutant';
    return '';
  }

  // Niveau du combat : le plus haut des deux ; inconnu -> debutant
  function boutLevel(b) {
    var a = normLevel(b && b.niveau_a);
    var c = normLevel(b && b.niveau_b);
    return a === 'Intermédiaire' || c === 'Intermédiaire' ? 'Intermédiaire' : 'Débutant';
  }

  function methodWeight(id) {
    return METHOD_FACTOR[id] || 1;
  }

  function winPoints(method, level) {
    return Math.round((LEVEL_WIN[normLevel(level) || 'Débutant']) * methodWeight(method));
  }

  function drawPoints(level) {
    return Math.round(LEVEL_WIN[normLevel(level) || 'Débutant'] / 2);
  }

  function emptyRecord() {
    return { w: 0, l: 0, d: 0, ud: 0, points: 0, inter: 0, lastWinAt: '', weight: '', lastAt: '', level: '' };
  }

  function boutTime(b) {
    return String((b && (b.bout_date || b.created_at)) || '') + '|' + String((b && b.created_at) || '');
  }

  function poolKey(bout) {
    return [bout.discipline || '', bout.sexe || ''].join('|');
  }

  function sortName(f) {
    return String((f && ((f.prenom || '') + ' ' + (f.nom || ''))) || '').toLowerCase();
  }

  // Place imposee (pos) d'abord, sinon les points, puis le bilan.
  function compareRows(x, y) {
    if (x.pos != null && y.pos != null) return x.pos - y.pos;
    if ((y.points || 0) !== (x.points || 0)) return (y.points || 0) - (x.points || 0);
    if (y.w !== x.w) return y.w - x.w;
    if ((x.l || 0) !== (y.l || 0)) return (x.l || 0) - (y.l || 0);
    if ((y.d || 0) !== (x.d || 0)) return (y.d || 0) - (x.d || 0);
    if ((y.ud || 0) !== (x.ud || 0)) return (y.ud || 0) - (x.ud || 0);
    var lw = String(y.lastWinAt || '').localeCompare(String(x.lastWinAt || ''));
    if (lw) return lw;
    return sortName(x.fighter).localeCompare(sortName(y.fighter));
  }

  function sameSpot(x, y) {
    return (x.points || 0) === (y.points || 0) && x.w === y.w && x.l === y.l && (x.d || 0) === (y.d || 0);
  }

  // Trie et numerote. Sans place imposee, deux boxeurs strictement a egalite partagent la place.
  function rankRows(rows) {
    rows.sort(compareRows);
    var forced = rows.some(function (r) { return r.forced; });
    rows.forEach(function (r, i) {
      r.rank = !forced && i && sameSpot(r, rows[i - 1]) ? rows[i - 1].rank : i + 1;
    });
    return rows;
  }

  function overrideKey(fid, pool) {
    return fid + '#' + pool;
  }

  function computeRankings(fighters, bouts, overrides) {
    var byId = {};
    (fighters || []).forEach(function (f) {
      byId[f.id] = { fighter: f, pools: {} };
    });
    var forcedMap = {};
    (overrides || []).forEach(function (o) {
      if (!o || o.deleted_at || !o.fighter_id) return;
      forcedMap[overrideKey(o.fighter_id, [o.discipline || '', o.sexe || ''].join('|'))] = o;
    });

    function rec(fid, pool) {
      if (!byId[fid]) return null;
      if (!byId[fid].pools[pool]) byId[fid].pools[pool] = emptyRecord();
      return byId[fid].pools[pool];
    }

    // L'ordre compte pour le bonus : les combats sont rejoues du plus ancien au plus recent
    var ordered = (bouts || []).filter(function (b) { return b && b.result !== 'nc'; })
      .slice().sort(function (x, y) { return boutTime(x).localeCompare(boutTime(y)); });

    ordered.forEach(function (b) {
      var pool = poolKey(b);
      var a = rec(b.fighter_a, pool);
      var bb = rec(b.fighter_b, pool);
      if (!a || !bb) return;
      var when = b.bout_date || b.created_at || '';
      var weight = b.categorie_poids || b.categoriePoids || '';
      var level = boutLevel(b);
      [a, bb].forEach(function (r) {
        r.weight = weight;
        r.lastAt = when;
        r.level = level;
        if (level === 'Intermédiaire') r.inter += 1;
      });

      if (b.result === 'draw') {
        var base = drawPoints(level);
        var aBefore = a.points;
        var bBefore = bb.points;
        a.points += Math.round(base * (bBefore > aBefore ? 1 + DRAW_UPSET_BONUS : 1));
        bb.points += Math.round(base * (aBefore > bBefore ? 1 + DRAW_UPSET_BONUS : 1));
        a.d += 1;
        bb.d += 1;
        return;
      }
      if (b.result !== 'a_win' && b.result !== 'b_win') return;

      var aWon = b.result === 'a_win';
      var winner = aWon ? a : bb;
      var loser = aWon ? bb : a;
      var upset = loser.points > winner.points;
      var gain = winPoints(b.method, level) * (upset ? 1 + (UPSET_BONUS[b.method] || UPSET_BONUS.ud) : 1);
      winner.points += Math.round(gain);
      winner.w += 1;
      loser.l += 1;
      if (b.method === 'ud') winner.ud += 1;
      if (when && (!winner.lastWinAt || when > winner.lastWinAt)) winner.lastWinAt = when;
    });

    var boards = {};
    Object.keys(byId).forEach(function (fid) {
      var entry = byId[fid];
      Object.keys(entry.pools).forEach(function (pool) {
        var r = entry.pools[pool];
        var o = forcedMap[overrideKey(fid, pool)];
        var div = pool + '|' + ((o && o.categorie_poids) || r.weight);
        if (!boards[div]) boards[div] = [];
        boards[div].push({
          fighter: entry.fighter,
          rank: 0,
          w: r.w,
          l: r.l,
          d: r.d,
          ud: r.ud,
          ko: r.ud, // compatibilite : ancien champ « ko »
          points: r.points,
          rating: r.points,
          inter: r.inter,
          level: r.level,
          lastWinAt: r.lastWinAt,
          record: r.w + '-' + r.l + '-' + r.d,
          forced: Boolean(o && o.position),
          forcedPosition: o && o.position ? Number(o.position) : null,
          forcedWeight: Boolean(o && o.categorie_poids)
        });
      });
    });

    Object.keys(boards).forEach(function (div) {
      var rows = boards[div];
      var auto = rows.filter(function (r) { return !r.forced; });
      rankRows(auto);
      var forced = rows.filter(function (r) { return r.forced; })
        .sort(function (x, y) { return x.forcedPosition - y.forcedPosition; });
      var list = auto.slice();
      forced.forEach(function (r) {
        list.splice(Math.max(0, Math.min(r.forcedPosition - 1, list.length)), 0, r);
      });
      if (forced.length) list.forEach(function (r, i) { r.rank = i + 1; });
      list.forEach(function (r, i) { r.pos = i; });
      boards[div] = list;
    });
    return boards;
  }

  function fighterBouts(fighterId, bouts, fighters) {
    var map = {};
    (fighters || []).forEach(function (f) { map[f.id] = f; });
    return (bouts || [])
      .filter(function (b) { return b.fighter_a === fighterId || b.fighter_b === fighterId; })
      .map(function (b) {
        var isA = b.fighter_a === fighterId;
        var oppId = isA ? b.fighter_b : b.fighter_a;
        var outcome = 'NC';
        if (b.result === 'draw') outcome = 'N';
        else if (b.result === 'a_win') outcome = isA ? 'V' : 'D';
        else if (b.result === 'b_win') outcome = isA ? 'D' : 'V';
        return {
          bout: b,
          opponent: map[oppId] || { nom: 'Inconnu', prenom: '' },
          outcome: outcome,
          method: methodLabel(b.method),
          level: normLevel(isA ? b.niveau_a : b.niveau_b) || (b.niveau_a || b.niveau_b ? boutLevel(b) : ''),
          division: divisionLabel(divisionKey(b))
        };
      });
  }

  function displayName(f) {
    if (!f) return 'Combattant';
    if (f.alias) return f.alias;
    return ((f.prenom || '') + ' ' + (f.nom || '')).trim() || 'Combattant';
  }

  var api = {
    GYMS: GYMS,
    STANCES: STANCES,
    METHODS: METHODS,
    RESULTS: RESULTS,
    SEED_COACHES: SEED_COACHES,
    slugify: slugify,
    gymLabel: gymLabel,
    gymIdFromText: gymIdFromText,
    resolveGymId: resolveGymId,
    methodLabel: methodLabel,
    methodShort: methodShort,
    methodWeight: methodWeight,
    compareRows: compareRows,
    normLevel: normLevel,
    boutLevel: boutLevel,
    drawPoints: drawPoints,
    LEVELS: LEVELS,
    LEVEL_WIN: LEVEL_WIN,
    rankRows: rankRows,
    poolKey: poolKey,
    START_RATING: START_RATING,
    stanceLabel: stanceLabel,
    divisionKey: divisionKey,
    divisionLabel: divisionLabel,
    computeRankings: computeRankings,
    fighterBouts: fighterBouts,
    displayName: displayName,
    winPoints: winPoints
  };

  root.TrophyRec = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : typeof global !== 'undefined' ? global : this);
