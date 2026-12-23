export type VisualStylePresetId =
  | 'comic_2d'
  | 'retro_gag_comic'
  | 'webtoon_strip'
  | 'manga'
  | 'doujin'
  | 'anime'
  | 'anime_chibi'
  | 'donghua'
  | 'cartoon_3d'
  | 'pixar'
  | 'claymation'
  | 'stickman'
  | 'realistic'
  | 'pop_art_comic'
  | 'watercolor_storybook'
  | 'flat_vector_explainer'
  | 'pixel_art_16bit'
  | 'paper_cutout'
  | 'graphic_noir'
  | 'pencil_sketch';

export interface VisualStylePreset {
  id: VisualStylePresetId;
  label: string;
  shortLabel: string;
  description: string;
  prompt: string;
  continuityNote: string;
}

export const DEFAULT_VISUAL_STYLE_ANCHOR =
  '2D digital comic illustration, crisp bold black outlines, vibrant warm colors, no text bubbles, hand-drawn aesthetic';

export const VISUAL_STYLE_PRESETS: VisualStylePreset[] = [
  {
    id: 'comic_2d',
    label: 'Komik 2D Hangat',
    shortLabel: 'Komik 2D',
    description: 'Outline hitam tegas, warna hangat cerah, gaya ilustrasi tangan',
    prompt: DEFAULT_VISUAL_STYLE_ANCHOR,
    continuityNote:
      'consistent 2D digital comic illustration continuity, crisp bold black outlines, hand-drawn aesthetic',
  },
  {
    id: 'retro_gag_comic',
    label: 'Komik Klasik (Doraemon/Shinchan)',
    shortLabel: 'Komik Doraemon/Shinchan',
    description:
      'Komik Jepang klasik penuh warna, garis bulat bersih, ekspresi kocak & nuansa retro hangat',
    prompt:
      'classic 1990s retro Japanese family gag comic book illustration in Doraemon and Crayon Shin-chan style, simple clean rounded black ink outlines, flat warm pastel and bright watercolor comic coloring, charmingly simple rounded character proportions with exaggerated comical gag expressions, cozy everyday neighborhood and home backdrop, subtle vintage printed comic book feel, no speech bubbles, no text',
    continuityNote:
      'consistent 1990s retro Japanese family gag comic book continuity in Doraemon/Shin-chan style, clean rounded black ink outlines and flat warm pastel comic coloring',
  },
  {
    id: 'webtoon_strip',
    label: 'Komik Webtoon (Si Ocong)',
    shortLabel: 'Komik Webtoon',
    description:
      'Komik strip webtoon modern ala Si Ocong: lineart rapi bersih, warna pastel cerah & ekspresi menggemaskan/kocak',
    prompt:
      'modern Indonesian slice-of-life webtoon comic strip illustration, clean crisp thin-to-medium dark ink lineart, bright soft pastel flat digital colors with minimal soft cel-shading, charming youthful semi-anime proportions with cute expressive eyes and playful comedic or deadpan facial acting, clean uncluttered everyday modern neighborhood and campus backgrounds in soft airy tones, single full-bleed scene, no speech bubbles, no text, no panel borders, no watermark',
    continuityNote:
      'consistent modern Indonesian slice-of-life webtoon comic strip continuity, clean crisp dark ink lineart, bright soft pastel cel-shaded coloring, cute expressive semi-anime proportions',
  },
  {
    id: 'manga',
    label: 'Manga (Hitam Putih)',
    shortLabel: 'Manga',
    description: 'Tinta hitam putih khas komik Jepang, screentone & garis tajam',
    prompt:
      'authentic Japanese manga illustration, crisp monochrome black ink linework, detailed screentone shading, dramatic contrast, expressive eyes, no text bubbles, no speech balloons',
    continuityNote:
      'consistent Japanese monochrome manga ink & screentone production continuity',
  },
  {
    id: 'doujin',
    label: 'Doujin (Komik Indie)',
    shortLabel: 'Doujin',
    description: 'Lineart tajam berwarna cel-shading ekspresif khas doujinshi',
    prompt:
      'vibrant Japanese doujinshi indie comic illustration, expressive sharp ink lineart, rich cel-shaded lighting, dynamic comic framing, no text bubbles, no speech balloons',
    continuityNote:
      'consistent doujinshi full-color comic art & sharp ink cel-shading continuity',
  },
  {
    id: 'anime',
    label: 'Anime',
    shortLabel: 'Anime',
    description: 'Gaya film anime modern, latar lukis detail & pencahayaan dramatis',
    prompt:
      'high-budget Japanese anime film still, clean slender lineart, lush painted background lighting, soft cinematic rim light, expressive anime eyes, vibrant cel-shaded colors, no subtitles, no text',
    continuityNote:
      'consistent theatrical Japanese anime character & background art direction',
  },
  {
    id: 'anime_chibi',
    label: 'Anime Chibi',
    shortLabel: 'Anime Chibi',
    description: 'Proporsi chibi imut 2-3 kepala, mata besar ekspresif, cocok untuk komedi/edukasi',
    prompt:
      'cute Japanese chibi anime illustration, super-deformed 2.5-head-tall proportions, oversized expressive eyes, playful exaggerated facial reactions, clean bold outlines, bright cel-shaded pastel and vibrant colors, no text bubbles, no text',
    continuityNote:
      'consistent cute Japanese chibi anime super-deformed proportions and bright cel-shaded continuity',
  },
  {
    id: 'donghua',
    label: 'Donghua',
    shortLabel: 'Donghua',
    description: 'Gaya animasi fantasi/aksi Tiongkok 3D/2.5D elegan dengan efek cahaya dramatis',
    prompt:
      'high-budget Chinese donghua animated series still, sleek stylized 2.5D/3D sculpted features, flowing hair and detailed layered costumes, ethereal volumetric lighting, dramatic atmospheric particles, crisp cinematic framing, no text',
    continuityNote:
      'consistent high-budget Chinese donghua 3D/2.5D character sculpting and volumetric lighting continuity',
  },
  {
    id: 'cartoon_3d',
    label: '3D Kartun',
    shortLabel: '3D Kartun',
    description: 'Animasi 3D kartun penuh warna, ekspresi wajah heboh & lucu, proporsi playful',
    prompt:
      'colorful stylized 3D cartoon animation still, playful exaggerated character proportions, highly expressive comical facial acting, smooth glossy stylized materials, vibrant saturated studio lighting, clean 3D render, no text',
    continuityNote:
      'consistent vibrant stylized 3D cartoon character proportions and playful lighting continuity',
  },
  {
    id: 'pixar',
    label: 'Pixar 3D Animation',
    shortLabel: 'Pixar 3D',
    description: 'Animasi 3D sinematik bergaya Pixar dengan tekstur & cahaya lembut',
    prompt:
      'Pixar-style 3D animated film still, appealing stylized 3D character proportions, soft subsurface skin scattering, tactile fabric and surface textures, warm cinematic global illumination, shallow depth of field, no text',
    continuityNote:
      'consistent Pixar-style 3D animated feature film rendering, physically based lighting & 3D character proportions',
  },
  {
    id: 'claymation',
    label: 'Claymation',
    shortLabel: 'Claymation',
    description: 'Animasi stop-motion tanah liat / plastisin dengan tekstur tangan & miniatur nyata',
    prompt:
      'handcrafted stop-motion claymation animation still, sculpted plasticine clay characters with subtle realistic thumbprint textures, miniature handmade diorama set, warm tabletop studio lighting, shallow macro depth of field, tactile stop-motion aesthetic, no text',
    continuityNote:
      'consistent handcrafted stop-motion plasticine claymation texture and miniature diorama lighting continuity',
  },
  {
    id: 'stickman',
    label: 'Stickman',
    shortLabel: 'Stickman',
    description: 'Karakter figur garis hitam ekspresif & kocak di atas latar sketsa simpel',
    prompt:
      'clean expressive 2D stickman animation still, bold black ink stick-figure characters with white round heads and hilarious exaggerated facial expressions and body language, crisp minimalist hand-drawn ink background on clean light paper backdrop, no text',
    continuityNote:
      'consistent bold black ink stickman figure proportions and clean minimalist sketch backdrop continuity',
  },
  {
    id: 'realistic',
    label: 'Realistic (Manusia Nyata)',
    shortLabel: 'Realistic',
    description:
      'Foto film 35mm alami manusia nyata tanpa kesan mengilap AI, kulit & cahaya natural apa adanya',
    prompt:
      'raw unretouched candid 35mm film still shot on ARRI Alexa Mini with a vintage 35mm lens, subtle natural film grain, soft available daylight and ordinary practical room lighting, muted true-to-life color balance with no orange-teal HDR grading and no glossy airbrushed skin, real ordinary people with visible natural skin texture, stray flyaway hairs, and naturally creased everyday clothes, organic asymmetric documentary framing, no cartoon, no illustration, no text',
    continuityNote:
      'consistent unretouched 35mm indie live-action film photography continuity, real ordinary human actors, natural skin pores and true-to-life lighting',
  },
  {
    id: 'pop_art_comic',
    label: 'Komik Pop Art (Amerika Klasik)',
    shortLabel: 'Pop Art',
    description: 'Titik halftone, garis tebal, warna primer mencolok ala komik Amerika',
    prompt:
      'vintage American pop art comic book illustration, bold black outlines, Ben-Day halftone dot shading, flat saturated primary colors red yellow and blue, dynamic punchy poses, clean graphic composition, no text bubbles, no speech balloons, no onomatopoeia text',
    continuityNote:
      'consistent vintage American pop art comic book continuity, bold outlines, halftone dot shading and saturated primary palette',
  },
  {
    id: 'watercolor_storybook',
    label: 'Buku Dongeng Cat Air',
    shortLabel: 'Dongeng Cat Air',
    description: 'Ilustrasi buku anak lembut dengan sapuan cat air dan tekstur kertas',
    prompt:
      'gentle hand-painted children storybook illustration, soft watercolor washes with visible paper texture, loose pastel palette, delicate pencil linework, warm dreamy atmosphere, simple friendly character shapes, no text, no speech bubbles',
    continuityNote:
      'consistent gentle children storybook watercolor continuity with visible paper texture and loose pastel washes',
  },
  {
    id: 'flat_vector_explainer',
    label: 'Vektor Flat Edukasi',
    shortLabel: 'Vektor Flat',
    description: 'Bentuk geometris tanpa outline dan warna flat cerah, cocok untuk video edukasi',
    prompt:
      'modern flat vector explainer illustration, clean geometric shapes without outlines, flat solid colors with subtle tonal shadows, simplified friendly characters with minimal facial features, tidy composition, no text, no speech bubbles',
    continuityNote:
      'consistent modern flat vector explainer style with geometric shapes, no outlines and flat solid colors',
  },
  {
    id: 'pixel_art_16bit',
    label: 'Pixel Art 16-bit',
    shortLabel: 'Pixel Art',
    description: 'Gaya game retro 16-bit dengan piksel terlihat dan palet warna terbatas',
    prompt:
      '16-bit retro pixel art scene, visible square pixels, limited vibrant palette, crisp sprite-based characters, dithering for shading, side-view or three-quarter game framing, nostalgic arcade atmosphere, no text, no UI elements',
    continuityNote:
      'consistent 16-bit retro pixel art sprite proportions and limited palette continuity',
  },
  {
    id: 'paper_cutout',
    label: 'Kertas Potong (Collage)',
    shortLabel: 'Kertas Potong',
    description: 'Karakter dari lapisan kertas bertekstur dengan bayangan tipis, gaya kolase',
    prompt:
      'layered paper cut-out collage illustration, characters made of textured colored paper with soft drop shadows between layers, visible paper fiber texture, handcrafted collage composition, warm soft lighting, no text',
    continuityNote:
      'consistent layered paper cut-out collage continuity with textured paper layers and soft drop shadows',
  },
  {
    id: 'graphic_noir',
    label: 'Graphic Novel Noir',
    shortLabel: 'Noir',
    description: 'Kontras tinggi dan bayangan gelap, nuansa misteri thriller seperti novel grafis',
    prompt:
      'moody graphic novel noir illustration, high-contrast ink wash shading, deep shadows and selective rim light, restrained muted palette with occasional warm accent, dramatic low-angle framing, tense atmosphere, no text bubbles, no captions',
    continuityNote:
      'consistent moody graphic novel noir continuity with high-contrast ink wash and deep shadows',
  },
  {
    id: 'pencil_sketch',
    label: 'Sketsa Pensil Hitam Putih',
    shortLabel: 'Sketsa Pensil',
    description: 'Goresan pensil dan hatching halus, kesan buku sketsa',
    prompt:
      'expressive graphite pencil sketch illustration on off-white paper, loose hatching and cross-hatching strokes, visible pencil grain, monochrome grayscale only, quick sketchbook feel, no text, no speech bubbles',
    continuityNote:
      'consistent monochrome graphite pencil sketch continuity with loose hatching and visible paper grain',
  },
];

