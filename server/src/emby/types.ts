export interface EmbyUser {
  Id: string;
  Name: string;
  HasPassword: boolean;
  PrimaryImageTag?: string;
  ConnectUserName?: string;
  Policy?: {
    IsAdministrator?: boolean;
    IsDisabled?: boolean;
    IsHidden?: boolean;
    IsHiddenRemotely?: boolean;
  };
}

export interface EmbyItem {
  Id: string;
  Name: string;
  Type: string; // Movie | Series | Video | Episode | ...
  IsFolder?: boolean;
  MediaType?: string;
  Overview?: string;
  ProductionYear?: number;
  PremiereDate?: string;
  DateCreated?: string;
  RunTimeTicks?: number;
  Genres?: string[];
  ImageTags?: Record<string, string>;
  BackdropImageTags?: string[];
  SeriesId?: string;
  SeriesName?: string;
  ParentIndexNumber?: number;
  IndexNumber?: number;
}

export interface EmbyItemsResult {
  Items: EmbyItem[];
  TotalRecordCount: number;
}

export interface EmbyAuthResult {
  AccessToken: string;
  User: EmbyUser;
}

export interface EmbySession {
  Id: string;
  DeviceId: string;
  DeviceName: string;
  Client: string;
  UserId?: string;
  UserName?: string;
  SupportsRemoteControl?: boolean;
  AppIconUrl?: string;
  NowPlayingItem?: {
    Id: string;
    Name?: string;
    RunTimeTicks?: number;
  };
  PlayState?: {
    PositionTicks?: number;
    IsPaused?: boolean;
  };
}

export interface EmbyMediaSource {
  Id: string;
  Container?: string;
  SupportsDirectPlay?: boolean;
  SupportsDirectStream?: boolean;
  SupportsTranscoding?: boolean;
  TranscodingUrl?: string;
}

export interface EmbyPlaybackInfoResult {
  MediaSources?: EmbyMediaSource[];
  PlaySessionId?: string;
  ErrorCode?: string;
}

export type Category = 'movies' | 'tv' | 'anime' | 'standup' | 'theatre';

export interface GuideItem {
  id: string;
  name: string;
  type: 'Movie' | 'Series' | 'Video';
  category: Category;
  overview?: string;
  year?: number;
  premiereMs?: number;
  genres: string[];
  runtimeSeconds: number;
  primaryImageTag?: string;
  backdropImageTag?: string;
  performer?: string;
  title?: string;
}
