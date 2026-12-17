const assert = require('assert');
const TR = require('../trophyrec.js');

const key = 'Boxe Anglaise|Homme|-69kg';
let day = 0;
function bout(a, b, result, method, poids, discipline) {
  day += 1;
  return {
    fighter_a: a,
    fighter_b: b,
    result: result,
    method: method,
    discipline: discipline || 'Boxe Anglaise',
    sexe: 'Homme',
    categorie_poids: poids || '-69kg',
    bout_date: '2026-01-' + String(day).padStart(2, '0')
  };
}
const rank = (rows, id) => rows.find((r) => r.fighter.id === id).rank;
const row = (rows, id) => rows.find((r) => r.fighter.id === id);

assert.strictEqual(TR.slugify('Jean Dupont'), 'jean-dupont');
assert.strictEqual(TR.methodShort('md'), 'MD');
assert.ok(TR.winPoints('ud') > TR.winPoints('md') && TR.winPoints('md') > TR.winPoints('sd'), 'UD > MD > SD');

// 1. Bilan et cote
let fighters = [{ id: 'a', prenom: 'Ada' }, { id: 'b', prenom: 'Ben' }, { id: 'c', prenom: 'Cam' }];
let boards = TR.computeRankings(fighters, [bout('a', 'b', 'a_win', 'ud'), bout('a', 'c', 'draw', null)]);
assert.strictEqual(boards[key][0].fighter.id, 'a');
assert.strictEqual(boards[key][0].record, '1-0-1');
assert.ok(boards[key][0].points > TR.START_RATING);

// 2. Unanime rapporte plus que majoritaire, plus que partagee
function gain(method) {
  const r = TR.computeRankings([{ id: 'x' }, { id: 'y' }], [bout('x', 'y', 'a_win', method)]);
  return row(r[key], 'x').rating - TR.START_RATING;
}
assert.ok(gain('ud') > gain('md') && gain('md') > gain('sd'), 'UD > MD > SD en points gagnes');

// 3. L'ordre d'arrivee ne compte pas : un 0-2 est toujours derriere un 1-0 ou un 0-0-1
day = 0;
fighters = ['p', 'q', 'r', 's', 't', 'u'].map((id) => ({ id: id, prenom: id }));
boards = TR.computeRankings(fighters, [
  bout('p', 'q', 'a_win', 'ud'),
  bout('r', 'q', 'a_win', 'ud'),
  bout('s', 't', 'draw', null),
  bout('u', 's', 'b_win', 'sd')
]);
const b69 = boards[key];
assert.strictEqual(row(b69, 'q').record, '0-2-0');
assert.strictEqual(rank(b69, 'q'), b69.length, 'le 0-2 est dernier');
assert.ok(rank(b69, 's') < rank(b69, 't'), '1-0-1 devant 0-0-1');
assert.ok(rank(b69, 't') < rank(b69, 'u'), '0-0-1 devant 0-1');

// 4. Un seul classement par discipline, dans le poids du dernier combat, bilan complet
day = 0;
fighters = ['sasha', 'hugo', 'martin'].map((id) => ({ id: id, prenom: id }));
boards = TR.computeRankings(fighters, [
  bout('hugo', 'sasha', 'draw', null, '-69kg'),
  bout('sasha', 'martin', 'a_win', 'sd', '-64kg')
]);
const in64 = boards['Boxe Anglaise|Homme|-64kg'];
const in69 = boards[key];
assert.ok(row(in64, 'sasha'), 'Sasha classe en -64');
assert.ok(!in69.find((r) => r.fighter.id === 'sasha'), 'Sasha plus classe en -69');
assert.strictEqual(row(in64, 'sasha').record, '1-0-1', 'bilan complet, tous poids');
assert.strictEqual(rank(in64, 'sasha'), 1);

// 5. Les disciplines restent separees
day = 0;
fighters = [{ id: 'g' }, { id: 'h' }, { id: 'i' }];
boards = TR.computeRankings(fighters, [
  bout('g', 'h', 'a_win', 'ud', '-91kg', 'Pied-Poing'),
  bout('g', 'i', 'b_win', 'ud', '-91kg', 'Boxe Anglaise')
]);
assert.strictEqual(row(boards['Pied-Poing|Homme|-91kg'], 'g').record, '1-0-0');
assert.strictEqual(row(boards['Boxe Anglaise|Homme|-91kg'], 'g').record, '0-1-0');

// 6. Egalite parfaite : meme place
day = 0;
fighters = [{ id: 'j' }, { id: 'k' }, { id: 'l' }, { id: 'm' }];
boards = TR.computeRankings(fighters, [bout('j', 'k', 'a_win', 'ud'), bout('l', 'm', 'a_win', 'ud')]);
assert.strictEqual(rank(boards[key], 'j'), 1);
assert.strictEqual(rank(boards[key], 'l'), 1);
assert.strictEqual(rank(boards[key], 'k'), 3);

// 7. Battre plus fort rapporte plus
day = 0;
fighters = [{ id: 'n' }, { id: 'o' }, { id: 'v' }, { id: 'w' }];
const strong = TR.computeRankings(fighters, [bout('o', 'v', 'a_win', 'ud'), bout('n', 'o', 'a_win', 'ud')])[key];
day = 0;
const weak = TR.computeRankings(fighters, [bout('o', 'v', 'a_win', 'ud'), bout('n', 'v', 'a_win', 'ud')])[key];
assert.ok(row(strong, 'n').rating > row(weak, 'n').rating, 'battre un mieux cote vaut plus');

// 8. Historique d'un combattant
const fake = bout('a', 'b', 'a_win', 'ud');
assert.strictEqual(TR.fighterBouts('b', [fake], [{ id: 'a' }, { id: 'b' }])[0].outcome, 'D');

console.log('trophyrec-rank.test.js ok');
