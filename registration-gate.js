/**
 * Ouverture / fermeture des inscriptions publiques.
 * Clé match_metadata : registrations_open (true | false)
 */
(function (global) {
  'use strict';

  var OPEN_KEY = 'registrations_open';
  var CLOSED_AT_KEY = 'registrations_closed_at';
  var LOCAL_OPEN_KEY = 'boxingtrophy18_registrations_open';

  var state = { open: false, closedAt: null, loaded: false };

  function parseMetaRows(rows) {
    var open = false;
    var closedAt = null;
    var hasOpenKey = false;
    (rows || []).forEach(function (row) {
      if (row.key === OPEN_KEY) {
        hasOpenKey = true;
        open = row.value === 'true';
      }
      if (row.key === CLOSED_AT_KEY) closedAt = row.value || null;
    });
    if (!hasOpenKey) open = false;
    return { open: open, closedAt: closedAt };
  }

  async function fetchRegistrationOpenState() {
    if (typeof supabaseClient !== 'undefined' && supabaseClient) {
      var res = await supabaseClient
        .from('match_metadata')
        .select('key, value')
        .in('key', [OPEN_KEY, CLOSED_AT_KEY]);
      if (res.error) throw res.error;
      var parsed = parseMetaRows(res.data);
      state.open = parsed.open;
      state.closedAt = parsed.closedAt;
      state.loaded = true;
      return { open: state.open, closedAt: state.closedAt };
    }
    var local = localStorage.getItem(LOCAL_OPEN_KEY);
    state.open = local === 'true';
    state.closedAt = localStorage.getItem(LOCAL_OPEN_KEY + '_closed_at');
    state.loaded = true;
    return { open: state.open, closedAt: state.closedAt };
  }

  function isRegistrationOpen() {
    return state.open;
  }

  var CLOSED_COPY =
    'Les inscriptions au Boxing Center Trophy 20 sont closes. Rendez-vous le samedi 12 décembre à 19 h au Boxing Center de Portet-sur-Garonne.';

  function setSignupLinks(hidden) {
    document.querySelectorAll(
      'a.nav-cta[href="#inscription"], a.nav-cta[href="#licence"], a.nav-cta[href="/#licence"],' +
      'a.btn[href="#licence"], a.btn[href="/#licence"], a.btn[href="#inscription"],' +
      'a.tr-cta[href="#licence"], a.tr-cta[href="/#licence"]'
    ).forEach(function (a) {
      a.hidden = hidden;
    });
  }

  function applyLicenceClosed() {
    var licence = document.getElementById('licence');
    if (!licence) return;
    var cap = licence.querySelector('.g-cap');
    var title = licence.querySelector('.g-title');
    var lead = licence.querySelector('.g-lead');
    if (cap) cap.textContent = 'Inscriptions fermées';
    if (title) title.innerHTML = 'Les inscriptions sont <span class="g-gold">closes</span>';
    if (lead) lead.textContent = CLOSED_COPY;
    var verify = document.getElementById('ficheVerify');
    var choice = document.getElementById('ficheChoice');
    var pay = document.getElementById('fichePay');
    var finishing = (choice && !choice.hidden) || (pay && !pay.hidden);
    if (verify && !finishing) verify.hidden = true;
  }

  function applyLicenceOpen() {
    var licence = document.getElementById('licence');
    if (!licence) return;
    var cap = licence.querySelector('.g-cap');
    var title = licence.querySelector('.g-title');
    var lead = licence.querySelector('.g-lead');
    if (cap) cap.textContent = 'Etape 1';
    if (title) title.innerHTML = 'Je participe aux <span class="g-gold">Trophy</span>';
    if (lead) {
      lead.textContent =
        'Nom, prénom, date de naissance. On regarde si tu as déjà réglé les frais de participation de la saison 2026-2027.';
    }
    var verify = document.getElementById('ficheVerify');
    if (verify) verify.hidden = false;
  }

  function applyClosedUI() {
    applyLicenceClosed();
    setSignupLinks(true);

    var section = document.getElementById('inscription');
    if (!section) return;

    var tag = section.querySelector('.section-tag');
    if (tag) tag.textContent = 'Inscriptions fermées';

    var desc = section.querySelector('.section-desc');
    if (desc) desc.textContent = CLOSED_COPY;

    var steps = section.querySelector('.form-steps');
    var form = document.getElementById('registrationForm');
    var combatWrap = document.getElementById('combatFormWrap');
    var closed = document.getElementById('registrationsClosed');
    var success = document.getElementById('formSuccess');

    if (steps) steps.hidden = true;
    if (form) form.hidden = true;
    if (combatWrap) combatWrap.hidden = false;
    // Inscriptions fermées : plus d'identification ni de paiement de cotisation à l'étape 1
    var idCard = document.getElementById('idCard');
    if (idCard) idCard.hidden = true;
    if (success) success.classList.remove('visible');
    if (closed) closed.hidden = false;
  }

  function applyOpenUI() {
    applyLicenceOpen();
    setSignupLinks(false);

    var section = document.getElementById('inscription');
    if (!section) return;

    var tag = section.querySelector('.section-tag');
    if (tag) tag.textContent = 'Inscriptions ouvertes';

    var desc = section.querySelector('.section-desc');
    if (desc) {
      desc.textContent =
        'Remplis le formulaire ci-dessous pour t\'inscrire au Boxing Center Trophy 20. Boxe anglaise & pieds-poings, samedi 12 décembre à 19 h au Boxing Center de Portet-sur-Garonne.';
    }

    var steps = section.querySelector('.form-steps');
    var form = document.getElementById('registrationForm');
    var closed = document.getElementById('registrationsClosed');

    if (form) form.hidden = false;
    if (closed) closed.hidden = true;
    if (steps) steps.hidden = false;
    var idCard = document.getElementById('idCard');
    if (idCard) idCard.hidden = false;
    if (typeof BT20Inscription !== 'undefined') BT20Inscription.render();
  }

  async function applyRegistrationGateUI() {
    try {
      await fetchRegistrationOpenState();
    } catch (e) {
      state.open = false;
      state.loaded = true;
    }
    if (state.open) applyOpenUI();
    else applyClosedUI();
    return state.open;
  }

  global.BT18RegistrationGate = {
    OPEN_KEY: OPEN_KEY,
    CLOSED_AT_KEY: CLOSED_AT_KEY,
    fetchRegistrationOpenState: fetchRegistrationOpenState,
    isRegistrationOpen: isRegistrationOpen,
    applyRegistrationGateUI: applyRegistrationGateUI,
    applyClosedUI: applyClosedUI,
    applyOpenUI: applyOpenUI,
  };
})(typeof window !== 'undefined' ? window : global);
