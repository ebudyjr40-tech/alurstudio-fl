export type CharacterSlotId =
  | 'char_a'
  | 'char_b'
  | 'char_c'
  | 'char_d'
  | 'char_e'
  | 'char_f'
  | 'char_g'
  | 'char_h';

export type SpeakerId = 'narrator' | CharacterSlotId;

export type StoryLanguage = 'id' | 'en' | 'ru' | 'ar' | 'de';

export type NarrativeMode = 'auto' | 'third_person' | 'first_person' | 'pov';

export type StoryDeliveryStyle = 'auto' | 'story' | 'education';

export type VideoAspectRatio = '16:9' | '9:16';

export type SfxTiming = 'start' | 'middle' | 'end';

export type CharacterScreenSide =
  | 'far_left'
  | 'left'
  | 'center_left'
  | 'center'
  | 'center_right'
  | 'right'
  | 'far_right'
  | 'bg_center';

export type VoEngineProvider = 'elevenlabs' | 'edge_tts' | 'gemini_tts';

export type GeminiTtsModelId =
  | 'gemini-3.8-flash-tts'
  | 'gemini-3.8-flash-lite-tts';

export type GeminiTtsVoiceName =
  | 'Puck'
  | 'Charon'
  | 'Kore'
  | 'Fenrir'
  | 'Zephyr'
  | 'Aoede'
  | 'Leda'
  | 'Orus'
  | 'Enceladus'
  | 'Iapetus'
  | 'Umbriel'
  | 'Algieba'
  | 'Despina'
  | 'Erinome'
  | 'Algenib'
  | 'Rasalgethi'
  | 'Laomedeia'
  | 'Achernar'
  | 'Alnilam'
  | 'Schedar'
  | 'Gacrux'
  | 'Pulcherrima'
  | 'Achird'
  | 'Zubenelgenubi'
  | 'Vindemiatrix'
  | 'Sadachbia'
  | 'Sadaltager'
  | 'Sulafat';

export type TtsLineProvider =
  | 'elevenlabs'
  | 'edge_tts'
  | 'gemini_tts'
  | 'gemini_preview'
  | 'upload';

export type CameraMotion =
  | 'slow_zoom_in'
  | 'slow_zoom_out'
  | 'pan_left'
  | 'pan_right'
  | 'static';

export type SceneTrack = 'main_spine' | 'detour';

export interface HookTts {
  text: string;
  speaker: SpeakerId;
  tts_notes: string;
  image_url?: string;
  image_file?: string;
  media_type?: string;
  audio_file?: string;
  audio_url?: string;
  duration_sec?: number;
  tts_provider?: TtsLineProvider;
  edge_rate?: number;
  edge_pitch?: number;
  edge_volume?: number;
  prosody_note?: string;
  rendered_voice?: string;
}

export interface NarratorVoiceConfig {
  name?: string;
  voice_style: string;
  gemini_voice: GeminiTtsVoiceName;
  voice_locked?: boolean;
  voice_stability?: number;
  voice_similarity?: number;
  voice_speed?: number;
  voice_seed?: number;
  edge_voice?: string;
  edge_rate?: number;
  edge_pitch?: number;
  edge_volume?: number;
  vo_provider?: VoEngineProvider;
}

export interface CharacterMeta {
  id: CharacterSlotId;
  name: string;
  role: string;
  visual_bible: string;
  outfit_dna?: string;
  reference_sheet_url?: string;
  voice_style: string;
  gemini_voice: GeminiTtsVoiceName;
  dna_locked?: boolean;
  outfit_locked?: boolean;
  voice_locked?: boolean;
  voice_stability?: number;
  voice_similarity?: number;
  voice_speed?: number;
  voice_seed?: number;
  edge_voice?: string;
  edge_rate?: number;
  edge_pitch?: number;
  edge_volume?: number;
  vo_provider?: VoEngineProvider;
}

export type SeatingPosturePreset =
  | 'auto'
  | 'seated_chairs'
  | 'seated_floor'
  | 'standing'
  | 'counter_table'
  | 'free';

export interface LocationMeta {
  id: string;
  name: string;
  environment_dna: string;
  weather_dna?: string;
  weather_locked?: boolean;
  dna_locked?: boolean;
  seating_posture?: SeatingPosturePreset;
  posture_locked?: boolean;
}

export interface VoiceLine {
  line_id: string;
  speaker: SpeakerId;
  text: string;
  audio_file: string;
  audio_url?: string;
  duration_sec?: number;
  tts_provider?: TtsLineProvider;
  audio_locked?: boolean;
  edge_rate?: number;
  edge_pitch?: number;
  edge_volume?: number;
  prosody_note?: string;
  rendered_voice?: string;
}

