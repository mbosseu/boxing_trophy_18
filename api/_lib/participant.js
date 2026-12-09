/**
 * Inscription Trophy 20 selon la charte (servie par /api/trophyrec/accounts, pas de fonction Vercel en plus).
 *
 *  1. identify            nom + prénom + date de naissance -> fiche TrophyRec, cotisation, certificat, déjà inscrit ?
 *  2. cotisation_start    paiement 50 EUR (PayPal Portet via la boutique, sans la modifier)
 *     cotisation_confirm  vérifie le paiement auprès de la boutique, crée / met à jour la fiche
 *  3. certificat_upload   dépôt du certificat médical (stockage privé « certificats »)
 *     participant_status  état cotisation / certificat pour l'espace participant
 *  4. register            enregistre l'inscription Trophy 20 quand cotisation + certificat sont OK
 *  Admin : certificat_url  lien temporaire (5 min) pour l'équipe habilitée.
 *
 * Le navigateur ne reçoit jamais l'e-mail, le téléphone ni le certificat d'une fiche : seulement des statuts.
 */
const crypto = require('crypto');
const { sessionSecret } = require('../../lib/admin-session');
const TR = require('../../trophyrec.js');
const checkout = require('./licence-checkout');

const EDITION = 't20';
const GALA = { y: 2026, m: 12, d: 12 };
const MIN_AGE = 18;
const TOKEN_TTL_SEC = 3 * 60 * 60;
const BUCKET = 'certificats';
const MAX_FILE = 3 * 1024 * 1024;
const MIME_EXT = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
};

/* ─── Outils ─── */

function clean(v, max) {
  return String(v == null ? '' : v).trim().slice(0, max || 120);
}

function norm(v) {
  return String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, '');
}

function cleanEmail(v) {
  return String(v || '').trim().toLowerCase();
}

function normalizePhone(raw) {
  let p = String(raw || '').replace(/[\s.\-()]/g, '');
  if (p.startsWith('+33')) p = '0' + p.slice(3);
  else if (p.startsWith('0033')) p = '0' + p.slice(4);
  return p;
}

function validDate(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '').trim());
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return { y: y, m: mo, d: d, iso: m[0] };
}

function ageAtGala(iso) {
  const b = validDate(iso);
  if (!b) return null;
  let age = GALA.y - b.y;
  if (GALA.m < b.m || (GALA.m === b.m && GALA.d < b.d)) age -= 1;
  return age;
}

/* Saison sportive de septembre à août : décembre 2026 -> « 2026-2027 ». */
function seasonOf(date) {
  const d = date ? new Date(date) : new Date();
  const y = d.getUTCFullYear();
  return d.getUTCMonth() >= 8 ? y + '-' + (y + 1) : (y - 1) + '-' + y;
}

function sameName(a, b) {
  const ap = norm(a.prenom), an = norm(a.nom), bp = norm(b.prenom), bn = norm(b.nom);
  if (!ap || !an) return false;
  return (ap === bp && an === bn) || (ap === bn && an === bp); // nom et prénom inversés acceptés
}

/* ─── Jeton participant (signé, 3 h) : identité vérifiée + id de fiche ─── */

function b64(obj) { return Buffer.from(JSON.stringify(obj)).toString('base64url'); }

function signToken(payload) {
  const secret = sessionSecret();
  if (!secret) throw new Error('session_secret_missing');
  const body = b64(Object.assign({}, payload, { exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SEC }));
  const sig = crypto.createHmac('sha256', secret).update('participant.' + body).digest('base64url');
  return body + '.' + sig;
}

function readToken(token) {
  const secret = sessionSecret();
  if (!secret) throw new Error('session_secret_missing');
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return null;
  const expected = crypto.createHmac('sha256', secret).update('participant.' + parts[0]).digest('base64url');
  const a = Buffer.from(parts[1]), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (!p.exp || p.exp < Math.floor(Date.now() / 1000)) return null;
    return p;
  } catch (e) {
    return null;
  }
}

const CLOSED = [403, { error: 'Ta fiche TrophyRec a été fermée par l\'organisation. Contact : boxingcenter31@gmail.com.' }];
const EXPIRED = [401, { error: 'Session d\'inscription expirée : identifie-toi à nouveau.', expired: true }];

