const assert = require('assert');
const TR = require('../trophyrec.js');

const key = 'Boxe Anglaise|Homme|-69kg';
const D = 'Débutant';
const I = 'Intermédiaire';
let day = 0;
function bout(a, b, result, method, opts) {
  const o = opts || {};
  day += 1;
  return {
    fighter_a: a,
    fighter_b: b,
    result: result,
    method: method,
    discipline: o.discipline || 'Boxe Anglaise',
    sexe: 'Homme',
    categorie_poids: o.poids || '-69kg',
    niveau_a: o.level || D,
    niveau_b: o.level || D,
    bout_date: '2026-01-' + String(day).padStart(2, '0')
  };
}
const ids = (n) => Array.from({ length: n }, (_, i) => ({ id: 'f' + i, prenom: 'F' + i }));
const rank = (rows, id) => rows.find((r) => r.fighter.id === id).rank;
const row = (rows, id) => rows.find((r) => r.fighter.id === id);

assert.strictEqual(TR.slugify('Jean Dupont'), 'jean-dupont');
assert.strictEqual(TR.methodShort('md'), 'MD');
assert.strictEqual(TR.normLevel('intermediaire'), I);
assert.strictEqual(TR.normLevel('Débutant'), D);
assert.ok(TR.winPoints('ud', D) > TR.winPoints('md', D) && TR.winPoints('md', D) > TR.winPoints('sd', D), 'UD > MD > SD');

// 1. Un nul en intermediaire passe devant une victoire en debutant (meme avec bonus)
day = 0;
let boards = TR.computeRankings(ids(6), [
  bout('f0', 'f1', 'a_win', 'ud'),                 // f0 : victoire debutant
  bout('f2', 'f3', 'draw', null, { level: I }),    // f2 et f3 : nul intermediaire
  bout('f5', 'f4', 'a_win', 'ud'),
  bout('f4', 'f5', 'a_win', 'ud')                  // f4 bat un mieux classe : bonus
]);
let b = boards[key];
assert.ok(rank(b, 'f2') < rank(b, 'f0'), 'nul intermediaire devant victoire debutant');
assert.ok(row(b, 'f2').points > row(b, 'f4').points - TR.winPoints('ud', D), 'un nul inter vaut plus que la meilleure victoire debutant');
assert.ok(TR.drawPoints(I) > TR.winPoints('ud', D) * 1.2, 'nul inter > victoire debutant avec bonus');

// 2. Battre un mieux classe rapporte plus
day = 0;
const strong = TR.computeRankings(ids(4), [bout('f1', 'f2', 'a_win', 'ud'), bout('f0', 'f1', 'a_win', 'ud')])[key];
day = 0;
const weak = TR.computeRankings(ids(4), [bout('f1', 'f2', 'a_win', 'ud'), bout('f0', 'f3', 'a_win', 'ud')])[key];
assert.ok(row(strong, 'f0').points > row(weak, 'f0').points, 'battre un mieux classe vaut plus');

// 3. Le bilan suit : 0-2 derriere 0-1, 0-0-1 devant 0-1
day = 0;
boards = TR.computeRankings(ids(6), [
  bout('f0', 'f1', 'a_win', 'ud'),
  bout('f2', 'f1', 'a_win', 'ud'),
  bout('f3', 'f4', 'draw', null),
  bout('f5', 'f3', 'b_win', 'sd')
]);
b = boards[key];
assert.strictEqual(rank(b, 'f1'), b.length, 'le 0-2 est dernier');
assert.ok(rank(b, 'f4') < rank(b, 'f5'), '0-0-1 devant 0-1');

// 4. Un seul classement par discipline, dans le poids du dernier combat, bilan complet
day = 0;
const people = ['sasha', 'hugo', 'martin'].map((id) => ({ id: id, prenom: id }));
const sashaBouts = [bout('hugo', 'sasha', 'draw', null, { poids: '-69kg' }), bout('sasha', 'martin', 'a_win', 'sd', { poids: '-64kg' })];
boards = TR.computeRankings(people, sashaBouts);
assert.ok(row(boards['Boxe Anglaise|Homme|-64kg'], 'sasha'));
assert.ok(!boards[key].find((r) => r.fighter.id === 'sasha'));
assert.strictEqual(row(boards['Boxe Anglaise|Homme|-64kg'], 'sasha').record, '1-0-1');

// 5. L'admin impose la categorie : Sasha revient en -69 avec tout son bilan
boards = TR.computeRankings(people, sashaBouts, [{ fighter_id: 'sasha', discipline: 'Boxe Anglaise', sexe: 'Homme', categorie_poids: '-69kg' }]);
assert.strictEqual(row(boards[key], 'sasha').record, '1-0-1');
assert.strictEqual(rank(boards[key], 'sasha'), 1, 'Sasha 1-0-1 devant Hugo 0-0-1');
assert.ok(!boards['Boxe Anglaise|Homme|-64kg'].find((r) => r.fighter.id === 'sasha'));

// 6. L'admin impose une place
day = 0;
const four = [bout('f0', 'f1', 'a_win', 'ud'), bout('f2', 'f3', 'a_win', 'sd')];
boards = TR.computeRankings(ids(4), four, [{ fighter_id: 'f3', discipline: 'Boxe Anglaise', sexe: 'Homme', position: 1 }]);
b = boards[key];
assert.strictEqual(rank(b, 'f3'), 1, 'place imposee');
assert.deepStrictEqual(b.map((r) => r.rank), [1, 2, 3, 4]);
// la place tient quand on retire un compte ferme et qu'on renumerote
const kept = b.filter((r) => r.fighter.id !== 'f0');
TR.rankRows(kept);
assert.strictEqual(kept[0].fighter.id, 'f3');

// 7. Les disciplines restent separees
day = 0;
boards = TR.computeRankings(ids(3), [
  bout('f0', 'f1', 'a_win', 'ud', { poids: '-91kg', discipline: 'Pied-Poing' }),
  bout('f0', 'f2', 'b_win', 'ud', { poids: '-91kg' })
]);
assert.strictEqual(row(boards['Pied-Poing|Homme|-91kg'], 'f0').record, '1-0-0');
assert.strictEqual(row(boards['Boxe Anglaise|Homme|-91kg'], 'f0').record, '0-1-0');

// 8. Egalite parfaite : meme place
day = 0;
boards = TR.computeRankings(ids(4), [bout('f0', 'f1', 'a_win', 'ud'), bout('f2', 'f3', 'a_win', 'ud')]);
assert.strictEqual(rank(boards[key], 'f0'), 1);
assert.strictEqual(rank(boards[key], 'f2'), 1);
assert.strictEqual(rank(boards[key], 'f1'), 3);

// 9. Historique d'un combattant
const fake = bout('a', 'b', 'a_win', 'ud');
assert.strictEqual(TR.fighterBouts('b', [fake], [{ id: 'a' }, { id: 'b' }])[0].outcome, 'D');

console.log('trophyrec-rank.test.js ok');