export interface ChoiceOption {
  option_id: string;
  label: string;
  detour_scene_id: string;
  merges_back_to: string;
}

export interface InteractiveChoice {
  enabled: boolean;
  prompt_question: string;
  options: ChoiceOption[];
}

export type FlowPromptFormat = 'json' | 'narrative';

export type ShotExpressionPreset =
  | 'auto'
  | 'tenang'
  | 'gembira'
  | 'excited'
  | 'puas_sinis'
  | 'bangkit_tegas'
  | 'penasaran'
  | 'kaget'
  | 'sedih_haru'
  | 'serius_fokus';

export type ShotCameraFraming =
  | 'auto'
  | 'medium'
  | 'over_the_shoulder'
  | 'foreground_frame'
  | 'close_up'
  | 'wide_establishing'
  | 'two_shot_candid'
  | 'prop_insert'
  | 'whiteboard_diagram'
  | 'concept_illustration'
  | 'low_angle'
  | 'high_angle'
  | 'tracking_follow'
  | 'dutch_angle'
  | 'back_shot'
  | 'extreme_close_up';

export type ComicBackgroundMode =
  | 'auto'
  | 'full_scene'
  | 'plain_white'
  | 'speed_lines'
  | 'soft_blur'
  | 'monochrome_accent'
  | 'chibi_gag';

export type SpeechBubbleStyle = 'round' | 'shout' | 'thought' | 'tag';

export type SpeechBubbleTail =
  | 'bottom'
  | 'bottom_left'
  | 'bottom_right'
  | 'top'
  | 'left'
  | 'right'
  | 'none';

export interface SpeechBubbleItem {
  id: string;
  text: string;
  style: SpeechBubbleStyle;
  tail: SpeechBubbleTail;
  x: number;
  y: number;
  font_size?: number;
  delay_sec?: number;
  bg_color?: string;
  text_color?: string;
}

export type DirectorIntensity = 'subtle' | 'normal' | 'dynamic';

export type DirectorThemeId =
  | 'auto'
  | 'science'
  | 'cinematic'
  | 'comedy'
  | 'mystery'
  | 'documentary';

export type ConcreteDirectorThemeId = Exclude<DirectorThemeId, 'auto'>;

export type DirectorEffectVolume = 'soft' | 'normal' | 'loud';

export type DirectorTransitionId =
  | 'fade'
  | 'fadewhite'
  | 'wiperight'
  | 'wipeleft'
  | 'slideleft'
  | 'smoothleft'
  | 'circleopen'
  | 'dissolve';

export type MicroSfxId =
  | 'whoosh'
  | 'pop'
  | 'sub_drop'
  | 'tap_soft'
  | 'air_soft'
  | 'metal_clang'
  | 'soft_sweep'
  | 'thud'
  | 'swish'
  | 'braam'
  | 'ding'
  | 'sparkle'
  | 'glitch';

export type KineticCardStyleId =
  | 'glow_bar'
  | 'impact_box'
  | 'neon_split'
  | 'editorial'
  | 'stamp_flash'
  | 'minimal_underline'
  | 'cyber_frame'
  | 'warm_cinema'
  | 'science_grid'
  | 'comic_punch'
  | 'bold_banner'
  | 'typewriter_tag'
  | 'dramatic_fade'
  | 'clean_center';

export type ScreenElementKind =
  | 'character_name'
  | 'stamp'
  | 'fact_card'
  | 'keyword'
  | 'stat_number';

export interface DirectorScreenElement {
  kind: ScreenElementKind;
  title: string;
  subtitle?: string;
  accent?: 'theme' | 'red' | 'cyan' | 'amber' | 'emerald';
}

export interface DirectorTitleCard {
  text: string;
  subtitle?: string;
  style: KineticCardStyleId;
  duration_sec?: number;
}

export interface VideoDirectorItem {
  scene_id: string;
  mood_emoji?: string;
  energy?: number;
  transition: DirectorTransitionId;
  room_ambience?: boolean;
  micro_sfx: MicroSfxId[];
  camera_shake?: boolean;
  title_card?: DirectorTitleCard;
  screen_element?: DirectorScreenElement;
}

