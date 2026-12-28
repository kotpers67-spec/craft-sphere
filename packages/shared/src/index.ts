export type ServerStatus = 'offline' | 'starting' | 'online' | 'stopping';

export type TunnelType = 'playit' | 'zerotier' | 'upnp' | 'lan' | 'vpn';

export interface VpnAdapterInfo {
  name: string;
  provider:
    | 'Radmin VPN'
    | 'ZeroTier'
    | 'Tailscale'
    | 'Hamachi'
    | 'NetBird'
    | 'NordVPN'
    | 'Windscribe'
    | 'ExpressVPN'
    | 'Proton VPN'
    | 'hide.me'
    | 'WireGuard'
    | 'OpenVPN'
    | 'VPN';
  ip: string;
}

export interface VpnProviderInfo {
  id: string;
  name: string;
  description: string;
  requiresRegistration: boolean;
  bundledInSetup: boolean;
  downloadUrl: string;
  websiteUrl: string;
  detectedIp: string | null;
  installed: boolean;
}

export type CoreSoftware =
  | 'paper'
  | 'purpur'
  | 'folia'
  | 'fabric'
  | 'forge'
  | 'neoforge'
  | 'vanilla';

export type PlayitState = 'idle' | 'claiming' | 'online' | 'error' | 'missing_binary';

/** @deprecated Transitional alias for M2/M4/M5 unowned callers */
export type LegacyTunnelType = 'local' | 'p2p-mesh' | 'wireguard';

/** @deprecated Use CoreSoftware instead (kept until M2 migrates server-scanner/server-manager) */
export type ServerSoftwareType = CoreSoftware | 'spigot';

/** @deprecated Use TunnelType instead */
export type P2PProtocol =
  | 'craftsphere-p2p'
  | 'wireguard'
  | 'playit'
  | 'upnp'
  | 'lan'
  | 'zerotier';

export interface ServerMetrics {
  cpuUsagePercent: number;
  memoryUsedMb: number;
  memoryMaxMb: number;
  memoryMeasured?: boolean;
  tps: number | null;
  mspt?: number | null;
  uptimeSeconds: number;
}

export interface Player {
  name: string;
  uuid?: string;
  online?: boolean;
  op?: boolean;
  whitelisted?: boolean;
  banned?: boolean;
  ping?: number;
}

export interface PlayerRecord {
  uuid: string;
  name: string;
  level?: number;
  bypassesPlayerLimit?: boolean;
  created?: string;
  source?: string;
  expires?: string;
  reason?: string;
}

export interface ServerProperties {
  'server-port'?: number;
  'max-players'?: number;
  'gamemode'?: 'survival' | 'creative' | 'adventure' | 'spectator';
  'difficulty'?: 'peaceful' | 'easy' | 'normal' | 'hard';
  'pvp'?: boolean;
  'online-mode'?: boolean;
  'white-list'?: boolean;
  'motd'?: string;
  'level-name'?: string;
  'level-seed'?: string;
  'view-distance'?: number;
  'simulation-distance'?: number;
  'allow-flight'?: boolean;
  'enable-command-block'?: boolean;
  'spawn-monsters'?: boolean;
  'spawn-animals'?: boolean;
  'spawn-protection'?: number;
  'hardcore'?: boolean;
  [key: string]: any;
}

export interface ServerCoreVersion {
  id: string;
  name: string;
  software: ServerSoftwareType;
  gameVersion: string;
  build?: string;
  downloadUrl?: string;
}

export interface ModGalleryImage {
  url: string;
  featured: boolean;
  title?: string;
  description?: string;
}

export type ModSource =
  | 'all'
  | 'modrinth'
  | 'spigot'
  | 'hangar'
  | 'polymart'
  | 'curseforge'
  | 'ru_inside'
  | 'bukkit'
  | 'github'
  | 'builtbybit'
  | 'local';

export interface ModItem {
  id: string;
  slug: string;
  title: string;
  description: string;
  bodyMarkdown?: string;
  iconUrl?: string;
  gallery?: ModGalleryImage[];
  downloads: number;
  follows?: number;
  ratingScore?: number;
  rating?: number;
  price?: string;
  testedVersions?: string[];
  author: string;
  categories: string[];
  clientSide: 'required' | 'optional' | 'unsupported';
  serverSide: 'required' | 'optional' | 'unsupported';
  installed?: boolean;
  installedVersion?: string;
  projectType: 'mod' | 'plugin' | 'modpack';
  source: ModSource;
  sourceUrl?: string;
  downloadUrl?: string;
  externalUrl?: string;
  gameVersions?: string[];
  dependencies?: string[];
  fileSize?: number;
}

export type ModCatalogItem = ModItem;

