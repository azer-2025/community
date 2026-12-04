import { api } from '../../api/client';

export interface HealthArchive {
  birth_date: string | null;
  sex: string;
  sex_name: string;
  height_cm: number | null;
  weight_kg: number | null;
  bmi: number | null;
  blood_type: string;
  blood_type_name: string;
  allergies: string;
  conditions: string;
  medications: string;
  emergency_contact: string;
  note: string;
  updated_at: string;
}

export interface HealthArchivePage {
  archive: HealthArchive | null;
  sexes: Record<string, string>;
  blood_types: Record<string, string>;
}

export type HealthArchiveInput = Omit<HealthArchive, 'sex_name' | 'bmi' | 'blood_type_name' | 'updated_at'>;

export const BASE = '/s/health-archive';
const API = '/api/health-archive';

export const getArchive = () => api<HealthArchivePage>(API);
export const saveArchive = (body: HealthArchiveInput) => api<HealthArchivePage>(API, { method: 'PUT', json: body });