export interface VideoDirectorSettings {
  enabled: boolean;
  intensity: DirectorIntensity;
  theme: DirectorThemeId;
  resolved_theme?: ConcreteDirectorThemeId;
  effect_volume: DirectorEffectVolume;
  enable_micro_sfx: boolean;
  enable_transitions_motion: boolean;
  enable_film_grade: boolean;
  enable_title_cards: boolean;
  enable_progress_bar: boolean;
  enable_screen_elements: boolean;
  enable_follow_cta: boolean;
  follow_cta_question?: string;
  follow_cta_button?: string;
  enable_hook_cover: boolean;
  hook_cover_title?: string;
  hook_cover_subtitle?: string;
  enable_loudnorm_tiktok: boolean;
  plan_summary?: string;
  plan_items?: VideoDirectorItem[];
}

export interface VideoBgmConfig {
  prompt?: string;
  audio_url?: string;
  filename?: string;
  duration_sec?: number;
  volume: number;
  auto_ducking: boolean;
}

export type SubtitleFontPresetId =
  | 'poppins'
  | 'montserrat'
  | 'impact'
  | 'anton'
  | 'bebas'
  | 'oswald'
  | 'archivo_black'
  | 'russo_one'
  | 'plus_jakarta'
  | 'fredoka'
  | 'playfair'
  | 'merriweather'
  | 'typewriter'
  | 'orbitron'
  | 'pixel';

export interface VideoSubtitleStyle {
  enabled: boolean;
  size_percent: number;
  outline_percent: number;
  text_color: string;
  active_word_color: string;
  follow_theme_color: boolean;
  outline_color: string;
  words_per_view: 2 | 3 | 4 | 5 | 0;
  font_preset: SubtitleFontPresetId;
  uppercase: boolean;
  dark_background: boolean;
  pop_animation: boolean;
  position_x: number;
  position_y: number;
}

export interface SceneImageFrame {
  id: string;
  image_file: string;
  image_url?: string;
  media_type?: 'image' | 'video';
  caption?: string;
  camera_motion?: CameraMotion;
  speaker?: CharacterSlotId;
  line_id?: string;
  expression?: ShotExpressionPreset;
  shot_framing?: ShotCameraFraming;
  comic_bg_mode?: ComicBackgroundMode;
  same_pose_reaction?: boolean;
  speech_bubbles?: SpeechBubbleItem[];
  is_text_card?: boolean;
  text_card_headline?: string;
  text_card_style?: KineticCardStyleId;
}

export interface StoryScene {
  scene_id: string;
  track: SceneTrack;
  image_file: string;
  image_url?: string;
  media_type?: 'image' | 'video';
  extra_images?: SceneImageFrame[];
  image_prompt: string;
  camera_motion: CameraMotion;
  primary_speaker?: CharacterSlotId;
  expression?: ShotExpressionPreset;
  shot_framing?: ShotCameraFraming;
  comic_bg_mode?: ComicBackgroundMode;
  speech_bubbles?: SpeechBubbleItem[];
  is_text_card?: boolean;
  text_card_headline?: string;
  text_card_style?: KineticCardStyleId;
  badge: string;
  bgm_mood?: string;
  sfx_id?: string;
  sfx_timing?: SfxTiming;
  sfx_volume?: number;
  cast_ids?: CharacterSlotId[];
  character_positions?: Partial<Record<CharacterSlotId, CharacterScreenSide>>;
  blocking_locked?: boolean;
  location_id?: string;
  seating_posture?: SeatingPosturePreset;
  lines: VoiceLine[];
  interactive_choice: InteractiveChoice;
}

export interface StoryProject {
  project_title: string;
  story_idea?: string;
  story_summary_localized?: string;
  story_cta?: string;
  active_series?: ActiveStorySeries;
  narrative_mode?: NarrativeMode;
  delivery_style?: StoryDeliveryStyle;
  include_narrator?: boolean;
  custom_characters_hint?: string;
  custom_locations_hint?: string;
  target_main_scenes?: number;
  target_include_detour?: boolean;
  channel_watermark: string;
  visual_style_anchor: string;
  aspect_ratio?: VideoAspectRatio;
  language?: StoryLanguage;
  vo_provider?: VoEngineProvider;
  gemini_tts_model?: GeminiTtsModelId;
  gemini_tts_style?: string;
  gemini_expressive_tags?: boolean;
  elevenlabs_model_id: string;
  voice_speed?: number;
  voice_style_exaggeration?: number;
  edge_tts_rate?: number;
  edge_tts_pitch?: number;
  edge_tts_volume?: number;
  auto_inject_locked_dna?: boolean;
  auto_inject_locked_location?: boolean;
  auto_inject_locked_blocking?: boolean;
  flow_prompt_format?: FlowPromptFormat;
  flow_include_extras?: boolean;
  flow_region_era?: string;
  flow_crowd_clothing?: string;
  video_director?: VideoDirectorSettings;
  video_bgm?: VideoBgmConfig;
  subtitle_style?: VideoSubtitleStyle;
  voice_model_locked?: boolean;
  hook_tts: HookTts;
  narrator_voice?: NarratorVoiceConfig;
  voices: Record<SpeakerId, string>;
  characters: CharacterMeta[];
  locations?: LocationMeta[];
  scenes: StoryScene[];
  telegram: {
    bot_token_env: string;
    chat_id_env: string;
  };
}

