import { apiClient, ensureActiveProjectId } from './client';
import { CalibrationSession } from '../../types';

export const formatCalibrationId = (s?: { id?: string; sessionCode?: string } | null): string => {
  if (!s) return '';
  if (s.sessionCode) return s.sessionCode;
  return s.id ? `CAL-${s.id.slice(0, 5).toUpperCase()}` : '';
};

export const calibrationsApi = {
  getCalibrations: async (): Promise<CalibrationSession[]> => {
    try {
      const projectId = await ensureActiveProjectId();
      const response = await apiClient.get(`/projects/${projectId}/calibrations`);
      return response.data;
    } catch {
      return [];
    }
  },

  createSession: async (data: {
    title: string;
    processArea: string;
    sampleCaseId?: string;
    scheduledDate?: string;
    participantIds?: string[];
  }): Promise<CalibrationSession> => {
    const projectId = await ensureActiveProjectId();
    const response = await apiClient.post(`/projects/${projectId}/calibrations`, data);
    return response.data;
  },

  submitEvaluation: async (
    sessionId: string,
    userId: string,
    scoreData: { score: number; notes?: string }
  ): Promise<any> => {
    const projectId = await ensureActiveProjectId();
    const response = await apiClient.post(
      `/projects/${projectId}/calibrations/${sessionId}/participants/${userId}/score`,
      scoreData
    );
    return response.data;
  },

  saveConsensus: async (sessionId: string, decisionRationale: string): Promise<any> => {
    const projectId = await ensureActiveProjectId();
    const response = await apiClient.patch(
      `/projects/${projectId}/calibrations/${sessionId}/consensus`,
      { decisionRationale }
    );
    return response.data;
  },

  deleteSession: async (sessionId: string): Promise<void> => {
    const projectId = await ensureActiveProjectId();
    await apiClient.delete(`/projects/${projectId}/calibrations/${sessionId}`);
  },
};
