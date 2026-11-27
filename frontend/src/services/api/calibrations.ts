import { apiClient, getActiveProjectId } from './client';
import { CalibrationSession } from '../../types';


export const calibrationsApi = {
  getCalibrations: async (): Promise<CalibrationSession[]> => {
    const projectId = getActiveProjectId();
    if (!projectId) return [];
    try {
      const response = await apiClient.get(`/projects/${projectId}/calibrations`);
      return response.data;
    } catch (e) {
      return [];
    }
  },

  createSession: async (data: { title: string; processArea: string; sampleCaseId?: string; scheduledDate?: string }): Promise<CalibrationSession> => {
    const response = await apiClient.post(`/projects/${getActiveProjectId()}/calibrations`, data);
    return response.data;
  },
  
  submitEvaluation: async (sessionId: string, userId: string, scoreData: { score: number; notes?: string }): Promise<any> => {
    const response = await apiClient.post(`/projects/${getActiveProjectId()}/calibrations/${sessionId}/participants/${userId}/score`, scoreData);
    return response.data;
  },
};
