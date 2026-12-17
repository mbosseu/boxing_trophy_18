(function () {
  'use strict';

  function adminPw() {
    return sessionStorage.getItem('boxingtrophy19_admin_auth') ? document.getElementById('loginPassword') : null;
  }

  async function api(path, body) {
    var res = await fetch(path, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body || {})
    });
    var data = await res.json().catch(function () { return {}; });
    if (res.status === 401 && typeof window.BT20AdminExpired === 'function') {
      window.BT20AdminExpired();
      throw new Error('Session expirée');
    }
    if (!res.ok) throw new Error(data.error || 'Erreur API');
    return data;
  }

  function initPasswordCapture() {
    var form = document.getElementById('loginForm');
    var input = document.getElementById('loginPassword');
    if (!form || !input) return;
    form.addEventListener('submit', function () {
      /* le mot de passe est enregistre par admin.js apres verification par le serveur */
    });
  }

  async function loadLists() {
    if (typeof supabaseClient === 'undefined' || !supabaseClient) return;
    // Les comptes (e-mail, licence) passent par l'API admin : ils ne sont plus lisibles en public.
    var accounts = null;
    try {
      var r = await api('/api/trophyrec/accounts', { action: 'list' });
      accounts = r.accounts || [];
      window.__trBrevo = r.brevo;
    } catch (e) {
      setAccStatus('Comptes : ' + e.message);
    }
    if (accounts) {
      window.__trFighters = accounts;
    } else {
      var f = await supabaseClient.from('trophyrec_fighters').select('id,prenom,nom,alias,slug');
      window.__trFighters = f.data || [];
    }
    window.__trAccountsLoaded = Boolean(accounts);
    var c = await supabaseClient.from('trophyrec_coaches').select('*').order('name');
    var b = await supabaseClient.from('trophyrec_bouts').select('*');
    window.__trCoaches = c.data || [];
    window.__trBouts = (b.data || []).filter(function (row) { return !row.deleted_at; });
    var ov = await supabaseClient.from('trophyrec_rank_overrides').select('*');
    window.__trOverrides = ov.error ? [] : (ov.data || []).filter(function (row) { return !row.deleted_at; });
    window.__trOverridesReady = !ov.error;
    window.__trMatches = await loadGalaMatches();
    boardsCache = null;
    fillFighterSelects();
    renderCoaches();
    renderBouts();
    renderAccounts();
    renderRank();
  }

  /* ───────── Comptes combattants ───────── */
  var accFilter = 'all';
  var accQuery = '';
  var trGala = 't20';
  var trPoids = '';
  var trName = '';
  var GALAS = [
    { id: 't20', label: 'Trophy 20', date: '2026-12-12' },
    { id: 't19', label: 'Trophy 19', date: '2026-11-13' },
    { id: 't18', label: 'Trophy 18', date: '' }
  ];

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function setAccStatus(text) {
    var st = document.getElementById('trAdminStatus');
    if (st) st.textContent = text;
  }

  function fmtDate(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d)) return '';
    return d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' }) + ' ' +
      d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  }

  function fraisCell(a) {
    if (a.frais_saison) {
      return '<span class="badge badge-success">Payés</span> ' +
        '<button type="button" class="btn btn-ghost btn-sm" data-acc="set_frais" data-frais="0" data-id="' + esc(a.id) + '">Retirer</button>';
    }
    return '<span class="badge badge-warning">Pas payés</span> ' +
      '<button type="button" class="btn btn-primary btn-sm" data-acc="set_frais" data-frais="1" data-id="' + esc(a.id) + '">Marquer payés</button>';
  }

  function accountCell(a) {
    var out;
    if (a.account_status === 'ferme') out = '<span class="badge badge-danger">Fermé</span>';
    else if (a.has_access) out = '<span class="badge badge-success">Actif</span>';
    else out = '<span class="badge">Sans accès</span>';
    var sub = [];
    if (a.closed_reason && a.account_status === 'ferme') sub.push(esc(a.closed_reason));
    if (a.welcome_sent_at) sub.push('Invité le ' + fmtDate(a.welcome_sent_at));
    if (a.last_sign_in_at) sub.push('Vu le ' + fmtDate(a.last_sign_in_at));
    else if (a.has_access) sub.push('Jamais connecté');
    if (a.bouts) sub.push(a.bouts + ' combat' + (a.bouts > 1 ? 's' : ''));
    return out + (sub.length ? '<div style="font-size:12px;color:var(--text-dim);margin-top:4px;">' + sub.join(' · ') + '</div>' : '');
  }

  function actionsCell(a) {
    var b = [];
    function btn(act, label, cls) {
      b.push('<button type="button" class="btn ' + cls + ' btn-sm" data-acc="' + act + '" data-id="' + esc(a.id) + '">' + label + '</button>');
    }
    if (a.account_status === 'ferme') btn('activate', 'Réactiver', 'btn-outline');
    else btn('close', 'Fermer', 'btn-outline');
    if (a.email && a.account_status !== 'ferme' && a.frais_saison) btn('resend', a.has_access ? 'Renvoyer les accès' : 'Créer l\'accès', 'btn-ghost');
    if (a.email && a.account_status !== 'ferme' && !a.frais_saison) btn('remind_fees', 'Rappeler les 50 €', 'btn-outline');
    btn('profile', 'Modifier la fiche', 'btn-outline');
    btn('delete', 'Supprimer', 'btn-danger');
    return '<div style="display:flex;flex-wrap:wrap;gap:6px;">' + b.join('') + '</div>';
  }

  function matchFilter(a) {
    if (accFilter === 'pas_payes' && (a.frais_saison || a.account_status === 'ferme')) return false;
    if (accFilter === 'actif' && !(a.account_status !== 'ferme' && a.has_access)) return false;
    if (accFilter === 'ferme' && a.account_status !== 'ferme') return false;
    if (accFilter === 'sans_acces' && (a.has_access || a.account_status === 'ferme')) return false;
    if (accQuery) {
      var hay = [a.prenom, a.nom, a.alias, a.email, a.numero_licence].join(' ').toLowerCase();
      if (hay.indexOf(accQuery) < 0) return false;
    }
    return true;
  }

  function renderAccounts() {
    var tb = document.getElementById('trAccBody');
    if (!tb) return;
    if (!window.__trAccountsLoaded) {
      tb.innerHTML = '<tr><td colspan="4" style="color:var(--text-dim)">Comptes indisponibles : verifiez SUPABASE_SERVICE_ROLE_KEY, SUPER_ADMIN_EMAIL / SUPER_ADMIN_PASSWORD et SESSION_SECRET sur Vercel, et passez le SQL de schema-trophyrec.sql.</td></tr>';
      return;
    }
    var all = window.__trFighters || [];
    var stats = document.getElementById('trAccStats');
    if (stats) {
      var n = function (fn) { return all.filter(fn).length; };
      var cards = [
        ['Comptes', all.length, ''],
        ['Frais payés', n(function (a) { return a.frais_saison && a.account_status !== 'ferme'; }), 'green'],
        ['Pas payés', n(function (a) { return !a.frais_saison && a.account_status !== 'ferme'; }), 'gold'],
        ['Actifs', n(function (a) { return a.has_access && a.account_status !== 'ferme'; }), 'green'],
        ['Fermés', n(function (a) { return a.account_status === 'ferme'; }), 'red']
      ];
      stats.innerHTML = cards.map(function (c) {
        return '<div class="stat-card ' + c[2] + '"><div class="stat-value">' + c[1] + '</div><div class="stat-label">' + c[0] + '</div></div>';
      }).join('');
    }
    var list = all.filter(matchFilter);
    if (!list.length) {
      tb.innerHTML = '<tr><td colspan="4" style="color:var(--text-dim)">Aucun compte dans ce filtre.</td></tr>';
      return;
    }
    tb.innerHTML = list.map(function (a) {
      var name = ((a.prenom || '') + ' ' + (a.nom || '')).trim() || '—';
      return '<tr><td><strong>' + esc(name) + '</strong>' + (a.alias ? ' <span style="color:var(--text-dim)">« ' + esc(a.alias) + ' »</span>' : '') +
        '<div style="font-size:12px;color:var(--text-dim);">' + esc(a.email || 'pas d\'e-mail') + '</div>' +
        (a.slug ? '<a href="/boxeur/' + encodeURIComponent(a.slug) + '" target="_blank" rel="noopener" style="font-size:12px;">Voir la fiche</a>' : '') + '</td>' +
        '<td>' + fraisCell(a) + '</td><td>' + accountCell(a) + '</td><td>' + actionsCell(a) + '</td></tr>';
    }).join('');
  }

  var CONFIRM = {
    refuse_licence: function (a) { return 'Refuser la licence de ' + a.name + ' ? Le compte sera fermé et la fiche retirée du classement.'; },
    close: function (a) { return 'Fermer le compte de ' + a.name + ' ? Il ne pourra plus se connecter et sa fiche disparaît du classement.'; },
    delete: function (a) { return 'Supprimer définitivement le compte de ' + a.name + ' ? Si des combats officiels existent, le palmarès est gardé sans les données perso.'; },
    resend: function (a) { return 'Envoyer un nouveau mot de passe provisoire à ' + a.email + ' ? L\'ancien ne marchera plus.'; },
    remind_fees: function (a) { return 'Envoyer un mail à ' + a.name + ' : sans les 50 €, pas de combat au Trophy 20 ?'; }
  };

  async function onAccountAction(btn) {
    var act = btn.getAttribute('data-acc');
    var id = btn.getAttribute('data-id');
    var acc = (window.__trFighters || []).find(function (x) { return x.id === id; }) || {};
    var info = { name: ((acc.prenom || '') + ' ' + (acc.nom || '')).trim() || 'ce combattant', email: acc.email || '' };
    if (CONFIRM[act] && !confirm(CONFIRM[act](info))) return;
    var body = { action: act, id: id };
    if (act === 'set_frais') body.frais_saison = btn.getAttribute('data-frais') === '1';
    if (act === 'close' || act === 'refuse_licence') {
      var reason = prompt('Raison (visible dans le mail envoyé au combattant, facultatif) :', act === 'refuse_licence' ? 'Numéro de licence non valide' : '');
      if (reason === null) return;
      body.reason = reason;
      body.notify = Boolean(acc.email) && confirm('Prévenir ' + info.name + ' par mail ?');
    }
    btn.disabled = true;
    try {
      var r = await api('/api/trophyrec/accounts', body);
      var done = {
        set_frais: body.frais_saison ? 'Frais 50 € cochés pour ' + info.name + '.' : 'Frais 50 € retirés pour ' + info.name + '. L\'accès suit le paiement.',
        remind_fees: 'Rappel envoyé à ' + info.name + '.',
        close: 'Compte de ' + info.name + ' fermé.',
        activate: 'Compte de ' + info.name + ' réactivé.',
        resend: r.mail ? 'Nouveaux accès envoyés à ' + info.email + '.' : 'Mail non envoyé (Brevo). Mot de passe provisoire à transmettre : ' + r.password,
        delete: r.kept ? 'Compte supprimé, palmarès gardé.' : 'Compte et fiche supprimés.'
      }[act];
      setAccStatus(done || 'OK');
      if (act === 'resend' && !r.mail && r.password) alert('Le mail n\'est pas parti. Mot de passe provisoire pour ' + info.email + ' :\n\n' + r.password);
      await loadLists();
    } catch (e) {
      setAccStatus(e.message);
      btn.disabled = false;
    }
  }

  /* Ouvre le certificat médical dans un nouvel onglet (lien signé, 5 minutes, équipe connectée uniquement) */
  async function openCertificat(btn) {
    var win = window.open('', '_blank');
    btn.disabled = true;
    try {
      var r = await api('/api/trophyrec/accounts', { action: 'certificat_url', id: btn.getAttribute('data-cert') });
      if (win) win.location.href = r.url;
      else window.location.href = r.url;
    } catch (e) {
      if (win) win.close();
      setAccStatus(e.message);
    } finally {
      btn.disabled = false;
    }
  }

  function initAccounts() {
    var card = document.getElementById('trAccountsCard');
    if (!card) return;
    card.addEventListener('click', function (e) {
      var f = e.target.closest('[data-accf]');
      if (f) {
        accFilter = f.getAttribute('data-accf');
        card.querySelectorAll('[data-accf]').forEach(function (b) { b.classList.toggle('is-active', b === f); });
        renderAccounts();
        return;
      }
      var copy = e.target.closest('[data-copy]');
      if (copy) {
        var v = copy.getAttribute('data-copy');
        if (navigator.clipboard) navigator.clipboard.writeText(v).then(function () { copy.textContent = 'Copié'; setTimeout(function () { copy.textContent = 'Copier'; }, 1200); });
        return;
      }
      var certBtn = e.target.closest('[data-cert]');
      if (certBtn) { openCertificat(certBtn); return; }
      var act = e.target.closest('[data-acc]');
      if (act && act.getAttribute('data-acc') === 'profile') { openProfile(act.getAttribute('data-id')); return; }
      if (act) onAccountAction(act);
    });
    var search = document.getElementById('trAccSearch');
    if (search) search.addEventListener('input', function () { accQuery = search.value.trim().toLowerCase(); renderAccounts(); });
    var refresh = document.getElementById('trAccRefresh');
    if (refresh) refresh.addEventListener('click', loadLists);
    var create = document.getElementById('trAccCreate');
    if (create) create.addEventListener('submit', async function (e) {
      e.preventDefault();
      var send = document.getElementById('trAccSend').checked;
      try {
        var r = await api('/api/trophyrec/accounts', {
          action: 'create',
          prenom: document.getElementById('trAccPrenom').value.trim(),
          nom: document.getElementById('trAccNom').value.trim(),
          email: document.getElementById('trAccEmail').value.trim(),
          frais_saison: document.getElementById('trAccPaid').checked,
          send: send
        });
        var email = document.getElementById('trAccEmail').value.trim();
        create.reset();
        if (r.access === false) setAccStatus('Fiche créée pour ' + email + ', sans accès : les frais 50 € ne sont pas cochés.');
        else if (r.mail) setAccStatus('Compte créé, accès envoyés à ' + email + '.');
        else {
          setAccStatus('Compte créé. Mail non envoyé : transmettez le mot de passe provisoire.');
          if (r.password) alert('Compte créé pour ' + email + '.\nMot de passe provisoire :\n\n' + r.password);
        }
        await loadLists();
      } catch (err) {
        setAccStatus(err.message);
      }
    });
  }

  function nameOf(id) {
    var f = (window.__trFighters || []).find(function (x) { return x.id === id; });
    if (!f) return id;
    var n = ((f.prenom || '') + ' ' + (f.nom || '')).trim();
    return f.alias ? n + ' « ' + f.alias + ' »' : n;
  }

  var GYM_SHORT = { minimes: 'BC Minimes', 'etats-unis': 'BC Etats-Unis', 'st-cyprien': 'BC Saint-Cyprien', ramonville: 'BC Ramonville', portet: 'BC Portet', moteka: 'Moteka', autre: 'Autre club' };

  function fighterHay(f) {
    var club = f.gym_id === 'autre' && f.gym_other ? f.gym_other : (GYM_SHORT[f.gym_id] || '');
    return (f.prenom + ' ' + f.nom + ' ' + (f.alias || '') + ' ' + club).toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  function fillFighterSelects() {
    var q = '';
    var search = document.getElementById('trFighterSearch');
    if (search) q = search.value.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    var list = (window.__trFighters || []).slice().sort(function (a, b) {
      return ((a.prenom || '') + (a.nom || '')).localeCompare((b.prenom || '') + (b.nom || ''), 'fr');
    });
    ['trFighterA', 'trFighterB'].forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      var keep = el.value;
      var shown = list.filter(function (f) {
        return !q || String(f.id) === keep || fighterHay(f).indexOf(q) >= 0;
      });
      el.innerHTML = '<option value="">Choisir…</option>' + shown.map(function (f) {
        var club = f.gym_id === 'autre' && f.gym_other ? f.gym_other : (GYM_SHORT[f.gym_id] || '');
        var extra = [f.sexe, club, f.account_status === 'ferme' ? 'compte fermé' : ''].filter(Boolean).join(' · ');
        return '<option value="' + esc(f.id) + '">' + esc(nameOf(f.id)) + (extra ? ' (' + esc(extra) + ')' : '') + '</option>';
      }).join('');
      el.value = keep;
    });
  }

  function renderCoaches() {
    var ul = document.getElementById('trCoachList');
    if (!ul) return;
    ul.innerHTML = (window.__trCoaches || []).map(function (c) {
      var off = c.active === false;
      return '<li style="display:flex;align-items:center;gap:10px;padding:6px 0;border-bottom:1px solid rgba(255,255,255,.06);' + (off ? 'opacity:.55;' : '') + '">' +
        '<strong>' + esc(c.name) + '</strong><span style="color:var(--text-dim);font-size:13px;">' + esc(GYM_SHORT[c.gym_id] || c.gym_id || '') + (off ? ' · désactivé' : '') + '</span>' +
        '<button type="button" class="btn btn-ghost btn-sm" style="margin-left:auto;" data-coach="' + esc(c.id) + '" data-active="' + (off ? '1' : '0') + '">' + (off ? 'Réactiver' : 'Désactiver') + '</button></li>';
    }).join('') || '<li>Aucun coach. Ajoutez-en un.</li>';
  }

  var RES_LABEL = { a_win: 'Victoire', b_win: 'Victoire', draw: 'Nul', nc: 'Sans décision' };
  var METHOD_LABEL = { ud: 'Unanime (UD)', md: 'Majoritaire (MD)', sd: 'Partagée (SD)', decision: 'Décision', ko: 'KO', tko: 'TKO' };

  function normName(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
  }

  function latestGeneration(rows) {
    var start = null;
    rows.forEach(function (row) {
      if (row.sort_order === 0 && typeof row.id === 'number' && (start === null || row.id > start)) start = row.id;
    });
    if (start === null) return rows;
    return rows.filter(function (row) { return row.id >= start; });
  }

  async function loadGalaMatches() {
    var out = [];
    for (var i = 0; i < GALAS.length; i++) {
      var ed = GALAS[i].id;
      try {
        var q = await supabaseClient.from('matches')
          .select('id,edition,type,sort_order,winner,discipline,sexe,categoriePoids,fighter1,fighter2,match_number')
          .eq('edition', ed)
          .is('deleted_at', null);
        if (q.error) {
          q = await supabaseClient.from('matches')
            .select('id,edition,type,sort_order,winner,discipline,sexe,categoriePoids,fighter1,fighter2,match_number')
            .eq('edition', ed);
        }
        var rows = (q.data || []).filter(function (row) { return !row.deleted_at; });
        out = out.concat(latestGeneration(rows));
      } catch (e) { /* ce gala reste vide, les autres s'affichent */ }
    }
    return out;
  }

  function cornerName(f) {
    if (!f) return '';
    return ((f.prenom || '') + ' ' + (f.nom || '')).trim();
  }

  function pairKey(a, b) {
    return [normName(a), normName(b)].sort().join('|');
  }

  function boutMatchesFilters(poids, names) {
    if (trPoids && poids !== trPoids) return false;
    if (trName) {
      var blob = normName(names);
      if (blob.indexOf(normName(trName)) === -1) return false;
    }
    return true;
  }

  function resultRow(b) {
    var aWin = b.result !== 'b_win';
    var left = aWin ? b.fighter_a : b.fighter_b;
    var right = aWin ? b.fighter_b : b.fighter_a;
    var res = b.result === 'draw' || b.result === 'nc'
      ? '<span class="badge">' + RES_LABEL[b.result] + '</span>'
      : '<span class="badge badge-success">V · ' + esc(METHOD_LABEL[b.method] || b.method || '') + (b.round ? ' R' + b.round : '') + '</span>';
    return '<tr><td>' + esc(b.bout_date || '') + '</td>' +
      '<td><strong>' + esc(nameOf(left)) + '</strong></td><td>' + res + '</td><td>' + esc(nameOf(right)) + '</td>' +
      '<td style="font-size:13px;">' + esc([b.discipline, b.sexe, b.categorie_poids].filter(Boolean).join(' · ')) + '</td>' +
      '<td><div style="display:flex;gap:6px;flex-wrap:wrap;"><button type="button" class="btn btn-outline btn-sm" data-bout-edit="' + esc(b.id) + '">Corriger</button>' +
      '<button type="button" class="btn btn-danger btn-sm" data-bout-del="' + esc(b.id) + '">Supprimer</button></div></td></tr>';
  }

  function pickFighter(select, fighter) {
    if (!select || !fighter) return;
    var want = normName(cornerName(fighter));
    if (!want) return;
    var opt = Array.prototype.find.call(select.options, function (o) {
      return normName(o.textContent).indexOf(want) >= 0;
    });
    if (opt) select.value = opt.value;
  }

  function openResultFromMatch(matchId) {
    var m = (window.__trMatches || []).find(function (x) { return String(x.id) === String(matchId); });
    if (!m) return;
    resetBoutForm();
    var gala = GALAS.find(function (g) { return g.id === (m.edition || 't20'); }) || GALAS[0];
    document.getElementById('trEdition').value = gala.id;
    document.getElementById('trMatchId').value = String(m.id);
    if (gala.date) document.getElementById('trBoutDate').value = gala.date;
    if (m.discipline) document.getElementById('trDiscipline').value = m.discipline;
    if (m.sexe) document.getElementById('trSexe').value = m.sexe;
    if (m.categoriePoids) document.getElementById('trPoids').value = m.categoriePoids;
    pickFighter(document.getElementById('trFighterA'), m.fighter1);
    pickFighter(document.getElementById('trFighterB'), m.fighter2);
    if (window.TrophyRec) {
      document.getElementById('trNiveauA').value = window.TrophyRec.normLevel(m.fighter1 && m.fighter1.niveau);
      document.getElementById('trNiveauB').value = window.TrophyRec.normLevel(m.fighter2 && m.fighter2.niveau);
    }
    trGala = gala.id;
    renderBouts();
    document.getElementById('trBoutForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function renderBouts() {
    var host = document.getElementById('trGalaSections');
    if (!host) return;
    document.querySelectorAll('[data-tr-gala]').forEach(function (btn) {
      btn.classList.toggle('is-active', (btn.getAttribute('data-tr-gala') || '') === trGala);
    });
    var savedKeys = {};
    (window.__trBouts || []).forEach(function (b) {
      var ed = b.edition_id || '';
      savedKeys[ed + '|' + pairKey(nameOf(b.fighter_a), nameOf(b.fighter_b))] = true;
      if (b.source_match_id) savedKeys[ed + '#m' + b.source_match_id] = true;
    });
    host.innerHTML = GALAS.filter(function (g) { return !trGala || g.id === trGala; }).map(function (g) {
      var bouts = (window.__trBouts || []).filter(function (b) {
        return (b.edition_id || '') === g.id && boutMatchesFilters(b.categorie_poids, nameOf(b.fighter_a) + ' ' + nameOf(b.fighter_b));
      }).sort(function (a, b) {
        return String(b.bout_date || '').localeCompare(String(a.bout_date || ''));
      });
      var card = (window.__trMatches || []).filter(function (m) {
        if ((m.edition || '') !== g.id || m.type !== 'pair' || !m.fighter1 || !m.fighter2) return false;
        if (savedKeys[g.id + '#m' + m.id]) return false;
        if (savedKeys[g.id + '|' + pairKey(cornerName(m.fighter1), cornerName(m.fighter2))]) return false;
        var poids = m.categoriePoids || (m.fighter1 && m.fighter1.categoriePoids) || '';
        return boutMatchesFilters(poids, cornerName(m.fighter1) + ' ' + cornerName(m.fighter2));
      });
      var resultTable = bouts.length
        ? '<div class="table-wrapper"><table class="data-table"><thead><tr><th>Date</th><th>Vainqueur / A</th><th>Résultat</th><th>Perdant / B</th><th>Catégorie</th><th>Actions</th></tr></thead><tbody>' +
          bouts.map(resultRow).join('') + '</tbody></table></div>'
        : '<p style="color:var(--text-dim);font-size:14px;">Aucun résultat saisi pour ce gala.</p>';
      var cardHtml = card.length
        ? card.map(function (m) {
          var poids = m.categoriePoids || (m.fighter1 && m.fighter1.categoriePoids) || '';
          var meta = [m.discipline, m.sexe, poids].filter(Boolean).join(' · ');
          var num = m.match_number != null ? 'Combat ' + m.match_number + ' · ' : '';
          return '<div class="tr-card-fight"><div><strong>' + esc(cornerName(m.fighter1)) + '</strong> contre <strong>' + esc(cornerName(m.fighter2)) + '</strong>' +
            '<div style="font-size:13px;color:var(--text-dim);margin-top:4px;">' + esc(num + meta) + '</div></div>' +
            '<button type="button" class="btn btn-outline btn-sm" data-match-result="' + esc(m.id) + '">Saisir le résultat</button></div>';
        }).join('')
        : '<p style="color:var(--text-dim);font-size:14px;">Aucun combat en attente de résultat.</p>';
      var empty = !bouts.length && !card.length;
      return '<section class="tr-gala" id="tr-gala-' + g.id + '">' +
        '<h3>' + esc(g.label) + '</h3>' +
        (empty && (trPoids || trName)
          ? '<p style="color:var(--text-dim);">Rien pour ce filtre.</p>'
          : '<h4>Résultats enregistrés</h4>' + resultTable + '<h4>Carte du gala, pas encore saisie</h4>' + cardHtml) +
        '</section>';
    }).join('');
  }

  function today() { return new Date().toISOString().slice(0, 10); }

  function resetBoutForm() {
    var form = document.getElementById('trBoutForm');
    form.reset();
    document.getElementById('trBoutId').value = '';
    document.getElementById('trBoutDate').value = today();
    document.getElementById('trBoutTitle').textContent = '2. Résultat officiel';
    document.getElementById('trBoutSubmit').textContent = 'Enregistrer le résultat';
    document.getElementById('trBoutCancel').hidden = true;
  }

  function editBout(id) {
    var b = (window.__trBouts || []).find(function (x) { return String(x.id) === String(id); });
    if (!b) return;
    var set = function (elId, v) { var el = document.getElementById(elId); if (el && v != null) el.value = v; };
    set('trBoutId', b.id); set('trFighterA', b.fighter_a); set('trFighterB', b.fighter_b);
    set('trResult', b.result); set('trMethod', /^(ud|md|sd)$/.test(b.method || '') ? b.method : 'ud'); set('trDiscipline', b.discipline);
    set('trSexe', b.sexe); set('trPoids', b.categorie_poids); set('trRound', b.round || '');
    set('trNiveauA', b.niveau_a || ''); set('trNiveauB', b.niveau_b || '');
    set('trBoutDate', b.bout_date || today()); set('trEdition', b.edition_id || 't20'); set('trMatchId', b.source_match_id || '');
    document.getElementById('trBoutTitle').textContent = 'Corriger le résultat';
    document.getElementById('trBoutSubmit').textContent = 'Enregistrer la correction';
    document.getElementById('trBoutCancel').hidden = false;
    document.getElementById('trBoutForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  /* Discipline, tableau et poids repris de la fiche et du dernier combat du combattant A */
  function prefillFromFighter() {
    if (document.getElementById('trBoutId').value) return;
    var id = document.getElementById('trFighterA').value;
    var f = (window.__trFighters || []).find(function (x) { return x.id === id; });
    if (!f) return;
    if (f.sexe) document.getElementById('trSexe').value = f.sexe;
    var last = (window.__trBouts || []).filter(function (b) { return b.fighter_a === id || b.fighter_b === id; })
      .sort(function (a, b) { return String(b.bout_date || '').localeCompare(String(a.bout_date || '')); })[0];
    if (last) {
      if (last.discipline) document.getElementById('trDiscipline').value = last.discipline;
      if (last.categorie_poids) document.getElementById('trPoids').value = last.categorie_poids;
    }
  }

  /* ───────── Fiche publique (club, photo, surnom...) ───────── */
  function openProfile(id) {
    var f = (window.__trFighters || []).find(function (x) { return x.id === id; });
    var dlg = document.getElementById('trEditDlg');
    if (!f || !dlg) return;
    var set = function (elId, v) { document.getElementById(elId).value = v == null ? '' : v; };
    set('trEdId', f.id); set('trEdPrenom', f.prenom); set('trEdNom', f.nom); set('trEdAlias', f.alias);
    set('trEdSexe', f.sexe || ''); set('trEdGym', f.gym_id || 'autre'); set('trEdGymOther', f.gym_other);
    set('trEdStance', f.stance || ''); set('trEdHeight', f.height_cm); set('trEdPhoto', f.photo_url);
    set('trEdNaissance', f.date_naissance || ''); set('trEdFrais', f.frais_saison ? '1' : '0');
    set('trEdDiscipline', f.discipline || ''); set('trEdPoids', f.categorie_poids || '');
    var coach = document.getElementById('trEdCoach');
    coach.innerHTML = '<option value="">Aucun</option>' + (window.__trCoaches || []).filter(function (c) { return c.active !== false || c.id === f.coach_id; }).map(function (c) {
      return '<option value="' + esc(c.id) + '">' + esc(c.name) + ' · ' + esc(GYM_SHORT[c.gym_id] || '') + '</option>';
    }).join('');
    coach.value = f.coach_id || '';
    document.getElementById('trEdMsg').textContent = '';
    document.getElementById('trEdPhotoFile').value = '';
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
  }

  function initProfileDialog() {
    var dlg = document.getElementById('trEditDlg');
    if (!dlg) return;
    var msgEl = document.getElementById('trEdMsg');
    document.getElementById('trEdCancel').addEventListener('click', function () { dlg.close(); });
    document.getElementById('trEdPhotoFile').addEventListener('change', async function (e) {
      var file = e.target.files && e.target.files[0];
      if (!file) return;
      if (typeof BT18Cloudinary === 'undefined') { msgEl.textContent = 'Envoi de photo indisponible : collez un lien.'; return; }
      msgEl.textContent = 'Envoi de la photo…';
      try {
        document.getElementById('trEdPhoto').value = await BT18Cloudinary.uploadFile(file);
        msgEl.textContent = 'Photo envoyée. Pensez à enregistrer.';
      } catch (err) {
        msgEl.textContent = err.message || 'Envoi impossible.';
      }
    });
    document.getElementById('trEditForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      var v = function (id) { return document.getElementById(id).value.trim(); };
      var save = document.getElementById('trEdSave');
      save.disabled = true;
      try {
        await api('/api/trophyrec/accounts', {
          action: 'update_profile', id: v('trEdId'), prenom: v('trEdPrenom'), nom: v('trEdNom'), alias: v('trEdAlias'),
          sexe: v('trEdSexe'), gym_id: v('trEdGym'), gym_other: v('trEdGymOther'), coach_id: v('trEdCoach'),
          stance: v('trEdStance'), height_cm: v('trEdHeight'), photo_url: v('trEdPhoto'),
          date_naissance: v('trEdNaissance'), frais_saison: v('trEdFrais') === '1',
          discipline: v('trEdDiscipline'), categorie_poids: v('trEdPoids')
        });
        dlg.close();
        setAccStatus('Fiche de ' + v('trEdPrenom') + ' ' + v('trEdNom') + ' mise à jour. TrophyRec est à jour.');
        await loadLists();
      } catch (err) {
        msgEl.textContent = err.message;
      } finally {
        save.disabled = false;
      }
    });
  }

  /* ───────── Classement : corrections a la main ───────── */
  var POIDS = ['-60kg', '-64kg', '-69kg', '-75kg', '-81kg', '-91kg', '+91kg'];

  function rankSelection() {
    var v = function (id) { var el = document.getElementById(id); return el ? el.value : ''; };
    return { discipline: v('trRankDiscipline'), sexe: v('trRankSexe'), poids: v('trRankPoids') };
  }

  function overrideOf(fid, s) {
    return (window.__trOverrides || []).find(function (o) {
      return o.fighter_id === fid && o.discipline === s.discipline && o.sexe === s.sexe;
    });
  }

  function computeBoards() {
    var TR = window.TrophyRec;
    if (!TR) return {};
    var fighters = window.__trFighters || [];
    var byId = {};
    fighters.forEach(function (f) { byId[f.id] = f; });
    var valid = (window.__trBouts || []).filter(function (b) { return byId[b.fighter_a] && byId[b.fighter_b]; });
    var boards = TR.computeRankings(fighters, valid, window.__trOverrides || []);
    Object.keys(boards).forEach(function (k) {
      boards[k] = boards[k].filter(function (r) { return r.fighter.account_status !== 'ferme'; });
      TR.rankRows(boards[k]);
    });
    return boards;
  }

  function renderRank() {
    var body = document.getElementById('trRankBody');
    if (!body) return;
    var s = rankSelection();
    var rows = computeBoards()[[s.discipline, s.sexe, s.poids].join('|')] || [];
    var st = document.getElementById('trRankStatus');
    if (st && !window.__trOverridesReady) {
      st.textContent = 'Corrections à la main indisponibles : le script schema-trophyrec-classement.sql doit être passé dans Supabase.';
    }
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="6" style="color:var(--text-dim);">Personne de classé dans cette catégorie.</td></tr>';
      return;
    }
    body.innerHTML = rows.map(function (r, i) {
      var f = r.fighter;
      var tags = [];
      if (r.forced) tags.push('place mise à la main');
      if (r.forcedWeight) tags.push('catégorie mise à la main');
      var cat = '<select class="form-select" data-rank-cat="' + esc(f.id) + '" aria-label="Changer de catégorie" style="min-width:110px;">' +
        POIDS.map(function (p) { return '<option value="' + p + '"' + (p === s.poids ? ' selected' : '') + '>' + p + '</option>'; }).join('') + '</select>';
      return '<tr><td><strong>' + r.rank + '</strong></td>' +
        '<td><strong>' + esc(nameOf(f.id)) + '</strong>' + (tags.length ? '<div style="font-size:12px;color:var(--text-dim);">' + esc(tags.join(', ')) + '</div>' : '') + '</td>' +
        '<td>' + esc(r.record) + '</td><td>' + r.points + '</td>' +
        '<td style="font-size:13px;">' + esc(r.inter ? r.inter + ' combat' + (r.inter > 1 ? 's' : '') + ' en intermédiaire' : 'Débutant') + '</td>' +
        '<td><div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">' +
        '<button type="button" class="btn btn-outline btn-sm" data-rank-move="up" data-fid="' + esc(f.id) + '" data-rank="' + r.rank + '"' + (i === 0 ? ' disabled' : '') + '>Monter</button>' +
        '<button type="button" class="btn btn-outline btn-sm" data-rank-move="down" data-fid="' + esc(f.id) + '" data-rank="' + r.rank + '"' + (i === rows.length - 1 ? ' disabled' : '') + '>Descendre</button>' +
        cat +
        (r.forced || r.forcedWeight ? '<button type="button" class="btn btn-ghost btn-sm" data-rank-auto="' + esc(f.id) + '">Auto</button>' : '') +
        '</div></td></tr>';
    }).join('');
  }

  async function onRankAction(e) {
    var s = rankSelection();
    var st = document.getElementById('trRankStatus');
    var move = e.target.closest('[data-rank-move]');
    var auto = e.target.closest('[data-rank-auto]');
    try {
      if (move) {
        var fid = move.getAttribute('data-fid');
        var cur = Number(move.getAttribute('data-rank'));
        var pos = move.getAttribute('data-rank-move') === 'up' ? Math.max(1, cur - 1) : cur + 1;
        var o = overrideOf(fid, s);
        await api('/api/trophyrec/result', {
          action: 'rank_override', fighter_id: fid, discipline: s.discipline, sexe: s.sexe,
          position: pos, categorie_poids: (o && o.categorie_poids) || ''
        });
        st.textContent = nameOf(fid) + ' passe ' + pos + (pos === 1 ? 'er' : 'e') + ' en ' + s.poids + '.';
      } else if (auto) {
        var aid = auto.getAttribute('data-rank-auto');
        await api('/api/trophyrec/result', { action: 'rank_reset', fighter_id: aid, discipline: s.discipline, sexe: s.sexe });
        st.textContent = nameOf(aid) + ' revient au calcul automatique.';
      } else {
        return;
      }
      await loadLists();
    } catch (err) {
      st.textContent = err.message;
    }
  }

  async function onRankCategory(e) {
    var sel = e.target.closest('[data-rank-cat]');
    if (!sel) return;
    var s = rankSelection();
    var fid = sel.getAttribute('data-rank-cat');
    var st = document.getElementById('trRankStatus');
    try {
      await api('/api/trophyrec/result', {
        action: 'rank_override', fighter_id: fid, discipline: s.discipline, sexe: s.sexe,
        categorie_poids: sel.value, position: null
      });
      st.textContent = nameOf(fid) + ' est maintenant classé en ' + sel.value + '.';
      await loadLists();
    } catch (err) {
      st.textContent = err.message;
    }
  }

  function initRank() {
    ['trRankDiscipline', 'trRankSexe', 'trRankPoids'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('change', renderRank);
    });
    var body = document.getElementById('trRankBody');
    if (body) {
      body.addEventListener('click', onRankAction);
      body.addEventListener('change', onRankCategory);
    }
    var fill = document.getElementById('trBackfillLevels');
    if (fill) fill.addEventListener('click', async function () {
      var st = document.getElementById('trRankStatus');
      fill.disabled = true;
      try {
        var r = await api('/api/trophyrec/result', { action: 'backfill_levels' });
        st.textContent = 'Niveaux repris : ' + r.updated + ' combat' + (r.updated > 1 ? 's' : '') + ' mis à jour.';
        await loadLists();
      } catch (err) {
        st.textContent = err.message;
      } finally {
        fill.disabled = false;
      }
    });
  }

  /* Classement et palmares d'un inscrit, pour les cartes d'appariement */
  var summaryLoading = null;
  var boardsCache = null;

  function ensureSummaryData() {
    if (window.__trBouts && window.__trFighters) return Promise.resolve();
    if (summaryLoading) return summaryLoading;
    summaryLoading = (async function () {
      if (typeof supabaseClient === 'undefined' || !supabaseClient) return;
      try {
        var r = await api('/api/trophyrec/accounts', { action: 'list' });
        window.__trFighters = r.accounts || [];
      } catch (e) {
        var f = await supabaseClient.from('trophyrec_fighters').select('id,prenom,nom,alias,slug,account_status');
        window.__trFighters = f.data || [];
      }
      var b = await supabaseClient.from('trophyrec_bouts').select('*');
      window.__trBouts = (b.data || []).filter(function (row) { return !row.deleted_at; });
      var ov = await supabaseClient.from('trophyrec_rank_overrides').select('*');
      window.__trOverrides = ov.error ? [] : (ov.data || []).filter(function (row) { return !row.deleted_at; });
      window.__trOverridesReady = !ov.error;
    })().then(function () {
      boardsCache = null;
      document.dispatchEvent(new CustomEvent('trophyrec:ready'));
    }).catch(function () {});
    return summaryLoading;
  }

  function findFighter(reg) {
    var list = window.__trFighters || [];
    if (!reg) return null;
    var id = String(reg.id || '');
    var hit = list.find(function (f) { return f.id === id || (f.registration_id && String(f.registration_id) === id); });
    if (hit) return hit;
    var mail = String(reg.email || '').trim().toLowerCase();
    if (mail) {
      hit = list.find(function (f) { return String(f.email || '').trim().toLowerCase() === mail && f.account_status !== 'ferme'; });
      if (hit) return hit;
    }
    var want = normName((reg.prenom || '') + ' ' + (reg.nom || ''));
    var same = list.filter(function (f) { return f.account_status !== 'ferme' && normName((f.prenom || '') + ' ' + (f.nom || '')) === want; });
    return same.length === 1 ? same[0] : null;
  }

  function summaryHtml(reg) {
    var TR = window.TrophyRec;
    if (!TR || !reg) return '';
    if (!window.__trBouts) { ensureSummaryData(); return ''; }
    var f = findFighter(reg);
    if (!f) return '<span class="fighter-trophyrec">Pas encore de combat TrophyRec</span>';
    var bouts = TR.fighterBouts(f.id, window.__trBouts, window.__trFighters)
      .sort(function (x, y) { return String(y.bout.bout_date || '').localeCompare(String(x.bout.bout_date || '')); });
    if (!bouts.length) return '<span class="fighter-trophyrec">Pas encore de combat TrophyRec</span>';
    if (!boardsCache) boardsCache = computeBoards();
    var disc = reg.discipline || (bouts[0] && bouts[0].bout.discipline) || '';
    var spot = null;
    Object.keys(boardsCache).forEach(function (k) {
      if (spot || k.split('|')[0] !== disc) return;
      var row = boardsCache[k].find(function (r) { return r.fighter.id === f.id; });
      if (row) spot = { key: k, row: row, size: boardsCache[k].length };
    });
    var head = spot
      ? 'N°' + spot.row.rank + '/' + spot.size + ' en ' + spot.key.split('|')[2] + ' · ' + spot.row.record + ' · ' + spot.row.points + ' pts'
      : 'Bilan ' + bouts.filter(function (h) { return h.outcome === 'V'; }).length + '-' +
        bouts.filter(function (h) { return h.outcome === 'D'; }).length + '-' +
        bouts.filter(function (h) { return h.outcome === 'N'; }).length;
    var last = bouts.slice(0, 3).map(function (h) {
      var o = h.opponent;
      return h.outcome + ' ' + [o.prenom, o.nom].filter(Boolean).join(' ') + (h.bout.edition_id ? ' (' + String(h.bout.edition_id).toUpperCase() + ')' : '');
    }).join(', ');
    return '<span class="fighter-trophyrec"><b>' + esc(head) + '</b><br>' + esc(last) + '</span>';
  }

  document.addEventListener('trophyrec:changed', function () { boardsCache = null; });

  window.TRAdminRank = { computeBoards: computeBoards, summaryHtml: summaryHtml, ensure: ensureSummaryData };

  function init() {
    initPasswordCapture();
    var tab = document.getElementById('tab-trophyrec');
    if (!tab) return;
    initAccounts();
    initProfileDialog();
    initRank();

    function ensureLists() {
      var panel = document.getElementById('adminPanel');
      if (!panel || panel.hidden || !tab.classList.contains('active')) return;
      if (window.__trAccountsLoaded) return;
      loadLists();
    }
    var panel = document.getElementById('adminPanel');
    if (panel) {
      new MutationObserver(ensureLists).observe(panel, { attributes: true, attributeFilter: ['hidden'] });
    }
    ensureLists();

    var syncBtn = document.getElementById('trSyncBtn');
    if (syncBtn) {
      syncBtn.addEventListener('click', async function () {
        var st = document.getElementById('trAdminStatus');
        try {
          var r = await api('/api/trophyrec/sync-fighters', {});
          st.textContent = 'Fiches créées : ' + r.created + ' (déjà là : ' + r.skipped + ').';
          await loadLists();
        } catch (e) {
          st.textContent = e.message;
        }
      });
    }

    var boutForm = document.getElementById('trBoutForm');
    if (boutForm) {
      resetBoutForm();
      var fighterSearch = document.getElementById('trFighterSearch');
      if (fighterSearch) fighterSearch.addEventListener('input', fillFighterSelects);
      document.getElementById('trFighterA').addEventListener('change', prefillFromFighter);
      document.getElementById('trBoutCancel').addEventListener('click', resetBoutForm);
      boutForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        var st = document.getElementById('trAdminStatus');
        var id = document.getElementById('trBoutId').value;
        var a = document.getElementById('trFighterA').value;
        var b = document.getElementById('trFighterB').value;
        if (a && a === b) { st.textContent = 'Choisissez deux combattants différents.'; return; }
        try {
          await api('/api/trophyrec/result', {
            id: id || undefined,
            fighter_a: a,
            fighter_b: b,
            result: document.getElementById('trResult').value,
            method: document.getElementById('trMethod').value,
            discipline: document.getElementById('trDiscipline').value,
            sexe: document.getElementById('trSexe').value,
            categorie_poids: document.getElementById('trPoids').value,
            round: document.getElementById('trRound').value || null,
            niveau_a: document.getElementById('trNiveauA').value,
            niveau_b: document.getElementById('trNiveauB').value,
            bout_date: document.getElementById('trBoutDate').value,
            edition_id: document.getElementById('trEdition').value,
            source_match_id: document.getElementById('trMatchId').value.trim() || null,
            sync_affiche: true
          });
          st.textContent = id ? 'Résultat corrigé. TrophyRec est à jour.' : 'Résultat enregistré. TrophyRec est à jour.';
          resetBoutForm();
          await loadLists();
        } catch (err) {
          st.textContent = err.message;
        }
      });

      var editionSelect = document.getElementById('trEdition');
      if (editionSelect) {
        editionSelect.addEventListener('change', function () {
          trGala = editionSelect.value || '';
          renderBouts();
        });
      }
      var galaFilter = document.getElementById('trGalaFilter');
      if (galaFilter) {
        galaFilter.addEventListener('click', function (e) {
          var btn = e.target.closest('[data-tr-gala]');
          if (!btn) return;
          trGala = btn.getAttribute('data-tr-gala') || '';
          renderBouts();
        });
      }
      var poidsFilter = document.getElementById('trFilterPoids');
      if (poidsFilter) poidsFilter.addEventListener('change', function () { trPoids = poidsFilter.value; renderBouts(); });
      var nameFilter = document.getElementById('trFilterName');
      if (nameFilter) nameFilter.addEventListener('input', function () { trName = nameFilter.value.trim(); renderBouts(); });

      var sections = document.getElementById('trGalaSections');
      if (sections) sections.addEventListener('click', async function (e) {
        var fromMatch = e.target.closest('[data-match-result]');
        if (fromMatch) { openResultFromMatch(fromMatch.getAttribute('data-match-result')); return; }
        var ed = e.target.closest('[data-bout-edit]');
        if (ed) { editBout(ed.getAttribute('data-bout-edit')); return; }
        var del = e.target.closest('[data-bout-del]');
        if (!del) return;
        var bout = (window.__trBouts || []).find(function (x) { return String(x.id) === del.getAttribute('data-bout-del'); });
        if (!bout || !confirm('Supprimer le combat ' + nameOf(bout.fighter_a) + ' contre ' + nameOf(bout.fighter_b) + ' ? Le classement sera recalculé.')) return;
        try {
          await api('/api/trophyrec/result', { action: 'delete', id: bout.id });
          setAccStatus('Combat supprimé. Classement recalculé.');
          await loadLists();
        } catch (err) {
          setAccStatus(err.message);
        }
      });
    }

    var coachForm = document.getElementById('trCoachForm');
    if (coachForm) {
      coachForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        var st = document.getElementById('trAdminStatus');
        try {
          await api('/api/trophyrec/coach', {
            name: document.getElementById('trCoachName').value.trim(),
            gym_id: document.getElementById('trCoachGym').value
          });
          st.textContent = 'Coach ajouté.';
          coachForm.reset();
          await loadLists();
        } catch (err) {
          st.textContent = err.message;
        }
      });
      document.getElementById('trCoachList').addEventListener('click', async function (e) {
        var btn = e.target.closest('[data-coach]');
        if (!btn) return;
        var on = btn.getAttribute('data-active') === '1';
        try {
          await api('/api/trophyrec/coach', { action: 'toggle', id: btn.getAttribute('data-coach'), active: on });
          setAccStatus(on ? 'Coach réactivé.' : 'Coach désactivé : il n\'est plus proposé aux combattants.');
          await loadLists();
        } catch (err) {
          setAccStatus(err.message);
        }
      });
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
