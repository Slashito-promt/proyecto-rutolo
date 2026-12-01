# BITACORA-IA.md — Consola Inteligente de Inventario y Dependencias

Este documento registra el proceso de trabajo por etapas para el desarrollo de la consola de inventario y análisis de dependencias con **Astro** y **Tailwind CSS v4.3**.

---

## Etapa 0: Preparación del entorno y herramientas

- **Stack verificado en el equipo:** Node.js `v26.13.0`, npm `12.2.1`.
- **Skills de referencia recopilados:**
  - `astrolicious/agent-skills@astro` (estructura Astro, CLI, páginas, componentes y build estático).
  - `existential-birds/beagle@tailwind-v4` (configuración CSS-first con `@tailwindcss/vite` y `@import "tailwindcss";`).
- **Configuración inicial:**
  - Plantilla Astro minimal con TypeScript `strict`.
  - Integración oficial de Tailwind CSS `^4.3.5` mediante `@tailwindcss/vite` en `astro.config.mjs` y `src/styles/global.css`.
  - Verificación de compilación inicial con `npm run build` sin errores.

---

## Etapa 1: Definición de reglas de negocio

### Prompt / Instrucción utilizada
> Definición de 4 criterios base para determinar disponibilidad efectiva, escasez (stock bajo mínimo), costos individuales/acumulados y comportamiento de dependencias (faltantes, circulares e impacto) antes de generar datos o código.

### Reglas aprobadas
1. **Disponibilidad efectiva:**
   - Artículo individual: **Disponible** si `stockDisponible > 0`; **Sin stock** si `stockDisponible === 0`; **Dato inválido** si `stockDisponible < 0` o no es numérico.
   - Kit / artículo compuesto: su disponibilidad real depende de su propio stock **y** de que todas sus dependencias existan, no presenten ciclos y tengan stock suficiente (`>= cantidad`). Si falla una dependencia, el artículo queda **Bloqueado por dependencia**.
2. **Escasez (stock bajo mínimo):**
   - Alerta de **Stock bajo** cuando `0 < stockDisponible < stockMinimo`.
   - Si `stockMinimo` no está definido, se registra advertencia de **registro incompleto**.
   - Los kits/compuestos heredan alerta de escasez si alguno de sus insumos está en stock bajo.
3. **Costos individuales y acumulados:**
   - Individual: usa `costoUnitario` (marcando anomalía si falta, es `<= 0` o extremo).
   - Kit / compuesto: suma recursiva de `costoEfectivo(dependencia) * cantidad`, evitando bucles infinitos ante ciclos y excluyendo dependencias inexistentes con alerta. Si el kit declara un `costoUnitario` propio, se comparan ambos valores.
4. **Dependencias e impacto:**
   - **Dependencia faltante:** ID referenciado inexistente en el inventario.
   - **Dependencia circular:** ciclo detectado mediante recorrido DFS con pila de ruta activa (`A -> B -> A`).
   - **Análisis de impacto:** grafo inverso que determina qué artículos y kits quedan afectados (directa o transitivamente) cuando un insumo falla o queda sin stock.

### Revisión crítica y decisiones técnicas
- Se decidió distinguir entre `estadoDeclarado` (lo que viene en el JSON) y `estadoEfectivo` (lo calculado por las reglas) para detectar inconsistencias reales en la data (por ejemplo, un artículo marcado como `"disponible"` en el JSON pero con `stockDisponible: 0` o dependencias rotas).

---

## Etapa 2: Modelado y generación de datos (`src/data/inventory.json`)

### Prompt / Instrucción utilizada
> Diseñar una estructura TypeScript (`src/types/inventory.ts`) y generar un archivo JSON (`src/data/inventory.json`) con 24 artículos (mínimo 20) que representen insumos, artículos individuales, compuestos y kits, incluyendo todos los escenarios problemáticos requeridos.

### Cobertura de casos en `src/data/inventory.json`
- **Total de artículos:** 24 registros (`INS-*`, `IND-*`, `CMP-*`, `KIT-*`).
- **Artículos sin stock (`stockDisponible === 0`):** `INS-003`, `IND-009`.
- **Cantidades negativas o valores inválidos:** `INS-005` (`stockDisponible: -4`), `KIT-023` (`costoUnitario: -25.0`), `IND-022` (`costoUnitario: 0`).
- **Dependencias inexistentes:** `CMP-013` referencia `INS-999`; `KIT-023` referencia `INS-404`.
- **Dependencias circulares:** `CMP-014` ↔ `CMP-015`.
- **Kits con insumos faltantes o sin stock:** `KIT-017` y `KIT-019` dependen de `INS-003` (stock 0) / `IND-009` (stock 0); `KIT-023` depende de `INS-005` (negativo) y `INS-404` (inexistente).
- **Costos extremos:** `IND-021` (`9999999.99`).
- **Descripciones extensas:** `IND-011` (descripción larga de 400+ caracteres).
- **Registros sin información opcional:** `INS-005` (sin `descripcion`), `IND-010` (sin `descripcion` ni `stockMinimo`), `IND-022` (sin `descripcion` ni `stockMinimo`), `KIT-017` (sin `costoUnitario`), `INS-024` (sin `categoria` ni `estadoDeclarado`).

