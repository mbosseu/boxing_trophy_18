const { adminClient, checkAdminPassword, json, cors } = require('../../lib/supabase-admin');
const { archiveAndSoftDelete } = require('../../lib/soft-delete');

function readBody(req) {
  return new Promise(function (resolve, reject) {
    let raw = '';
    req.on('data', function (c) { raw += c; });
    req.on('end', function () {
      try { resolve(raw ? JSON.parse(raw) : {}); }
      catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

module.exports = async function handler(req, res) {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' });
  if (!(await checkAdminPassword(req))) return json(res, 401, { error: 'Non autorise' });

  const supabase = adminClient();
  if (!supabase) return json(res, 500, { error: 'Supabase non configure' });

  try {
    const body = await readBody(req);
    const action = String(body.action || 'save');

    if (action === 'ensure_fighter') {
      // Combattant non inscrit (ajoute a la main sur la carte d'un gala archive)
      const id = String(body.id || '');
      const prenom = String(body.prenom || '').trim();
      const nom = String(body.nom || '').trim();
      if (!/^ext_[a-z0-9_-]{3,80}$/.test(id) || !prenom || !nom) return json(res, 400, { error: 'Prénom et nom obligatoires' });
      const { data: existing } = await supabase.from('trophyrec_fighters').select('id').eq('id', id).maybeSingle();
      if (existing) return json(res, 200, { ok: true, id: id });
      const TR = require('../../trophyrec.js');
      let slug = TR.slugify(prenom + '-' + nom) || 'combattant';
      const { data: clash } = await supabase.from('trophyrec_fighters').select('id').eq('slug', slug).maybeSingle();
      if (clash) slug = slug + '-' + id.slice(-4);
      const ins = await supabase.from('trophyrec_fighters').insert([{
        id: id, slug: slug, prenom: prenom, nom: nom,
        gym_id: 'autre', gym_other: body.club ? String(body.club).trim() : null
      }]);
      if (ins.error) throw ins.error;
      return json(res, 200, { ok: true, id: id, created: true });
    }

    if (action === 'delete') {
      if (!body.id) return json(res, 400, { error: 'Combat introuvable' });
      await archiveAndSoftDelete(supabase, {
        table: 'trophyrec_bouts',
        idColumn: 'id',
        id: String(body.id),
        deletedBy: 'trophyrec-admin',
      });
      if (body.affiche_match_id != null) {
        await supabase.from('matches').update({ winner: null }).eq('id', body.affiche_match_id);
      }
      return json(res, 200, { ok: true });
    }

    if (action === 'rank_override') {
      // Place ou categorie imposee par l'admin dans le classement d'une discipline
      const fighterId = String(body.fighter_id || '').trim();
      const discipline = String(body.discipline || '').trim();
      const sexe = String(body.sexe || '').trim();
      if (!fighterId || !discipline || !sexe) return json(res, 400, { error: 'Combattant, discipline et tableau obligatoires' });
      const position = body.position == null || body.position === '' ? null : Number(body.position);
      if (position !== null && (!Number.isInteger(position) || position < 1 || position > 500)) {
        return json(res, 400, { error: 'Place invalide' });
      }
      const patch = {
        categorie_poids: body.categorie_poids ? String(body.categorie_poids).trim() : null,
        position: position,
        updated_at: new Date().toISOString(),
        updated_by: 'trophyrec-admin'
      };
      const cur = await supabase.from('trophyrec_rank_overrides').select('id')
        .eq('fighter_id', fighterId).eq('discipline', discipline).eq('sexe', sexe).is('deleted_at', null).maybeSingle();
      if (cur.error) throw cur.error;
      const q = cur.data
        ? await supabase.from('trophyrec_rank_overrides').update(patch).eq('id', cur.data.id)
        : await supabase.from('trophyrec_rank_overrides').insert([Object.assign({ fighter_id: fighterId, discipline: discipline, sexe: sexe }, patch)]);
      if (q.error) throw q.error;
      return json(res, 200, { ok: true });
    }

    if (action === 'rank_reset') {
      const cur = await supabase.from('trophyrec_rank_overrides').select('id')
        .eq('fighter_id', String(body.fighter_id || '')).eq('discipline', String(body.discipline || ''))
        .eq('sexe', String(body.sexe || '')).is('deleted_at', null);
      if (cur.error) throw cur.error;
      for (const row of cur.data || []) {
        await archiveAndSoftDelete(supabase, {
          table: 'trophyrec_rank_overrides',
          idColumn: 'id',
          id: row.id,
          deletedBy: 'trophyrec-admin',
        });
      }
      return json(res, 200, { ok: true, reset: (cur.data || []).length });
    }

    if (action === 'backfill_levels') {
      // Niveau de chaque combattant repris de la carte du gala, sinon de son inscription
      const bq = await supabase.from('trophyrec_bouts').select('id,fighter_a,fighter_b,source_match_id,niveau_a,niveau_b,deleted_at');
      if (bq.error) throw bq.error;
      const bouts = (bq.data || []).filter(function (b) { return !b.deleted_at && (!b.niveau_a || !b.niveau_b); });
      const fq = await supabase.from('trophyrec_fighters').select('id,registration_id');
      if (fq.error) throw fq.error;
      const regOf = {};
      (fq.data || []).forEach(function (f) { regOf[f.id] = f.registration_id || f.id; });
      const regIds = Array.from(new Set(Object.values(regOf).map(String)));
      const levelOfReg = {};
      for (let i = 0; i < regIds.length; i += 200) {
        const rq = await supabase.from('registrations').select('id,niveau').in('id', regIds.slice(i, i + 200));
        if (rq.error) throw rq.error;
        (rq.data || []).forEach(function (r) { if (r.niveau) levelOfReg[String(r.id)] = r.niveau; });
      }
      const matchIds = Array.from(new Set(bouts.map(function (b) { return b.source_match_id; }).filter(Boolean)));
      const matchOf = {};
      if (matchIds.length) {
        const mq = await supabase.from('matches').select('id,fighter1,fighter2').in('id', matchIds);
        if (!mq.error) (mq.data || []).forEach(function (m) { matchOf[String(m.id)] = m; });
      }
      const TR = require('../../trophyrec.js');
      function fromMatch(m, fid) {
        if (!m) return '';
        const reg = String(regOf[fid] || fid);
        const corner = [m.fighter1, m.fighter2].find(function (c) { return c && (String(c.id) === reg || String(c.id) === String(fid)); });
        return corner ? TR.normLevel(corner.niveau) : '';
      }
      let updated = 0;
      for (const b of bouts) {
        const m = matchOf[String(b.source_match_id)];
        const la = b.niveau_a || fromMatch(m, b.fighter_a) || TR.normLevel(levelOfReg[String(regOf[b.fighter_a] || b.fighter_a)]);
        const lb = b.niveau_b || fromMatch(m, b.fighter_b) || TR.normLevel(levelOfReg[String(regOf[b.fighter_b] || b.fighter_b)]);
        if ((la || null) === (b.niveau_a || null) && (lb || null) === (b.niveau_b || null)) continue;
        const up = await supabase.from('trophyrec_bouts').update({ niveau_a: la || null, niveau_b: lb || null }).eq('id', b.id);
        if (up.error) throw up.error;
        updated += 1;
      }
      return json(res, 200, { ok: true, updated: updated, checked: bouts.length });
    }

    const fighterA = String(body.fighter_a || '').trim();
    const fighterB = String(body.fighter_b || '').trim();
    const result = String(body.result || '').trim();
    if (!fighterA || !fighterB || fighterA === fighterB) {
      return json(res, 400, { error: 'Deux combattants distincts requis' });
    }
    if (['a_win', 'b_win', 'draw', 'nc'].indexOf(result) === -1) {
      return json(res, 400, { error: 'Resultat invalide' });
    }
    // Decision des juges : unanime (ud), majoritaire (md) ou partagee (sd). Pas de methode pour un nul.
    const isWin = result === 'a_win' || result === 'b_win';
    const method = isWin ? String(body.method || 'ud').trim() : null;
    if (isWin && ['ud', 'md', 'sd'].indexOf(method) === -1) {
      return json(res, 400, { error: 'Décision invalide : unanime (UD), majoritaire (MD) ou partagée (SD)' });
    }
    const row = {
      edition_id: body.edition_id || 't20',
      source_match_id: body.source_match_id ? String(body.source_match_id) : null,
      fighter_a: fighterA,
      fighter_b: fighterB,
      discipline: body.discipline || null,
      sexe: body.sexe || null,
      categorie_poids: body.categorie_poids || null,
      result: result,
      method: method,
      round: body.round ? Number(body.round) : null,
      bout_date: body.bout_date || new Date().toISOString().slice(0, 10)
    };
    const TRlib = require('../../trophyrec.js');
    if (body.niveau_a !== undefined) row.niveau_a = TRlib.normLevel(body.niveau_a) || null;
    if (body.niveau_b !== undefined) row.niveau_b = TRlib.normLevel(body.niveau_b) || null;

    const round = row.round;
    if (round !== null && (!Number.isInteger(round) || round < 1 || round > 12)) {
      return json(res, 400, { error: 'Round entre 1 et 12' });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(row.bout_date))) {
      return json(res, 400, { error: 'Date invalide' });
    }

    // Gala absent de trophyrec_editions (Trophy 19, 18...) : on le declare avant d'enregistrer le combat
    const EDITIONS = {
      t20: ['Boxing Trophy 20', '2026-12-12', 'Boxing Center, Portet-sur-Garonne'],
      t19: ['Boxing Trophy 19', '2026-11-13', null],
      t18: ['Boxing Trophy 18', null, null]
    };
    if (!/^t\d{1,3}$/.test(String(row.edition_id))) return json(res, 400, { error: 'Gala invalide' });
    const ed = EDITIONS[row.edition_id] || ['Boxing Trophy ' + row.edition_id.slice(1), null, null];
    const edUp = await supabase.from('trophyrec_editions').upsert(
      { id: row.edition_id, label: ed[0], event_date: ed[1], venue: ed[2] },
      { onConflict: 'id', ignoreDuplicates: true }
    );
    if (edUp.error) throw edUp.error;

    async function writeBout(data) {
      if (body.id) {
        // Correction d'un resultat deja saisi
        return supabase.from('trophyrec_bouts').update(data).eq('id', String(body.id));
      }
      if (data.source_match_id) {
        return supabase.from('trophyrec_bouts').upsert(data, { onConflict: 'edition_id,source_match_id' });
      }
      return supabase.from('trophyrec_bouts').insert([data]);
    }
    let q = await writeBout(row);
    // Colonnes niveau_a / niveau_b absentes tant que schema-trophyrec-classement.sql n'est pas passe
    if (q.error && /niveau_/.test(q.error.message || '')) {
      delete row.niveau_a;
      delete row.niveau_b;
      q = await writeBout(row);
    }
    if (q.error) throw q.error;

    // Carte des combats : vainqueur reporte sur le combat de l'affiche (id distinct possible pour les archives)
    const afficheId = body.affiche_match_id != null ? body.affiche_match_id : body.source_match_id;
    // Affiche erronee : les vrais adversaires remplacent ceux de la carte (fiches reprises des inscriptions)
    const af = body.affiche_fighters;
    if (af && body.affiche_match_id != null && af.fighter1 && af.fighter2) {
      const { data: regs, error: regErr } = await supabase
        .from('registrations')
        .select('*')
        .in('id', [String(af.fighter1), String(af.fighter2)]);
      if (regErr) throw regErr;
      const extraList = Array.isArray(af.extra) ? af.extra : [];
      const pick = (id) => (regs || []).find((r) => String(r.id) === String(id)) ||
        extraList.find((x) => String(x.id) === String(id) && /^ext_/.test(String(x.id)));
      const r1 = pick(af.fighter1);
      const r2 = pick(af.fighter2);
      if (!r1 || !r2) return json(res, 400, { error: 'Combattant introuvable dans les inscriptions' });
      const upF = await supabase.from('matches').update({ fighter1: r1, fighter2: r2 }).eq('id', body.affiche_match_id);
      if (upF.error) throw upF.error;
    }
    if (body.sync_affiche && afficheId != null) {
      const winner = result === 'a_win' ? 'fighter1' : result === 'b_win' ? 'fighter2' : null;
      if (winner || body.affiche_match_id != null) {
        await supabase.from('matches').update({ winner: winner }).eq('id', afficheId);
      }
    }

    return json(res, 200, { ok: true });
  } catch (e) {
    return json(res, 500, { error: e.message || 'enregistrement impossible' });
  }
};