function sqlMissing(error) {
  return error && /birthdate|cotisation_|certificat_|trophy_cotisation_payments|schema cache/i.test(error.message || '');
}

function check(error) {
  if (!error) return;
  if (sqlMissing(error)) throw new Error('sql_missing');
  throw error;
}

/* ─── Recherche de la fiche ─── */

async function regsByIdentity(sb, id) {
  const { data, error } = await sb.from('registrations').select('*').eq('dateNaissance', id.birthdate).is('deleted_at', null);
  check(error);
  return (data || []).filter(function (r) { return sameName(id, r); });
}

async function fighterById(sb, fid) {
  if (!fid) return null;
  const { data, error } = await sb.from('trophyrec_fighters').select('*').eq('id', fid).maybeSingle();
  check(error);
  return data && !data.deleted_at ? data : null;
}

async function findFighter(sb, id, regs) {
  const { data, error } = await sb.from('trophyrec_fighters').select('*').eq('birthdate', id.birthdate);
  check(error);
  let hit = (data || []).find(function (f) { return !f.deleted_at && sameName(id, f); });
  if (hit) return hit;
  // Fiches créées avant la date de naissance : on passe par les inscriptions (lien ou e-mail)
  for (const r of regs) {
    let q = await sb.from('trophyrec_fighters').select('*').eq('registration_id', r.id).maybeSingle();
    check(q.error);
    let f = q.data;
    if (!f && r.email) {
      q = await sb.from('trophyrec_fighters').select('*').eq('email', cleanEmail(r.email)).maybeSingle();
      check(q.error);
      f = q.data;
    }
    if (f && !f.deleted_at && sameName(id, f)) {
      if (!f.birthdate) {
        await sb.from('trophyrec_fighters').update({ birthdate: id.birthdate }).eq('id', f.id);
        f.birthdate = id.birthdate;
      }
      return f;
    }
  }
  return null;
}

async function uniqueSlug(sb, base) {
  const root = TR.slugify(base) || 'combattant';
  let slug = root;
  for (let n = 2; n < 200; n++) {
    const { data } = await sb.from('trophyrec_fighters').select('id').eq('slug', slug).maybeSingle();
    if (!data) return slug;
    slug = root + '-' + n;
  }
  return root + '-' + Date.now().toString(36);
}

/* Crée la fiche si absente, sinon la complète (date de naissance, e-mail). */
async function upsertFighter(sb, id, extra) {
  const regs = await regsByIdentity(sb, id);
  let f = await findFighter(sb, id, regs);
  const email = cleanEmail(extra && extra.email);
  if (!f && email) {
    const q = await sb.from('trophyrec_fighters').select('*').eq('email', email).maybeSingle();
    check(q.error);
    if (q.data && !q.data.deleted_at) f = q.data; // même e-mail : même personne, on reprend sa fiche
  }
  const now = new Date().toISOString();
  if (f) {
    const patch = Object.assign({ updated_at: now }, extra && extra.patch);
    if (!f.birthdate) patch.birthdate = id.birthdate;
    if (!f.email && email) patch.email = email;
    const up = await sb.from('trophyrec_fighters').update(patch).eq('id', f.id).select('*').single();
    check(up.error);
    return up.data;
  }
  const reg = regs[0] || null;
  const row = Object.assign({
    id: 'f_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
    slug: await uniqueSlug(sb, id.prenom + '-' + id.nom),
    prenom: id.prenom,
    nom: id.nom,
    email: email || (reg && reg.email ? cleanEmail(reg.email) : null),
    birthdate: id.birthdate,
    gym_id: TR.gymIdFromText(reg && reg.club) || 'autre',
    gym_other: (reg && reg.club) || null,
    sexe: (reg && reg.sexe) || null,
    photo_url: (reg && reg.photoUrl) || null,
    registration_id: (reg && reg.id) || null,
    account_status: 'actif',
    licence_status: 'a_verifier',
    licence_gate: 'paid_50',
    created_at: now,
    updated_at: now,
  }, extra && extra.patch);
  const ins = await sb.from('trophyrec_fighters').insert([row]).select('*').single();
  check(ins.error);
  return ins.data;
}

function paidThisSeason(f) {
  return Boolean(f && f.cotisation_season === seasonOf());
}

function paidBeforeUpdate(regs) {
  return regs.some(function (r) {
    return r.edition === EDITION && (r.licenceGate === 'paid_50' || r.engagementLicence === true);
  });
}