### Errores detectados / Correcciones
- *(Se irá completando conforme avancemos en las etapas 3, 4 y 5).*


---

## Etapa 3: Desarrollo de la lógica de negocio (`src/lib/inventoryEngine.ts`)

### Prompt / Instrucción utilizada
> Implementar el motor de análisis de inventario en TypeScript que procese `inventory.json`, calcule disponibilidad efectiva, escasez, costos individuales y acumulados recursivos, detecte dependencias faltantes y circulares mediante DFS, construya el grafo inverso de impacto y genere alertas estructuradas.

### Comprobación con casos concretos
- `INS-002`: `stockDisponible: 8 < stockMinimo: 20` → `bajo_stock`, impacta a `['KIT-016']`.
- `INS-003`: `stockDisponible: 0` → `sin_stock`, impacto transitivo: `['IND-009', 'KIT-017', 'KIT-019']`.
- `INS-005`: `stockDisponible: -4` → `dato_invalido`, alerta crítica `INVALID_STOCK`, impacta a `['KIT-023']`.
- `CMP-013`: referencia a `INS-999` → `bloqueado_dependencia`, alerta `MISSING_DEPENDENCY`.
- `CMP-014` ↔ `CMP-015`: ciclo `CMP-014 → CMP-015 → CMP-014` → `bloqueado_dependencia`, alerta `CIRCULAR_DEPENDENCY` sin bucle infinito.
- `KIT-016`: costo acumulado `147.2` vs costo propio `140` (`diferenciaCosto: -7.2`).
- `CMP-012`: costo acumulado `463` (`IND-007` `338` + `INS-004` `48` + `2 * IND-010` `77`).

### Error detectado y corrección realizada
- **Error detectado:** En la primera versión de `computeAccumulatedCost`, los artículos de tipo `individual` que también tenían dependencias (como `IND-006` con `$135` + `INS-001` `$4.5`, o `IND-007` con `$290` + `INS-004` `$48`) ignoraban su propio `costoUnitario` y solo sumaban el costo de sus dependencias, distorsionando los totales de `CMP-012`, `KIT-016` y `KIT-019`.
- **Corrección:** Se diferenció el cálculo según el tipo: los `individual`/`insumo` suman `costoUnitario + costo(dependencias)`, mientras que los `kit`/`compuesto` acumulan recursivamente el costo de sus componentes. Se verificó nuevamente con Node sobre los 24 registros.


---

## Etapa 4: Desarrollo de la interfaz (`Astro + Tailwind CSS v4.3`)

### Prompt / Instrucción utilizada
> Construir la consola administrativa en Astro y Tailwind CSS v4.3 con indicadores KPI, banner de alertas críticas, barra de búsqueda y filtros combinables (categoría y disponibilidad), ordenamiento asc/desc (nombre, costo, stock), alternancia coherente entre vista de tabla y tarjetas, estado vacío y modal de detalle con desglose de costos, dependencias e impacto transitivo.

### Decisiones técnicas
- **Cálculo único en build/servidor:** `index.astro` ejecuta `analyzeInventory` una sola vez y pasa el resultado ya analizado a los componentes, serializándolo de forma segura para la interactividad en cliente sin duplicar la lógica de negocio.
- **Coherencia entre vistas:** Tanto la vista de **Tabla** como la de **Tarjetas** consumen exactamente la misma función `getFilteredAndSorted()` y el mismo diccionario `statusMeta`.
- **Tratamiento de casos borde en UI:** `line-clamp-2`/`line-clamp-3` y `break-words` para descripciones extensas (ej. `IND-011`), `tabular-nums` para cifras y costos extremos (`IND-021`), badges de registro incompleto y estado vacío con botón de restablecimiento.


---

## Etapa 5: Auditoría, pruebas y correcciones

### Prompt / Instrucción utilizada
> Auditar la lógica de cálculo y la interfaz de la consola buscando fallos de seguridad/presentación y crear una batería de pruebas automatizadas (`tests/inventoryEngine.test.mjs`) que valide las reglas de negocio, incluyendo la simulación de nuevos artículos con dependencias rotas y ciclos.

### Auditoría y corrección realizada
- **Error potencial detectado en UI:** En `InventoryConsole.astro`, la serialización directa de `JSON.stringify(items)` dentro de `<script type="application/json">` podía romperse si una descripción o nombre contenía la secuencia `</script>`.
- **Corrección:** Se escapó `<` como `\u003c` en la serialización del bloque JSON (`JSON.stringify(items).replace(/</g, '\\u003c')`).
- **Verificación automatizada:** Se creó `tests/inventoryEngine.test.mjs` con 5 casos de prueba (conteo e integridad de estados, escasez e impacto transitivo, costos acumulados recursivos, detección de ciclos/faltantes/stock inválido, y simulación de 2 nuevos artículos problemáticos).
