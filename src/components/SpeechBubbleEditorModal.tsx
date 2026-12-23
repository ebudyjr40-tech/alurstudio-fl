import React, { useEffect, useRef, useState } from 'react';
import {
  Copy,
  MessageSquarePlus,
  Play,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type {
  SpeechBubbleItem,
  SpeechBubbleStyle,
  SpeechBubbleTail,
  VideoAspectRatio,
} from '../types/project';
import {
  SPEECH_BUBBLE_STYLE_OPTIONS,
  SPEECH_BUBBLE_TAIL_OPTIONS,
} from '../lib/comicHelpers';

interface SpeechBubbleEditorModalProps {
  imageUrl?: string;
  aspectRatio: VideoAspectRatio;
  shotLabel: string;
  suggestedText?: string;
  initialBubbles?: SpeechBubbleItem[];
  onSave: (bubbles: SpeechBubbleItem[]) => void;
  onClose: () => void;
}

function makeBubbleId(): string {
  return `bub_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function SpeechBubblePreviewItem({
  bubble,
  selected,
  previewElapsed,
  onPointerDown,
  onClick,
}: {
  bubble: SpeechBubbleItem;
  selected: boolean;
  previewElapsed: number | null;
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onClick: () => void;
}) {
  const delay = bubble.delay_sec || 0;
  const hiddenByTiming = previewElapsed !== null && previewElapsed < delay;
  const bg = bubble.bg_color || '#FFFFFF';
  const fg = bubble.text_color || '#0F172A';
  const fontSize = Math.max(10, Math.min(28, Math.round((bubble.font_size || 18) * 0.72)));

  if (hiddenByTiming) return null;

  const isShout = bubble.style === 'shout';
  const isThought = bubble.style === 'thought';
  const isTag = bubble.style === 'tag';

  return (
    <div
      role="button"
      tabIndex={0}
      onPointerDown={onPointerDown}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      style={{
        left: `${bubble.x}%`,
        top: `${bubble.y}%`,
        transform: 'translate(-50%, -50%)',
        touchAction: 'none',
      }}
      className={`absolute select-none cursor-grab active:cursor-grabbing max-w-[70%] z-10 ${
        selected ? 'ring-2 ring-amber-400 ring-offset-1 rounded-xl' : ''
      }`}
    >
      <div
        style={{
          backgroundColor: bg,
          color: fg,
          fontSize: `${fontSize}px`,
          borderColor: '#0F172A',
          borderStyle: isThought ? 'dashed' : 'solid',
          clipPath: isShout
            ? 'polygon(50% 0%, 60% 14%, 76% 4%, 77% 21%, 94% 19%, 86% 36%, 100% 48%, 87% 61%, 95% 78%, 77% 78%, 75% 95%, 59% 85%, 50% 100%, 40% 85%, 24% 96%, 23% 78%, 5% 80%, 13% 62%, 0% 49%, 13% 37%, 5% 19%, 23% 21%, 25% 4%, 40% 14%)'
            : undefined,
        }}
        className={`relative px-3.5 py-2 leading-tight font-bold text-center shadow-md whitespace-pre-wrap break-words ${
          isShout
            ? 'px-5 py-3 font-black'
            : isTag
              ? 'rounded-lg border-2 px-2.5 py-1'
              : 'rounded-2xl border-2'
        }`}
      >
        {bubble.text || 'Teks balon...'}
      </div>

      {/* Tail indicator */}
      {!isShout && !isTag && bubble.tail !== 'none' && (
        <div
          style={{
            borderColor: 'transparent',
            ...(bubble.tail === 'bottom'
              ? {
                  borderTopColor: '#0F172A',
                  borderWidth: '9px 7px 0 7px',
                  left: '50%',
                  bottom: '-9px',
                  transform: 'translateX(-50%)',
                }
              : bubble.tail === 'bottom_left'
                ? {
                    borderTopColor: '#0F172A',
                    borderWidth: '9px 7px 0 7px',
                    left: '22%',
                    bottom: '-9px',
                  }
                : bubble.tail === 'bottom_right'
                  ? {
                      borderTopColor: '#0F172A',
                      borderWidth: '9px 7px 0 7px',
                      right: '22%',
                      bottom: '-9px',
                    }
                  : bubble.tail === 'top'
                    ? {
                        borderBottomColor: '#0F172A',
                        borderWidth: '0 7px 9px 7px',
                        left: '50%',
                        top: '-9px',
                        transform: 'translateX(-50%)',
                      }
                    : bubble.tail === 'left'
                      ? {
                          borderRightColor: '#0F172A',
                          borderWidth: '7px 9px 7px 0',
                          left: '-9px',
                          top: '50%',
                          transform: 'translateY(-50%)',
                        }
                      : {
                          borderLeftColor: '#0F172A',
                          borderWidth: '7px 0 7px 9px',
                          right: '-9px',
                          top: '50%',
                          transform: 'translateY(-50%)',
                        }),
          }}
          className="absolute w-0 h-0 pointer-events-none"
        />
      )}
    </div>
  );
}

export function SpeechBubbleEditorModal({
  imageUrl,
  aspectRatio,
  shotLabel,
  suggestedText,
  initialBubbles,
  onSave,
  onClose,
}: SpeechBubbleEditorModalProps) {
  const [bubbles, setBubbles] = useState<SpeechBubbleItem[]>(() =>
    initialBubbles && initialBubbles.length > 0
      ? initialBubbles.map((b) => ({ ...b }))
      : [],
  );
  const [selectedId, setSelectedId] = useState<string | null>(
    initialBubbles?.[0]?.id || null,
  );
  const [previewElapsed, setPreviewElapsed] = useState<number | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const animTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (animTimerRef.current !== null) {
        window.clearInterval(animTimerRef.current);
      }
    };
  }, []);

  const selectedBubble = bubbles.find((b) => b.id === selectedId) || null;

  const addBubble = (
    style: SpeechBubbleStyle,
    text = '',
    custom?: Partial<SpeechBubbleItem>,
  ) => {
    const offset = (bubbles.length % 4) * 9;
    const item: SpeechBubbleItem = {
      id: makeBubbleId(),
      text:
        text ||
        (style === 'shout'
          ? 'HAAAHHHH?!'
          : style === 'tag'
            ? 'Sayangku?'
            : style === 'thought'
              ? 'Hmm...'
              : 'Dialog baru'),
      style,
      tail: style === 'tag' || style === 'shout' ? 'none' : 'bottom',
      x: 50,
      y: Math.min(82, 20 + offset),
      font_size: style === 'tag' ? 15 : style === 'shout' ? 20 : 17,
      delay_sec: 0,
      bg_color: '#FFFFFF',
      text_color: '#0F172A',
      ...custom,
    };
    setBubbles((prev) => [...prev, item]);
    setSelectedId(item.id);
  };

  const updateSelected = (patch: Partial<SpeechBubbleItem>) => {
    if (!selectedId) return;
    setBubbles((prev) =>
      prev.map((b) => (b.id === selectedId ? { ...b, ...patch } : b)),
    );
  };

  const duplicateBubble = (bub: SpeechBubbleItem) => {
    const copy: SpeechBubbleItem = {
      ...bub,
      id: makeBubbleId(),
      x: Math.min(88, bub.x + 6),
      y: Math.min(88, bub.y + 8),
      delay_sec: Math.round(((bub.delay_sec || 0) + 0.4) * 10) / 10,
    };
    setBubbles((prev) => [...prev, copy]);
    setSelectedId(copy.id);
  };

  const deleteBubble = (id: string) => {
    setBubbles((prev) => {
      const next = prev.filter((b) => b.id !== id);
      if (selectedId === id) {
        setSelectedId(next[0]?.id || null);
      }
      return next;
    });
  };

  const handlePointerDownBubble = (
    e: React.PointerEvent<HTMLDivElement>,
    bub: SpeechBubbleItem,
  ) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setSelectedId(bub.id);
    draggingRef.current = {
      id: bub.id,
      startX: e.clientX,
      startY: e.clientY,
      origX: bub.x,
      origY: bub.y,
    };
  };

  const handlePointerMoveCanvas = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = draggingRef.current;
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!drag || !rect || rect.width <= 0 || rect.height <= 0) return;
    const dxPct = ((e.clientX - drag.startX) / rect.width) * 100;
    const dyPct = ((e.clientY - drag.startY) / rect.height) * 100;
    const nx = Math.max(8, Math.min(92, Math.round((drag.origX + dxPct) * 10) / 10));
    const ny = Math.max(8, Math.min(92, Math.round((drag.origY + dyPct) * 10) / 10));
    setBubbles((prev) =>
      prev.map((b) => (b.id === drag.id ? { ...b, x: nx, y: ny } : b)),
    );
  };

  const handlePointerUpCanvas = () => {
    draggingRef.current = null;
  };

  const handleReplayTiming = () => {
    if (animTimerRef.current !== null) {
      window.clearInterval(animTimerRef.current);
    }
    const maxDelay = Math.max(
      1.2,
      ...bubbles.map((b) => (b.delay_sec || 0) + 1.0),
    );
    const startMs = Date.now();
    setPreviewElapsed(0);
    animTimerRef.current = window.setInterval(() => {
      const elapsed = (Date.now() - startMs) / 1000;
      if (elapsed >= maxDelay) {
        if (animTimerRef.current !== null) {
          window.clearInterval(animTimerRef.current);
          animTimerRef.current = null;
        }
        setPreviewElapsed(null);
      } else {
        setPreviewElapsed(elapsed);
      }
    }, 50);
  };

  const cleanSuggested = (suggestedText || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Editor Balon Kata Manual"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-5xl max-h-[92vh] flex flex-col shadow-xl overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50">
          <div>
            <h3 className="text-sm sm:text-base font-semibold text-slate-900">
              Editor Balon Kata Manual · {shotLabel}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Seret balon langsung di atas gambar. Dirender tajam otomatis pada Mode Cepat (WebCodecs GPU) — gambar AI tetap bersih tanpa teks salah ketik.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200 rounded-lg"
            aria-label="Tutup editor balon kata"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 grid lg:grid-cols-12 gap-5 items-start">
          {/* Left: Interactive Canvas Preview */}
          <div className="lg:col-span-5 flex flex-col items-center gap-2.5">
            <div
              ref={canvasRef}
              onPointerMove={handlePointerMoveCanvas}
              onPointerUp={handlePointerUpCanvas}
              onPointerCancel={handlePointerUpCanvas}
              onClick={() => setSelectedId(null)}
              className={`relative w-full overflow-hidden rounded-xl border-2 border-slate-800 bg-slate-900 select-none ${
                aspectRatio === '9:16'
                  ? 'max-w-[300px] aspect-[9/16]'
                  : 'aspect-video'
              }`}
            >
              {imageUrl ? (
                <img
                  src={imageUrl}
                  alt={shotLabel}
                  draggable={false}
                  className="w-full h-full object-cover pointer-events-none"
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center text-slate-400 text-xs">
                  <MessageSquarePlus className="w-8 h-8 mb-2 opacity-60" />
                  <span>Gambar belum ada — kamu tetap bisa menyiapkan balon kata dulu!</span>
                </div>
              )}

              {bubbles.map((bub) => (
                <SpeechBubblePreviewItem
                  key={bub.id}
                  bubble={bub}
                  selected={bub.id === selectedId}
                  previewElapsed={previewElapsed}
                  onPointerDown={(e) => handlePointerDownBubble(e, bub)}
                  onClick={() => setSelectedId(bub.id)}
                />
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                disabled={bubbles.length === 0}
                onClick={handleReplayTiming}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-md disabled:opacity-40"
              >
                <Play className="w-3.5 h-3.5 text-emerald-700" />
                <span>
                  {previewElapsed !== null
                    ? `Memutar ${previewElapsed.toFixed(1)}d...`
                    : 'Uji Animasi Pop-in'}
                </span>
              </button>
              <span className="text-[11px] text-slate-500">
                {bubbles.length} balon aktif
              </span>
            </div>
          </div>

          {/* Right: Controls */}
          <div className="lg:col-span-7 space-y-4">
            {/* Quick Add Buttons */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
              <span className="text-[11px] font-semibold text-slate-700 block">
                Tambah Balon Kata Baru
              </span>
              <div className="flex flex-wrap gap-1.5">
                {SPEECH_BUBBLE_STYLE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => addBubble(opt.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-900 bg-white hover:bg-amber-50 border border-slate-300 hover:border-amber-400 rounded-md"
                  >
                    <Plus className="w-3.5 h-3.5 text-amber-600" />
                    <span>{opt.label}</span>
                  </button>
                ))}
                {cleanSuggested && (
                  <button
                    type="button"
                    onClick={() =>
                      addBubble(
                        /!|\?\!/.test(cleanSuggested) ? 'shout' : 'round',
                        cleanSuggested.slice(0, 120),
                      )
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-900 bg-emerald-100 hover:bg-emerald-200 border border-emerald-300 rounded-md"
                  >
                    <MessageSquarePlus className="w-3.5 h-3.5" />
                    <span>Ambil dari Naskah VO</span>
                  </button>
                )}
              </div>
            </div>

            {/* Active Bubble List */}
            {bubbles.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {bubbles.map((b, idx) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => setSelectedId(b.id)}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded-md border max-w-[170px] truncate ${
                      b.id === selectedId
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                    }`}
                  >
                    {idx + 1}. {b.text || '(kosong)'}
                  </button>
                ))}
              </div>
            )}

            {/* Selected Bubble Editor */}
            {selectedBubble ? (
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900">
                    Pengaturan Balon Terpilih
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => duplicateBubble(selectedBubble)}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded"
                    >
                      <Copy className="w-3 h-3" />
                      <span>Duplikat</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteBubble(selectedBubble.id)}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 rounded"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Hapus</span>
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Teks Balon Kata
                  </label>
                  <textarea
                    rows={2}
                    value={selectedBubble.text}
                    onChange={(e) => updateSelected({ text: e.target.value })}
                    placeholder="Tulis dialog atau label singkat..."
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-slate-900"
                  />
                </div>

                <div className="grid sm:grid-cols-3 gap-2.5 text-xs">
                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-slate-600 block">
                      Gaya Balon
                    </span>
                    <select
                      value={selectedBubble.style}
                      onChange={(e) =>
                        updateSelected({
                          style: e.target.value as SpeechBubbleStyle,
                          ...(e.target.value === 'tag' || e.target.value === 'shout'
                            ? { tail: 'none' }
                            : {}),
                        })
                      }
                      className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs"
                    >
                      {SPEECH_BUBBLE_STYLE_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-slate-600 block">
                      Arah Ekor
                    </span>
                    <select
                      value={selectedBubble.tail}
                      disabled={
                        selectedBubble.style === 'tag' ||
                        selectedBubble.style === 'shout'
                      }
                      onChange={(e) =>
                        updateSelected({
                          tail: e.target.value as SpeechBubbleTail,
                        })
                      }
                      className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs disabled:opacity-40"
                    >
                      {SPEECH_BUBBLE_TAIL_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-slate-600 block">
                      Delay Muncul (detik)
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={10}
                      step={0.2}
                      value={selectedBubble.delay_sec || 0}
                      onChange={(e) =>
                        updateSelected({
                          delay_sec: Math.max(0, Math.min(10, Number(e.target.value) || 0)),
                        })
                      }
                      className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-3 gap-2.5 text-xs items-center">
                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-slate-600 block">
                      Ukuran Teks ({selectedBubble.font_size || 18})
                    </span>
                    <input
                      type="range"
                      min={11}
                      max={34}
                      value={selectedBubble.font_size || 18}
                      onChange={(e) =>
                        updateSelected({ font_size: Number(e.target.value) })
                      }
                      className="w-full"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-slate-600 block">
                      Warna Balon
                    </span>
                    <input
                      type="color"
                      value={selectedBubble.bg_color || '#FFFFFF'}
                      onChange={(e) => updateSelected({ bg_color: e.target.value })}
                      className="w-full h-8 rounded border border-slate-300 cursor-pointer"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-slate-600 block">
                      Warna Teks
                    </span>
                    <input
                      type="color"
                      value={selectedBubble.text_color || '#0F172A'}
                      onChange={(e) => updateSelected({ text_color: e.target.value })}
                      className="w-full h-8 rounded border border-slate-300 cursor-pointer"
                    />
                  </label>
                </div>

                <div className="text-[11px] text-slate-500">
                  Tip efek berurutan (seperti <em>&ldquo;Imutku?&rdquo; → &ldquo;Sayangku?&rdquo; → &ldquo;Cantik?&rdquo;</em>): klik <strong>Duplikat</strong> dan naikkan <strong>Delay Muncul</strong> tiap balon sebesar `0.4`–`0.6` detik.
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500">
                Belum ada balon kata di shot ini. Pilih tombol tambah di atas untuk mulai membuat balon dialog atau label pop-in.
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-4 sm:px-5 py-3 border-t border-slate-200 bg-slate-50">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={() => onSave(bubbles)}
            className="px-4 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
          >
            Simpan Balon Kata ({bubbles.length})
          </button>
        </div>
      </div>
    </div>
  );
}
