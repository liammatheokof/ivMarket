import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, rowsToRecords, toCsv } from '../src/lib/spreadsheet.ts';

test('toCsv — échappe virgules, guillemets et retours à la ligne', () => {
  const csv = toCsv([
    { SKU: 'ACC-1', Nom: 'Chargeur, rapide "Turbo"', Note: 'ligne1\nligne2', Prix: 7500 },
    { SKU: 'ACC-2', Nom: 'Câble', Note: '', Prix: 1500 },
  ]);
  const lines = csv.split('\r\n');
  assert.equal(lines[0], 'SKU,Nom,Note,Prix');
  assert.equal(lines[1], 'ACC-1,"Chargeur, rapide ""Turbo""","ligne1\nligne2",7500');
  assert.equal(lines[2], 'ACC-2,Câble,,1500');
});

test('toCsv — tableau vide donne une chaîne vide', () => {
  assert.equal(toCsv([]), '');
});

test('parseCsv — virgule, champs entre guillemets et BOM UTF-8', () => {
  const text = '\uFEFFSKU,Nom,PrixPublicXOF\r\nACC-1,"Support, magnétique",7500\r\nACC-2,"Écran 27 pouces",85000\r\n';
  const rows = parseCsv(text);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], { SKU: 'ACC-1', Nom: 'Support, magnétique', PrixPublicXOF: '7500' });
  assert.equal(rows[1].Nom, 'Écran 27 pouces');
  // Guillemets doublés à l'intérieur d'un champ entre guillemets
  assert.deepEqual(parseCsv('A,B\n"x ""y"" z",2'), [{ A: 'x "y" z', B: '2' }]);
});

test('parseCsv — point-virgule (format Excel français)', () => {
  const rows = parseCsv('SKU;Nom;PrixPublicXOF\nACC-9;Sérum visage;12500\n');
  assert.deepEqual(rows, [{ SKU: 'ACC-9', Nom: 'Sérum visage', PrixPublicXOF: '12500' }]);
});

test('parseCsv — aller-retour avec toCsv', () => {
  const original = [
    { SKU: 'A,1', Nom: 'Produit "test"', Description: 'a;b\nc', Statut: 'DRAFT' },
    { SKU: 'A2', Nom: 'Simple', Description: '', Statut: 'PUBLISHED' },
  ];
  assert.deepEqual(parseCsv(toCsv(original)), original);
});

test('parseCsv — entrée vide ou uniquement des en-têtes', () => {
  assert.deepEqual(parseCsv(''), []);
  assert.deepEqual(parseCsv('SKU,Nom\n'), []);
});

test('rowsToRecords — null devient chaîne vide, dates en ISO, nombres conservés', () => {
  const records = rowsToRecords([
    ['SKU', 'Nom', 'PrixPublicXOF', 'VerifieLe'],
    ['ACC-1', null, 7500, new Date('2026-12-23T00:00:00.000Z')],
  ]);
  assert.equal(records.length, 1);
  assert.deepEqual(records[0], {
    SKU: 'ACC-1',
    Nom: '',
    PrixPublicXOF: 7500,
    VerifieLe: '2026-12-23T00:00:00.000Z',
  });
});

test('rowsToRecords — feuille vide', () => {
  assert.deepEqual(rowsToRecords([]), []);
});
