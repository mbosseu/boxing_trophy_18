/**
 * Paiement des frais de participation Trophy (50 EUR, saison 2026-2027) — encaissé par Noble Art Portésien.
 * Produit boutique historique « licence-loisirs-trophy », inchangé.
 *
 * Utilise les API existantes de la boutique Boxing Center, sans la modifier :
 *   1. POST /api/orders/draft       → dossier « licence-loisirs-trophy », salle Portet
 *   2. POST /api/orders/:id/pay     → moyen de paiement PayPal
 * La boutique encaisse alors sur le compte PayPal de Portet (Noble Art Portésien).
 * Le visiteur ne passe pas par la page de paiement de la boutique : aucune carte
 * Boxing Center (PayPlug) ni CAWL ne peut être choisie. PayPal accepte la carte bancaire
 * sans compte PayPal (page « carte » ouverte d'office).
 *
 * Appel côté serveur : les API de la boutique n'acceptent pas les appels d'un autre site.
 */
const { adminClient } = require('../../lib/supabase-admin');
const { savePending, registrationsOpen } = require('../../lib/fiche-saison');

const BOUTIQUE_URL = String(process.env.BOUTIQUE_URL || 'https://boutique.boxingcenter.fr').replace(/\/$/, '');
const PRODUCT_ID = 'licence-loisirs-trophy';
const GYM = 'portet'; // salle Portet = compte PayPal Noble Art Portésien côté boutique
const ADULT_MIN_AGE = 18;
const TIMEOUT_MS = 20000;

function clean(v, max = 80) {
  return String(v == null ? '' : v).trim().slice(0, max);
}

function normalizePhone(raw) {
  let p = String(raw || '').replace(/[\s.\-()]/g, '');
  if (p.startsWith('+33')) p = '0' + p.slice(3);
  else if (p.startsWith('0033')) p = '0' + p.slice(4);
  return p;
}

function ageFrom(birthdate) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthdate || '');
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  const birth = new Date(y, mo - 1, d);
  if (birth.getFullYear() !== y || birth.getMonth() !== mo - 1 || birth.getDate() !== d) return null;
  const now = new Date();
  let age = now.getFullYear() - y;
  if (now.getMonth() < mo - 1 || (now.getMonth() === mo - 1 && now.getDate() < d)) age -= 1;
  return age;
}

function validate(body) {
  const data = {
    first_name: clean(body.first_name, 60),
    last_name: clean(body.last_name, 60),
    email: clean(body.email, 120).toLowerCase(),
    phone: normalizePhone(body.phone),
    birthdate: clean(body.birthdate, 10),
  };
  const errors = [];
  if (!data.first_name) errors.push('Prénom requis');
  if (!data.last_name) errors.push('Nom requis');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(data.email)) errors.push('Adresse e-mail invalide');
  if (!/^0[67]\d{8}$/.test(data.phone)) errors.push('Téléphone mobile français requis (06 ou 07)');
  const age = ageFrom(data.birthdate);
  if (age == null) errors.push('Date de naissance invalide');
  else if (age < ADULT_MIN_AGE) errors.push('Les frais de participation sont réservés aux majeurs (18 ans et plus)');
  return { data, errors };
}

async function boutique(path, body) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(BOUTIQUE_URL + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  } finally {
    clearTimeout(timer);
  }
}

function shopMessage(json, fallback) {
  if (Array.isArray(json && json.errors) && json.errors.length) return json.errors.join(' · ');
  return (json && (json.message || json.error)) || fallback;
}

function isPaypalUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && (u.hostname === 'paypal.com' || u.hostname.endsWith('.paypal.com'));
  } catch (e) {
    return false;
  }
}

/* Cree le dossier boutique puis le paiement PayPal (salle Portet).
   Renvoie [status, corps] ; en cas de succes le corps contient aussi order_id et access_token,
   gardes cote serveur pour verifier le paiement aupres de la boutique (jamais envoyes au navigateur). */
async function createCheckout(data) {
  try {
    // 1. Dossier, salle Portet
    const draft = await boutique('/api/orders/draft', { product_id: PRODUCT_ID, gym: GYM, ...data });
    if (!draft.json.ok || !draft.json.order_id || !draft.json.access_token) {
      return [draft.status >= 400 && draft.status < 500 ? 400 : 502, {
        ok: false,
        error: shopMessage(draft.json, 'Impossible de créer le dossier de paiement. Réessayez dans un instant.'),
      }];
    }

    // 2. Paiement PayPal (compte Portet = Noble Art Portésien), page carte bancaire ouverte d'office
    const pay = await boutique(`/api/orders/${encodeURIComponent(draft.json.order_id)}/pay`, {
      token: draft.json.access_token,
      pay_method: 'paypal',
      payment_plan: 'once',
      gym: GYM,
      paypal_landing: 'billing',
    });

    // Garde-fou : on ne renvoie le visiteur que vers PayPal. Tout autre moyen est refusé.
    if (pay.json.ok && pay.json.mode === 'paypal' && isPaypalUrl(pay.json.url)) {
      return [200, { ok: true, url: pay.json.url, order_id: draft.json.order_id, access_token: draft.json.access_token }];
    }
    if (pay.json.mode === 'already_paid') {
      return [409, { ok: false, error: 'Ces frais sont déjà payés.' }];
    }
    return [502, {
      ok: false,
      error: shopMessage(pay.json, 'Le paiement PayPal est momentanément indisponible. Réessayez dans un instant.'),
    }];
  } catch (e) {
    return [502, { ok: false, error: 'La boutique ne répond pas. Réessayez dans un instant.' }];
  }
}

/* Statut d'une commande boutique (lecture seule) : true si payee. */
async function isOrderPaid(orderId, accessToken) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const url = BOUTIQUE_URL + '/api/orders/' + encodeURIComponent(orderId) + '/status?token=' + encodeURIComponent(accessToken);
    const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: ctrl.signal });
    const json = await res.json().catch(() => ({}));
    return Boolean(res.ok && json.ok && json.payment_status === 'paid');
  } finally {
    clearTimeout(timer);
  }
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'Méthode non autorisée' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (e) { body = {}; }
  }
  const { data, errors } = validate(body || {});
  if (errors.length) return res.status(400).json({ ok: false, errors });

  const supabase = adminClient();
  try {
    if (!(await registrationsOpen(supabase))) {
      return res.status(403).json({ ok: false, error: 'Les inscriptions au Boxing Center Trophy 20 sont closes.' });
    }
  } catch (e) {
    return res.status(500).json({ ok: false, error: 'Impossible de vérifier les inscriptions. Réessayez dans un instant.' });
  }

  const out = await createCheckout(data);
  if (out[1].ok) {
    if (supabase) {
      try {
        await savePending(supabase, {
          order_id: out[1].order_id,
          access_token: out[1].access_token,
          prenom: data.first_name,
          nom: data.last_name,
          email: data.email,
          phone: data.phone,
          date_naissance: data.birthdate,
        });
      } catch (e) { /* la confirmation retentera avec le jeton renvoyé au navigateur */ }
    }
    return res.status(200).json({
      ok: true,
      url: out[1].url,
      order_id: out[1].order_id,
      access_token: out[1].access_token,
    });
  }
  return res.status(out[0]).json(out[1]);
};

module.exports.validate = validate;
module.exports.createCheckout = createCheckout;
module.exports.isOrderPaid = isOrderPaid;
module.exports.isPaypalUrl = isPaypalUrl;