async function markPaid(sb, id, info) {
  return upsertFighter(sb, id, {
    email: info.email,
    patch: {
      cotisation_season: seasonOf(),
      cotisation_paid_at: info.paid_at || new Date().toISOString(),
      cotisation_order: info.order || null,
      licence_gate: 'paid_50',
    },
  });
}

/* Paiements partis vers PayPal mais jamais confirmés (onglet fermé...) : on revérifie auprès de la boutique. */
async function settlePending(sb, id) {
  const { data, error } = await sb.from('trophy_cotisation_payments').select('*')
    .eq('birthdate', id.birthdate).eq('status', 'pending').order('created_at', { ascending: false }).limit(5);
  check(error);
  for (const p of (data || []).filter(function (x) { return sameName(id, x); })) {
    let paid = false;
    try { paid = await checkout.isOrderPaid(p.order_id, p.access_token); } catch (e) { paid = false; }
    if (paid) {
      const f = await markPaid(sb, id, { email: p.email, order: p.order_id });
      await sb.from('trophy_cotisation_payments').update({ status: 'paid', paid_at: new Date().toISOString(), fighter_id: f.id }).eq('order_id', p.order_id);
      return f;
    }
  }
  return null;
}

function regsForFighter(regs, f, extra) {
  const out = regs.slice();
  (extra || []).forEach(function (r) { if (!out.some(function (x) { return x.id === r.id; })) out.push(r); });
  return out.filter(function (r) { return r.edition === EDITION; });
}

/* Inscriptions rattachées à la fiche (lien direct ou même e-mail). */
async function linkedRegs(sb, f) {
  if (!f) return [];
  const out = [];
  if (f.registration_id) {
    const q = await sb.from('registrations').select('*').eq('id', f.registration_id).is('deleted_at', null);
    check(q.error);
    out.push.apply(out, q.data || []);
  }
  if (f.email) {
    const q = await sb.from('registrations').select('*').ilike('email', cleanEmail(f.email)).eq('edition', EDITION).is('deleted_at', null);
    check(q.error);
    (q.data || []).forEach(function (r) {
      if (cleanEmail(r.email) === cleanEmail(f.email) && sameName(f, r)) out.push(r);
    });
  }
  return out;
}

/* État complet d'un participant identifié. */
async function statusOf(sb, id) {
  const regs = await regsByIdentity(sb, id);
  let f = await findFighter(sb, id, regs);
  let cotisation = paidThisSeason(f);
  if (!cotisation && paidBeforeUpdate(regs)) {
    // Payé avant la mise à jour : on enregistre la cotisation sur la fiche (créée si besoin)
    f = await markPaid(sb, id, { email: regs[0] && regs[0].email, order: 'avant-mise-a-jour' });
    cotisation = true;
  }
  if (!cotisation) {
    const settled = await settlePending(sb, id);
    if (settled) { f = settled; cotisation = true; }
  }
  const t20 = regsForFighter(regs, f, await linkedRegs(sb, f));
  return {
    fighter: f,
    found: Boolean(f || regs.length),
    cotisation: cotisation,
    certificat: Boolean(f && f.certificat_path),
    registered: t20.length > 0,
  };
}

function publicStatus(st, id) {
  return {
    ok: true,
    found: st.found,
    prenom: (st.fighter && st.fighter.prenom) || id.prenom,
    nom: (st.fighter && st.fighter.nom) || id.nom,
    birthdate: id.birthdate,
    cotisation: st.cotisation,
    season: seasonOf(),
    certificat: st.certificat,
    certificat_at: st.fighter && st.fighter.certificat_at || null,
    registered: st.registered,
    token: signToken({ p: id.prenom, n: id.nom, b: id.birthdate, fid: st.fighter ? st.fighter.id : null }),
  };
}

function identityFrom(body) {
  const id = {
    prenom: clean(body.prenom, 60),
    nom: clean(body.nom, 60),
    birthdate: (validDate(body.birthdate) || {}).iso || '',
  };
  const errors = [];
  if (!norm(id.prenom)) errors.push('Prénom requis');
  if (!norm(id.nom)) errors.push('Nom requis');
  if (!id.birthdate) errors.push('Date de naissance invalide');
  else {
    const age = ageAtGala(id.birthdate);
    if (age == null || age > 100) errors.push('Date de naissance invalide');
    else if (age < MIN_AGE) errors.push('Le Boxing Trophy est réservé aux majeurs : il faut avoir 18 ans le jour du gala (12 décembre 2026).');
  }
  return { id: id, errors: errors };
}

