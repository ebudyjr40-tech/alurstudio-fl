export type SfxCategory =
  | 'transisi'
  | 'aksi'
  | 'suasana'
  | 'emosi'
  | 'komedi';

export interface SfxPreset {
  id: string;
  label: string;
  category: SfxCategory;
  description: string;
  defaultVolume: number;
  defaultTiming: 'start' | 'middle' | 'end';
  isAmbience?: boolean;
}

export const SFX_CATEGORY_LABELS: Record<SfxCategory, string> = {
  transisi: 'Transisi & Kilas Balik',
  aksi: 'Aksi & Kejadian',
  suasana: 'Suasana & Ambience',
  emosi: 'Emosi & Ketegangan',
  komedi: 'Komedi & Reaksi',
};

export interface CustomSfxItem {
  id: string;
  label: string;
  filename: string;
  url: string;
  sizeBytes?: number;
}

export const STORY_SFX_PRESETS: SfxPreset[] = [
  {
    id: 'whoosh_soft',
    label: 'Whoosh Transisi Halus',
    category: 'transisi',
    description: 'Peralihan adegan, perpindahan tempat, atau lompatan waktu',
    defaultVolume: 0.34,
    defaultTiming: 'start',
  },
  {
    id: 'whoosh_fast',
    label: 'Swoosh Cepat / Cut Tajam',
    category: 'transisi',
    description: 'Pindah sudut cepat, adegan aksi, atau potong komedi',
    defaultVolume: 0.38,
    defaultTiming: 'start',
  },
  {
    id: 'camera_snap',
    label: 'Klik Kamera / Kilas Balik',
    category: 'transisi',
    description: 'Memotret momen atau masuk ke adegan flashback',
    defaultVolume: 0.38,
    defaultTiming: 'start',
  },
  {
    id: 'magic_sparkle',
    label: 'Kilau Sihir / Transformasi',
    category: 'transisi',
    description: 'Isekai, keajaiban, jurus sakti, atau perubahan wujud',
    defaultVolume: 0.36,
    defaultTiming: 'start',
  },
  {
    id: 'notification_ping',
    label: 'Dentingan Pesan / Ide',
    category: 'aksi',
    description: 'Pesan masuk, muncul ide mendadak, atau momen sadar',
    defaultVolume: 0.38,
    defaultTiming: 'start',
  },
  {
    id: 'phone_ring',
    label: 'Dering Telepon / HP Bergetar',
    category: 'aksi',
    description: 'Panggilan penting masuk atau HP berdering di meja',
    defaultVolume: 0.36,
    defaultTiming: 'start',
  },
  {
    id: 'door_knock',
    label: 'Ketukan Pintu Tegas',
    category: 'aksi',
    description: 'Seseorang mengetuk pintu atau bertamu',
    defaultVolume: 0.42,
    defaultTiming: 'start',
  },
  {
    id: 'door_creak',
    label: 'Pintu Berderit / Terbuka',
    category: 'aksi',
    description: 'Membuka pintu ruangan tua, gudang, atau momen misterius',
    defaultVolume: 0.36,
    defaultTiming: 'start',
  },
  {
    id: 'footsteps_calm',
    label: 'Langkah Kaki Santai',
    category: 'aksi',
    description: 'Berjalan mendekat, masuk ruangan, atau menyusuri lorong',
    defaultVolume: 0.34,
    defaultTiming: 'start',
  },
  {
    id: 'footsteps_run',
    label: 'Langkah Lari Tergesa',
    category: 'aksi',
    description: 'Berlari panik, mengejar seseorang, atau adegan kejar-kejaran',
    defaultVolume: 0.38,
    defaultTiming: 'start',
  },
  {
    id: 'paper_flip',
    label: 'Buka Berkas / Kertas',
    category: 'aksi',
    description: 'Membuka surat, map dokumen, buku, atau kontrak',
    defaultVolume: 0.36,
    defaultTiming: 'middle',
  },
  {
    id: 'typing_keys',
    label: 'Ketikan Keyboard / Laptop',
    category: 'aksi',
    description: 'Bekerja di kantor, mengetik pesan cepat, atau admin sibuk',
    defaultVolume: 0.32,
    defaultTiming: 'start',
  },
  {
    id: 'glass_clink',
    label: 'Dentingan Gelas / Cangkir',
    category: 'aksi',
    description: 'Menaruh gelas kopi di kafe, restoran, atau meja makan',
    defaultVolume: 0.36,
    defaultTiming: 'middle',
  },
  {
    id: 'coin_cash',
    label: 'Suara Koin / Mesin Kasir',
    category: 'aksi',
    description: 'Transaksi bayar, rezeki mendadak, bonus, atau bisnis',
    defaultVolume: 0.38,
    defaultTiming: 'middle',
  },
  {
    id: 'car_engine',
    label: 'Suara Mobil & Klakson',
    category: 'aksi',
    description: 'Mobil berhenti di depan rumah, jalan raya, atau kedatangan bos',
    defaultVolume: 0.36,
    defaultTiming: 'start',
  },
  {
    id: 'sword_clash',
    label: 'Benturan Pedang / Aksi Epik',
    category: 'aksi',
    description: 'Pertarungan fantasi, isekai, atau bentrokan fisik dramatis',
    defaultVolume: 0.42,
    defaultTiming: 'middle',
  },
  {
    id: 'punch_impact',
    label: 'Gebrakan Meja / Pukulan',
    category: 'aksi',
    description: 'Emosi meledak, menggebrak meja, atau pukulan keras',
    defaultVolume: 0.44,
    defaultTiming: 'middle',
  },
  {
    id: 'heartbeat_tense',
    label: 'Detak Jantung Tegang',
    category: 'emosi',
    description: 'Momen gugup, cemas, takut ketahuan, atau menunggu jawaban',
    defaultVolume: 0.28,
    defaultTiming: 'start',
    isAmbience: true,
  },
  {
    id: 'dramatic_hit',
    label: 'Hentakan Kejutan / Plot Twist',
    category: 'emosi',
    description: 'Plot twist, rahasia terbongkar, atau pengakuan mengejutkan',
    defaultVolume: 0.42,
    defaultTiming: 'start',
  },
  {
    id: 'suspense_riser',
    label: 'Naikan Ketegangan (Riser)',
    category: 'emosi',
    description: 'Menjelang pengungkapan kebenaran atau detik sebelum klimaks',
    defaultVolume: 0.36,
    defaultTiming: 'middle',
  },
  {
    id: 'chime_warm',
    label: 'Kilau Hangat / Haru',
    category: 'emosi',
    description: 'Momen lega, damai, senyuman tulus, atau penyelesaian haru',
    defaultVolume: 0.34,
    defaultTiming: 'end',
  },
  {
    id: 'sad_violin_drone',
    label: 'Nada Sendu / Haru Mendalam',
    category: 'emosi',
    description: 'Kesedihan, penyesalan, pengorbanan orang tua, atau perpisahan',
    defaultVolume: 0.24,
    defaultTiming: 'start',
    isAmbience: true,
  },
  {
    id: 'clock_tick',
    label: 'Detik Jam / Batas Waktu',
    category: 'suasana',
    description: 'Suasana menunggu lama atau waktu semakin mendesak',
    defaultVolume: 0.26,
    defaultTiming: 'start',
    isAmbience: true,
  },
  {
    id: 'rain_soft',
    label: 'Rintik Hujan Penuh',
    category: 'suasana',
    description: 'Suasana syahdu, melankolis, atau malam hujan di luar',
    defaultVolume: 0.24,
    defaultTiming: 'start',
    isAmbience: true,
  },
  {
    id: 'thunder_rumble',
    label: 'Guntur Menggelegar',
    category: 'suasana',
    description: 'Badai, kejadian mengerikan, atau kemarahan alam',
    defaultVolume: 0.4,
    defaultTiming: 'start',
  },
  {
    id: 'wind_night',
    label: 'Angin Malam & Sunyi',
    category: 'suasana',
    description: 'Suasana sunyi, misteri, tepi jurang, atau malam hari',
    defaultVolume: 0.24,
    defaultTiming: 'start',
    isAmbience: true,
  },
  {
    id: 'crowd_cafe',
    label: 'Riuh Kafe / Pasar Ramai',
    category: 'suasana',
    description: 'Latar kedai kopi, warteg, kantor ramai, atau pasar tradisional',
    defaultVolume: 0.22,
    defaultTiming: 'start',
    isAmbience: true,
  },
  {
    id: 'crickets_night',
    label: 'Jangkrik Malam / Hening Canggung',
    category: 'suasana',
    description: 'Malam pedesaan tenang atau keheningan canggung yang lucu',
    defaultVolume: 0.24,
    defaultTiming: 'start',
    isAmbience: true,
  },
  {
    id: 'record_scratch',
    label: 'Record Scratch (Stop Kaget)',
    category: 'komedi',
    description: 'Kejadian mendadak berhenti gara-gara celetukan/kejadian absurd',
    defaultVolume: 0.4,
    defaultTiming: 'middle',
  },
  {
    id: 'comedy_boing',
    label: 'Pantulan Konyol / Gagal Total',
    category: 'komedi',
    description: 'Rencana sok keren yang berujung malu atau konyol',
    defaultVolume: 0.38,
    defaultTiming: 'end',
  },
  {
    id: 'crowd_gasp',
    label: 'Reaksi Kaget Berjamaah',
    category: 'komedi',
    description: 'Orang-orang sekitar ikut syok atau melongo melihat kejadian',
    defaultVolume: 0.38,
    defaultTiming: 'middle',
  },
  {
    id: 'applause_cheer',
    label: 'Tepuk Tangan & Sorakan',
    category: 'komedi',
    description: 'Kemenangan, pembuktian diri sukses, atau akhir cerita puas',
    defaultVolume: 0.36,
    defaultTiming: 'end',
  },
];

export const VALID_SFX_IDS = new Set(STORY_SFX_PRESETS.map((s) => s.id));

export const AMBIENCE_SFX_IDS = new Set(
  STORY_SFX_PRESETS.filter((s) => s.isAmbience).map((s) => s.id),
);

export function isCustomSfxId(sfxId?: string): boolean {
  if (!sfxId) return false;
  return /^custom_[a-z0-9_-]+$/i.test(sfxId.trim());
}

export function isValidSfxId(sfxId?: string): boolean {
  if (!sfxId || sfxId === 'none') return false;
  const cleaned = sfxId.trim();
  return VALID_SFX_IDS.has(cleaned) || isCustomSfxId(cleaned);
}

export function getSfxPreset(sfxId?: string): SfxPreset | undefined {
  if (!sfxId || sfxId === 'none') return undefined;
  return STORY_SFX_PRESETS.find((s) => s.id === sfxId);
}

export function getSfxAudioUrl(sfxId?: string): string | undefined {
  if (!sfxId || sfxId === 'none' || !isValidSfxId(sfxId)) {
    return undefined;
  }
  return `/api/workspace/sfx/${sfxId.trim()}.wav`;
}
