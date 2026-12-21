export type ActiveTab = 'youtube' | 'facebook' | 'tiktok' | 'file' | 'api';

export type ApiFormat = 'mp3' | 'mp4' | 'webm';
export type FileOutputFormat = 'mp3' | 'mp4' | 'webm' | 'm4a' | 'wav';
export type AudioBitrate = '320' | '256' | '192' | '128';
export type VideoQuality = 'original' | '1080p' | '720p' | '480p' | '360p';
export type QualityProfile = 'hemat' | 'seimbang' | 'tinggi';
export type ApiMode = 'single' | 'button' | 'widget' | 'widgetv2';

export interface ApiEndpoints {
  singleMp3: string;
  singleMp4: string;
  singleWebm: string;
  buttonMp3: string;
  buttonMp4: string;
  buttonWebm: string;
  widget: string;
  widgetv2: string;
}

export interface TikTokDetails {
  authorHandle: string;
  authorName: string;
  durationSec: number;
  playCount: number;
  likeCount: number;
  commentCount: number;
  musicTitle: string;
  musicAuthor: string;
  hasHd: boolean;
  hasPlay: boolean;
  hasWm: boolean;
  hasMusic: boolean;
  hdSizeBytes: number | null;
  playSizeBytes: number | null;
  wmSizeBytes: number | null;
  musicSizeBytes: number | null;
  coverProxyUrl: string | null;
  downloadUrls: {
    hdplay: string;
    play: string;
    wmplay: string;
    music: string;
  };
}

export interface InspectedMedia {
  url: string;
  platform: string;
  platformLabel: string;
  mediaKind: string;
  videoId: string | null;
  title: string;
  author: string;
  thumbnailUrl: string | null;
  embedUrl: string | null;
  durationSec: number | null;
  durationSource: 'tikwm' | 'oembed' | 'page' | 'none';
  metadataSource: 'oembed' | 'opengraph' | 'tikwm' | 'parsed';
  endpoints: ApiEndpoints;
  legacyEndpoints?: ApiEndpoints;
  tiktok?: TikTokDetails;
  inspectedAt: string;
}

export interface MediaProbeResult {
  durationSec: number;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  bitrateKbps: number | null;
}

export interface ProviderCheck {
  id: string;
  name: string;
  purpose: string;
  reachable: boolean;
  statusCode: number;
  note: string;
}

export interface ApiStatusResult {
  allHealthy: boolean;
  reachable: boolean;
  checkedAt: string;
  message: string;
  providers: ProviderCheck[];
}

export interface HistoryItem {
  id: string;
  source: 'youtube' | 'facebook' | 'tiktok' | 'file' | 'other';
  title: string;
  urlOrName: string;
  format: string;
  quality: string;
  estimatedSize?: string;
  createdAt: string;
  downloadUrl?: string;
  thumbnailUrl?: string | null;
}
