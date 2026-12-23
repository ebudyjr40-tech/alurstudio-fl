import {
  BookOpen,
  CheckCircle2,
  Code2,
  FolderArchive,
  Image as ImageIcon,
  Mic,
  PlayCircle,
  Send,
  X,
} from 'lucide-react';
import type {
  PipelineStepId,
  ServerConfigStatus,
  StoryProject,
} from '../types/project';
import {
  computeProjectMetrics,
  formatDuration,
  getLanguageMeta,
  getVoProviderLabel,
} from '../lib/projectHelpers';

interface SidebarProps {
  activeStep: PipelineStepId;
  onSelectStep: (step: PipelineStepId) => void;
  project: StoryProject;
  serverStatus: ServerConfigStatus | null;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onOpenAppPackage?: () => void;
}

const STEPS: Array<{
  id: PipelineStepId;
  index: string;
  label: string;
  caption: string;
  icon: typeof BookOpen;
}> = [
  {
    id: 'story',
    index: '01',
    label: 'Cerita & Gemini',
    caption: 'Ide, karakter, lokasi & naskah',
    icon: BookOpen,
  },
  {
    id: 'flow',
    index: '02',
    label: 'Panel Google Flow',
    caption: 'Prompt, posisi frame & gambar',
    icon: ImageIcon,
  },
  {
    id: 'voices',
    index: '03',
    label: 'Suara VO (TTS)',
    caption: 'Edge-TTS, Gemini & ElevenLabs',
    icon: Mic,
  },
  {
    id: 'preview',
    index: '04',
    label: 'Pratinjau Interaktif',
    caption: 'Cek alur cerita & sinkronisasi',
    icon: PlayCircle,
  },
  {
    id: 'render',
    index: '05',
    label: 'Render & Telegram',
    caption: 'Efek AI, subtitle & ekspor MP4',
    icon: Send,
  },
  {
    id: 'export',
    index: '06',
    label: 'Ekspor, App & .MD',
    caption: 'Offline .ZIP, cadangan & JSON',
    icon: Code2,
  },
];

