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

// 3. Echelle du club
fighters = [];
for (let i = 1; i <= 10; i++) fighters.push({ id: 'f' + i, prenom: 'F' + i });
day = 0;
const history = [];
for (let i = 1; i <= 10; i++) {
  for (let j = i + 1; j <= 10; j++) history.push(bout('f' + i, 'f' + j, 'a_win', 'ud'));
}
const before = TR.computeRankings(fighters, history)[key];
assert.strictEqual(before[1].fighter.id, 'f2', 'f2 est 2e avant le combat');
assert.strictEqual(before[9].fighter.id, 'f10', 'f10 est 10e avant le combat');

// Le 10e bat le 2e : il monte, mais ne prend pas la 2e place.
const afterUD = TR.computeRankings(fighters, history.concat([bout('f10', 'f2', 'a_win', 'ud')]))[key];
assert.strictEqual(rank(afterUD, 'f10'), 5, 'le 10e passe 5e');
assert.strictEqual(rank(afterUD, 'f2'), 6, 'le 2e descend juste en dessous, 6e');

const afterMD = TR.computeRankings(fighters, history.concat([bout('f10', 'f2', 'a_win', 'md')]))[key];
assert.ok(rank(afterMD, 'f10') > rank(afterUD, 'f10'), 'MD fait moins monter que UD');
const afterSD = TR.computeRankings(fighters, history.concat([bout('f10', 'f2', 'a_win', 'sd')]))[key];
assert.ok(rank(afterSD, 'f10') > rank(afterMD, 'f10'), 'SD fait moins monter que MD');

// Le mieux classe gagne : rien ne bouge
const favourite = TR.computeRankings(fighters, history.concat([bout('f2', 'f3', 'a_win', 'ud')]))[key];
assert.strictEqual(rank(favourite, 'f2'), 2);
assert.strictEqual(rank(favourite, 'f3'), 3);

// Le 3e bat le 2e : il prend sa place
const swap = TR.computeRankings(fighters, history.concat([bout('f3', 'f2', 'a_win', 'ud')]))[key];
assert.strictEqual(rank(swap, 'f3'), 2);
assert.strictEqual(rank(swap, 'f2'), 3);

// Battre le 2e rapporte plus que battre le 9e
const vsNinth = TR.computeRankings(fighters, history.concat([bout('f10', 'f9', 'a_win', 'ud')]))[key];
assert.ok(row(afterUD, 'f10').rating > row(vsNinth, 'f10').rating, 'battre le 2e vaut plus que battre le 9e');

// L'ordre de l'echelle survit au retrait d'un compte ferme
const kept = before.filter((r) => r.fighter.id !== 'f1');
TR.rankRows(kept);
assert.strictEqual(kept[0].fighter.id, 'f2');
assert.strictEqual(kept[0].rank, 1);

// 4. Un seul classement par discipline, dans le poids du dernier combat, bilan complet
day = 0;
fighters = ['sasha', 'hugo', 'martin'].map((id) => ({ id: id, prenom: id }));
boards = TR.computeRankings(fighters, [
  bout('hugo', 'sasha', 'draw', null, '-69kg'),
  bout('sasha', 'martin', 'a_win', 'sd', '-64kg')
]);
const in64 = boards['Boxe Anglaise|Homme|-64kg'];
assert.ok(row(in64, 'sasha'), 'Sasha classe en -64');
assert.ok(!boards[key].find((r) => r.fighter.id === 'sasha'), 'Sasha plus classe en -69');
assert.strictEqual(row(in64, 'sasha').record, '1-0-1', 'bilan complet, tous poids');

// 5. Les disciplines restent separees
day = 0;
fighters = [{ id: 'g' }, { id: 'h' }, { id: 'i' }];
boards = TR.computeRankings(fighters, [
  bout('g', 'h', 'a_win', 'ud', '-91kg', 'Pied-Poing'),
  bout('g', 'i', 'b_win', 'ud', '-91kg', 'Boxe Anglaise')
]);
assert.strictEqual(row(boards['Pied-Poing|Homme|-91kg'], 'g').record, '1-0-0');
assert.strictEqual(row(boards['Boxe Anglaise|Homme|-91kg'], 'g').record, '0-1-0');

// 6. P4P (lignes sans echelle) : a la cote, egalite parfaite = meme place
const p4p = TR.rankRows([
  { fighter: { id: 'p' }, w: 1, l: 0, d: 0, ud: 1, rating: 1024 },
  { fighter: { id: 'q' }, w: 1, l: 0, d: 0, ud: 1, rating: 1024 },
  { fighter: { id: 'r' }, w: 0, l: 1, d: 0, ud: 0, rating: 976 }
]);
assert.deepStrictEqual(p4p.map((r) => r.rank), [1, 1, 3]);

// 7. Historique d'un combattant
const fake = bout('a', 'b', 'a_win', 'ud');
assert.strictEqual(TR.fighterBouts('b', [fake], [{ id: 'a' }, { id: 'b' }])[0].outcome, 'D');

console.log('trophyrec-rank.test.js ok - 10e bat 2e : UD -> ' + rank(afterUD, 'f10') + 'e (perdant ' + rank(afterUD, 'f2') + 'e), MD -> ' + rank(afterMD, 'f10') + 'e, SD -> ' + rank(afterSD, 'f10') + 'e');
