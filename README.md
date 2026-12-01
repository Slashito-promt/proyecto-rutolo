# Consola Inteligente de Inventario y Dependencias

Aplicación web desarrollada con **Astro** y **Tailwind CSS v4.3** para analizar inventarios técnicos con artículos individuales, insumos, subensambles compuestos y kits, detectando anomalías operativas y propagación de impacto.

## Características principales

- **Modelado de inventario complejo:** 24 artículos iniciales en `src/data/inventory.json` con kits, compuestos, insumos, compatibilidades, registros incompletos, costos extremos, dependencias faltantes y ciclos.
- **Motor de análisis de reglas (`src/lib/inventoryEngine.ts`):**
  - Disponibilidad efectiva (`disponible`, `bajo_stock`, `sin_stock`, `bloqueado_dependencia`, `dato_invalido`).
  - Detección de inconsistencias entre estado declarado y estado real.
  - Cálculo recursivo de costos individuales y acumulados de kits/compuestos.
  - Detección de dependencias inexistentes y ciclos (DFS).
  - Grafo inverso de impacto directo y transitivo.
- **Consola interactiva:**
  - Indicadores KPI generales y banner de alertas críticas.
  - Búsqueda por nombre o ID, filtros combinables por categoría y disponibilidad, y ordenamiento asc/desc por nombre, costo o stock.
  - Alternancia coherente entre vista de **Tabla** y **Tarjetas**, con modal de detalle completo.

## Requisitos

- **Node.js** `v20+` (probado en `v26.13.0`)
- **npm** `v10+`

## Instalación y ejecución

```bash
# 1. Instalar dependencias
npm install

# 2. Iniciar servidor de desarrollo
npm run dev

# 3. Ejecutar pruebas del motor de análisis
node --test tests/inventoryEngine.test.mjs

# 4. Compilar para producción
npm run build
```

## Estructura del proyecto

```text
src/
├── components/
│   ├── CriticalAlertsBanner.astro
│   ├── InventoryConsole.astro
│   └── KpiBar.astro
├── data/
│   └── inventory.json
├── layouts/
│   └── Layout.astro
├── lib/
│   └── inventoryEngine.ts
├── pages/
│   └── index.astro
├── styles/
│   └── global.css
└── types/
    └── inventory.ts
tests/
└── inventoryEngine.test.mjs
BITACORA-IA.md
```

## Documentación de proceso

El registro de prompts por etapa, errores detectados, correcciones y decisiones técnicas se encuentra en [BITACORA-IA.md](./BITACORA-IA.md).
