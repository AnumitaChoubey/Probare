import { apiClient, ensureActiveProjectId } from './client';

export const auditApi = {
  getTrail: async (params?: Record<string, any>) => {
    const projectId = await ensureActiveProjectId();
    const response = await apiClient.get(`/projects/${projectId}/audit-trail`, { params });
    return response.data;
  },
};
