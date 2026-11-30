import { apiClient, ensureActiveProjectId } from './client';
import { RootCauseAnalysis, CorrectiveAction, EffectivenessReview } from '../../types';

export const rcaApi = {
  saveRCA: async (eventId: string, rca: RootCauseAnalysis): Promise<RootCauseAnalysis> => {
    const projectId = await ensureActiveProjectId();
    const response = await apiClient.post(`/projects/${projectId}/quality-events/${eventId}/rca`, rca);
    return response.data.data;
  },
};

export const capaApi = {
  addCorrectiveAction: async (eventId: string, action: Partial<CorrectiveAction>): Promise<CorrectiveAction> => {
    const projectId = await ensureActiveProjectId();
    const response = await apiClient.post(`/projects/${projectId}/quality-events/${eventId}/corrective-actions`, action);
    return response.data.data;
  },

  updateCorrectiveActionStatus: async (actionId: string, status: string, notes?: string): Promise<CorrectiveAction> => {
    const projectId = await ensureActiveProjectId();
    const response = await apiClient.patch(`/projects/${projectId}/corrective-actions/${actionId}`, { status, notes });
    return response.data.data;
  },
};

export const effectivenessApi = {
  submitEffectivenessReview: async (eventId: string, review: Partial<EffectivenessReview>): Promise<EffectivenessReview> => {
    const projectId = await ensureActiveProjectId();
    const response = await apiClient.post(`/projects/${projectId}/quality-events/${eventId}/effectiveness-review`, review);
    return response.data.data;
  },
};