export interface SearchModsQuery {
  query?: string;
  version?: string;
  loader?: string;
  source?: ModSource;
  category?: string;
  offset?: number;
  limit?: number;
}

export interface SearchModsResponse {
  hits: ModCatalogItem[];
  total_hits: number;
  items: ModCatalogItem[];
  total: number;
  hasMore: boolean;
  offset: number;
  requiresApiKey?: boolean;
  unavailable?: boolean;
  error?: string;
}

export interface InstalledModItem {
  fileName: string;
  filename: string;
  name: string;
  id?: string;
  source?: string;
  version?: string;
  type: 'mod' | 'plugin';
  size: number;
  sizeBytes: number;
  modifiedAt: string;
  enabled: boolean;
  folder: 'mods' | 'plugins';
}

export interface ModDownloadProgress {
  id: string;
  fileName?: string;
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  status: 'downloading' | 'completed' | 'error';
  message?: string;
}

export interface PeerInfo {
  id: string;
  nickname: string;
  connectedAt: string;
  pingMs: number;
  isHost: boolean;
  address?: string;
}

/** @deprecated Use PeerInfo instead */
export type P2PRoomPeer = PeerInfo;

/** @deprecated Transition type until M4/M5 migrates FriendsTunnelPage & QuickSetupWizard */
export interface P2PRoomSession {
  roomCode: string;
  shareUrl: string;
  protocol: P2PProtocol;
  peers: PeerInfo[];
  isActive: boolean;
  virtualIp: string;
  serverPort: number;
}

export interface TunnelStatus {
  enabled: boolean;
  type: TunnelType | LegacyTunnelType;
  isOnline: boolean;
  address?: string;
  roomCode?: string;
  playitState?: PlayitState;
  claimUrl?: string;
  zerotierNetworkId?: string;
  upnpExternalIp?: string;
  error?: string;
  peers?: PeerInfo[];
  inviteLink?: string;
  /** @deprecated Use address instead */
  publicAddress: string;
  /** @deprecated Use port from address/config */
  port: number;
  /** @deprecated */
  latencyMs?: number;
  /** @deprecated Use inviteLink instead */
  shareUrl?: string;
  /** @deprecated Use roomCode / peers / inviteLink directly */
  p2pRoom?: P2PRoomSession;
}

export interface DeepLinkPayload {
  url: string;
  path: string;
  code?: string;
  action?: string;
  proto?: TunnelType;
  addr?: string;
  net?: string;
  params: Record<string, string>;
}

export interface InvitePayload {
  code: string;
  proto: TunnelType;
  addr: string;
  net?: string;
  deepLink: string;
  webLink?: string;
  version?: string;
  serverName?: string;
}

export interface AppSettings {
  language: 'ru' | 'en';
  onboardingCompleted: boolean;
  curseforgeApiKey?: string;
  tlauncherPath?: string;
  autoCopyOnPlay: boolean;
  themeMode: 'dark' | 'light';
  layoutMode: 'bento' | 'asymmetric' | 'split';
  accentPreset: 'emerald' | 'amber' | 'cyan' | 'custom';
  customColors?: {
    accent: string;
    surface?: string;
    background?: string;
  };
}

export interface ZeroTierNetworkStatus {
  id: string;
  name: string;
  status: 'DISCONNECTED' | 'REQUESTING_CONFIGURATION' | 'AUTH_WAIT' | 'OK' | 'ACCESS_DENIED' | 'NOT_FOUND';
  type: 'PRIVATE' | 'PUBLIC';
  mac: string;
  assignedAddresses: string[];
  virtualIp: string | null;
  bridge: boolean;
  broadcastEnabled: boolean;
  portDeviceName: string;
}

export interface ZeroTierTunnelState {
  serviceRunning: boolean;
  nodeId: string | null;
  version: string | null;
  activeNetworks: ZeroTierNetworkStatus[];
}

export interface ServerProfile {
  id: string;
  name: string;
  description?: string;
  folderPath?: string;
  software: ServerSoftwareType;
  version: string;
  port: number;
  maxMemoryMb?: number;
  createdAt?: string;
  /** @deprecated Transition fields for M2/M4/M5 */
  autoStart?: boolean;
  lastPlayed?: string;
  motd?: string;
  isCurrent?: boolean;
}

export type BackupType = 'full' | 'world_only' | 'configs_only';

export interface WorldData {
  name: string;
  sizeBytes: number;
  lastModified: string;
  isCurrent: boolean;
  seed?: string;
  generator?: string;
  hardcore?: boolean;
}

export interface CreateWorldPayload {
  name: string;
  seed?: string;
  generator?: 'default' | 'flat' | 'largeBiomes' | 'amplified';
  hardcore?: boolean;
  setActive?: boolean;
}

