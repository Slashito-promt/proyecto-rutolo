import type {
  AnalyzedItem,
  DependenciaDetalle,
  EstadoEfectivo,
  InventoryAlert,
  InventoryAnalysisResult,
  InventoryItemRaw,
  InventorySummary,
} from '../types/inventory';

const EXTREME_COST_THRESHOLD = 100000;

function isValidNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Construye el grafo inverso de dependencias:
 * dado un ID de insumo/componente, devuelve qué artículos dependen directamente de él.
 */
function buildReverseGraph(items: InventoryItemRaw[]): Map<string, Set<string>> {
  const reverse = new Map<string, Set<string>>();
  for (const item of items) {
    for (const dep of item.dependencias ?? []) {
      if (!reverse.has(dep.id)) {
        reverse.set(dep.id, new Set());
      }
      reverse.get(dep.id)!.add(item.id);
    }
  }
  return reverse;
}

/**
 * Obtiene todos los artículos afectados transitivamente si falla el artículo `startId`.
 */
function getTransitiveImpacted(
  startId: string,
  reverseGraph: Map<string, Set<string>>
): string[] {
  const visited = new Set<string>();
  const queue: string[] = [...(reverseGraph.get(startId) ?? [])];

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current === startId || visited.has(current)) continue;
    visited.add(current);
    for (const next of reverseGraph.get(current) ?? []) {
      if (!visited.has(next) && next !== startId) {
        queue.push(next);
      }
    }
  }

  return Array.from(visited);
}

/**
 * Analiza el inventario completo aplicando las reglas de negocio de la Etapa 1:
 * disponibilidad efectiva, escasez, costos acumulados, ciclos, faltantes e impacto.
 */