function identityFromToken(t) {
  return { prenom: t.p, nom: t.n, birthdate: t.b };
}

/* ─── Actions publiques ─── */

async function actIdentify(sb, body) {
  const r = identityFrom(body);
  if (r.errors.length) return [400, { error: r.errors.join(' · ') }];
  const st = await statusOf(sb, r.id);
  if (st.fighter && st.fighter.account_status === 'ferme') return CLOSED;
  return [200, publicStatus(st, r.id)];
}

async function actCotisationStart(sb, body) {
  if (!(await registrationsOpen(sb))) return [403, { error: 'Les inscriptions au Trophy 20 sont fermées.' }];
  const t = readToken(body.token);
  if (!t) return EXPIRED;
  const id = identityFromToken(t);
  const st = await statusOf(sb, id);
  if (st.cotisation) return [200, Object.assign(publicStatus(st, id), { already_paid: true })];
  const v = checkout.validate({
    first_name: id.prenom, last_name: id.nom, birthdate: id.birthdate,
    email: body.email, phone: body.telephone,
  });
  if (v.errors.length) return [400, { error: v.errors.join(' · ') }];
  const out = await checkout.createCheckout(v.data);
  if (!out[1].ok) return out;
  const ins = await sb.from('trophy_cotisation_payments').insert([{
    order_id: out[1].order_id,
    access_token: out[1].access_token,
    prenom: id.prenom,
    nom: id.nom,
    birthdate: id.birthdate,
    email: v.data.email,
    telephone: v.data.phone,
    fighter_id: st.fighter ? st.fighter.id : null,
    status: 'pending',
    created_at: new Date().toISOString(),
  }]);
  check(ins.error);
  return [200, { ok: true, url: out[1].url, order: out[1].order_id }];
}

async function actCotisationConfirm(sb, body) {
  const t = readToken(body.token);
  const order = clean(body.order, 80);
  let p = null;
  if (order) {
    const q = await sb.from('trophy_cotisation_payments').select('*').eq('order_id', order).maybeSingle();
    check(q.error);
    p = q.data;
  }
  // Retour de PayPal : le jeton peut manquer (autre onglet) ; la commande suffit alors à retrouver l'identité.
  if (!p && !t) return EXPIRED;
  if (p && t && !sameName({ prenom: t.p, nom: t.n }, p)) p = null;
  const id = p ? { prenom: p.prenom, nom: p.nom, birthdate: String(p.birthdate).slice(0, 10) } : identityFromToken(t);
  if (p && p.status !== 'paid') {
    let paid = false;
    try { paid = await checkout.isOrderPaid(p.order_id, p.access_token); } catch (e) { paid = false; }
    if (!paid) return [202, { ok: false, pending: true, error: 'Paiement pas encore confirmé par PayPal. Patiente quelques secondes.' }];
    const f = await markPaid(sb, id, { email: p.email, order: p.order_id });
    await sb.from('trophy_cotisation_payments').update({ status: 'paid', paid_at: new Date().toISOString(), fighter_id: f.id }).eq('order_id', p.order_id);
  }
  const st = await statusOf(sb, id);
  return [200, publicStatus(st, id)];
}

async function fighterFromAuth(sb, req, body) {
  const auth = String((req && req.headers && req.headers.authorization) || '');
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (bearer) {
    const u = await sb.auth.getUser(bearer);
    const user = u.data && u.data.user;
    if (u.error || !user) return { error: [401, { error: 'Session invalide : reconnecte-toi.' }] };
    const q = await sb.from('trophyrec_fighters').select('*').eq('user_id', user.id).maybeSingle();
    check(q.error);
    if (!q.data || q.data.deleted_at) return { error: [404, { error: 'Aucune fiche TrophyRec liée à ce compte.' }] };
    return { fighter: q.data };
  }
  const t = readToken(body.token);
  if (!t) return { error: EXPIRED };
  const id = identityFromToken(t);
  let f = await fighterById(sb, t.fid);
  if (!f || !sameName(id, f)) {
    const st = await statusOf(sb, id);
    f = st.fighter;
  }
  if (!f) return { error: [409, { error: 'Règle d\'abord la cotisation : ta fiche TrophyRec sera créée à ce moment-là.' }] };
  return { fighter: f, identity: id };
}