export interface ServerConfigStatus {
  geminiConfigured: boolean;
  geminiImageConfigured?: boolean;
  elevenLabsConfigured: boolean;
  telegramConfigured: boolean;
  ffmpegAvailable: boolean;
  metaConfigured?: boolean;
  youtubeOAuthConfigured?: boolean;
  youtubeTokenConfigured?: boolean;
  cloudflareConfigured?: boolean;
}

export interface ElevenLabsCheckResult {
  ok: boolean;
  configured: boolean;
  keyPreview: string;
  startsWithSk: boolean;
  tier?: string;
  characterCount?: number;
  characterLimit?: number;
  voicesOk: boolean;
  voicesCount?: number;
  ttsOk: boolean;
  upstreamStatus?: number;
  errorStatus?: string;
  rawDetailMessage?: string;
  diagnosis: string;
}

export interface SyncAuditItem {
  scene_id: string;
  status: 'aligned' | 'needs_revision';
  issue: string;
  suggested_image_prompt: string;
  suggested_cast_ids?: CharacterSlotId[];
  suggested_shot_captions?: Array<{
    shot_index: number;
    caption: string;
  }>;
}

export interface SyncAuditResult {
  overall_summary: string;
  items: SyncAuditItem[];
}

export interface RenderResult {
  videoUrl: string;
  filename: string;
  durationSec: number;
  fileSizeBytes: number;
  scenesRendered: number;
  aspectRatio?: VideoAspectRatio;
  audioLinesUsed?: number;
  silentLinesCount?: number;
  totalLinesRendered?: number;
  sfxUsedCount?: number;
}

export interface ElevenLabsVoiceOption {
  voice_id: string;
  name: string;
  category: string;
  gender?: string;
  accent?: string;
  description?: string;
  freeTierSafe: boolean;
}

export interface EdgeTtsVoiceOption {
  shortName: string;
  friendlyName: string;
  gender: string;
  locale: string;
  language: string;
  personalities?: string[];
  curated?: boolean;
  styleHint?: string;
}

export interface TelegramVerifyInfo {
  ok: boolean;
  botUsername: string;
  botName: string;
  chatId: string;
  chatType: string;
  chatTitle: string;
  chatUsername?: string;
  error?: string;
}

export type PipelineStepId =
  | 'story'
  | 'flow'
  | 'voices'
  | 'preview'
  | 'render'
  | 'export';

export type StoryIdeaCategory =
  | 'all'
  | 'folklore'
  | 'romance'
  | 'adventure'
  | 'mystery'
  | 'family'
  | 'comedy'
  | 'fantasy'
  | 'undercover_ceo'
  | 'isekai_op'
  | 'political_satire'
  | 'cliffhanger'
  | 'motivation'
  | 'islamic'
  | 'health_talking'
  | 'unique_facts'
  | 'education';

export type StoryIdeaSeriesMode = 'standalone' | 'sequel';

export interface StoryIdeaEpisode {
  episode_number: number;
  episode_title: string;
  summary: string;
  cliffhanger_hook?: string;
}

export interface SequelEpisodeRecap {
  episode_number: number;
  episode_title: string;
  ending_location_id?: string;
  ending_location_name?: string;
  all_locations?: Array<{ id: string; name: string }>;
  hook_tts_text?: string;
  ending_scene_badges: string[];
  key_events_summary: string;
  final_scene_dialogue: string;
  cast_names: string[];
}

export type SequelTimeGapMode = 'same_day' | 'multi_day';

export interface ActiveStorySeries {
  series_id: string;
  series_title: string;
  series_premise: string;
  total_episodes: number;
  current_episode: number;
  episodes: StoryIdeaEpisode[];
  episode_recaps?: Record<number, SequelEpisodeRecap>;
  sequel_time_gap?: SequelTimeGapMode;
}

export interface StoryIdeaSuggestion {
  id: string;
  genre: string;
  title: string;
  premise: string;
  hook_teaser: string;
  suggested_narrative_mode?: NarrativeMode;
  suggested_delivery_style?: StoryDeliveryStyle;
  episodes?: StoryIdeaEpisode[];
}
