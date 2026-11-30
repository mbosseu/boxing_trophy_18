const { createClient } = require('@supabase/supabase-js');
const { secretsEqual } = require('./admin-session');

function dbRole(role) {
  return role === 'super_admin' ? 'admin' : role || 'admin';
}

function clientFrom(url, key) {
  const u = String(url || '').trim();
  const k = String(key || '').trim();
  if (!u || !k) return null;
  return createClient(u, k);
}

function authClients() {
  const out = [];
  const seen = new Set();
  function push(url, key) {
    const u = String(url || '').trim();
    if (!u || seen.has(u)) return;
    const c = clientFrom(u, key);
    if (!c) return;
    seen.add(u);
    out.push(c);
  }
  push(
    process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
  );
  // Comptes BOXPLUS /admin (Valentin, Guillaume, Eddy...) — pas la base Trophy.
  push(process.env.BOXPLUS_SUPABASE_URL, process.env.BOXPLUS_SUPABASE_SERVICE_ROLE_KEY);
  return out;
}

async function verifyAppUsers(email, password) {
  let bcrypt;
  try {
    bcrypt = require('bcryptjs');
  } catch {
    return null;
  }
  const clients = authClients();
  for (const sb of clients) {
    try {
      const { data, error } = await sb
        .from('app_users')
        .select('*')
        .ilike('email', email)
        .maybeSingle();
      if (error || !data) continue;
      if (data.deleted_at) continue;
      if (!data.password_hash || !bcrypt.compareSync(password, data.password_hash)) continue;
      return {
        email: String(data.email || email).trim().toLowerCase(),
        role: dbRole(data.role),
        name: data.name || data.email,
      };
    } catch {
      /* base Trophy sans table app_users, on tente BOXPLUS */
    }
  }
  return null;
}

async function verifyAdminLogin(email, password) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized || !password) return null;

  const superEmail = (process.env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
  const superPass = process.env.SUPER_ADMIN_PASSWORD || '';
  if (superEmail && secretsEqual(normalized, superEmail)) {
    if (superPass && secretsEqual(password, superPass)) {
      return { email: normalized, role: 'super_admin', name: 'Super administrateur' };
    }
    return null;
  }

  return verifyAppUsers(normalized, password);
}

module.exports = { verifyAdminLogin };
