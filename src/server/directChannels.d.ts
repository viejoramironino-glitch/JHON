export interface UniversalDirectChannel {
  id: string;
  nombre: string;
  url: string;
  pais?: string;
  grupo?: string;
  categoria?: string;
  paquete?: string;
  logo?: string;
  orden?: number;
  activo?: boolean;
}

export const UNIVERSAL_DIRECT_CHANNELS: UniversalDirectChannel[];
