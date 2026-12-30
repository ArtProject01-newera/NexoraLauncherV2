export type FileLayer = 'android' | 'rust' | 'native' | 'build' | 'docs';

export interface ProjectFileEntry {
  path: string;
  layer: FileLayer;
  language: string;
  sizeBytes: number;
  lines: number;
}

export interface ProjectFilesResponse {
  projectName: string;
  packageName: string;
  stage: string;
  targetAbis: string[];
  files: ProjectFileEntry[];
}

export interface FileDetailResponse {
  path: string;
  language: string;
  layer: FileLayer;
  sizeBytes: number;
  lines: number;
  content: string;
}

export interface ToolCheck {
  name: string;
  available: boolean;
  version: string | null;
}

export interface EnvCheckResponse {
  platform: string;
  arch: string;
  androidHome: string | null;
  androidNdkHome: string | null;
  canCompileDebugApkHere: boolean;
  tools: ToolCheck[];
}

export interface VerificationCheck {
  name: string;
  status: 'pass' | 'fail' | 'blocked';
  detail: string;
}

export interface VerifyProjectResponse {
  checks: VerificationCheck[];
  verifiedAt: string;
}

export interface MojangVersionItem {
  id: string;
  type: string;
  url: string;
  releaseTime: string;
  sha1: string;
}

export interface MojangManifestResponse {
  source: string;
  fetchedAt: string;
  latest: {
    release: string;
    snapshot: string;
  };
  totalCount: number;
  versions: MojangVersionItem[];
}

export interface RuntimeResolveResponse {
  minecraftVersion: string;
  recommendedRuntimeId: string;
  requiredJavaMajor: number;
  reason: string;
  deviceAbi: string;
  abiSupported: boolean;
  supportedAbis: string[];
  experimental: boolean;
  javaHome: string;
  ldLibraryPath: string;
  heapMinMb: number;
  heapMaxMb: number;
  heapCapMb: number;
  jvmArgs: string[];
}

export interface MojangVersionDetailResponse {
  id: string;
  type: string;
  releaseTime: string;
  manifestSha1: string;
  metadataUrl: string;
  mainClass: string;
  javaVersion: { component: string; majorVersion: number } | null;
  client: { url: string; sha1: string; size: number } | null;
  assetIndex: { id: string; sha1: string; size: number; totalSize: number; url: string } | null;
  deviceAbi: string;
  librariesSummary: {
    total: number;
    compatible: number;
    skipped: number;
    nativeClassifiers: number;
    compatibleBytes: number;
    sample: Array<{ name: string; size: number; sha1: string; url: string }>;
  };
  officialMojangOnly: boolean;
}