export interface CreateWorldResponse {
  success: boolean;
  world?: WorldData;
  message: string;
  requiresRestart?: boolean;
}

export interface ServerBackup {
  id: string;
  fileName: string;
  sizeBytes: number;
  createdAt: string;
  comment?: string;
  backupType?: BackupType;
}

export interface RestoreBackupResponse {
  success: boolean;
  backupId: string;
  restoredFiles?: number;
  message: string;
}

export interface FileEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  sizeBytes: number;
  lastModified: string;
}

export interface ServerStartError {
  title: string;
  message: string;
  solutions: string[];
  logTail?: string[];
  missingJavaVersion?: number;
  timestamp: string;
}

export interface ServerFullState {
  currentServerId: string;
  servers: ServerProfile[];
  status: ServerStatus;
  metrics: ServerMetrics;
  software: ServerSoftwareType;
  version: string;
  ip: string;
  port: number;
  tunnel: TunnelStatus;
  playersOnline: Player[];
  playerCount: number;
  maxPlayers: number;
  motd: string;
  autoStart: boolean;
  discordWebhookUrl?: string;
  localAddress?: string;
  lanAddress?: string;
  onlineMode?: boolean;
  lastError?: ServerStartError | null;
}

export interface ScannedServerInfo {
  name: string;
  serverDir: string;
  software: ServerSoftwareType;
  version: string;
  jarName: string;
  port: number;
  motd: string;
  worldsCount: number;
  worlds: string[];
  modsCount: number;
  mods: string[];
  pluginsCount: number;
  plugins: string[];
  opsCount: number;
  whitelistCount: number;
  hasEula: boolean;
  eulaAccepted: boolean;
  isValidServer?: boolean;
  properties?: ServerProperties;
  errors?: string[];
  warnings?: string[];
}

export interface ImportServerRequest {
  folderPath?: string;
  targetDir?: string;
  name?: string;
}

export interface ScanFolderRequest {
  folderPath?: string;
  targetDir?: string;
}

export interface CoreDownloadProgress {
  software: ServerSoftwareType;
  gameVersion: string;
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  speedMb: number;
  status: 'idle' | 'downloading' | 'completed' | 'error';
  message?: string;
}

export interface AdaptiveMemoryRecommendation {
  totalSystemMb: number;
  freeSystemMb: number;
  recommendedMb: number;
  minMb: number;
  maxMb: number;
  recommendedFlag: string;
  availableCpuCores: number;
}

export interface AutostartConfig {
  enabled: boolean;
  serverIds: string[];
  isTaskRegistered?: boolean;
}

export type DimensionType = 'overworld' | 'the_nether' | 'nether' | 'the_end';

export type BotState = 'connecting' | 'online' | 'reconnecting' | 'idle' | 'disconnected' | 'error';

export interface BotInfo {
  id: string;
  username: string;
  host: string;
  port: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  dimension: string;
  connected: boolean;
  state: BotState;
  locked: boolean;
  lockPos?: { x: number; y: number; z: number; yaw: number; pitch: number };
  health: number;
  food: number;
  uptimeSecs: number;
  chunksLoaded: number;
  createdAt: number;
  pingMs?: number;
  lastError?: string | null;
  onlineMode?: boolean;
  playingMacroId?: string | null;
  chatLog?: Array<{ text: string; timestamp: number }>;
}

export interface BotPovBlock {
  dx: number;
  dy: number;
  dz: number;
  x: number;
  y: number;
  z: number;
  id: string;
}

export interface BotControlPayload {
  keys?: {
    forward?: boolean;
    back?: boolean;
    left?: boolean;
    right?: boolean;
    jump?: boolean;
    sneak?: boolean;
    sprint?: boolean;
  };
  deltaYaw?: number;
  deltaPitch?: number;
  yaw?: number;
  pitch?: number;
  action?: 'attack' | 'use' | 'none';
  durationMs?: number;
}

export interface BotChatPayload {
  message: string;
}

export interface ChunkLoaderBot {
  id: string;
  name: string;
  dimension: DimensionType;
  x: number;
  y: number;
  z: number;
  ping: number;
  keepAlive: boolean;
  status: 'active' | 'idle' | 'disconnected';
  loadedChunksRadius: number;
  createdAt: number;
  lastHeartbeat: number;
}

export interface CreateBotPayload {
  username?: string;
  name?: string;
  dimension?: DimensionType;
  x?: number;
  y?: number;
  z?: number;
  accessToken?: string;
  stayOnline?: boolean;
}

export interface TeleportBotPayload {
  x: number;
  y: number;
  z: number;
  dimension?: DimensionType;
}
