/**
 * Frais de participation Trophy, saison 2026-2027.
 * Verif nom + prenom + date de naissance, jeton court pour enregistrer poids et discipline.
 */
const crypto = require('crypto');
const TR = require('../trophyrec');

const DISCIPLINES = ['Boxe Anglaise', 'Pied-Poing'];
const POIDS = ['-60kg', '-64kg', '-69kg', '-75kg', '-81kg', '-91kg', '+91kg'];
const BOUTIQUE_URL = String(process.env.BOUTIQUE_URL || 'https://boutique.boxingcenter.fr').replace(/\/$/, '');
const TOKEN_MS = 2 * 60 * 60 * 1000;

function fold(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanDate(value) {
  const s = String(value || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function secret() {
  return String(process.env.SESSION_SECRET || process.env.SITE_API_SECRET || process.env.ADMIN_SECRET || '');
}

function signToken(payload) {
  const key = secret();
  if (!key) {
    const err = new Error('session_secret_missing');
    throw err;
  }
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', key).update(body).digest('base64url');
  return body + '.' + sig;
}

function readToken(token) {
  const key = secret();
  if (!key) return null;
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return null;
  const sig = crypto.createHmac('sha256', key).update(parts[0]).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(parts[1]);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (!data || data.purpose !== 'choice' || !data.fid) return null;
    if (!data.exp || Date.now() > Number(data.exp)) return null;
    return data;
  } catch (e) {
    return null;
  }
}

function choiceToken(fighterId) {
  return signToken({
    purpose: 'choice',
    fid: fighterId,
    exp: Date.now() + TOKEN_MS,
  });
}

function missingColumn(error) {
  const msg = String((error && error.message) || error || '');
  return /frais_saison|date_naissance|categorie_poids|trophy_frais_pending|column/i.test(msg) && /does not exist|schema cache|42703/i.test(msg);
}

async function loadFighters(supabase) {
  const cols = 'id, prenom, nom, email, date_naissance, frais_saison, user_id, account_status, deleted_at';
  let q = await supabase.from('trophyrec_fighters').select(cols).limit(5000);
  if (q.error && /deleted_at/i.test(q.error.message || '')) {
    q = await supabase.from('trophyrec_fighters').select(cols.replace(', deleted_at', '')).limit(5000);
  }
  if (q.error) throw q.error;
  return (q.data || []).filter(function (row) { return !row.deleted_at; });
}

function sameIdentity(row, prenom, nom, date) {
  return fold(row.prenom) === fold(prenom) && fold(row.nom) === fold(nom) && String(row.date_naissance || '') === date;
}

async function registrationsOpen(supabase) {
  if (!supabase) return false;
  const { data, error } = await supabase.from('match_metadata').select('value').eq('key', 'registrations_open').maybeSingle();
  if (error) throw error;
  return !!(data && String(data.value) === 'true');
}

async function lookupFiche(supabase, body) {
  if (!(await registrationsOpen(supabase))) {
    return [403, { error: 'Les inscriptions au Boxing Center Trophy 20 sont closes.' }];
  }
  const prenom = String(body.prenom || '').trim();
  const nom = String(body.nom || '').trim();
  const date = cleanDate(body.date_naissance || body.dateNaissance);
  if (!prenom || !nom || !date) return [400, { error: 'Nom, prénom et date de naissance sont obligatoires.' }];
  let rows;
  try {
    rows = await loadFighters(supabase);
  } catch (e) {
    if (missingColumn(e)) return [503, { error: 'La base n\'a pas encore les frais de saison. Passe le SQL de schema-trophyrec.sql.' }];
    throw e;
  }
  const paid = rows.filter(function (row) {
    return row.frais_saison === true && row.account_status !== 'ferme' && sameIdentity(row, prenom, nom, date);
  });
  if (paid.length !== 1) return [200, { ok: true, paid: false }];
  return [200, { ok: true, paid: true, token: choiceToken(paid[0].id) }];
}

async function latestRegistration(supabase, email) {
  const { data, error } = await supabase.from('registrations').select('*').ilike('email', email);
  if (error) throw error;
  const list = (data || []).filter(function (r) {
    return String(r.email || '').trim().toLowerCase() === email && !r.deleted_at;
  });
  list.sort(function (a, b) { return String(b.dateInscription || '').localeCompare(String(a.dateInscription || '')); });
  return list[0] || null;
}

async function touchRegistration(supabase, email, patch) {
  const reg = await latestRegistration(supabase, email);
  if (!reg) return null;
  const up = await supabase.from('registrations').update(patch).eq('id', reg.id);
  if (up.error) throw up.error;
  return reg;
}

async function saveChoice(supabase, body) {
  const data = readToken(body.token);
  if (!data) return [401, { error: 'Cette étape a expiré. Vérifie ta fiche à nouveau.' }];
  const discipline = String(body.discipline || '').trim();
  const poids = String(body.categorie_poids || body.categoriePoids || '').trim();
  if (DISCIPLINES.indexOf(discipline) < 0) return [400, { error: 'Choisis une discipline.' }];
  if (POIDS.indexOf(poids) < 0) return [400, { error: 'Choisis une catégorie de poids.' }];
  const now = new Date().toISOString();
  const up = await supabase.from('trophyrec_fighters').update({
    discipline: discipline,
    categorie_poids: poids,
    updated_at: now,
  }).eq('id', data.fid).select('id, email, user_id, account_status').maybeSingle();
  if (up.error) {
    if (missingColumn(up.error)) return [503, { error: 'La base n\'a pas encore les frais de saison. Passe le SQL de schema-trophyrec.sql.' }];
    throw up.error;
  }
  if (!up.data || up.data.account_status === 'ferme') return [404, { error: 'Fiche introuvable.' }];
  const email = String(up.data.email || '').trim().toLowerCase();
  if (email) {
    await touchRegistration(supabase, email, { discipline: discipline, categoriePoids: poids });
  }
  return [200, { ok: true, has_account: Boolean(up.data.user_id) }];
}

async function boutiquePaid(orderId, accessToken) {
  const url = BOUTIQUE_URL + '/api/orders/' + encodeURIComponent(orderId) + '/status?token=' + encodeURIComponent(accessToken);
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  const json = await res.json().catch(function () { return {}; });
  if (!res.ok || !json.ok) return { paid: false, pending: res.status === 403 || res.status === 404 };
  const status = String(json.payment_status || '').toLowerCase();
  if (status === 'paid' || status === 'free') return { paid: true };
  return { paid: false, pending: true };
}

async function savePending(supabase, row) {
  const ins = await supabase.from('trophy_frais_pending').upsert({
    order_id: row.order_id,
    access_token: row.access_token,
    prenom: row.prenom,
    nom: row.nom,
    email: row.email,
    phone: row.phone || null,
    date_naissance: row.date_naissance,
    deleted_at: null,
    created_at: new Date().toISOString(),
  });
  if (ins.error && !missingColumn(ins.error)) throw ins.error;
}

async function loadPending(supabase, orderId) {
  const q = await supabase.from('trophy_frais_pending').select('*').eq('order_id', orderId).maybeSingle();
  if (q.error) {
    if (missingColumn(q.error)) return null;
    throw q.error;
  }
  if (!q.data || q.data.deleted_at) return null;
  return q.data;
}

async function ensurePaidFighter(supabase, identity) {
  const email = String(identity.email || '').trim().toLowerCase();
  const prenom = String(identity.prenom || '').trim();
  const nom = String(identity.nom || '').trim();
  const date = cleanDate(identity.date_naissance);
  const now = new Date().toISOString();
  const patch = {
    prenom: prenom,
    nom: nom,
    date_naissance: date || null,
    frais_saison: true,
    licence_gate: 'paid_50',
    updated_at: now,
  };
  let fighter = null;
  if (email) {
    const byMail = await supabase.from('trophyrec_fighters').select('*').ilike('email', email);
    if (byMail.error) throw byMail.error;
    fighter = (byMail.data || []).find(function (row) {
      return !row.deleted_at && String(row.email || '').trim().toLowerCase() === email;
    }) || null;
  }
  if (!fighter && prenom && nom && date) {
    const rows = await loadFighters(supabase);
    const hits = rows.filter(function (row) { return sameIdentity(row, prenom, nom, date); });
    if (hits.length === 1) fighter = hits[0];
  }
  if (fighter) {
    if (fighter.account_status === 'ferme') return fighter;
    const up = await supabase.from('trophyrec_fighters').update(patch).eq('id', fighter.id).select('*').single();
    if (up.error) throw up.error;
    return up.data;
  }
  if (!email) return null;
  const row = {
    id: 'f_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
    slug: await uniqueSlug(supabase, prenom + '-' + nom),
    prenom: prenom,
    nom: nom,
    email: email,
    date_naissance: date || null,
    frais_saison: true,
    licence_gate: 'paid_50',
    account_status: 'actif',
    licence_status: 'a_verifier',
    updated_at: now,
  };
  const ins = await supabase.from('trophyrec_fighters').insert([row]).select('*').single();
  if (ins.error) throw ins.error;
  return ins.data;
}

async function uniqueSlug(supabase, base) {
  let slug = TR.slugify(base) || 'combattant';
  const root = slug;
  for (let n = 2; n < 200; n++) {
    const { data } = await supabase.from('trophyrec_fighters').select('id').eq('slug', slug).maybeSingle();
    if (!data) return slug;
    slug = root + '-' + n;
  }
  return root + '-' + Date.now().toString(36);
}

async function ensureFeeRegistration(supabase, identity) {
  const email = String(identity.email || '').trim().toLowerCase();
  if (!email) return null;
  const existing = await latestRegistration(supabase, email);
  if (existing) {
    await supabase.from('registrations').update({
      licenceGate: 'paid_50',
      licencie: 'Non',
      nom: identity.nom || existing.nom,
      prenom: identity.prenom || existing.prenom,
      dateNaissance: identity.date_naissance || existing.dateNaissance,
      telephone: identity.phone || existing.telephone,
    }).eq('id', existing.id);
    return existing;
  }
  const id = 'FEE-' + Date.now() + '-' + crypto.randomBytes(3).toString('hex');
  const ins = await supabase.from('registrations').insert([{
    id: id,
    nom: identity.nom,
    prenom: identity.prenom,
    dateNaissance: identity.date_naissance || null,
    email: email,
    telephone: identity.phone || null,
    licencie: 'Non',
    licenceGate: 'paid_50',
    engagementLicence: false,
    consentementRGPD: true,
    dateInscription: new Date().toISOString(),
  }]);
  if (ins.error && /licenceGate/i.test(ins.error.message || '')) {
    await supabase.from('registrations').insert([{
      id: id,
      nom: identity.nom,
      prenom: identity.prenom,
      dateNaissance: identity.date_naissance || null,
      email: email,
      telephone: identity.phone || null,
      licencie: 'Non',
      engagementLicence: true,
      consentementRGPD: true,
      dateInscription: new Date().toISOString(),
    }]);
  } else if (ins.error) throw ins.error;
  return { id: id };
}

async function confirmPaid(supabase, body) {
  const orderId = String(body.order_id || body.order || '').trim();
  if (!orderId) return [400, { error: 'Paiement introuvable.' }];
  const pending = await loadPending(supabase, orderId);
  const accessToken = String((pending && pending.access_token) || body.access_token || '').trim();
  const identity = {
    prenom: (pending && pending.prenom) || body.prenom,
    nom: (pending && pending.nom) || body.nom,
    email: (pending && pending.email) || body.email,
    phone: (pending && pending.phone) || body.phone,
    date_naissance: (pending && pending.date_naissance) || body.date_naissance,
  };
  if (!accessToken || !identity.email) return [200, { ok: true, paid: false, pending: true }];
  let check;
  try {
    check = await boutiquePaid(orderId, accessToken);
  } catch (e) {
    return [200, { ok: true, paid: false, pending: true }];
  }
  if (!check.paid) return [200, { ok: true, paid: false, pending: Boolean(check.pending) }];
  const fighter = await ensurePaidFighter(supabase, identity);
  if (!fighter || fighter.account_status === 'ferme') return [403, { error: 'Ce compte est fermé. Écris au club.' }];
  await ensureFeeRegistration(supabase, identity);
  if (pending) {
    await supabase.from('trophy_frais_pending').update({ deleted_at: new Date().toISOString() }).eq('order_id', orderId);
  }
  return [200, { ok: true, paid: true, token: choiceToken(fighter.id) }];
}

module.exports = {
  DISCIPLINES: DISCIPLINES,
  POIDS: POIDS,
  registrationsOpen: registrationsOpen,
  lookupFiche: lookupFiche,
  saveChoice: saveChoice,
  savePending: savePending,
  confirmPaid: confirmPaid,
  missingColumn: missingColumn,
};
