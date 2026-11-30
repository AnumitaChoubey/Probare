import { apiClient } from './client';

export interface TaxonomyConfig {
  processes: Record<string, any>;
  teams: string[];
  root_causes: string[];
  sla_policies: any[];
}

export interface ProjectResponse {
  id: string;
  project_code?: string;
  name: string;
  description?: string | null;
  tenant_id: string;
  taxonomy_config?: TaxonomyConfig;
}

export interface ProjectUser {
  id: string;
  name: string;
  email: string;
  project_role: string;
}

export interface ProjectCreatePayload {
  name: string;
  description?: string;
  tenant_id?: string;
  taxonomy_config?: Partial<TaxonomyConfig>;
}

export interface ProjectUpdatePayload {
  name?: string;
  description?: string;
  taxonomy_config?: Partial<TaxonomyConfig>;
}

export const formatProjectId = (p?: { id?: string; project_code?: string } | null): string => {
  if (!p) return '';
  if (p.project_code) return p.project_code;
  return p.id ? `PRJ-${p.id.slice(0, 5).toUpperCase()}` : '';
};

export const projectsApi = {
  list: async (): Promise<ProjectResponse[]> => {
    const { data } = await apiClient.get('/projects');
    return data;
  },

  create: async (nameOrPayload: string | ProjectCreatePayload, tenantId?: string): Promise<ProjectResponse> => {
    const payload: ProjectCreatePayload =
      typeof nameOrPayload === 'string'
        ? { name: nameOrPayload, tenant_id: tenantId }
        : nameOrPayload;
    const { data } = await apiClient.post('/projects', payload);
    return data;
  },

  update: async (projectId: string, payload: ProjectUpdatePayload): Promise<ProjectResponse> => {
    const { data } = await apiClient.patch(`/projects/${projectId}`, payload);
    return data;
  },

  getTaxonomy: async (projectId: string): Promise<TaxonomyConfig> => {
    const { data } = await apiClient.get(`/projects/${projectId}/taxonomy`);
    return data;
  },

  getUsers: async (projectId: string): Promise<ProjectUser[]> => {
    const { data } = await apiClient.get(`/projects/${projectId}/users`);
    return data;
  },

  delete: async (projectId: string): Promise<void> => {
    await apiClient.delete(`/projects/${projectId}`);
  },
};