function sniffMime(buf) {
  if (buf.length < 12) return null;
  if (buf.slice(0, 4).toString('latin1') === '%PDF') return 'application/pdf';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (buf.slice(4, 8).toString('latin1') === 'ftyp') {
    const brand = buf.slice(8, 12).toString('latin1');
    if (/^(heic|heix|hevc|hevx|heim|heis)$/.test(brand)) return 'image/heic';
    if (/^(mif1|msf1)$/.test(brand)) return 'image/heif';
  }
  return null;
}

async function actCertificatUpload(sb, body, req) {
  const who = await fighterFromAuth(sb, req, body);
  if (who.error) return who.error;
  const f = who.fighter;
  const raw = String(body.data || '').replace(/^data:[^,]*,/, '');
  if (!raw) return [400, { error: 'Fichier manquant.' }];
  const buf = Buffer.from(raw, 'base64');
  if (!buf.length) return [400, { error: 'Fichier illisible.' }];
  if (buf.length > MAX_FILE) return [413, { error: 'Fichier trop lourd (3 Mo maximum). Prends une photo moins lourde ou un PDF.' }];
  const mime = sniffMime(buf);
  if (!mime) return [415, { error: 'Format non accepté : PDF, JPG, PNG, WEBP ou HEIC.' }];
  const name = clean(body.name, 120).replace(/[^\w.\- ]+/g, '_') || 'certificat';
  const path = f.id + '/' + Date.now() + '-' + crypto.randomBytes(4).toString('hex') + '.' + MIME_EXT[mime];
  const up = await sb.storage.from(BUCKET).upload(path, buf, { contentType: mime, upsert: false });
  if (up.error) {
    if (/bucket/i.test(up.error.message || '')) throw new Error('sql_missing');
    throw up.error;
  }
  const at = new Date().toISOString();
  const patch = { certificat_path: path, certificat_name: name, certificat_at: at, updated_at: at };
  const u = await sb.from('trophyrec_fighters').update(patch).eq('id', f.id);
  check(u.error);
  return [200, { ok: true, certificat: true, certificat_name: name, certificat_at: at }];
}

async function actParticipantStatus(sb, body, req) {
  const who = await fighterFromAuth(sb, req, body);
  if (who.error) return who.error;
  const f = who.fighter;
  return [200, {
    ok: true,
    cotisation: paidThisSeason(f),
    season: seasonOf(),
    certificat: Boolean(f.certificat_path),
    certificat_name: f.certificat_path ? f.certificat_name || 'certificat' : null,
    certificat_at: f.certificat_at || null,
  }];
}

async function registrationsOpen(sb) {
  const { data } = await sb.from('match_metadata').select('value').eq('key', 'registrations_open').maybeSingle();
  return !data || String(data.value) !== 'false';
}

const NIVEAUX = ['Débutant', 'Intermédiaire'];
const DISCIPLINES = ['Boxe Anglaise', 'Pied-Poing'];
const POIDS = ['-60kg', '-64kg', '-69kg', '-75kg', '-81kg', '-91kg', '+91kg'];

