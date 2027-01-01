import type {
  ModpackDetailView,
  ModpackSearchItem,
  ModpackVersionItem,
  ModrinthProjectDetail,
  RemoteContentSearchItem,
  RemoteContentVersionItem,
  RemoteModSearchItem,
  RemoteModVersionItem,
  ShaderCompatibilityDetail,
  ShaderConfigView,
  ShaderDownloadJob,
  ShaderPackView,
} from '../types';

export interface SearchResponse<T> {
  configured?: boolean;
  source?: 'modrinth' | 'curseforge';
  kind?: string;
  items: T[];
  totalHits: number;
  offset?: number;
  limit?: number;
  effectiveLoaderFilter?: string | null;
  loaderFilterNote?: string | null;
  error?: string;
}

export const modService = {
  async search(params: URLSearchParams): Promise<{ res: Response; data: SearchResponse<RemoteModSearchItem> }> {
    const res = await fetch(`/api/mods/search?${params.toString()}`);
    const data = (await res.json()) as SearchResponse<RemoteModSearchItem>;
    return { res, data };
  },
  async getDetail(projectId: string): Promise<ModrinthProjectDetail | null> {
    const res = await fetch(`/api/content/modrinth/${encodeURIComponent(projectId)}`);
    if (!res.ok) return null;
    const data = (await res.json()) as { detail: ModrinthProjectDetail };
    return data.detail || null;
  },
  async getVersions(
    source: 'modrinth' | 'curseforge',
    projectId: string,
    params: URLSearchParams
  ): Promise<RemoteModVersionItem[]> {
    const endpoint =
      source === 'modrinth'
        ? `/api/mods/modrinth/${encodeURIComponent(projectId)}/versions?${params.toString()}`
        : `/api/mods/curseforge/${encodeURIComponent(projectId)}/files?${params.toString()}`;
    const res = await fetch(endpoint);
    if (!res.ok) return [];
    const data = (await res.json()) as { versions?: RemoteModVersionItem[] };
    return data.versions || [];
  },
  async installFromUrl(
    instanceId: string,
    payload: { downloadUrl: string; fileName: string; sha1: string | null }
  ): Promise<void> {
    const res = await fetch(`/api/mods/instances/${encodeURIComponent(instanceId)}/install-url`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) throw new Error(data.error || 'Gagal memasang mod.');
  },
};

export const modpackService = {
  async search(params: URLSearchParams): Promise<{ res: Response; data: SearchResponse<ModpackSearchItem> }> {
    const res = await fetch(`/api/modpacks/search?${params.toString()}`);
    const data = (await res.json()) as SearchResponse<ModpackSearchItem>;
    return { res, data };
  },
  async getDetail(source: 'modrinth' | 'curseforge', projectId: string): Promise<ModpackDetailView | null> {
    const res = await fetch(`/api/modpacks/${source}/${encodeURIComponent(projectId)}`);
    if (!res.ok) return null;
    const data = (await res.json()) as { detail: ModpackDetailView };
    return data.detail || null;
  },
  async getVersions(
    source: 'modrinth' | 'curseforge',
    projectId: string,
    params: URLSearchParams
  ): Promise<ModpackVersionItem[]> {
    const res = await fetch(`/api/modpacks/${source}/${encodeURIComponent(projectId)}/versions?${params.toString()}`);
    if (!res.ok) return [];
    const data = (await res.json()) as { versions?: ModpackVersionItem[] };
    return data.versions || [];
  },
  async install(payload: {
    source: 'modrinth' | 'curseforge';
    projectId: string;
    versionId: string;
    instanceName: string;
  }): Promise<void> {
    const res = await fetch('/api/modpacks/install', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) throw new Error(data.error || 'Gagal memasang modpack.');
  },
};

export const resourcePackService = {
  async search(params: URLSearchParams): Promise<{ res: Response; data: SearchResponse<RemoteContentSearchItem> }> {
    const qs = new URLSearchParams(params);
    qs.set('kind', 'resourcepack');
    const res = await fetch(`/api/packs/search?${qs.toString()}`);
    const data = (await res.json()) as SearchResponse<RemoteContentSearchItem>;
    return { res, data };
  },
  async getDetail(projectId: string): Promise<ModrinthProjectDetail | null> {
    const res = await fetch(`/api/content/modrinth/${encodeURIComponent(projectId)}`);
    if (!res.ok) return null;
    const data = (await res.json()) as { detail: ModrinthProjectDetail };
    return data.detail || null;
  },
  async getVersions(projectId: string, params: URLSearchParams): Promise<RemoteContentVersionItem[]> {
    const res = await fetch(`/api/packs/modrinth/${encodeURIComponent(projectId)}/versions?${params.toString()}`);
    if (!res.ok) return [];
    const data = (await res.json()) as { versions?: RemoteContentVersionItem[] };
    return data.versions || [];
  },
  async installFromUrl(
    instanceId: string,
    payload: { downloadUrl: string; fileName: string; sha1: string | null; sha512?: string | null }
  ): Promise<void> {
    const res = await fetch(`/api/resourcepacks/instances/${encodeURIComponent(instanceId)}/install-url`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) throw new Error(data.error || 'Gagal memasang resource pack.');
  },
};

