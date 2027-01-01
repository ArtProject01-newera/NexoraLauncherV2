export type FileLayer = 'android' | 'native' | 'build' | 'docs';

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
  counts?: {
    all: number;
    release: number;
    snapshot: number;
    old_beta: number;
    old_alpha: number;
    other?: number;
    installed?: number;
  };
  totalCount: number;
  versions: MojangVersionItem[];
  installedVersionIds?: string[];
  installedVersions?: InstalledVersionRecord[];
  activeVersionId?: string | null;
  activeJobsCount?: number;
}

export interface ValidationStepView {
  key: string;
  label: string;
  status: 'pass' | 'fail' | 'pending' | 'host_only';
  detail: string;
}

export interface RuntimeAbiMatrixEntryView {
  id: 'java8' | 'java17' | 'java21' | 'java25';
  slotId: 'internal-8' | 'internal-17' | 'internal-21' | 'internal-25';
  majorVersion: number;
  abi: 'arm64-v8a' | 'armeabi-v7a';
  storageDir: string;
  status:
    | 'missing'
    | 'queued'
    | 'downloading'
    | 'retrying'
    | 'download_complete'
    | 'verifying'
    | 'extracting'
    | 'validating_runtime'
    | 'testing_jvm'
    | 'installing'
    | 'installed'
    | 'failed'
    | 'incompatible'
    | 'paused_offline'
    | 'update_available';
  statusLabel: string;
  version: string;
  releaseVersion: string | null;
  downloadSizeBytes: number;
  downloadedBytes: number;
  progressPct: number;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  attempt?: number;
  maxAttempts?: number;
  retryCount?: number;
  extractionPct?: number;
  extractedFiles?: number;
  validationNote?: string | null;
  checksumVerified: boolean;
  elfValid: boolean | null;
  bionicValid: boolean | null;
  nativeLibsOk: number;
  nativeLibsTotal: number;
  missingNativeLibs: string[];
  testMode: 'android-jvm' | 'elf-bionic' | null;
  testPassed: boolean | null;
  validationSteps: ValidationStepView[];
  canDelete: boolean;
  error: string | null;
  runtimeTestNote: string | null;
  updatedAt: string | null;
}