async function actRegister(sb, body, req, deps) {
  const t = readToken(body.token);
  if (!t) return EXPIRED;
  const id = identityFromToken(t);
  if (!(await registrationsOpen(sb))) return [403, { error: 'Les inscriptions au Trophy 20 sont fermées.' }];
  const st = await statusOf(sb, id);
  if (st.fighter && st.fighter.account_status === 'ferme') return CLOSED;
  if (!st.cotisation) return [402, { error: 'Cotisation annuelle non réglée.', step: 'cotisation' }];
  if (!st.certificat) return [409, { error: 'Certificat médical manquant : dépose-le avant de confirmer.', step: 'certificat' }];
  const f = st.fighter;
  if (st.registered) {
    return [200, { ok: true, already: true, message: 'Vous êtes déjà enregistré. Félicitations, votre inscription est validée !' }];
  }

  const v = {
    sexe: clean(body.sexe, 10),
    email: cleanEmail(body.email),
    telephone: clean(body.telephone, 30),
    niveau: clean(body.niveau, 30),
    discipline: clean(body.discipline, 30),
    club: clean(body.club, 120),
    categoriePoids: clean(body.categoriePoids, 10),
    photoUrl: /^https:\/\/res\.cloudinary\.com\//.test(String(body.photoUrl || '')) ? clean(body.photoUrl, 400) : null,
  };
  const errors = [];
  if (v.sexe !== 'Homme' && v.sexe !== 'Femme') errors.push('Sexe requis');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.email)) errors.push('E-mail invalide');
  if (!/^[\d\s+\-().]{8,}$/.test(v.telephone)) errors.push('Téléphone invalide');
  if (NIVEAUX.indexOf(v.niveau) < 0) errors.push('Niveau requis');
  if (DISCIPLINES.indexOf(v.discipline) < 0) errors.push('Discipline requise');
  if (!v.club) errors.push('Club requis');
  if (POIDS.indexOf(v.categoriePoids) < 0) errors.push('Catégorie de poids requise');
  if (body.consentementRGPD !== true) errors.push('Consentement RGPD requis');
  if (errors.length) return [400, { error: errors.join(' · ') }];

  const row = {
    id: 'reg_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
    nom: id.nom,
    prenom: id.prenom,
    dateNaissance: id.birthdate,
    sexe: v.sexe,
    niveau: v.niveau,
    discipline: v.discipline,
    licencie: 'Non',
    numeroLicence: '',
    licenceGate: 'paid_50', // cotisation annuelle réglée
    engagementLicence: false,
    club: v.club,
    categoriePoids: v.categoriePoids,
    email: v.email,
    telephone: v.telephone,
    consentementRGPD: true,
    dateInscription: new Date().toISOString(),
    photoUrl: v.photoUrl,
    edition: EDITION,
  };
  const ins = await sb.from('registrations').insert([row]);
  check(ins.error);

  const patch = { updated_at: new Date().toISOString(), registration_id: row.id };
  if (!f.sexe) patch.sexe = v.sexe;
  if (!f.email) patch.email = v.email;
  if (!f.photo_url && v.photoUrl) patch.photo_url = v.photoUrl;
  if ((!f.gym_id || f.gym_id === 'autre') && !f.gym_other) {
    patch.gym_id = TR.gymIdFromText(v.club) || 'autre';
    patch.gym_other = v.club;
  }
  const up = await sb.from('trophyrec_fighters').update(patch).eq('id', f.id);
  if (up.error && /duplicate|unique/i.test(up.error.message || '')) {
    delete patch.email; // e-mail déjà pris par une autre fiche : on garde l'inscription, sans changer l'e-mail
    await sb.from('trophyrec_fighters').update(patch).eq('id', f.id);
  }

  // Espace participant : identifiant + mot de passe provisoire par e-mail (si pas encore d'accès)
  let account = null;
  const accEmail = cleanEmail(f.email || v.email);
  if (deps && deps.provision && accEmail === v.email) {
    try { account = (await deps.provision(sb, { email: accEmail }))[1]; } catch (e) { account = null; }
  }
  return [200, {
    ok: true,
    already: false,
    message: 'Félicitations, votre inscription au Boxing Center Trophy 20 est validée !',
    account: account && account.status || null,
  }];
}

/* ─── Action admin ─── */

async function actCertificatUrl(sb, body) {
  const f = await fighterById(sb, clean(body.id, 80));
  if (!f || !f.certificat_path) return [404, { error: 'Aucun certificat sur cette fiche.' }];
  const s = await sb.storage.from(BUCKET).createSignedUrl(f.certificat_path, 300);
  if (s.error) throw s.error;
  return [200, { ok: true, url: s.data.signedUrl, name: f.certificat_name || 'certificat' }];
}

module.exports = {
  publicActions: function (deps) {
    return {
      identify: actIdentify,
      cotisation_start: actCotisationStart,
      cotisation_confirm: actCotisationConfirm,
      certificat_upload: actCertificatUpload,
      participant_status: actParticipantStatus,
      register: function (sb, body, req) { return actRegister(sb, body, req, deps); },
    };
  },
  adminActions: { certificat_url: actCertificatUrl },
  seasonOf: seasonOf,
  paidThisSeason: paidThisSeason,
  _test: { norm: norm, sameName: sameName, signToken: signToken, readToken: readToken, sniffMime: sniffMime, ageAtGala: ageAtGala },
};
