const { adminClient, checkAdminPassword, json, cors } = require('../../lib/supabase-admin');
const TR = require('../../trophyrec.js');
const { licenceOf, namelessTwins } = require('./accounts.js');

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
    await readBody(req);
    const { data: regs, error } = await supabase.from('registrations').select('*');
    if (error) throw error;

    const { data: existing } = await supabase.from('trophyrec_fighters').select('id, slug, email, gym_id, gym_other');
    // Fiches deja creees avec un club ecrit a la main : rattachees a la bonne salle Boxing Center
    for (const f of existing || []) {
      if (f.gym_id && f.gym_id !== 'autre') continue;
      const gym = TR.gymIdFromText(f.gym_other);
      if (gym) await supabase.from('trophyrec_fighters').update({ gym_id: gym }).eq('id', f.id);
    }
    const slugs = new Set((existing || []).map(function (f) { return f.slug; }));
    const byEmail = {};
    (existing || []).forEach(function (f) {
      if (f.email) byEmail[String(f.email).toLowerCase()] = f;
    });

    let created = 0;
    let skipped = 0;
    for (const r of regs || []) {
      const email = String(r.email || '').trim().toLowerCase();
      if (email && byEmail[email]) {
        skipped += 1;
        continue;
      }
      const twins = await namelessTwins(supabase, r.prenom, r.nom);
      const open = twins.filter(function (f) { return !f.email; });
      if (!email && twins.length) {
        skipped += 1;
        continue;
      }
      if (email && open.length > 1) {
        skipped += 1;
        continue;
      }
      if (email && open.length === 1) {
        const lic = licenceOf(r);
        const up = await supabase.from('trophyrec_fighters').update({
          email: email,
          registration_id: r.id || open[0].registration_id,
          licence_gate: lic ? lic.gate : open[0].licence_gate,
          numero_licence: (lic && lic.numero) || open[0].numero_licence,
          updated_at: new Date().toISOString(),
        }).eq('id', open[0].id);
        if (up.error) throw up.error;
        open[0].email = email;
        byEmail[email] = open[0];
        skipped += 1;
        continue;
      }
      let slug = TR.slugify((r.prenom || '') + '-' + (r.nom || '')) || 'combattant';
      let n = 2;
      const base = slug;
      while (slugs.has(slug)) {
        slug = base + '-' + n;
        n += 1;
      }
      slugs.add(slug);
      const id = r.id || 'f_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
      const row = {
        id: String(id),
        slug: slug,
        prenom: r.prenom || '',
        nom: r.nom || '',
        email: email || null,
        photo_url: r.photoUrl || null,
        gym_other: r.club || null,
        gym_id: TR.gymIdFromText(r.club) || 'autre',
        sexe: r.sexe || null,
        registration_id: r.id || null
      };
      const lic = licenceOf(r);
      const withLicence = Object.assign({}, row, {
        licence_gate: lic ? lic.gate : null,
        numero_licence: lic ? lic.numero : null,
        licence_status: 'a_verifier',
        account_status: 'actif'
      });
      let ins = await supabase.from('trophyrec_fighters').insert([withLicence]);
      // Colonnes licence absentes tant que le SQL n'est pas passe
      if (ins.error && /licence|account_status/i.test(ins.error.message || '')) {
        ins = await supabase.from('trophyrec_fighters').insert([row]);
      }
      if (ins.error) throw ins.error;
      created += 1;
      if (email) byEmail[email] = row;
    }

    return json(res, 200, { ok: true, created: created, skipped: skipped, total: (regs || []).length });
  } catch (e) {
    return json(res, 500, { error: e.message || 'sync impossible' });
  }
};
