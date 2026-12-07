/**
 * Dépôt du certificat médical (accueil + espace participant).
 * Le fichier part vers /api/trophyrec/accounts (action certificat_upload) et finit dans le stockage
 * privé « certificats », rattaché à la fiche TrophyRec. Les photos trop lourdes sont réduites ici.
 */
(function (global) {
  'use strict';

  var API = '/api/trophyrec/accounts';
  var MAX = 3 * 1024 * 1024;
  var TYPES = /^(application\/pdf|image\/(jpeg|png|webp|heic|heif))$/;

  function readAsDataUrl(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result || '')); };
      r.onerror = function () { reject(new Error('Lecture du fichier impossible')); };
      r.readAsDataURL(blob);
    });
  }

  /* Photo trop lourde : on la redimensionne en JPEG (2200 px max), lisible pour l'équipe. */
  function shrinkImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var scale = Math.min(1, 2200 / Math.max(img.naturalWidth, img.naturalHeight));
        var c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * scale);
        c.height = Math.round(img.naturalHeight * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        var q = 0.85;
        (function attempt() {
          c.toBlob(function (blob) {
            if (!blob) return reject(new Error('Image illisible'));
            if (blob.size <= MAX || q < 0.45) return resolve(blob);
            q -= 0.15;
            attempt();
          }, 'image/jpeg', q);
        })();
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('Image illisible : envoie un PDF ou une photo JPG.')); };
      img.src = url;
    });
  }

  async function prepare(file) {
    if (!file) throw new Error('Choisis un fichier.');
    var type = file.type || '';
    if (!TYPES.test(type) && !/\.(pdf|jpe?g|png|webp|heic|heif)$/i.test(file.name || '')) {
      throw new Error('Format non accepté : PDF, JPG, PNG, WEBP ou HEIC.');
    }
    if (file.size <= MAX) return file;
    if (/^image\/(jpeg|png|webp)$/.test(type)) return shrinkImage(file);
    throw new Error('Fichier trop lourd (3 Mo maximum).');
  }

  /**
   * auth : { token } (jeton d'inscription) ou { accessToken } (session espace participant).
   * Renvoie la réponse de l'API ({ ok, certificat_name, certificat_at }) ou lève une erreur lisible.
   */
  async function upload(file, auth) {
    var blob = await prepare(file);
    var dataUrl = await readAsDataUrl(blob);
    var headers = { 'Content-Type': 'application/json' };
    if (auth && auth.accessToken) headers.Authorization = 'Bearer ' + auth.accessToken;
    var res = await fetch(API, {
      method: 'POST',
      headers: headers,
      body: JSON.stringify({
        action: 'certificat_upload',
        token: auth && auth.token,
        name: file.name || 'certificat',
        data: dataUrl
      })
    });
    var body = await res.json().catch(function () { return {}; });
    if (!res.ok || !body.ok) {
      var err = new Error(body.error || (res.status === 413 ? 'Fichier trop lourd (3 Mo maximum).' : 'Envoi impossible. Réessaie.'));
      err.expired = !!body.expired;
      throw err;
    }
    return body;
  }

  function fmtDate(iso) {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
    } catch (e) { return ''; }
  }

  global.BT20Certificat = { upload: upload, fmtDate: fmtDate, MAX: MAX };
})(typeof window !== 'undefined' ? window : this);
