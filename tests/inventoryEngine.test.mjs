import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyzeInventory } from '../src/lib/inventoryEngine.ts';

const rawInventory = JSON.parse(
  readFileSync(new URL('../src/data/inventory.json', import.meta.url), 'utf8')
);

test('analiza al menos 20 artículos y genera resumen consistente', () => {
  const res = analyzeInventory(rawInventory);
  assert.ok(res.items.length >= 20, 'Debe haber al menos 20 artículos');
  assert.equal(res.summary.totalArticulos, res.items.length);
  const sumEstados =
    res.summary.disponibles +
    res.summary.bajoStock +
    res.summary.sinStock +
    res.summary.bloqueados +
    res.summary.datosInvalidos;
  assert.equal(sumEstados, res.summary.totalArticulos);
});

test('detecta stock bajo mínimo y propagación de impacto transitivo', () => {
  const res = analyzeInventory(rawInventory);
  const ins002 = res.byId['INS-002'];
  assert.equal(ins002.estadoEfectivo, 'bajo_stock');
  assert.ok(ins002.impactadosDirectos.includes('KIT-016'));

  const ins003 = res.byId['INS-003'];
  assert.equal(ins003.estadoEfectivo, 'sin_stock');
  assert.deepEqual(ins003.impactadosTransitivos.sort(), ['IND-009', 'KIT-017', 'KIT-019']);
});

test('calcula costos acumulados recursivos correctamente para compuestos y kits', () => {
  const res = analyzeInventory(rawInventory);
  assert.equal(res.byId['IND-007'].costoAcumulado, 338);
  assert.equal(res.byId['CMP-012'].costoAcumulado, 463);
  assert.equal(res.byId['KIT-016'].costoAcumulado, 147.2);
  assert.equal(res.byId['KIT-020'].costoAcumulado, 801);
});

test('detecta dependencias faltantes, ciclos y datos inválidos sin entrar en bucle', () => {
  const res = analyzeInventory(rawInventory);

  const cmp013 = res.byId['CMP-013'];
  assert.equal(cmp013.estadoEfectivo, 'bloqueado_dependencia');
  assert.deepEqual(cmp013.dependenciasFaltantes, ['INS-999']);

  const cmp014 = res.byId['CMP-014'];
  assert.equal(cmp014.estadoEfectivo, 'bloqueado_dependencia');
  assert.ok(cmp014.dependenciasCirculares.length > 0);

  const ins005 = res.byId['INS-005'];
  assert.equal(ins005.estadoEfectivo, 'dato_invalido');
  assert.ok(ins005.alerts.some((a) => a.code === 'INVALID_STOCK'));
});

test('soporta inserción dinámica de nuevos artículos problemáticos (prueba de exigencia)', () => {
  const extended = [
    ...rawInventory,
    {
      id: 'KIT-NEW-1',
      nombre: 'Kit Prueba Dependencia Rota',
      tipo: 'kit',
      stockDisponible: 5,
      stockMinimo: 2,
      dependencias: [{ id: 'NO-EXISTE-777', cantidad: 1, obligatorio: true }],
    },
    {
      id: 'KIT-NEW-2',
      nombre: 'Kit Ciclo Triple A',
      tipo: 'kit',
      stockDisponible: 3,
      dependencias: [{ id: 'CMP-014', cantidad: 1, obligatorio: true }],
    },
  ];

  const res = analyzeInventory(extended);
  assert.equal(res.byId['KIT-NEW-1'].estadoEfectivo, 'bloqueado_dependencia');
  assert.deepEqual(res.byId['KIT-NEW-1'].dependenciasFaltantes, ['NO-EXISTE-777']);
  assert.equal(res.byId['KIT-NEW-2'].estadoEfectivo, 'bloqueado_dependencia');
  assert.ok(res.byId['KIT-NEW-2'].dependenciasCirculares.length > 0);
});