export const LEGACY_REALISTIC_ANCHOR_PATTERN =
  /^photorealistic live-action cinematic film still\b/i;

export function isRealisticStyleAnchor(anchor?: string): boolean {
  const normalized = (anchor || '').trim().toLowerCase();
  if (!normalized) return false;
  return (
    /\b(35mm|arri alexa|live-action|photorealistic|candid.*film|indie film|real ordinary|documentary photography)\b/i.test(
      normalized,
    ) &&
    !/\b(comic|manga|anime|webtoon|cartoon|pixar|claymation|stickman|donghua|illustration|2d|3d animated)\b/i.test(
      normalized,
    )
  );
}

export function normalizeVisualStyleAnchorForFlow(anchor?: string): string {
  const trimmed = (anchor || '').trim();
  if (!trimmed) return DEFAULT_VISUAL_STYLE_ANCHOR;
  if (LEGACY_REALISTIC_ANCHOR_PATTERN.test(trimmed)) {
    const realisticPreset = VISUAL_STYLE_PRESETS.find((p) => p.id === 'realistic');
    if (realisticPreset) return realisticPreset.prompt;
  }
  return trimmed;
}

export function findVisualStylePreset(
  anchor?: string,
): VisualStylePreset | undefined {
  const normalized = (anchor || '').trim().toLowerCase();
  if (!normalized) return VISUAL_STYLE_PRESETS[0];
  const exact = VISUAL_STYLE_PRESETS.find(
    (p) => p.prompt.trim().toLowerCase() === normalized,
  );
  if (exact) return exact;
  if (LEGACY_REALISTIC_ANCHOR_PATTERN.test(normalized)) {
    return VISUAL_STYLE_PRESETS.find((p) => p.id === 'realistic');
  }
  return undefined;
}

