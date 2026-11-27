import { apiClient, getActiveProjectId, setActiveProjectId } from './client';
import { UserRole, RolePermissions } from '../../types';

export interface AuthContextResponse {
  qems_user_id: string;
  qems_tenant_id?: string;
  external_tenant_id: string;
  user_name?: string;
  user_email?: string;
  accessible_projects: string[];
  roles: UserRole[];
  permissions: (keyof RolePermissions | string)[];
}

export const authApi = {
  getMe: async (): Promise<AuthContextResponse> => {
    try {
      const response = await apiClient.get('/auth/me');
      if (response.data?.accessible_projects?.[0] && !getActiveProjectId()) {
        setActiveProjectId(response.data.accessible_projects[0]);
      }
      return response.data;
    } catch (error: any) {
      if (error.response && error.response.status === 403) {
        try {
          console.log('User lacks QEMS mapping, auto-provisioning...');
          await apiClient.post('/auth/register');
          const retryResponse = await apiClient.get('/auth/me');
          if (retryResponse.data?.accessible_projects?.[0] && !getActiveProjectId()) {
            setActiveProjectId(retryResponse.data.accessible_projects[0]);
          }
          return retryResponse.data;
        } catch (regError) {
          console.error('Failed to auto-provision Clerk user in QEMS', regError);
          throw regError;
        }
      }
      throw error;
    }
  },
};
