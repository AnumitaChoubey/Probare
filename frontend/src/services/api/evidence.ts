import { apiClient, getActiveProjectId } from './client';


export const evidenceApi = {
  upload: async (eventId: string, file: File, title?: string, description?: string) => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('title', title || file.name);
    if (description) {
      formData.append('description', description);
    }
    
    const response = await apiClient.post(`/projects/${getActiveProjectId()}/quality-events/${eventId}/evidence`, formData, {
      headers: {
        'Content-Type': 'multipart/form-data',
      },
    });
    return response.data;
  },
  
  getEvidenceList: async (eventId: string) => {
    const response = await apiClient.get(`/projects/${getActiveProjectId()}/quality-events/${eventId}/evidence`);
    return response.data;
  },

  getDownloadUrl: async (eventId: string, evidenceId: string): Promise<string> => {
    const response = await apiClient.get(`/projects/${getActiveProjectId()}/quality-events/${eventId}/evidence/${evidenceId}/download`);
    return response.data.download_url;
  },
};