export function resolveContinuityNote(anchor?: string): string {
  const exact = findVisualStylePreset(anchor);
  if (exact) return exact.continuityNote;
  const trimmed = (anchor || '').trim();
  if (!trimmed) return VISUAL_STYLE_PRESETS[0].continuityNote;
  return `consistent visual production continuity matching: ${trimmed}`;
}

/**
 * Frasa gaya dari preset lain. Dibuang dari teks aksi/komposisi bila gaya itu
 * bukan gaya proyek, supaya sisa teks lama (mis. "Pixar-style...") tidak bentrok.
 */
const FOREIGN_STYLE_PHRASES: RegExp[] = [
  /\bpixar[- ]style[^,.;]*/i,
  /\b3d (animated|cartoon|render)[^,.;]*/i,
  /\bwebtoon[^,.;]*/i,
  /\bmanga[^,.;]*/i,
  /\banime[^,.;]*/i,
  /\bdonghua[^,.;]*/i,
  /\bclaymation[^,.;]*/i,
  /\bstop-motion[^,.;]*/i,
  /\bstickman[^,.;]*/i,
  /\bcartoon[^,.;]*/i,
  /\bpixel art[^,.;]*/i,
  /\bpencil sketch[^,.;]*/i,
  /\bpaper cut-out[^,.;]*/i,
  /\bwatercolor[^,.;]*/i,
  /\bflat vector[^,.;]*/i,
];

export function stripForeignStyleTerms(text: string, anchor: string): string {
  let out = String(text || '');
  for (const re of FOREIGN_STYLE_PHRASES) {
    if (re.test(anchor || '')) continue; // gaya ini memang gaya proyek, biarkan
    out = out.replace(new RegExp(re.source, 'gi'), '');
  }
  return out
    .replace(/^[\s,;.]+/, '')
    .replace(/\s+([.,;])/g, '$1')
    .replace(/([,;])\s*([,;])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