export const shaderService = {
  async search(params: URLSearchParams): Promise<{ res: Response; data: SearchResponse<RemoteContentSearchItem> }> {
    const res = await fetch(`/api/shaders/search?${params.toString()}`);
    const data = (await res.json()) as SearchResponse<RemoteContentSearchItem>;
    return { res, data };
  },
  async getDetail(projectId: string): Promise<ModrinthProjectDetail | null> {
    const res = await fetch(`/api/shaders/modrinth/${encodeURIComponent(projectId)}`);
    if (!res.ok) return null;
    const data = (await res.json()) as { detail: ModrinthProjectDetail };
    return data.detail || null;
  },
  async getVersions(projectId: string, params: URLSearchParams): Promise<RemoteContentVersionItem[]> {
    const res = await fetch(`/api/shaders/modrinth/${encodeURIComponent(projectId)}/versions?${params.toString()}`);
    if (!res.ok) return [];
    const data = (await res.json()) as { versions?: RemoteContentVersionItem[] };
    return data.versions || [];
  },
  async getInstanceShaders(instanceId: string): Promise<{
    shaders: ShaderPackView[];
    config: ShaderConfigView | null;
    baselineCompatibility: ShaderCompatibilityDetail | null;
  }> {
    const res = await fetch(`/api/shaders/instances/${encodeURIComponent(instanceId)}`);
    if (!res.ok) {
      return { shaders: [], config: null, baselineCompatibility: null };
    }
    const data = (await res.json()) as {
      shaders?: ShaderPackView[];
      config?: ShaderConfigView;
      baselineCompatibility?: ShaderCompatibilityDetail;
    };
    return {
      shaders: data.shaders || [],
      config: data.config || null,
      baselineCompatibility: data.baselineCompatibility || null,
    };
  },
  async startDownload(
    instanceId: string,
    payload: {
      projectId?: string | null;
      versionId?: string | null;
      title?: string;
      fileName: string;
      downloadUrl: string;
      sizeBytes?: number;
      sha1?: string | null;
      sha512?: string | null;
    }
  ): Promise<ShaderDownloadJob> {
    const res = await fetch(`/api/shaders/instances/${encodeURIComponent(instanceId)}/download`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as { job?: ShaderDownloadJob; error?: string };
    if (!res.ok || !data.job) {
      throw new Error(data.error || 'Gagal memulai unduhan shader.');
    }
    return data.job;
  },
  async listJobs(): Promise<ShaderDownloadJob[]> {
    const res = await fetch('/api/shaders/jobs');
    if (!res.ok) return [];
    const data = (await res.json()) as { jobs?: ShaderDownloadJob[] };
    return data.jobs || [];
  },
  async jobAction(jobId: string, action: 'pause' | 'resume' | 'retry' | 'cancel'): Promise<ShaderDownloadJob> {
    const res = await fetch(`/api/shaders/jobs/${encodeURIComponent(jobId)}/${action}`, {
      method: 'POST',
    });
    const data = (await res.json()) as { job?: ShaderDownloadJob; error?: string };
    if (!res.ok || !data.job) {
      throw new Error(data.error || `Gagal menjalankan aksi ${action}.`);
    }
    return data.job;
  },
  async importShaderZip(instanceId: string, file: File): Promise<{ fileName: string }> {
    const res = await fetch(`/api/shaders/instances/${encodeURIComponent(instanceId)}/import`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/zip',
        'X-File-Name': encodeURIComponent(file.name),
      },
      body: await file.arrayBuffer(),
    });
    const data = (await res.json()) as { fileName?: string; error?: string };
    if (!res.ok) {
      throw new Error(data.error || 'File .zip bukan shader pack Minecraft Java yang valid.');
    }
    return { fileName: data.fileName || file.name };
  },
  async installCompatibleLoader(
    instanceId: string,
    loader: 'iris' | 'oculus'
  ): Promise<{ fileName: string; loader: string; versionNumber: string }> {
    const res = await fetch(`/api/shaders/instances/${encodeURIComponent(instanceId)}/install-loader`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ loader }),
    });
    const data = (await res.json()) as {
      installed?: { fileName: string; loader: string; versionNumber: string };
      error?: string;
    };
    if (!res.ok || !data.installed) {
      throw new Error(data.error || 'Gagal memasang shader loader.');
    }
    return data.installed;
  },
};
