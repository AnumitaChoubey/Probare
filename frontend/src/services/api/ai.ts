import { apiClient } from './client';


export const aiApi = {
  classify: async (data: any) => {
    const response = await apiClient.post('/ai/categorize', {
      event_id: data.eventId || data.event_id || 'new-draft',
      description: data.description,
      process_area: data.processArea || data.process_area,
      available_error_types: data.availableErrorTypes,
      available_sops: data.availableSops,
    });
    return response.data;
  },
  
  rca: async (data: any) => {
    const response = await apiClient.post('/ai/root-cause-suggestion', {
      event_id: data.eventId || data.event_id || 'rca-draft',
      event_context: data,
    });
    return response.data;
  },
  
  qualityCopilot: async (data: { prompt: string; context?: Record<string, any> }) => {
    const response = await apiClient.post('/ai/ask', {
      query: data.prompt,
      context: data.context || {},
    });
    return {
      ...response.data,
      response: response.data?.answer || response.data?.response || '',
    };
  },
  
  insights: async (data: { question: string }) => {
    const response = await apiClient.post('/ai/trend-analysis', {
      scope: { question: data.question },
    });
    return response.data;
  },
};
