import React, { useState, useEffect } from 'react';
import {
  Plus,
  Edit2,
  Users,
  FolderOpen,
  Trash2,
  X,
  Check,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { useQEMS } from '../../context/QEMSContext';
import { adminApi, projectsApi, ProjectResponse, TaxonomyConfig, formatProjectId } from '../../services/api';
import { useQueryClient } from '@tanstack/react-query';

const parseCsvList = (raw: string): string[] =>
  raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

const buildTaxonomyOverride = (
  processesCsv: string,
  teamsCsv: string,
  rootCausesCsv: string,
  existing?: TaxonomyConfig
): Partial<TaxonomyConfig> | undefined => {
  const procNames = parseCsvList(processesCsv);
  const teams = parseCsvList(teamsCsv);
  const rootCauses = parseCsvList(rootCausesCsv);

  if (procNames.length === 0 && teams.length === 0 && rootCauses.length === 0) {
    return undefined;
  }

  const out: Partial<TaxonomyConfig> = {};
  if (teams.length > 0) out.teams = teams;
  if (rootCauses.length > 0) out.root_causes = rootCauses;
  if (procNames.length > 0) {
    const processes: Record<string, any> = {};
    for (const proc of procNames) {
      processes[proc] = existing?.processes?.[proc] || {
        subCategories: ['General Compliance', 'Documentation Check'],
        errorTypes: ['Procedural Deviation', 'Missing Verification'],
        defaultSop: { id: 'SOP-GEN-001', title: `${proc} Standard Protocol` },
      };
    }
    out.processes = processes;
  }
  return out;
};

export const Administration: React.FC = () => {
  const { addToast } = useQEMS();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<'projects' | 'users'>('projects');

  const [projects, setProjects] = useState<ProjectResponse[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [projectUsers, setProjectUsers] = useState<any[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');

  // Create Project form state
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectDescription, setNewProjectDescription] = useState('');
  const [showCreateTaxonomy, setShowCreateTaxonomy] = useState(false);
  const [newProcessesCsv, setNewProcessesCsv] = useState('');
  const [newTeamsCsv, setNewTeamsCsv] = useState('');
  const [newRootCausesCsv, setNewRootCausesCsv] = useState('');
  const [isCreating, setIsCreating] = useState(false);

  // Edit Project modal state
  const [editingProject, setEditingProject] = useState<ProjectResponse | null>(null);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editProcessesCsv, setEditProcessesCsv] = useState('');
  const [editTeamsCsv, setEditTeamsCsv] = useState('');
  const [editRootCausesCsv, setEditRootCausesCsv] = useState('');
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // RBAC assignment state
  const [roleUserId, setRoleUserId] = useState('');
  const [otherRoleUserId, setOtherRoleUserId] = useState('');
  const [roleName, setRoleName] = useState('Frontline Employee');

  useEffect(() => {
    loadProjects();
    loadAllUsers();
  }, []);

  useEffect(() => {
    if (selectedProjectId) {
      loadProjectUsers(selectedProjectId);
    }
  }, [selectedProjectId]);

  const invalidateProjectCaches = () => {
    queryClient.invalidateQueries({ queryKey: ['myProjects'] });
    queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
    queryClient.invalidateQueries({ queryKey: ['taxonomy'] });
    queryClient.invalidateQueries({ queryKey: ['projectUsers'] });
  };

  const loadProjects = async () => {
    try {
      const projs = await projectsApi.list();
      setProjects(projs);
      if (projs.length > 0 && !selectedProjectId) {
        setSelectedProjectId(projs[0].id);
      }
    } catch (e) {
      console.error(e);
    }
  };

  const loadAllUsers = async () => {
    try {
      const u = await adminApi.listUsers();
      setUsers(u);
    } catch (e) {
      console.error(e);
    }
  };

  const loadProjectUsers = async (pid: string) => {
    try {
      const pu = await projectsApi.getUsers(pid);
      setProjectUsers(pu);
    } catch (e) {
      console.error(e);
    }
  };

  const handleCreateProject = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmedName = newProjectName.trim();
    if (!trimmedName) {
      addToast({ type: 'warning', title: 'Project Name Required', description: 'Please enter a project name.' });
      return;
    }

    setIsCreating(true);
    try {
      const taxonomy_config = buildTaxonomyOverride(newProcessesCsv, newTeamsCsv, newRootCausesCsv);
      await projectsApi.create({
        name: trimmedName,
        description: newProjectDescription.trim() || undefined,
        taxonomy_config,
      });
      setNewProjectName('');
      setNewProjectDescription('');
      setNewProcessesCsv('');
      setNewTeamsCsv('');
      setNewRootCausesCsv('');
      setShowCreateTaxonomy(false);
      await loadProjects();
      invalidateProjectCaches();
      addToast({ type: 'success', title: 'Project Created', description: `"${trimmedName}" has been created.` });
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Failed to create project',
        description: err?.response?.data?.detail || 'Please try again.',
      });
    } finally {
      setIsCreating(false);
    }
  };

  const openEditModal = (project: ProjectResponse) => {
    setEditingProject(project);
    setEditName(project.name || '');
    setEditDescription(project.description || '');
    setEditProcessesCsv(Object.keys(project.taxonomy_config?.processes || {}).join(', '));
    setEditTeamsCsv((project.taxonomy_config?.teams || []).join(', '));
    setEditRootCausesCsv((project.taxonomy_config?.root_causes || []).join(', '));
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProject) return;
    const trimmedName = editName.trim();
    if (!trimmedName) {
      addToast({ type: 'warning', title: 'Name Required', description: 'Project name cannot be empty.' });
      return;
    }

    setIsSavingEdit(true);
    try {
      const taxonomy_config = buildTaxonomyOverride(
        editProcessesCsv,
        editTeamsCsv,
        editRootCausesCsv,
        editingProject.taxonomy_config
      );
      await projectsApi.update(editingProject.id, {
        name: trimmedName,
        description: editDescription.trim(),
        taxonomy_config,
      });
      setEditingProject(null);
      await loadProjects();
      invalidateProjectCaches();
      addToast({ type: 'success', title: 'Project Updated', description: `Saved changes to "${trimmedName}".` });
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Update Failed',
        description: err?.response?.data?.detail || 'Could not update project.',
      });
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleDeleteProject = async (project: ProjectResponse) => {
    const confirm1 = window.confirm(`Do you really want to delete the project "${project.name}"?`);
    if (!confirm1) return;

    const expectedText = `delete project ${project.name}`;
    const confirm2 = window.prompt(`Please type EXACTLY "${expectedText}" to confirm deletion:`);

    if (confirm2 !== expectedText) {
      addToast({ type: 'error', title: 'Deletion cancelled', description: 'Input did not match.' });
      return;
    }

    try {
      await projectsApi.delete(project.id);
      if (selectedProjectId === project.id) {
        setSelectedProjectId('');
      }
      await loadProjects();
      invalidateProjectCaches();
      addToast({ type: 'success', title: 'Project Deleted' });
    } catch {
      addToast({ type: 'error', title: 'Failed to delete project' });
    }
  };

  const handleAssignRole = async () => {
    if ((!roleUserId && !otherRoleUserId) || !selectedProjectId) return;

    const actualUserId = roleUserId === 'Other' ? otherRoleUserId : roleUserId;
    if (!actualUserId.trim()) {
      addToast({ type: 'warning', title: 'Specify User', description: 'Please specify a name for the new user.' });
      return;
    }

    try {
      await adminApi.assignRole(actualUserId, selectedProjectId, roleName);
      loadProjectUsers(selectedProjectId);
      invalidateProjectCaches();
      addToast({ type: 'success', title: 'Role Assigned' });
    } catch {
      addToast({ type: 'error', title: 'Failed to assign role' });
    }
  };

  return (
    <div className="p-4 sm:p-5 lg:p-6 space-y-4 max-w-7xl mx-auto">
      {/* Header */}
      <div className="bg-qems-bg-white border border-qems-border rounded-lg p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <div className="flex items-center space-x-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-qems-text-secondary bg-qems-bg-secondary px-2 py-0.5 rounded border border-qems-border">
              System Operations
            </span>
            <span className="text-xs text-qems-text-disabled">•</span>
            <span className="text-xs font-medium text-qems-text-muted">
              Enterprise Quality Governance
            </span>
          </div>
          <h1 className="text-base font-bold text-qems-text-primary mt-1 tracking-tight">
            Probare Administration
          </h1>
          <p className="text-xs text-qems-text-muted mt-0.5">
            Manage projects, RBAC assignments, and project governance details.
          </p>
        </div>
      </div>

      {/* Admin Tabs */}
      <div className="bg-qems-bg-white border border-qems-border rounded-lg overflow-hidden">
        <div className="flex border-b border-qems-border bg-qems-bg-surface/70 text-xs font-semibold overflow-x-auto">
          <button
            onClick={() => setActiveTab('projects')}
            className={`py-2.5 px-4 border-b-2 flex items-center space-x-2 transition whitespace-nowrap ${
              activeTab === 'projects'
                ? 'border-qems-brand-dark text-qems-brand-dark bg-qems-bg-white'
                : 'border-transparent text-qems-text-muted hover:text-qems-text-primary'
            }`}
          >
            <FolderOpen className="w-4 h-4" />
            <span>Projects & Workspaces</span>
          </button>
          <button
            onClick={() => setActiveTab('users')}
            className={`py-2.5 px-4 border-b-2 flex items-center space-x-2 transition whitespace-nowrap ${
              activeTab === 'users'
                ? 'border-qems-brand-dark text-qems-brand-dark bg-qems-bg-white'
                : 'border-transparent text-qems-text-muted hover:text-qems-text-primary'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>User Management & RBAC</span>
          </button>
        </div>

        <div className="p-4">
          {/* TAB 1: PROJECTS */}
          {activeTab === 'projects' && (
            <div className="space-y-5">
              {/* Create Project Form */}
              <form
                onSubmit={handleCreateProject}
                className="p-4 border border-qems-border rounded-lg bg-qems-bg-surface/60 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-qems-text-secondary">
                    Create New Project
                  </h2>
                  <button
                    type="button"
                    onClick={() => setShowCreateTaxonomy((v) => !v)}
                    className="text-xs font-medium text-qems-brand-dark hover:underline inline-flex items-center space-x-1"
                  >
                    <span>{showCreateTaxonomy ? 'Hide Custom Taxonomy' : 'Customize Teams & Processes (Optional)'}</span>
                    {showCreateTaxonomy ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-qems-text-secondary mb-1">
                      Project Name *
                    </label>
                    <input
                      type="text"
                      value={newProjectName}
                      onChange={(e) => setNewProjectName(e.target.value)}
                      placeholder="e.g. Payments & Wire QA"
                      className="w-full px-3 py-1.5 border border-qems-border rounded text-sm bg-qems-bg-white text-qems-text-primary"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[11px] font-semibold text-qems-text-secondary mb-1">
                      Project Description / Details
                    </label>
                    <input
                      type="text"
                      value={newProjectDescription}
                      onChange={(e) => setNewProjectDescription(e.target.value)}
                      placeholder="Describe the department scope, workflows, compliance goals, or operational coverage..."
                      className="w-full px-3 py-1.5 border border-qems-border rounded text-sm bg-qems-bg-white text-qems-text-primary"
                    />
                  </div>
                </div>

                {showCreateTaxonomy && (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-qems-border-light">
                    <div>
                      <label className="block text-[11px] font-semibold text-qems-text-secondary mb-1">
                        Processes (comma-separated)
                      </label>
                      <input
                        type="text"
                        value={newProcessesCsv}
                        onChange={(e) => setNewProcessesCsv(e.target.value)}
                        placeholder="Payment Verification, Identity Authentication"
                        className="w-full px-2.5 py-1.5 border border-qems-border rounded text-xs bg-qems-bg-white text-qems-text-primary"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-qems-text-secondary mb-1">
                        Teams (comma-separated)
                      </label>
                      <input
                        type="text"
                        value={newTeamsCsv}
                        onChange={(e) => setNewTeamsCsv(e.target.value)}
                        placeholder="Claims Operations, Card Services, Fraud & Risk"
                        className="w-full px-2.5 py-1.5 border border-qems-border rounded text-xs bg-qems-bg-white text-qems-text-primary"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-qems-text-secondary mb-1">
                        Root Causes (comma-separated)
                      </label>
                      <input
                        type="text"
                        value={newRootCausesCsv}
                        onChange={(e) => setNewRootCausesCsv(e.target.value)}
                        placeholder="Training Gap, Process Gap, System Issue"
                        className="w-full px-2.5 py-1.5 border border-qems-border rounded text-xs bg-qems-bg-white text-qems-text-primary"
                      />
                    </div>
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={isCreating}
                    className="px-3.5 py-1.5 bg-qems-brand hover:bg-qems-brand-dark disabled:opacity-60 text-white rounded text-xs font-semibold inline-flex items-center space-x-1.5 transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{isCreating ? 'Creating...' : 'Create Project'}</span>
                  </button>
                </div>
              </form>

              {/* Project Cards Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {projects.map((p) => {
                  const processNames = Object.keys(p.taxonomy_config?.processes || {});
                  const teamNames = p.taxonomy_config?.teams || [];
                  return (
                    <div
                      key={p.id}
                      className="p-4 border border-qems-border rounded-lg shadow-sm relative bg-qems-bg-white hover:border-qems-brand transition flex flex-col justify-between"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h3 className="font-bold text-base text-qems-text-primary truncate">{p.name}</h3>
                            <span className="inline-block mt-1 px-2 py-0.5 rounded bg-qems-brand-light text-qems-brand-dark border border-qems-brand/30 font-mono text-[11px] font-semibold">
                              ID: {formatProjectId(p)}
                            </span>
                          </div>
                          <div className="flex items-center space-x-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => openEditModal(p)}
                              className="p-1.5 text-qems-text-secondary bg-qems-bg-surface hover:bg-qems-brand-light hover:text-qems-brand-dark border border-qems-border rounded transition"
                              title="Edit Project Details"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteProject(p)}
                              className="p-1.5 text-red-500 bg-red-50 hover:bg-red-100 border border-red-200 rounded transition"
                              title="Delete Project"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="mt-3">
                          <h4 className="text-[11px] font-semibold uppercase tracking-wider text-qems-text-muted mb-1">
                            Project Description
                          </h4>
                          <div className="text-xs bg-qems-bg-surface p-2.5 rounded text-qems-text-secondary border border-qems-border min-h-[54px] whitespace-pre-wrap leading-relaxed">
                            {p.description ? (
                              p.description
                            ) : (
                              <span className="text-qems-text-disabled italic">
                                No project description added yet. Click Edit to add project details.
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="mt-3 pt-2.5 border-t border-qems-border-light flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-qems-text-muted">
                        <span>
                          <strong className="text-qems-text-secondary">Teams ({teamNames.length}):</strong>{' '}
                          {teamNames.slice(0, 3).join(', ') || 'Default'}
                          {teamNames.length > 3 ? ` +${teamNames.length - 3}` : ''}
                        </span>
                        <span>
                          <strong className="text-qems-text-secondary">Processes ({processNames.length}):</strong>{' '}
                          {processNames.slice(0, 2).join(', ') || 'Default'}
                          {processNames.length > 2 ? ` +${processNames.length - 2}` : ''}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 2: USER MANAGEMENT */}
          {activeTab === 'users' && (
            <div className="space-y-4">
              <div className="bg-gray-50 p-4 border border-qems-border rounded-lg space-y-3">
                <h3 className="font-bold text-sm">Assign User to Project Role</h3>
                <div className="flex flex-wrap gap-3">
                  <select
                    value={selectedProjectId}
                    onChange={(e) => setSelectedProjectId(e.target.value)}
                    className="border border-qems-border rounded p-1.5 text-sm"
                  >
                    <option value="" disabled>
                      Select Project
                    </option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({formatProjectId(p)})
                      </option>
                    ))}
                  </select>
                  <select
                    value={roleUserId}
                    onChange={(e) => setRoleUserId(e.target.value)}
                    className="border border-qems-border rounded p-1.5 text-sm"
                  >
                    <option value="" disabled>
                      Select User
                    </option>
                    {users.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({u.email})
                      </option>
                    ))}
                    <option value="Other">Other (Create New)</option>
                  </select>
                  {roleUserId === 'Other' && (
                    <input
                      type="text"
                      placeholder="Specify user name..."
                      value={otherRoleUserId}
                      onChange={(e) => setOtherRoleUserId(e.target.value)}
                      className="border border-qems-border rounded p-1.5 text-sm w-48"
                    />
                  )}
                  <select
                    value={roleName}
                    onChange={(e) => setRoleName(e.target.value)}
                    className="border border-qems-border rounded p-1.5 text-sm"
                  >
                    <option value="Frontline Employee">Frontline Employee</option>
                    <option value="QA Auditor">QA Auditor</option>
                    <option value="QA Manager">QA Manager</option>
                    <option value="Quality Governance">Quality Governance</option>
                    <option value="System Administrator">System Administrator</option>
                  </select>
                  <button
                    onClick={handleAssignRole}
                    className="px-4 py-1.5 bg-qems-brand text-white rounded text-sm font-medium"
                  >
                    Assign Role
                  </button>
                </div>
              </div>

              <div>
                <h3 className="font-bold mb-2">Users in Selected Project</h3>
                <table className="min-w-full text-left text-sm border-collapse border border-qems-border">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className="p-2 border-b">Name</th>
                      <th className="p-2 border-b">Email</th>
                      <th className="p-2 border-b">Role</th>
                    </tr>
                  </thead>
                  <tbody>
                    {projectUsers.map((u) => (
                      <tr key={u.id} className="border-b">
                        <td className="p-2">{u.name}</td>
                        <td className="p-2 text-gray-500">{u.email}</td>
                        <td className="p-2 font-medium text-indigo-700">{u.project_role}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Edit Project Modal */}
      {editingProject && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-qems-bg-white border border-qems-border rounded-lg shadow-xl w-full max-w-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-qems-border flex items-center justify-between bg-qems-bg-surface">
              <div>
                <h3 className="text-sm font-bold text-qems-text-primary">
                  Edit Project • <span className="font-mono text-qems-brand-dark">{formatProjectId(editingProject)}</span>
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingProject(null)}
                className="p-1 rounded text-qems-text-muted hover:bg-qems-bg-secondary"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="p-4 space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-qems-text-secondary mb-1">Project Name *</label>
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3 py-1.5 border border-qems-border rounded text-sm bg-qems-bg-white text-qems-text-primary"
                />
              </div>

              <div>
                <label className="block font-semibold text-qems-text-secondary mb-1">Project Description</label>
                <textarea
                  rows={3}
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  placeholder="Describe the project scope, operational units, and quality standards..."
                  className="w-full px-3 py-1.5 border border-qems-border rounded text-xs bg-qems-bg-white text-qems-text-primary"
                />
              </div>

              <div>
                <label className="block font-semibold text-qems-text-secondary mb-1">
                  Processes (comma-separated)
                </label>
                <input
                  type="text"
                  value={editProcessesCsv}
                  onChange={(e) => setEditProcessesCsv(e.target.value)}
                  className="w-full px-3 py-1.5 border border-qems-border rounded text-xs bg-qems-bg-white text-qems-text-primary"
                />
              </div>

              <div>
                <label className="block font-semibold text-qems-text-secondary mb-1">
                  Teams (comma-separated)
                </label>
                <input
                  type="text"
                  value={editTeamsCsv}
                  onChange={(e) => setEditTeamsCsv(e.target.value)}
                  className="w-full px-3 py-1.5 border border-qems-border rounded text-xs bg-qems-bg-white text-qems-text-primary"
                />
              </div>

              <div>
                <label className="block font-semibold text-qems-text-secondary mb-1">
                  Root Causes (comma-separated)
                </label>
                <input
                  type="text"
                  value={editRootCausesCsv}
                  onChange={(e) => setEditRootCausesCsv(e.target.value)}
                  className="w-full px-3 py-1.5 border border-qems-border rounded text-xs bg-qems-bg-white text-qems-text-primary"
                />
              </div>

              <div className="pt-2 border-t border-qems-border flex items-center justify-end space-x-2">
                <button
                  type="button"
                  onClick={() => setEditingProject(null)}
                  className="px-3 py-1.5 border border-qems-border rounded text-qems-text-secondary hover:bg-qems-bg-surface font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingEdit}
                  className="px-3.5 py-1.5 bg-qems-brand hover:bg-qems-brand-dark disabled:opacity-60 text-white rounded font-semibold inline-flex items-center space-x-1.5"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{isSavingEdit ? 'Saving...' : 'Save Changes'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