export function analyzeInventory(rawItems: InventoryItemRaw[]): InventoryAnalysisResult {
  const rawById = new Map<string, InventoryItemRaw>();
  for (const item of rawItems) {
    rawById.set(item.id, item);
  }

  const reverseGraph = buildReverseGraph(rawItems);

  // Cache de resultados de análisis de grafo por ID para evitar recalcular en DAGs
  const costMemo = new Map<string, number | null>();
  const statusMemo = new Map<string, EstadoEfectivo>();

  function detectCyclesFrom(
    currentId: string,
    visiting: Set<string>,
    path: string[],
    foundCycles: string[][]
  ): void {
    const item = rawById.get(currentId);
    if (!item) return;

    visiting.add(currentId);
    path.push(currentId);

    for (const dep of item.dependencias ?? []) {
      if (visiting.has(dep.id)) {
        const startIdx = path.indexOf(dep.id);
        if (startIdx !== -1) {
          foundCycles.push([...path.slice(startIdx), dep.id]);
        }
      } else if (rawById.has(dep.id)) {
        detectCyclesFrom(dep.id, visiting, path, foundCycles);
      }
    }

    path.pop();
    visiting.delete(currentId);
  }

  function computeAccumulatedCost(
    itemId: string,
    visiting: Set<string>
  ): number | null {
    if (visiting.has(itemId)) return null; // Ciclo: cortar recursión
    if (costMemo.has(itemId)) return costMemo.get(itemId)!;

    const item = rawById.get(itemId);
    if (!item) return null;

    const ownCost =
      isValidNumber(item.costoUnitario) && item.costoUnitario >= 0
        ? item.costoUnitario
        : null;

    const deps = item.dependencias ?? [];
    if (deps.length === 0) {
      costMemo.set(itemId, ownCost);
      return ownCost;
    }

    visiting.add(itemId);
    let depsTotal = 0;
    let hasValidDep = false;

    for (const dep of deps) {
      if (!rawById.has(dep.id) || visiting.has(dep.id)) {
        continue;
      }
      const qty = isValidNumber(dep.cantidad) && dep.cantidad > 0 ? dep.cantidad : 1;
      const depCost = computeAccumulatedCost(dep.id, visiting);
      if (depCost !== null) {
        depsTotal += depCost * qty;
        hasValidDep = true;
      }
    }

    visiting.delete(itemId);

    // Los artículos individuales/insumos suman su propio costo base + dependencias requeridas;
    // los kits/compuestos calculan su costo acumulado a partir de sus componentes.
    const isIndividual = item.tipo === 'individual' || item.tipo === 'insumo';
    let result: number | null = null;
    if (isIndividual) {
      if (ownCost !== null || hasValidDep) {
        result = Number(((ownCost ?? 0) + depsTotal).toFixed(2));
      }
    } else {
      result = hasValidDep ? Number(depsTotal.toFixed(2)) : ownCost;
    }

    costMemo.set(itemId, result);
    return result;
  }

  function computeEffectiveStatus(
    itemId: string,
    visiting: Set<string>
  ): EstadoEfectivo {
    if (statusMemo.has(itemId)) return statusMemo.get(itemId)!;
    if (visiting.has(itemId)) return 'bloqueado_dependencia';

    const item = rawById.get(itemId);
    if (!item) return 'bloqueado_dependencia';

    if (!isValidNumber(item.stockDisponible) || item.stockDisponible < 0) {
      statusMemo.set(itemId, 'dato_invalido');
      return 'dato_invalido';
    }

    if (item.stockDisponible === 0) {
      statusMemo.set(itemId, 'sin_stock');
      return 'sin_stock';
    }

    visiting.add(itemId);
    let blockedByDep = false;

    for (const dep of item.dependencias ?? []) {
      const obligatorio = dep.obligatorio !== false;
      const target = rawById.get(dep.id);

      if (!target) {
        if (obligatorio) blockedByDep = true;
        continue;
      }

      if (visiting.has(dep.id)) {
        blockedByDep = true;
        continue;
      }

      const depStatus = computeEffectiveStatus(dep.id, visiting);
      const qtyNeeded = isValidNumber(dep.cantidad) && dep.cantidad > 0 ? dep.cantidad : 1;

      if (
        obligatorio &&
        (depStatus === 'sin_stock' ||
          depStatus === 'bloqueado_dependencia' ||
          depStatus === 'dato_invalido' ||
          target.stockDisponible < qtyNeeded)
      ) {
        blockedByDep = true;
      }
    }

    visiting.delete(itemId);

    if (blockedByDep) {
      statusMemo.set(itemId, 'bloqueado_dependencia');
      return 'bloqueado_dependencia';
    }

    if (
      isValidNumber(item.stockMinimo) &&
      item.stockMinimo >= 0 &&
      item.stockDisponible < item.stockMinimo
    ) {
      statusMemo.set(itemId, 'bajo_stock');
      return 'bajo_stock';
    }

    statusMemo.set(itemId, 'disponible');
    return 'disponible';
  }

  const analyzedItems: AnalyzedItem[] = rawItems.map((item) => {
    const alerts: InventoryAlert[] = [];
    const cycles: string[][] = [];
    detectCyclesFrom(item.id, new Set(), [], cycles);

    const estadoEfectivo = computeEffectiveStatus(item.id, new Set());
    const hasDeps = (item.dependencias ?? []).length > 0;

    const costoIndividual =
      isValidNumber(item.costoUnitario) && item.costoUnitario >= 0
        ? item.costoUnitario
        : null;

    const costoAcumulado = hasDeps
      ? computeAccumulatedCost(item.id, new Set())
      : costoIndividual;

    const costoEfectivo = costoAcumulado ?? costoIndividual ?? 0;

    const diferenciaCosto =
      hasDeps && costoIndividual !== null && costoAcumulado !== null
        ? Number((costoIndividual - costoAcumulado).toFixed(2))
        : null;

    const missingDeps: string[] = [];
    const depsDetalle: DependenciaDetalle[] = (item.dependencias ?? []).map((dep) => {
      const target = rawById.get(dep.id);
      const obligatorio = dep.obligatorio !== false;
      const isCircular = cycles.some((c) => c.includes(dep.id));

      if (!target) {
        missingDeps.push(dep.id);
        return {
          id: dep.id,
          nombre: 'Artículo inexistente',
          cantidad: dep.cantidad,
          obligatorio,
          existe: false,
          stockDisponible: null,
          esCircular: false,
        };
      }

      return {
        id: target.id,
        nombre: target.nombre,
        cantidad: dep.cantidad,
        obligatorio,
        existe: true,
        stockDisponible: target.stockDisponible,
        estadoEfectivo: computeEffectiveStatus(target.id, new Set()),
        esCircular: isCircular,
      };
    });

    // Generar alertas de negocio
    if (!isValidNumber(item.stockDisponible) || item.stockDisponible < 0) {
      alerts.push({
        code: 'INVALID_STOCK',
        severity: 'critical',
        message: `Stock inválido (${item.stockDisponible}). Requiere corrección inmediata.`,
      });
    } else if (item.stockDisponible === 0) {
      alerts.push({
        code: 'OUT_OF_STOCK',
        severity: 'critical',
        message: 'Sin stock disponible (0 unidades).',
      });
    } else if (estadoEfectivo === 'bajo_stock') {
      alerts.push({
        code: 'LOW_STOCK',
        severity: 'warning',
        message: `Stock bajo mínimo (${item.stockDisponible} / mín. ${item.stockMinimo}).`,
      });
    }

    if (isValidNumber(item.costoUnitario) && item.costoUnitario < 0) {
      alerts.push({
        code: 'NEGATIVE_COST',
        severity: 'critical',
        message: `Costo unitario negativo (${item.costoUnitario}).`,
      });
    } else if (item.costoUnitario === 0) {
      alerts.push({
        code: 'ZERO_COST',
        severity: 'warning',
        message: 'Costo unitario igual a 0.',
      });
    } else if (isValidNumber(item.costoUnitario) && item.costoUnitario >= EXTREME_COST_THRESHOLD) {
      alerts.push({
        code: 'EXTREME_COST',
        severity: 'info',
        message: `Costo extremo detectado ($${item.costoUnitario.toLocaleString('es-CL')}).`,
      });
    }

    if (missingDeps.length > 0) {
      alerts.push({
        code: 'MISSING_DEPENDENCY',
        severity: 'critical',
        message: `Dependencias inexistentes: ${missingDeps.join(', ')}.`,
      });
    }

    if (cycles.length > 0) {
      alerts.push({
        code: 'CIRCULAR_DEPENDENCY',
        severity: 'critical',
        message: `Dependencia circular detectada (${cycles[0].join(' → ')}).`,
      });
    }

    // Herencia de alerta de escasez desde insumos
    const lowStockDeps = depsDetalle.filter((d) => d.estadoEfectivo === 'bajo_stock');
    if (lowStockDeps.length > 0) {
      alerts.push({
        code: 'DEP_LOW_STOCK',
        severity: 'warning',
        message: `Insumo(s) en escasez: ${lowStockDeps.map((d) => d.id).join(', ')}.`,
      });
    }

    if (estadoEfectivo === 'bloqueado_dependencia' && missingDeps.length === 0 && cycles.length === 0) {
      const failingDeps = depsDetalle
        .filter((d) => d.obligatorio && d.estadoEfectivo !== 'disponible' && d.estadoEfectivo !== 'bajo_stock')
        .map((d) => d.id);
      alerts.push({
        code: 'BLOCKED_BY_DEP',
        severity: 'critical',
        message: `Bloqueado por disponibilidad insuficiente en: ${failingDeps.join(', ')}.`,
      });
    }

    const estadoInconsistente =
      (item.estadoDeclarado === 'disponible' &&
        (estadoEfectivo === 'sin_stock' ||
          estadoEfectivo === 'bloqueado_dependencia' ||
          estadoEfectivo === 'dato_invalido')) ||
      (item.estadoDeclarado === 'agotado' && item.stockDisponible > 0);

    if (estadoInconsistente) {
      alerts.push({
        code: 'STATUS_MISMATCH',
        severity: 'warning',
        message: `Estado declarado "${item.estadoDeclarado}" no coincide con estado real "${estadoEfectivo}".`,
      });
    }

    const esRegistroIncompleto =
      !item.descripcion ||
      !item.categoria ||
      item.stockMinimo === undefined ||
      item.stockMinimo === null ||
      item.costoUnitario === undefined ||
      item.costoUnitario === null ||
      !item.estadoDeclarado;

    if (esRegistroIncompleto) {
      alerts.push({
        code: 'INCOMPLETE_RECORD',
        severity: 'info',
        message: 'Registro con campos opcionales faltantes.',
      });
    }

    const impactadosDirectos = Array.from(reverseGraph.get(item.id) ?? []);
    const impactadosTransitivos = getTransitiveImpacted(item.id, reverseGraph);

    return {
      ...item,
      categoriaDisplay: item.categoria?.trim() || 'Sin categoría',
      descripcionDisplay: item.descripcion?.trim() || 'Sin descripción registrada.',
      estadoEfectivo,
      estadoInconsistente,
      costoIndividual,
      costoAcumulado,
      costoEfectivo,
      diferenciaCosto,
      dependenciasFaltantes: missingDeps,
      dependenciasCirculares: cycles,
      dependenciasDetalle: depsDetalle,
      impactadosDirectos,
      impactadosTransitivos,
      esRegistroIncompleto,
      alerts,
    };
  });

  const byId: Record<string, AnalyzedItem> = {};
  const categoriaSet = new Set<string>();

  for (const item of analyzedItems) {
    byId[item.id] = item;
    categoriaSet.add(item.categoriaDisplay);
  }

  const summary: InventorySummary = {
    totalArticulos: analyzedItems.length,
    disponibles: analyzedItems.filter((i) => i.estadoEfectivo === 'disponible').length,
    bajoStock: analyzedItems.filter((i) => i.estadoEfectivo === 'bajo_stock').length,
    sinStock: analyzedItems.filter((i) => i.estadoEfectivo === 'sin_stock').length,
    bloqueados: analyzedItems.filter((i) => i.estadoEfectivo === 'bloqueado_dependencia').length,
    datosInvalidos: analyzedItems.filter((i) => i.estadoEfectivo === 'dato_invalido').length,
    conCiclos: analyzedItems.filter((i) => i.dependenciasCirculares.length > 0).length,
    conDependenciasFaltantes: analyzedItems.filter((i) => i.dependenciasFaltantes.length > 0).length,
    incompletos: analyzedItems.filter((i) => i.esRegistroIncompleto).length,
    valorTotalInventario: Number(
      analyzedItems
        .reduce((acc, item) => {
          const stock = isValidNumber(item.stockDisponible) && item.stockDisponible > 0 ? item.stockDisponible : 0;
          return acc + stock * item.costoEfectivo;
        }, 0)
        .toFixed(2)
    ),
  };

  return {
    items: analyzedItems,
    byId,
    summary,
    categorias: Array.from(categoriaSet).sort((a, b) => a.localeCompare(b, 'es')),
  };
}
