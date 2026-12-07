/**
 * Inscription Trophy 20 (charte) — étape 1 sur l'accueil.
 *  1. Identification : nom, prénom, date de naissance -> fiche TrophyRec (API accounts, action identify)
 *  2. Cotisation annuelle : déjà payée -> on continue ; sinon paiement 50 € (PayPal Portet), confirmé au retour
 *  3. Certificat médical : déjà sur la fiche -> rien à redéposer ; sinon dépôt dans le formulaire
 *  4. Confirmation : app.js envoie l'inscription (action register)
 * L'état reste dans sessionStorage (même onglet, y compris au retour de PayPal).
 */
(function (global) {
  'use strict';

  var API = '/api/trophyrec/accounts';
  var KEY = 'bt20_participant';
  var PENDING_KEY = 'bt20_pending_order';

  function $(id) { return document.getElementById(id); }

  function read() {
    try { return JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch (e) { return null; }
  }
  function save(st) {
    if (st) sessionStorage.setItem(KEY, JSON.stringify(st));
    else sessionStorage.removeItem(KEY);
  }

  function isPaypalUrl(url) {
    try {
      var u = new URL(url);
      return u.protocol === 'https:' && (u.hostname === 'paypal.com' || /\.paypal\.com$/.test(u.hostname));
    } catch (e) { return false; }
  }

  async function call(action, body) {
    var res = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ action: action }, body || {}))
    });
    var data = await res.json().catch(function () { return {}; });
    data._status = res.status;
    return data;
  }

  function setError(id, msg) {
    var el = $(id);
    if (!el) return;
    el.textContent = msg || '';
    el.classList.toggle('visible', !!msg);
  }

  function status() { return read(); }

  function isUnlocked() {
    var st = read();
    return !!(st && st.token && st.cotisation && !st.registered);
  }

  function setCheck(id, ok, text) {
    var li = $(id);
    if (!li) return;
    li.className = ok ? 'is-ok' : (ok === false ? 'is-todo' : '');
    var small = li.querySelector('small');
    if (small) small.textContent = text;
  }

  /* ─── Affichage ─── */
  function render() {
    var st = read();
    var form = $('idForm'), result = $('idResult');
    if (global.BT20Pass) global.BT20Pass.show(st);
    if (!st) {
      if (form) form.hidden = false;
      if (result) result.hidden = true;
      lockForm();
      return;
    }
    if (form) form.hidden = true;
    if (result) result.hidden = false;
    var hello = $('idHello');
    if (hello) hello.textContent = (st.found ? 'Bonjour ' : 'Bienvenue ') + (st.prenom || '') + ' !';
    setCheck('chkFiche', st.found || st.cotisation, st.created ? 'Fiche créée' : (st.found ? 'Fiche retrouvée' : 'Nouvelle fiche : elle sera créée après la cotisation'));
    setCheck('chkCotisation', !!st.cotisation, st.cotisation ? 'Réglée · saison ' + (st.season || '') : 'À régler : 50 €');
    setCheck('chkCertificat', !!st.certificat, st.certificat ? 'Déjà enregistré sur ta fiche' : 'À déposer dans le formulaire');

    var already = !!(st.registered && st.cotisation && st.certificat);
    var alreadyEl = $('idAlready');
    if (alreadyEl) alreadyEl.hidden = !already;
    var pay = $('idPay'), cont = $('idContinue');
    if (pay) pay.classList.toggle('visible', !st.cotisation);
    if (cont) cont.classList.toggle('visible', !!st.cotisation && !already);
    var contBtn = $('idContinueBtn');
    if (contBtn) contBtn.textContent = st.registered ? 'Déposer mon certificat' : 'Continuer l\'inscription';
    if (st.cotisation && !already) unlockForm(st); else lockForm();
  }

  function lockForm() {
    var section = $('inscription'), wrap = $('combatFormWrap');
    if (section) section.classList.add('is-locked');
    if (wrap) wrap.hidden = true;
  }

  function unlockForm(st) {
    var section = $('inscription'), wrap = $('combatFormWrap');
    if (section) section.classList.remove('is-locked');
    if (wrap) wrap.hidden = false;
    // Identité vérifiée : reprise dans le formulaire, non modifiable
    [['nom', st.nom], ['prenom', st.prenom], ['dateNaissance', st.birthdate]].forEach(function (p) {
      var el = $(p[0]);
      if (el) { el.value = p[1] || ''; el.readOnly = true; }
    });
    renderCertificat();
  }

  /* ─── Étape certificat dans le formulaire ─── */
  function renderCertificat() {
    var st = read() || {};
    var done = $('certDone'), todo = $('certTodo'), info = $('certDoneInfo');
    if (done) done.hidden = !st.certificat;
    if (todo) todo.hidden = !!st.certificat;
    if (info && st.certificat) {
      var when = global.BT20Certificat ? global.BT20Certificat.fmtDate(st.certificat_at) : '';
      info.textContent = 'Certificat médical enregistré sur ta fiche TrophyRec' + (when ? ' le ' + when : '') + '. Rien à redéposer.';
    }
  }

  function bindCertificat() {
    var input = $('certFile'), btn = $('certBtn'), msg = $('certStatus');
    if (!input || !btn) return;
    btn.addEventListener('click', function () { input.click(); });
    input.addEventListener('change', async function () {
      var file = input.files && input.files[0];
      if (!file) return;
      var st = read();
      if (!st || !st.token) { goToLicence(); return; }
      setError('certificat-error', '');
      btn.disabled = true;
      if (msg) msg.textContent = 'Envoi de « ' + file.name + ' »…';
      try {
        var r = await global.BT20Certificat.upload(file, { token: st.token });
        st.certificat = true;
        st.certificat_at = r.certificat_at;
        save(st);
        if (msg) msg.textContent = '';
        renderCertificat();
        render();
        if (st.registered) goToLicence(); // déjà inscrit : le message « déjà enregistré » s'affiche à l'étape 1
      } catch (e) {
        if (msg) msg.textContent = '';
        setError('certificat-error', e.message);
        if (e.expired) expire();
      } finally {
        btn.disabled = false;
        input.value = '';
      }
    });
  }

  function hasCertificat() { var st = read(); return !!(st && st.certificat); }

  /* ─── Navigation ─── */
  function scrollToId(id) {
    var target = $(id);
    if (!target) return;
    var top = target.getBoundingClientRect().top + window.scrollY - 96;
    window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  }
  function goToLicence() { scrollToId('licence'); }
  function goToInscription() { scrollToId('inscription'); }

  function expire() {
    save(null);
    render();
    setError('id-error', 'Ta session d\'inscription a expiré : vérifie à nouveau ta fiche.');
    goToLicence();
  }

  function interceptInscriptionHash() {
    document.querySelectorAll('a[href="#inscription"]').forEach(function (link) {
      link.addEventListener('click', function (e) {
        if (isUnlocked()) return;
        e.preventDefault();
        goToLicence();
        if (history.pushState) history.pushState(null, '', '#licence');
      });
    });
  }

  function keep(data, extra) {
    var st = {
      token: data.token,
      found: !!data.found,
      prenom: data.prenom,
      nom: data.nom,
      birthdate: data.birthdate || (extra && extra.birthdate),
      cotisation: !!data.cotisation,
      season: data.season,
      certificat: !!data.certificat,
      certificat_at: data.certificat_at || null,
      registered: !!data.registered
    };
    save(st);
    return st;
  }

  /* ─── 1. Identification ─── */
  function bindIdentify() {
    var form = $('idForm'), btn = $('idCheckBtn');
    if (!form) return;
    ['idNom', 'idPrenom', 'idNaissance'].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener('input', function () { el.classList.remove('error'); setError('id-error', ''); });
    });
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      var v = { nom: $('idNom').value.trim(), prenom: $('idPrenom').value.trim(), birthdate: $('idNaissance').value };
      var bad = [];
      if (!v.nom) bad.push('idNom');
      if (!v.prenom) bad.push('idPrenom');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v.birthdate)) bad.push('idNaissance');
      ['idNom', 'idPrenom', 'idNaissance'].forEach(function (id) { $(id).classList.toggle('error', bad.indexOf(id) !== -1); });
      if (bad.length) { setError('id-error', 'Nom, prénom et date de naissance sont obligatoires.'); if (global.BT20Pass) global.BT20Pass.shake(); return; }
      var label = btn.textContent;
      btn.disabled = true;
      btn.textContent = 'Recherche de ta fiche…';
      try {
        var data = await call('identify', v);
        if (!data.ok) throw new Error(data.error || 'Vérification impossible. Réessaie dans un instant.');
        keep(data, v);
        setError('id-error', '');
        render();
      } catch (err) {
        setError('id-error', err.message || 'Connexion impossible. Réessaie.');
        if (global.BT20Pass) global.BT20Pass.shake();
      } finally {
        btn.disabled = false;
        btn.textContent = label;
      }
    });
    var reset = $('idResetBtn');
    if (reset) reset.addEventListener('click', function () {
      save(null);
      sessionStorage.removeItem(PENDING_KEY);
      render();
      var n = $('idNom');
      if (n) n.focus();
    });
    var cont = $('idContinueBtn');
    if (cont) cont.addEventListener('click', function () {
      if (!isUnlocked()) return;
      goToInscription();
      var st = read();
      // Déjà inscrit sans certificat : on va directement à l'étape certificat
      if (st && st.registered && global.BT20GoToStep) global.BT20GoToStep(3);
    });
  }

  /* ─── 2. Cotisation ─── */
  function bindPay() {
    var btn = $('payBtn');
    if (!btn) return;
    ['payEmail', 'payTel'].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener('input', function () { el.classList.remove('error'); setError('pay-error', ''); });
    });
    btn.addEventListener('click', async function () {
      var st = read();
      if (!st || !st.token) { expire(); return; }
      var email = $('payEmail').value.trim(), tel = $('payTel').value.trim();
      var telClean = tel.replace(/[\s.\-()]/g, '').replace(/^(\+33|0033)/, '0');
      var errs = [];
      $('payEmail').classList.toggle('error', !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email));
      $('payTel').classList.toggle('error', !/^0[67]\d{8}$/.test(telClean));
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) errs.push('E-mail invalide');
      if (!/^0[67]\d{8}$/.test(telClean)) errs.push('Téléphone mobile (06 ou 07) requis');
      if (errs.length) { setError('pay-error', errs.join(' · ')); return; }
      var label = btn.textContent;
      btn.disabled = true;
      btn.textContent = 'Redirection vers PayPal…';
      try {
        var data = await call('cotisation_start', { token: st.token, email: email, telephone: tel });
        if (data.expired) { expire(); return; }
        if (data.ok && data.already_paid) { keep(data, st); render(); return; }
        if (data.ok && isPaypalUrl(data.url)) {
          sessionStorage.setItem(PENDING_KEY, data.order || '');
          window.location.href = data.url;
          return;
        }
        throw new Error(data.error || 'Le paiement est momentanément indisponible. Réessayez dans un instant.');
      } catch (err) {
        setError('pay-error', err.message || 'Connexion impossible. Réessaie.');
        btn.disabled = false;
        btn.textContent = label;
      }
    });
  }

  /* Retour de PayPal (?paid=1&order=…) : on fait confirmer le paiement par le serveur, qui interroge la boutique. */
  async function confirmPayment(order) {
    var st = read();
    setError('id-error', '');
    var hello = $('idHello');
    if (hello && st) { $('idForm').hidden = true; $('idResult').hidden = false; hello.textContent = 'Confirmation du paiement en cours…'; }
    for (var attempt = 0; attempt < 6; attempt++) {
      var data = await call('cotisation_confirm', { token: st && st.token, order: order });
      if (data.ok) {
        sessionStorage.removeItem(PENDING_KEY);
        var kept = keep(data, { birthdate: st && st.birthdate });
        if (st && !st.found) { kept.created = true; save(kept); }
        render();
        goToLicence();
        return;
      }
      if (data.expired || !data.pending) {
        render();
        setError(data.expired ? 'id-error' : 'pay-error', data.expired
          ? 'Paiement reçu ? Vérifie à nouveau ta fiche avec ton nom, prénom et date de naissance.'
          : (data.error || 'Paiement non confirmé.'));
        return;
      }
      await new Promise(function (r) { setTimeout(r, 2500); });
    }
    render();
    setError('pay-error', 'PayPal n\'a pas encore confirmé ton paiement. Reviens dans quelques minutes et vérifie à nouveau ta fiche : il sera reconnu.');
  }

  function consumePaidQuery() {
    var url = new URL(window.location.href);
    if (url.searchParams.get('paid') !== '1') return null;
    var order = url.searchParams.get('order') || sessionStorage.getItem(PENDING_KEY) || '';
    url.searchParams.delete('paid');
    url.searchParams.delete('order');
    var qs = url.searchParams.toString();
    history.replaceState(null, '', url.pathname + (qs ? '?' + qs : '') + url.hash);
    return order;
  }

  function init() {
    var order = consumePaidQuery();
    bindIdentify();
    bindPay();
    bindCertificat();
    interceptInscriptionHash();
    render();
    if (order) {
      goToLicence();
      confirmPayment(order);
    } else if (window.location.hash === '#inscription' && !isUnlocked()) {
      goToLicence();
    }
  }

  /* Après l'envoi : on garde le jeton (lien vers le statut) mais on marque l'inscription faite. */
  function markRegistered() {
    var st = read();
    if (st) { st.registered = true; save(st); }
  }

  global.BT20Inscription = {
    init: init,
    status: status,
    isUnlocked: isUnlocked,
    hasCertificat: hasCertificat,
    markRegistered: markRegistered,
    expire: expire,
    render: render
  };
})(typeof window !== 'undefined' ? window : this);