export interface RuntimeResolveResponse {
  minecraftVersion: string;
  recommendedRuntimeId: string;
  autoRecommendedRuntimeId?: string;
  requiredJavaMajor: number;
  selectedJavaMajor?: number;
  recommendedByMetadata?: boolean;
  manualOverride?: boolean;
  overrideCompatible?: boolean;
  overrideWarning?: string | null;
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

export interface InstalledVersionRecord {
  versionId: string;
  type: string;
  releaseTime: string;
  manifestSha1: string;
  mainClass: string;
  requiredJavaMajor: number;
  recommendedRuntimeId: 'internal-8' | 'internal-17' | 'internal-21' | 'internal-25';
  deviceAbi: 'arm64-v8a' | 'armeabi-v7a';
  assetScope: 'full' | 'core';
  assetIndexId: string;
  clientJarSize: number;
  clientJarSha1: string;
  librariesCount: number;
  librariesBytes: number;
  nativesCount: number;
  nativesExtracted: string[];
  assetsTotalInIndex: number;
  assetsDownloaded: number;
  assetsBytes: number;
  totalBytesOnDisk: number;
  integrityStatus: 'installed' | 'partial' | 'corrupted' | 'missing';
  corruptedFiles: Array<{ kind: string; path: string; expectedSha1: string; actualSha1: string | null; reason: string }>;
  lastVerifiedAt: string | null;
  installedAt: string;
  updatedAt: string;
  minecraftArgumentsPreview: string;
  lwjglGeneration: 2 | 3;
  nativesDir?: string;
  loggingConfigId?: string | null;
  loggingConfigPath?: string | null;
  loggingConfigSha1?: string | null;
  loggingConfigSize?: number;
  loggingConfigArgument?: string | null;
  readyToLaunch?: boolean;
}

export type VersionDownloadJobState =
  | 'queued'
  | 'downloading'
  | 'paused'
  | 'verifying'
  | 'installing'
  | 'completed'
  | 'cancelled'
  | 'failed';

export interface VersionDownloadJob {
  id: string;
  versionId: string;
  type: string;
  abi: 'arm64-v8a' | 'armeabi-v7a';
  assetScope: 'full' | 'core';
  state: VersionDownloadJobState;
  phase: string;
  currentFile: string;
  progress: number;
  bytesDone: number;
  bytesTotal: number;
  filesDone: number;
  filesTotal: number;
  verifiedCount: number;
  skippedVerifiedCount: number;
  repairedCount: number;
  failedCount: number;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  error: string | null;
  startedAt: string;
  updatedAt: string;
  finishedAt: string | null;
  isRepair: boolean;
  recentEvents: string[];
}

export interface IntegrityCheckResult {
  versionId: string;
  status: 'installed' | 'partial' | 'corrupted' | 'missing';
  checkedFiles: number;
  validFiles: number;
  missingFiles: number;
  corruptedFiles: Array<{
    kind: string;
    path: string;
    expectedSha1: string;
    actualSha1: string | null;
    reason: string;
    sizeBytes?: number;
  }>;
  checkedAt: string;
}

export interface MojangVersionDetailResponse {
  id: string;
  type: string;
  releaseTime: string;
  manifestSha1: string;
  metadataUrl: string;
  mainClass: string;
  javaVersion: { component: string; majorVersion: number } | null;
  recommendedRuntimeId?: 'internal-8' | 'internal-17' | 'internal-21' | 'internal-25';
  recommendedJavaMajor?: number;
  runtimeReason?: string;
  lwjglGeneration?: 2 | 3;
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
  totalDownloadBytes?: number;
  loggingConfig?: {
    id: string;
    sha1: string;
    size: number;
    url: string;
    type: string;
    argument: string;
  } | null;
  inheritsFrom?: string | null;
  inheritsFromChain?: string[];
  officialMojangOnly: boolean;
  installed?: InstalledVersionRecord | null;
  activeJob?: VersionDownloadJob | null;
}

export type AccountType = 'OFFLINE' | 'MICROSOFT';

export type AuthenticationStatus =
  | 'Offline'
  | 'Authenticated'
  | 'Expired'
  | 'EntitlementMissing'
  | 'SignedOut';

export interface AccountView {
  uuid: string;
  username: string;
  accountType: AccountType;
  authenticationStatus: AuthenticationStatus;
  isOfficial: boolean;
  hasOfficialEntitlement: boolean;
  canAccessOnlineModeServers: boolean;
  active: boolean;
  storageBucket: 'offline_accounts.json' | 'microsoft_accounts.json';
  accessTokenKind: 'LOCAL_NON_MICROSOFT' | 'MICROSOFT_VAULT_REF';
  accessTokenPreview: string;
  expiresAt?: string | null;
  sessionExpired?: boolean;
  hasRefreshToken?: boolean;
  lastValidatedAt?: string | null;
  warning: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AccountsSnapshotResponse {
  activeAccount: AccountView | null;
  microsoftAccounts: AccountView[];
  offlineAccounts: AccountView[];
  storageIsolation: {
    offlineStore: string;
    microsoftStore: string;
    activeSelection: string;
    storesSeparated: boolean;
    passwordsStored: boolean;
  };
  microsoftOAuthConfigured: boolean;
  microsoftOAuthSecretConfigured?: boolean;
}

export interface PermissionDecision {
  allowed: boolean;
  accountUuid: string;
  accountType: AccountType;
  reason: string;
  warning: string | null;
}

export interface AccountTestCaseResult {
  id: number;
  name: string;
  status: 'pass' | 'fail';
  detail: string;
}

export interface AccountTestSuiteResponse {
  total: number;
  passed: number;
  failed: number;
  executedAt: string;
  results: AccountTestCaseResult[];
}

export type GpuVendor = 'qualcomm' | 'arm' | 'imagination' | 'intel' | 'nvidia' | 'virgl' | 'unknown';
export type RendererCompatibilityStatus = 'compatible' | 'warning' | 'incompatible' | 'not_installed';

export interface GpuProfile {
  id: string;
  label: string;
  description: string;
  simulated: boolean;
  gpuVendor: GpuVendor;
  gpuModel: string;
  driverName: string;
  driverVersion: string;
  eglVersion: string;
  eglVendor: string;
  glesMajor: number;
  glesMinor: number;
  openGlVersionReported: string;
  vulkanSupported: boolean;
  vulkanApiVersion: string;
  vulkanApiMajor: number;
  vulkanApiMinor: number;
  vulkanDriverName: string;
  vulkanExtensions: string[];
  hasTurnipIcd: boolean;
  hasVirglSocket: boolean;
  androidAbi: 'arm64-v8a' | 'armeabi-v7a';
}

export interface RendererBackendSpec {
  id: string;
  displayName: string;
  shortName: string;
  latestVersion: string;
  description: string;
  upstreamRepo: string;
  license: string;
  attribution: string;
  supportedAbis: Array<'arm64-v8a' | 'armeabi-v7a'>;
  requiresGlesMajor: number;
  requiresGlesMinor: number;
  targetOpenGlVersion: string;
  requiresVulkan: boolean;
  requiresVulkanMajor: number;
  requiresVulkanMinor: number;
  requiredVulkanExtensions: string[];
  minMcVersion: string;
  maxMcVersion: string;
  driverPairing: string;
  primaryLibraryName: string;
  requiresVirglEnv: boolean;
  envVars: Record<string, string>;
}

export interface RendererEvaluation {
  spec: RendererBackendSpec;
  installed: boolean;
  installedVersion: string | null;
  libraryLoaded: boolean;
  contextCreated?: boolean;
  framePresented?: boolean;
  rendererActive?: boolean;
  availableForLaunch: boolean;
  selected: boolean;
  isDefault: boolean;
  compatibilityStatus: RendererCompatibilityStatus;
  abiSupported: boolean;
  gpuSupported: boolean;
  driverSummary: string;
  recommendation: string;
  reasons: string[];
}

export interface RenderersSnapshotResponse {
  profile: GpuProfile;
  profiles: GpuProfile[];
  minecraftVersion: string;
  selectedRendererId: string | null;
  defaultRendererId: string | null;
  evaluations: RendererEvaluation[];
  autoDetect: {
    selectedRendererId: string | null;
    selectedRendererName: string;
    recommendedDriver: string;
    minecraftVersion: string;
    gpuProfileLabel: string;
    confidence: 'hardware_match' | 'unavailable';
    reasons: string[];
    rejected: string[];
  };
  honestNote: string;
}

export interface GameInstanceRecord {
  id: string;
  name: string;
  versionId: string;
  runtimeId: string;
  rendererId: string;
  maxMemoryMb: number;
  width: number;
  height: number;
  extraJvmArgs: string;
  gameDir: string;
  versionsDir?: string;
  modsDir: string;
  resourcepacksDir: string;
  shaderpacksDir: string;
  configDir: string;
  savesDir?: string;
  screenshotsDir?: string;
  logsDir: string;
  crashReportsDir: string;
  modLoader: ModLoaderId;
  modLoaderVersion: string | null;
  loaderStatus?: LoaderVerificationStatus;
  createdAt: string;
  updatedAt: string;
}

export interface InstanceFolderSummary {
  instanceId: string;
  folders: Array<{
    name: string;
    path: string;
    exists: boolean;
    fileCount: number;
    sizeBytes: number;
  }>;
  totalBytes: number;
}

export type ModLoaderId = 'vanilla' | 'optifine' | 'fabric' | 'forge' | 'neoforge' | 'quilt';

export interface ModDependencyRef {
  modId: string;
  versionRequirement: string;
  required: boolean;
}

export interface InstalledModView {
  fileName: string;
  path: string;
  enabled: boolean;
  loader: string;
  modId: string | null;
  name: string | null;
  version: string | null;
  authors: string[];
  description: string | null;
  license: string | null;
  gameVersionRequirement: string | null;
  dependencies: ModDependencyRef[];
  conflictsWith: string[];
  sizeBytes: number;
  sha256: string;
}

export interface ModDiagnosticIssue {
  severity: 'error' | 'warning';
  kind: 'loader_mismatch' | 'mc_version_mismatch' | 'missing_dependency' | 'declared_conflict' | 'duplicate_mod_id';
  modFile: string;
  message: string;
}

export interface ModCompatibilityReport {
  instanceId: string;
  instanceLoader: ModLoaderId;
  minecraftVersion: string;
  totalMods: number;
  enabledMods: number;
  incompatibleMods: ModDiagnosticIssue[];
  missingDependencies: ModDiagnosticIssue[];
  conflicts: ModDiagnosticIssue[];
  healthy: boolean;
}

export interface ModBackupInfo {
  fileName: string;
  path: string;
  sizeBytes: number;
  modCount: number;
  createdAt: string;
}

export interface LoaderVersionEntry {
  version: string;
  stable: boolean;
  installerUrl: string | null;
  metadataUrl: string | null;
  sourceHost: string;
  releaseDate?: string | null;
}

export interface LoaderAvailabilityItem {
  loader: ModLoaderId;
  status: 'official' | 'available' | 'unavailable' | 'error';
  count: number;
  latestVersion: string | null;
  sourceUrl: string;
  note: string | null;
}

export interface LoaderAvailabilityResponse {
  mcVersion: string;
  requiredJavaMajor: number;
  javaReason: string;
  freeDiskBytes: number | null;
  installed: boolean;
  loaders: LoaderAvailabilityItem[];
}

export interface FabricApiInfo {
  available: boolean;
  versionId: string | null;
  versionNumber: string | null;
  fileName: string | null;
  downloadUrl: string | null;
  sha1: string | null;
  sizeBytes: number;
  datePublished: string | null;
  projectUrl: string;
}

export interface RemoteModSearchItem {
  source: 'modrinth' | 'curseforge';
  projectId: string;
  slug: string;
  name: string;
  developer: string;
  description: string;
  latestVersion: string | null;
  gameVersions: string[];
  loaders: string[];
  downloads: number;
  license: string | null;
  iconUrl: string | null;
  projectUrl: string;
  categories?: string[];
  dateModified?: string | null;
}

export interface RemoteModVersionItem {
  versionId: string;
  name: string;
  versionNumber: string;
  gameVersions: string[];
  loaders: string[];
  fileName: string;
  downloadUrl: string;
  sizeBytes: number;
  sha1: string | null;
  datePublished?: string | null;
  changelog?: string | null;
  dependencies: Array<{
    projectId: string | null;
    versionId: string | null;
    dependencyType: string;
    name?: string | null;
  }>;
}

export type LoaderInstallState = 'vanilla' | 'installed' | 'incomplete' | 'manual_required' | 'failed';

export interface LoaderVerificationStatus {
  loader: ModLoaderId;
  loaderVersion: string | null;
  mcVersion: string;
  installState: LoaderInstallState;
  readyToLaunch: boolean;
  versionId: string | null;
  inheritsFrom: string | null;
  mainClass: string | null;
  librariesTotal: number;
  librariesDownloaded: number;
  librariesMissing: string[];
  processorsCount: number;
  processorsPending: boolean;
  hasCustomVersionJson: boolean;
  hasNexoraLoaderJson: boolean;
  hasInstallerFile: boolean;
  statusMessage: string;
  manualDownloadUrl?: string | null;
  checkedAt: string;
}

export interface InstalledLoaderProfile {
  id: string;
  inheritsFrom: string;
  mainClass: string | null;
  librariesCount: number;
  type: string;
  jsonPath: string;
}

export interface LoaderInstallManifest {
  loader: ModLoaderId;
  mcVersion: string;
  loaderVersion: string | null;
  versionId?: string | null;
  inheritsFrom?: string | null;
  installState?: LoaderInstallState;
  readyToLaunch?: boolean;
  sourceUrl: string | null;
  mainClass: string | null;
  installerFile: string | null;
  installerSizeBytes: number;
  installerSha256: string | null;
  librariesCount: number;
  librariesDownloaded?: number;
  librariesMissing?: string[];
  librariesSample: Array<{ name: string; url: string; path?: string; downloaded?: boolean }>;
  processorsCount?: number;
  processorsPending?: boolean;
  hasCustomVersionJson?: boolean;
  hasNexoraLoaderJson?: boolean;
  installedAt: string;
  manualDownloadUrl?: string | null;
  note?: string | null;
}

export interface LwjglProfileView {
  generation: 2 | 3;
  lwjglVersion: string;
  glfwBackend: string;
  openglLibrary: string;
  openalLibrary: string;
  openalDriverEnv: string;
  jvmProperties: string[];
}

export interface LaunchPreflightCheck {
  name: string;
  status: 'pass' | 'fail' | 'blocked';
  detail: string;
}

export interface OnDeviceTestItem {
  id: number;
  name: string;
  status: 'blocked';
  detail: string;
}

export interface ProcessStateSnapshot {
  state: 'idle' | 'preparing' | 'starting_jvm' | 'running' | 'stopping' | 'exited' | 'crashed';
  instanceId: string | null;
  versionId: string | null;
  mainClass: string | null;
  exitCode: number | null;
  crashDetected: boolean;
  crashReason: string | null;
  stdoutPipeActive: boolean;
  stderrPipeActive: boolean;
  startedAt: string | null;
  endedAt: string | null;
  logs: string[];
}

export type LaunchErrorCategory =
  | 'JAVA_RUNTIME_ERROR'
  | 'MISSING_LIBRARIES'
  | 'NATIVE_LOADING_ERROR'
  | 'OPENGL_INIT_ERROR'
  | 'AUTH_ERROR'
  | 'OUT_OF_MEMORY'
  | 'MINECRAFT_CRASH';

export interface LaunchStepItem {
  id: number;
  title: string;
  status: 'pending' | 'running' | 'pass' | 'fail' | 'blocked';
  detail: string;
}

export interface LaunchPreflightResponse {
  readyToLaunch: boolean;
  canExecuteInContainer: boolean;
  errorCategory: LaunchErrorCategory | null;
  errorTitle: string | null;
  blockingReasons: string[];
  warnings: string[];
  steps: LaunchStepItem[];
  checks: LaunchPreflightCheck[];
  installedVersionSummary: {
    installed: boolean;
    versionId: string;
    integrityStatus: string;
    clientJarPresent: boolean;
    mainClass: string;
    assetIndexId: string;
    librariesCount: number;
    nativesCount: number;
    assetsDownloaded: number;
    assetsTotalInIndex: number;
    corruptedCount: number;
    requiredJavaMajor: number;
    recommendedRuntimeId: string;
    deviceAbi: string;
  } | null;
  resolvedConfig: {
    instanceId: string;
    instanceName: string;
    versionId: string;
    mainClass: string;
    assetIndexId: string;
    runtimeId: string;
    javaMajor: number;
    javaHome: string;
    libjvmPath: string;
    ldLibraryPath: string;
    gameDir: string;
    modsDir: string;
    resourcepacksDir: string;
    shaderpacksDir: string;
    configDir: string;
    logsDir: string;
    crashReportsDir: string;
    nativesDir: string;
    classpathPreview: string[];
    classpathCount?: number;
    argsFormat?: 'modern' | 'legacy' | 'fallback';
    inheritsFromChain?: string[];
    jvmArgs: string[];
    gameArgs: string[];
    envVars: Record<string, string>;
    commandPreview?: string;
    argsWarnings?: string[];
    memoryInfo?: {
      requestedMb: number;
      allocatedMb: number;
      minMb: number;
      hostTotalMb: number;
      abiCapMb: number;
      clamped: boolean;
      reason: string | null;
    };
    rendererId: string;
    rendererName: string;
    rendererLibraryLoaded: boolean;
    lwjgl: LwjglProfileView;
    account: {
      username: string;
      uuid: string;
      accountType: AccountType;
      userType: 'legacy' | 'msa';
      authenticationStatus?: AuthenticationStatus;
      sessionExpired?: boolean;
      accessTokenKind: 'LOCAL_NON_MICROSOFT' | 'MICROSOFT_VAULT_REF';
      hasOfficialEntitlement: boolean;
    };
    resolution: { width: number; height: number };
    modLoader?: ModLoaderId;
    modLoaderVersion?: string | null;
    loaderVersionId?: string | null;
    loaderReady?: boolean;
    loaderInstallState?: LoaderInstallState;
    loaderStatusMessage?: string;
  } | null;
  loaderStatus?: LoaderVerificationStatus;
  process: ProcessStateSnapshot;
  onDeviceTests: OnDeviceTestItem[];
}

export interface PackCompatibilityInfo {
  status: 'compatible' | 'warning' | 'incompatible';
  expectedFormat: number | null;
  packFormat: number | null;
  supportedRange: string | null;
  message: string;
}

export interface ResourcePackView {
  fileName: string;
  canonicalName: string;
  enabled: boolean;
  orderIndex: number | null;
  packFormat: number | null;
  supportedFormats: string | null;
  description: string | null;
  iconDataUrl: string | null;
  entryCount: number;
  validArchive: boolean;
  sizeBytes: number;
  sha256: string;
  compatibility: PackCompatibilityInfo;
}

export interface PackBackupView {
  fileName: string;
  sizeBytes: number;
  itemCount: number;
  createdAt: string;
}

export interface ShaderProfilePreset {
  name: string;
  raw: string;
  values: Record<string, string>;
}

export interface ShaderConfigView {
  activeShader: string | null;
  shadersEnabled: boolean;
  irisPropertiesPath: string;
  optifinePropertiesPath: string;
  irisSettings: Record<string, string>;
  optifineSettings: Record<string, string>;
}

export interface ShaderRecommendedLoader {
  id: 'iris' | 'oculus' | 'optifine';
  label: string;
  modrinthProjectId: string | null;
  supportedGameLoader: string;
  requiresSodium: boolean;
  installUrl: string;
  note: string;
}

export interface ShaderCompatibilityDetail {
  status: 'compatible' | 'limited' | 'unsupported';
  mcVersion: string;
  detectedLoader: 'iris' | 'optifine' | 'conflict' | 'none';
  exactLoader?: 'iris' | 'oculus' | 'optifine' | 'conflict' | 'none';
  detectedLoaderLabel: string;
  hasIris: boolean;
  hasOculus?: boolean;
  hasSodium: boolean;
  hasEmbeddium?: boolean;
  hasOptiFine: boolean;
  canActivateShaders?: boolean;
  recommendedLoader?: ShaderRecommendedLoader | null;
  rendererId: string;
  rendererLabel: string;
  gpuProfileId: string;
  gpuModel: string;
  glesVersion: string;
  vulkanSupported: boolean;
  notes: string[];
  disclaimer: string;
}

export interface ShaderDownloadJob {
  id: string;
  instanceId: string;
  instanceName: string;
  projectId: string | null;
  versionId: string | null;
  title: string;
  fileName: string;
  downloadUrl: string;
  source: 'modrinth' | 'curseforge';
  expectedSizeBytes: number;
  expectedSha1: string | null;
  expectedSha512: string | null;
  actualSha1: string | null;
  actualSha512: string | null;
  bytesDone: number;
  bytesTotal: number;
  speedBytesPerSec: number;
  progress: number;
  status: 'queued' | 'downloading' | 'verifying' | 'paused' | 'completed' | 'failed' | 'cancelled';
  supportsResume: boolean;
  checksumVerified: boolean;
  error: string | null;
  savedPath: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ShaderPackView {
  fileName: string;
  canonicalName: string;
  enabled: boolean;
  active: boolean;
  validStructure: boolean;
  hasProperties: boolean;
  stageCounts: { vsh: number; fsh: number; gsh: number; csh: number };
  profiles: ShaderProfilePreset[];
  activeProfile: string | null;
  optionKeys: string[];
  currentOverrides: Record<string, string>;
  iconDataUrl: string | null;
  sizeBytes: number;
  sha256: string;
  hasConfigFile: boolean;
  configFilePath: string;
  compatibility: ShaderCompatibilityDetail;
}

export interface OfficialShaderSource {
  id: string;
  name: string;
  author: string;
  url: string;
  host: string;
  note: string;
}

export interface RemoteContentSearchItem {
  source: 'modrinth' | 'curseforge';
  kind: 'resourcepack' | 'shader';
  projectId: string;
  slug: string;
  name: string;
  developer: string;
  description: string;
  latestVersion: string | null;
  gameVersions: string[];
  loaders: string[];
  downloads: number;
  follows?: number;
  license: string | null;
  iconUrl: string | null;
  projectUrl: string;
  categories?: string[];
  resolutions?: string[];
  dateModified?: string | null;
}

export interface RemoteContentVersionItem {
  versionId: string;
  name?: string;
  versionNumber: string;
  versionType?: string;
  gameVersions: string[];
  loaders: string[];
  fileName: string;
  downloadUrl: string;
  sizeBytes: number;
  sha1: string | null;
  sha512?: string | null;
  datePublished?: string | null;
  changelog?: string | null;
}

export interface ContentProvidersStatus {
  modrinth: { configured: boolean };
  curseforge: { configured: boolean };
}

export interface ModrinthProjectDetail {
  id: string;
  slug: string;
  projectType: string;
  title: string;
  description: string;
  body: string;
  categories: string[];
  loaders: string[];
  gameVersions: string[];
  downloads: number;
  followers: number;
  updated: string | null;
  published: string | null;
  license: string | null;
  iconUrl: string | null;
  sourceUrl: string | null;
  issuesUrl: string | null;
  wikiUrl: string | null;
  clientSide: string | null;
  serverSide: string | null;
  projectUrl: string;
  gallery: Array<{
    url: string;
    title: string | null;
    description: string | null;
    featured: boolean;
  }>;
}

export interface ModpackInstanceMeta {
  source: 'modrinth' | 'curseforge' | 'local-mrpack' | 'local-curseforge';
  projectId: string | null;
  slug: string | null;
  name: string;
  author: string | null;
  versionId: string | null;
  versionNumber: string;
  license: string | null;
  allowRedistribution: boolean;
  iconUrl: string | null;
  projectUrl: string | null;
  installedFilesCount: number;
  missingDependencies: string[];
  installedAt: string;
  updatedAt: string;
}

export interface ModpackSearchItem {
  source: 'modrinth' | 'curseforge';
  projectId: string;
  slug: string;
  name: string;
  author: string;
  description: string;
  gameVersions: string[];
  loaders: string[];
  downloads: number;
  license: string | null;
  allowRedistribution: boolean;
  iconUrl: string | null;
  projectUrl: string;
  categories: string[];
  dateModified?: string | null;
}

export interface ModpackScreenshot {
  url: string;
  title: string | null;
  description: string | null;
  featured: boolean;
}

export interface ModpackDetailView extends ModpackSearchItem {
  body: string;
  screenshots: ModpackScreenshot[];
  sourceUrl: string | null;
  issuesUrl: string | null;
  wikiUrl: string | null;
  updatedAt: string | null;
}

export interface ModpackVersionItem {
  versionId: string;
  name: string;
  versionNumber: string;
  changelog: string;
  gameVersions: string[];
  loaders: string[];
  fileName: string;
  downloadUrl: string;
  sizeBytes: number;
  sha1: string | null;
  sha512: string | null;
  datePublished: string | null;
  dependencies: Array<{
    projectId: string | null;
    versionId: string | null;
    dependencyType: string;
  }>;
}

export interface ModpackInstallSummary {
  instance: GameInstanceRecord & { modpack?: ModpackInstanceMeta | null };
  format: 'mrpack' | 'curseforge';
  resolvedMcVersion: string;
  resolvedLoader: ModLoaderId;
  resolvedLoaderVersion: string | null;
  totalManifestFiles: number;
  downloadedFiles: number;
  verifiedHashes: number;
  skippedFiles: number;
  rejectedEntries: string[];
  overridesExtracted: number;
  missingDependencies: string[];
  rolledBack: boolean;
  warnings: string[];
}

export type ControlButtonKind =
  | 'key'
  | 'mouse_left'
  | 'mouse_right'
  | 'mouse_middle'
  | 'scroll_up'
  | 'scroll_down'
  | 'joystick'
  | 'touchpad'
  | 'virtual_keyboard_toggle'
  | 'virtual_mouse_toggle';

export interface TouchControlButton {
  id: string;
  label: string;
  kind: ControlButtonKind;
  glfwKeycode: number;
  mouseButton: number | null;
  xNorm: number;
  yNorm: number;
  widthDp: number;
  heightDp: number;
  scale: number;
  opacity: number;
  toggleMode: boolean;
  passThrough: boolean;
}

export interface GamepadMapping {
  controllerType: 'auto' | 'xbox' | 'playstation' | 'generic_hid';
  deadzone: number;
  lookSensitivity: number;
  invertY: boolean;
  triggerThreshold: number;
  bindings: Record<string, number>;
}

export interface ControlPreset {
  id: string;
  profileName: string;
  builtIn?: boolean;
  mouseSensitivity: number;
  virtualMouseEnabled: boolean;
  virtualKeyboardEnabled: boolean;
  touchpadEnabled: boolean;
  joystickEnabled: boolean;
  invertY: boolean;
  globalOpacity: number;
  globalScale: number;
  buttons: TouchControlButton[];
  gamepad: GamepadMapping;
  updatedAt: string;
}

export interface LauncherSettings {
  defaultRamMb: number;
  resolutionWidth: number;
  resolutionHeight: number;
  fullscreenOnLaunch: boolean;
  defaultRuntimeId: 'internal-8' | 'internal-17' | 'internal-21' | 'internal-25';
  defaultRendererId: string;
  gpuProfileId: string;
  deviceAbi: 'arm64-v8a' | 'armeabi-v7a';
  extraJvmArgs: string;
  keepProcessAliveOnReturn: boolean;
  hideLauncherDuringGame: boolean;
  showTouchOverlayDefault: boolean;
  overlayOpacityDefault: number;
  showWelcomeOnStartup: boolean;
  downloadConcurrency: number;
  glowIntensity: 'subtle' | 'normal' | 'minimal';
  allowExperimentalJava25: boolean;
  language: 'id' | 'en';
  updatedAt: string;
}

export type DownloadTaskStatus = 'queued' | 'downloading' | 'paused' | 'completed' | 'cancelled' | 'failed';
export type DownloadTaskKind = 'version' | 'loader' | 'mod' | 'resourcepack' | 'shader' | 'modpack' | 'runtime' | 'renderer';

export interface DownloadTaskItem {
  id: string;
  title: string;
  source: string;
  kind: DownloadTaskKind;
  progress: number;
  bytesDone: number;
  bytesTotal: number;
  status: DownloadTaskStatus;
  detail: string;
  createdAt: string;
  updatedAt: string;
}

export type LogLevel = 'info' | 'warn' | 'error' | 'crash';

export interface LogEntryItem {
  id: string;
  timestamp: string;
  level: LogLevel;
  source: string;
  message: string;
}

export interface CrashReportItem {
  id: string;
  timestamp: string;
  instanceName: string;
  mcVersion: string;
  runtimeId: string;
  rendererId: string;
  exitCode: number | null;
  reason: string;
  excerpt: string;
}

export type NexoraPageId =
  | 'loading'
  | 'login'
  | 'home'
  | 'java-engine'
  | 'versions'
  | 'installer'
  | 'mod-loaders'
  | 'runtimes'
  | 'renderers'
  | 'mods'
  | 'resourcepacks'
  | 'shaders'
  | 'modpacks'
  | 'instances'
  | 'mc-files'
  | 'multiplayer'
  | 'controls'
  | 'downloads'
  | 'logs'
  | 'statistics'
  | 'settings'
  | 'about'
  | 'launch'
  | 'launch-console'
  | 'files'
  | 'architecture'
  | 'verification';

export interface McFileEntry {
  name: string;
  relPath: string;
  isDir: boolean;
  sizeBytes: number;
  updatedAt: string;
  extension: string;
}

export interface StorageBreakdownItem {
  id: string;
  label: string;
  pathLabel: string;
  sizeBytes: number;
  fileCount: number;
}

export interface StorageInfoResponse {
  totalUsedBytes: number;
  freeDiskBytes: number | null;
  totalDiskBytes: number | null;
  cacheBytes: number;
  breakdown: StorageBreakdownItem[];
  updatedAt: string;
}

export interface MultiplayerServer {
  id: string;
  name: string;
  host: string;
  port: number;
  lastConnectedAt?: string | null;
  status?: 'online' | 'offline' | 'unknown';
  latencyMs?: number | null;
  statusNote?: string | null;
  checkedAt?: string | null;
}

export type AppearanceBannerId = 'landscape' | 'hero' | 'launch' | 'crest';
export type AppearanceAnimSpeed = 'normal' | 'fast' | 'calm' | 'off';

export interface AppearancePrefs {
  bannerId: AppearanceBannerId;
  accentColor: string;
  uiScale: number;
  blurPx: number;
  animSpeed: AppearanceAnimSpeed;
}

export interface PlaySessionRecord {
  id: string;
  instanceId: string;
  versionId: string;
  startedAt: string;
  durationSec: number;
}