export function Sidebar({
  activeStep,
  onSelectStep,
  project,
  mobileOpen,
  onCloseMobile,
  onOpenAppPackage,
}: SidebarProps) {
  const metrics = computeProjectMetrics(project);
  const storyDone = metrics.totalScenes > 0;
  const imagesDone =
    metrics.totalScenes > 0 && metrics.imagesReady >= metrics.totalScenes;
  const voicesDone =
    metrics.totalLines > 0 && metrics.audioReady >= metrics.totalLines;
  const renderReady = storyDone && imagesDone && voicesDone;

  const getStepBadge = (
    stepId: PipelineStepId,
  ): { text?: string; done: boolean } => {
    switch (stepId) {
      case 'story':
        return {
          text: storyDone ? `${metrics.totalScenes} adg` : undefined,
          done: storyDone,
        };
      case 'flow':
        return {
          text: storyDone
            ? `${metrics.imagesReady}/${metrics.totalScenes}`
            : undefined,
          done: imagesDone,
        };
      case 'voices':
        return {
          text:
            metrics.totalLines > 0
              ? `${metrics.audioReady}/${metrics.totalLines}`
              : undefined,
          done: voicesDone,
        };
      case 'render':
        return {
          text: renderReady ? 'Siap' : undefined,
          done: renderReady,
        };
      default:
        return { done: false };
    }
  };

  const navContent = (
    <div className="flex h-full flex-col bg-white border-r border-slate-200">
      <div className="flex items-center justify-between px-5 h-14 border-b border-slate-200 shrink-0">
        <button
          type="button"
          onClick={() => {
            onSelectStep('story');
            onCloseMobile();
          }}
          className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 text-left"
        >
          AlurStudio
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Tutup menu"
          className="lg:hidden p-2 text-slate-500 hover:text-slate-900 rounded-md"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav
        className="flex-1 overflow-y-auto px-3 py-4 space-y-1"
        aria-label="Tahapan Pipeline"
      >
        {STEPS.map((step) => {
          const Icon = step.icon;
          const isActive = activeStep === step.id;
          const badge = getStepBadge(step.id);
          return (
            <button
              key={step.id}
              type="button"
              onClick={() => {
                onSelectStep(step.id);
                onCloseMobile();
              }}
              className={`w-full flex items-start gap-2.5 px-3 py-2.5 rounded-lg text-left transition-colors ${
                isActive
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-700 hover:bg-slate-100 hover:text-slate-950'
              }`}
            >
              <Icon
                className={`w-4 h-4 mt-0.5 shrink-0 ${
                  isActive
                    ? 'text-amber-400'
                    : badge.done
                      ? 'text-emerald-600'
                      : 'text-slate-400'
                }`}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 text-sm font-medium min-w-0">
                    <span
                      className={`font-mono text-xs tabular-nums shrink-0 ${
                        isActive ? 'text-slate-300' : 'text-slate-400'
                      }`}
                    >
                      {step.index}.
                    </span>
                    <span className="truncate">{step.label}</span>
                  </div>
                  {badge.done ? (
                    <CheckCircle2
                      className={`w-3.5 h-3.5 shrink-0 ${
                        isActive ? 'text-emerald-400' : 'text-emerald-600'
                      }`}
                    />
                  ) : badge.text ? (
                    <span
                      className={`font-mono text-[10px] tabular-nums shrink-0 ${
                        isActive ? 'text-amber-300' : 'text-slate-400'
                      }`}
                    >
                      {badge.text}
                    </span>
                  ) : null}
                </div>
                <p
                  className={`text-xs mt-0.5 truncate ${
                    isActive ? 'text-slate-300' : 'text-slate-500'
                  }`}
                >
                  {step.caption}
                </p>
              </div>
            </button>
          );
        })}
      </nav>

      <div className="px-5 py-4 border-t border-slate-200 space-y-3 text-xs">
        <div className="font-semibold text-slate-900">Ringkasan Proyek</div>
        <dl className="space-y-1.5 text-slate-600">
          <div className="flex items-center justify-between">
            <dt>Karakter Utama</dt>
            <dd className="font-mono tabular-nums text-slate-900">
              {metrics.totalCharacters} tokoh
            </dd>
          </div>
          <div className="flex items-center justify-between">
            <dt>Adegan (Utama / Cabang)</dt>
            <dd className="font-mono tabular-nums text-slate-900">
              {metrics.mainScenes} / {metrics.detourScenes}
            </dd>
          </div>
          <div className="flex items-center justify-between">
            <dt>Panel Gambar</dt>
            <dd
              className={`font-mono tabular-nums ${
                imagesDone ? 'text-emerald-700 font-medium' : 'text-slate-900'
              }`}
            >
              {metrics.imagesReady}/{metrics.totalScenes}
              {metrics.totalUploadedImages > metrics.imagesReady
                ? ` (${metrics.totalUploadedImages} gbr)`
                : ''}
            </dd>
          </div>
          <div className="flex items-center justify-between">
            <dt>Audio Baris VO</dt>
            <dd
              className={`font-mono tabular-nums ${
                voicesDone ? 'text-emerald-700 font-medium' : 'text-slate-900'
              }`}
            >
              {metrics.audioReady}/{metrics.totalLines}
            </dd>
          </div>
          <div className="flex items-center justify-between">
            <dt>Kunci DNA / Suara</dt>
            <dd className="font-mono tabular-nums text-slate-900">
              {metrics.dnaLockedCount}/{metrics.totalCharacters} ·{' '}
              {metrics.voiceLockedCount}/{metrics.totalCharacters}
            </dd>
          </div>
          <div className="flex items-center justify-between">
            <dt>Kunci DNA Latar</dt>
            <dd className="font-mono tabular-nums text-emerald-700 font-medium">
              {metrics.locationLockedCount}/{metrics.totalLocations}
            </dd>
          </div>
          <div className="flex items-center justify-between">
            <dt>Format &amp; Bahasa</dt>
            <dd className="font-mono tabular-nums text-slate-900">
              {project.aspect_ratio === '9:16' ? '9:16' : '16:9'} ·{' '}
              {getVoProviderLabel(project.vo_provider || 'edge_tts')} ·{' '}
              {getLanguageMeta(project.language).shortCode}
            </dd>
          </div>
          <div className="flex items-center justify-between">
            <dt>Estimasi Durasi</dt>
            <dd className="font-mono tabular-nums text-slate-900">
              {formatDuration(metrics.estimatedDurationSec)}
            </dd>
          </div>
        </dl>

        {onOpenAppPackage && (
          <button
            type="button"
            onClick={() => {
              onOpenAppPackage();
              onCloseMobile();
            }}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-amber-950 bg-amber-100 hover:bg-amber-200 border border-amber-200 rounded-lg transition-colors whitespace-nowrap"
          >
            <FolderArchive className="w-3.5 h-3.5 text-amber-800" />
            <span>Ekstrak App &amp; File .MD</span>
          </button>
        )}
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-64 shrink-0 h-screen sticky top-0">
        {navContent}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative w-72 max-w-[85vw] h-full z-10">
            {navContent}
          </div>
        </div>
      )}
    </>
  );
}
