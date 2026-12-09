/**
 * Sas Trophy : verifier la fiche (nom, prenom, date de naissance).
 * Frais 2026-2027 deja payes : poids + discipline, puis l'espace.
 * Sinon : paiement 50 EUR, le statut passe a paye, puis le meme choix.
 */
(function (global) {
  'use strict';

  var PAY_KEY = 'bt20_fee_pay';
  var CHECKOUT_API = '/api/licence/checkout';
  var ACCOUNTS_API = '/api/trophyrec/accounts';
  var POIDS = [
    ['-60kg', 'Moins de 60 kg'],
    ['-64kg', '60 – 64 kg'],
    ['-69kg', '64 – 69 kg'],
    ['-75kg', '69 – 75 kg'],
    ['-81kg', '75 – 81 kg'],
    ['-91kg', '81 – 91 kg'],
    ['+91kg', 'Plus de 91 kg']
  ];

  function isPaypalUrl(url) {
    try {
      var u = new URL(url);
      return u.protocol === 'https:' &&
        (u.hostname === 'paypal.com' || /\.paypal\.com$/.test(u.hostname));
    } catch (e) {
      return false;
    }
  }

  function adultAge(dateStr) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr || '');
    if (!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3];
    var now = new Date();
    var age = now.getFullYear() - y;
    if (now.getMonth() + 1 < mo || (now.getMonth() + 1 === mo && now.getDate() < d)) age -= 1;
    return age;
  }

  function val(id) {
    var el = document.getElementById(id);
    return el ? el.value.trim() : '';
  }

  function setMsg(id, text, kind) {
    var el = document.getElementById(id);
    if (!el) return;
    el.textContent = text || '';
    el.className = kind === 'ok' ? 'licence-help' : ('form-error' + (text ? ' visible' : ''));
  }

  function show(id, on) {
    var el = document.getElementById(id);
    if (el) el.hidden = !on;
  }

  function readPay() {
    try {
      var raw = sessionStorage.getItem(PAY_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function savePay(data) {
    sessionStorage.setItem(PAY_KEY, JSON.stringify(data));
  }

  function postAccount(body) {
    return fetch(ACCOUNTS_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) {
        data._status = r.status;
        return data;
      });
    });
  }

  function goTo(id) {
    var target = document.getElementById(id);
    if (!target) return;
    var top = target.getBoundingClientRect().top + window.scrollY - 96;
    window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  }

  function hideOldForm() {
    var section = document.getElementById('inscription');
    if (section) section.hidden = true;
  }

  function showChoice(token) {
    var box = document.getElementById('ficheToken');
    if (box) box.value = token || '';
    show('ficheVerify', false);
    show('fichePay', false);
    show('ficheChoice', true);
    setMsg('ficheChoiceMsg', '', '');
  }

  function showPay(note) {
    show('ficheChoice', false);
    show('fichePay', true);
    var recap = document.getElementById('fichePayWho');
    if (recap) {
      recap.textContent = val('fichePrenom') + ' ' + val('ficheNom') + ' · ' + val('ficheNaissance');
    }
    setMsg('fichePayMsg', note || '', note ? 'err' : '');
  }

  function afterSave(data) {
    var logged = false;
    try {
      logged = !!(window.supabaseClient && window.supabaseClient.auth && window.supabaseClient.auth.getSession);
    } catch (e) { logged = false; }
    if (data && data.has_account && logged) {
      window.supabaseClient.auth.getSession().then(function (s) {
        var on = s && s.data && s.data.session;
        window.location.href = on ? '/compte' : '/connexion';
      }).catch(function () { window.location.href = '/connexion'; });
      return;
    }
    window.location.href = (data && data.has_account) ? '/connexion' : '/connexion';
  }

  function bindChoice() {
    var btn = document.getElementById('ficheSaveBtn');
    if (!btn) return;
    btn.addEventListener('click', function () {
      var token = val('ficheToken');
      var discipline = val('ficheDiscipline');
      var poids = val('fichePoids');
      if (!discipline || !poids) {
        setMsg('ficheChoiceMsg', 'Choisis ta discipline et ta catégorie de poids.');
        return;
      }
      btn.disabled = true;
      postAccount({
        action: 'save_choice',
        token: token,
        discipline: discipline,
        categorie_poids: poids
      }).then(function (data) {
        if (!data.ok) throw new Error(data.error || 'Enregistrement impossible.');
        var email = val('ficheEmail');
        if (email) {
          postAccount({ action: 'provision', email: email }).catch(function () {});
        }
        afterSave(data);
      }).catch(function (err) {
        setMsg('ficheChoiceMsg', err.message || 'Ça n\'a pas marché, réessaie.');
        btn.disabled = false;
      });
    });
  }

  function bindVerify() {
    var btn = document.getElementById('ficheVerifyBtn');
    if (!btn) return;
    btn.addEventListener('click', function () {
      var prenom = val('fichePrenom');
      var nom = val('ficheNom');
      var date = val('ficheNaissance');
      if (global.BT18RegistrationGate && !global.BT18RegistrationGate.isRegistrationOpen()) {
        setMsg('ficheMsg', 'Les inscriptions au Boxing Center Trophy 20 sont closes.');
        return;
      }
      if (!prenom || !nom || !date) {
        setMsg('ficheMsg', 'Nom, prénom et date de naissance.');
        return;
      }
      var age = adultAge(date);
      if (age != null && age < 18) {
        setMsg('ficheMsg', 'L\'inscription est réservée aux majeurs.');
        return;
      }
      setMsg('ficheMsg', '');
      btn.disabled = true;
      var label = btn.textContent;
      btn.textContent = 'Vérification…';
      postAccount({
        action: 'lookup_fiche',
        prenom: prenom,
        nom: nom,
        date_naissance: date
      }).then(function (data) {
        btn.disabled = false;
        btn.textContent = label;
        if (data._status >= 500) throw new Error(data.error || 'Vérification indisponible pour le moment.');
        if (data.paid && data.token) {
          showChoice(data.token);
          return;
        }
        showPay('');
      }).catch(function (err) {
        btn.disabled = false;
        btn.textContent = label;
        setMsg('ficheMsg', err.message || 'Connexion impossible. Réessaie.');
      });
    });
  }

  function bindPay() {
    var btn = document.getElementById('licencePayBtn');
    if (!btn) return;
    btn.addEventListener('click', function () {
      var email = val('ficheEmail');
      var tel = val('ficheTel').replace(/[\s.\-()]/g, '').replace(/^(\+33|0033)/, '0');
      if (global.BT18RegistrationGate && !global.BT18RegistrationGate.isRegistrationOpen()) {
        setMsg('fichePayMsg', 'Les inscriptions au Boxing Center Trophy 20 sont closes.');
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        setMsg('fichePayMsg', 'E-mail invalide.');
        return;
      }
      if (!/^0[67]\d{8}$/.test(tel)) {
        setMsg('fichePayMsg', 'Téléphone mobile (06 ou 07).');
        return;
      }
      btn.disabled = true;
      var label = btn.textContent;
      btn.textContent = 'Redirection vers PayPal…';
      var identity = {
        prenom: val('fichePrenom'),
        nom: val('ficheNom'),
        email: email,
        phone: tel,
        date_naissance: val('ficheNaissance')
      };
      fetch(CHECKOUT_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          first_name: identity.prenom,
          last_name: identity.nom,
          email: identity.email,
          phone: identity.phone,
          birthdate: identity.date_naissance
        })
      }).then(function (r) {
        return r.json().catch(function () { return {}; });
      }).then(function (data) {
        if (data && data.ok && isPaypalUrl(data.url)) {
          savePay({
            order_id: data.order_id || '',
            access_token: data.access_token || '',
            prenom: identity.prenom,
            nom: identity.nom,
            email: identity.email,
            phone: identity.phone,
            date_naissance: identity.date_naissance
          });
          window.location.href = data.url;
          return;
        }
        var msg = (data && (data.error || (data.errors && data.errors.join(' · ')))) ||
          'Le paiement est momentanément indisponible. Réessaie dans un instant.';
        throw new Error(msg);
      }).catch(function (err) {
        setMsg('fichePayMsg', err && err.message ? err.message : 'Connexion impossible. Réessaie.');
        btn.disabled = false;
        btn.textContent = label;
      });
    });
  }

  function fillIdentity(pay) {
    if (!pay) return;
    var map = {
      fichePrenom: pay.prenom,
      ficheNom: pay.nom,
      ficheNaissance: pay.date_naissance,
      ficheEmail: pay.email,
      ficheTel: pay.phone
    };
    Object.keys(map).forEach(function (id) {
      var el = document.getElementById(id);
      if (el && map[id] && !el.value) el.value = map[id];
    });
  }

  function confirmReturn() {
    var url = new URL(window.location.href);
    if (url.searchParams.get('paid') !== '1') return Promise.resolve(false);
    var pay = readPay() || {};
    var order = url.searchParams.get('order') || pay.order_id || '';
    url.searchParams.delete('paid');
    url.searchParams.delete('order');
    var qs = url.searchParams.toString();
    history.replaceState(null, '', url.pathname + (qs ? '?' + qs : '') + url.hash);
    if (!order) return Promise.resolve(false);
    fillIdentity(pay);
    setMsg('ficheMsg', 'Paiement en cours de confirmation…', 'ok');
    var tries = 0;
    function once() {
      return postAccount({
        action: 'confirm_paid',
        order_id: order,
        access_token: pay.access_token || '',
        prenom: pay.prenom || val('fichePrenom'),
        nom: pay.nom || val('ficheNom'),
        email: pay.email || val('ficheEmail'),
        phone: pay.phone || val('ficheTel'),
        date_naissance: pay.date_naissance || val('ficheNaissance')
      });
    }
    function loop() {
      return once().then(function (data) {
        if (data.paid && data.token) {
          if (pay.email) postAccount({ action: 'provision', email: pay.email }).catch(function () {});
          showChoice(data.token);
          setMsg('ficheChoiceMsg', 'Paiement reçu. Choisis ta discipline et ton poids.', 'ok');
          goTo('licence');
          return true;
        }
        if (data.error && !data.pending) {
          show('ficheVerify', true);
          setMsg('ficheMsg', data.error);
          return false;
        }
        tries += 1;
        if (tries < 8 && data.pending) {
          return new Promise(function (r) { setTimeout(r, 2000); }).then(loop);
        }
        show('ficheVerify', true);
        setMsg('ficheMsg', 'Le paiement n\'est pas encore confirmé. Réessaie dans une minute, ou vérifie ta fiche.');
        return false;
      });
    }
    return loop();
  }

  function init() {
    hideOldForm();
    var pass = document.getElementById('fightPass');
    if (pass) pass.hidden = true;
    bindVerify();
    bindChoice();
    bindPay();
    confirmReturn();
  }

  global.BT20LicenceGate = {
    readGate: function () { return null; },
    isUnlocked: function () { return false; },
    applyUI: hideOldForm,
    init: init
  };

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
  }
})(typeof window !== 'undefined' ? window : global);
