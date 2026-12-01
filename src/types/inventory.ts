export type ItemTipo = 'individual' | 'insumo' | 'compuesto' | 'kit';

export type EstadoDeclarado =
  | 'disponible'
  | 'agotado'
  | 'bajo_stock'
  | 'descontinuado'
  | 'en_revision';

export type EstadoEfectivo =
  | 'disponible'
  | 'bajo_stock'
  | 'sin_stock'
  | 'bloqueado_dependencia'
  | 'dato_invalido';

export type AlertSeverity = 'critical' | 'warning' | 'info';

export interface DependenciaRef {
  id: string;
  cantidad: number;
  obligatorio?: boolean;
}

export interface InventoryItemRaw {
  id: string;
  nombre: string;
  descripcion?: string;
  categoria?: string;
  tipo: ItemTipo;
  costoUnitario?: number | null;
  stockDisponible: number;
  stockMinimo?: number | null;
  estadoDeclarado?: EstadoDeclarado;
  dependencias?: DependenciaRef[];
  kitsAsociados?: string[];
  compatibilidades?: string[];
}

export interface InventoryAlert {
  code: string;
  severity: AlertSeverity;
  message: string;
}

export interface DependenciaDetalle {
  id: string;
  nombre: string;
  cantidad: number;
  obligatorio: boolean;
  existe: boolean;
  stockDisponible: number | null;
  estadoEfectivo?: EstadoEfectivo;
  esCircular: boolean;
}

export interface AnalyzedItem extends InventoryItemRaw {
  categoriaDisplay: string;
  descripcionDisplay: string;
  estadoEfectivo: EstadoEfectivo;
  estadoInconsistente: boolean;
  costoIndividual: number | null;
  costoAcumulado: number | null;
  costoEfectivo: number;
  diferenciaCosto: number | null;
  dependenciasFaltantes: string[];
  dependenciasCirculares: string[][];
  dependenciasDetalle: DependenciaDetalle[];
  impactadosDirectos: string[];
  impactadosTransitivos: string[];
  esRegistroIncompleto: boolean;
  alerts: InventoryAlert[];
}

export interface InventorySummary {
  totalArticulos: number;
  disponibles: number;
  bajoStock: number;
  sinStock: number;
  bloqueados: number;
  datosInvalidos: number;
  conCiclos: number;
  conDependenciasFaltantes: number;
  incompletos: number;
  valorTotalInventario: number;
}

export interface InventoryAnalysisResult {
  items: AnalyzedItem[];
  byId: Record<string, AnalyzedItem>;
  summary: InventorySummary;
  categorias: string[];
}
