/** Fork: Content Factory format cards ("styles"): a proven short-video recipe
 * whose tempo, hook, captions and music stay fixed while the topic changes.
 * Source: docs/fork/content-factory/06-anime-duello-format.md §2.
 * Pure data module: the desktop store imports it directly, so no runtime imports. */

export type FactoryLanguage = 'tr' | 'en';
export type LocalizedText = Readonly<Record<FactoryLanguage, string>>;

export interface FormatBeat {
  start: number;
  end: number;
  /** The plan suggests a video clip here; the user can still switch it. */
  video: boolean;
  label: LocalizedText;
  /** On-screen text placeholder, filled from the plan in montage. */
  overlay?: string;
}

export type RecipeField = 'tempo' | 'hook' | 'camera' | 'captions' | 'audio' | 'look';
export interface RecipeRow {
  field: RecipeField;
  /** Locked rows go to the planner as "do not change"; open rows may adapt to the topic. */
  locked: boolean;
  text: LocalizedText;
}

export interface FormatCard {
  id: string;
  title: string;
  subtitle: LocalizedText;
  aspectRatio: '9:16';
  totalSeconds: number;
  bpm: number;
  beats: readonly FormatBeat[];
  /** Beat starts (seconds) of the music drops. */
  drops: readonly number[];
  recipe: readonly RecipeRow[];
  /** Information only; never blocks a plan (10 §2.4). */
  recommendedVideoRange: readonly [number, number];
  otherTopics: LocalizedText[];
  exampleTopic: LocalizedText;
  /** CSS background for the cover swatch (no thumbnail asset yet). */
  cover: string;
}

const L = (tr: string, en: string): LocalizedText => ({ tr, en });

export const BOGAZ_DUELLOSU: FormatCard = {
  id: 'bogaz-duellosu',
  title: 'Boğaz Düellosu',
  subtitle: L('Anime düello · 9:16 · 30 sn · 12 sahne', 'Anime versus · 9:16 · 30 s · 12 scenes'),
  aspectRatio: '9:16',
  totalSeconds: 30,
  bpm: 140,
  beats: [
    { start: 0, end: 2, video: true, label: L('Hook: köprüde çarpışma', 'Hook: clash on the bridge'), overlay: '{hookText}' },
    { start: 2, end: 4.5, video: false, label: L('A tanıtımı · Avrupa', 'Fighter A · Europe'), overlay: '{A.name} · AVRUPA' },
    { start: 4.5, end: 7, video: false, label: L('B tanıtımı · Asya', 'Fighter B · Asia'), overlay: '{B.name} · ASYA' },
    { start: 7, end: 9, video: false, label: L('Versus kartı', 'Versus card'), overlay: '{A.power} vs {B.power}' },
    { start: 9, end: 11.5, video: true, label: L('İlk çarpışma · kablolar', 'First clash · cables') },
    { start: 11.5, end: 13, video: false, label: L('Impact frame #1', 'Impact frame #1') },
    { start: 13, end: 15.5, video: false, label: L('B geri savrulur', 'B is thrown back') },
    { start: 15.5, end: 18, video: false, label: L('Yanlış son', 'False ending'), overlay: 'BİTTİ Mİ?' },
    { start: 18, end: 21, video: true, label: L('Final çarpışması · su üstü', 'Final clash · over the water') },
    { start: 21, end: 23.5, video: false, label: L('Büyük impact · Kız Kulesi', 'Big impact · Maiden\'s Tower') },
    { start: 23.5, end: 26.5, video: false, label: L('İki yakada iki dövüşçü', 'Two fighters, two shores'), overlay: 'KİM KAZANDI?' },
    { start: 26.5, end: 30, video: false, label: L('Seri kancası + CTA', 'Series hook + CTA'), overlay: 'YORUMA YAZ: AVRUPA mı ASYA mı?' },
  ],
  drops: [9, 18],
  recipe: [
    { field: 'tempo', locked: true, text: L('140 BPM, kesmeler vuruşta · sahne 1,5–3 sn (ort. 2,5)', '140 BPM, cuts on the beat · scenes 1.5–3 s (avg 2.5)') },
    { field: 'hook', locked: true, text: L('Sonuçtan başla + taraf seçtir: "X mı Y mi?"', 'Open on the outcome + make them pick a side: "X or Y?"') },
    { field: 'camera', locked: false, text: L('Alt açı, kablo boyunca takip, 90°\'yi aşmayan orbit, crash zoom', 'Low angle, tracking along the cable, orbit under 90°, crash zoom') },
    { field: 'captions', locked: true, text: L('Kalın, konturlu, üst %18–35 bandı, karakter rengiyle vurgu', 'Bold, outlined, top 18–35% band, keywords in character colour') },
    { field: 'audio', locked: true, text: L('2 drop, drop öncesi sessizlik, bas + beyaz flaş', '2 drops, silence before each drop, bass hit + white flash') },
    { field: 'look', locked: false, text: L('Cel-shaded anime, gün batımı teal-orange', 'Cel-shaded anime, sunset teal-orange') },
  ],
  recommendedVideoRange: [3, 4],
  otherTopics: [
    L('Galata vs Kız Kulesi', 'Galata vs Maiden\'s Tower'),
    L('Çay vs Kahve (maskot düellosu)', 'Tea vs Coffee (mascot duel)'),
    L('Kuzey vs Güney rüzgârı #2', 'North vs South wind #2'),
  ],
  exampleTopic: L(
    'Poyraz (Avrupa, rüzgâr) vs Lodos (Asya, ateş), 15 Temmuz Şehitler Köprüsü\'nde gün batımı düellosu',
    'Poyraz (Europe, wind) vs Lodos (Asia, fire), a sunset duel on the 15 July Martyrs\' Bridge',
  ),
  cover: 'linear-gradient(115deg,rgba(47,230,216,.6) 0 40%,transparent 40% 60%,rgba(255,122,26,.6) 60%),linear-gradient(180deg,#c2185b,#ff7043 50%,#0b1226)',
};

export const FORMAT_CARDS: readonly FormatCard[] = [BOGAZ_DUELLOSU];
export const DEFAULT_FORMAT_ID = BOGAZ_DUELLOSU.id;

export const findFormat = (id: unknown): FormatCard | undefined => FORMAT_CARDS.find(format => format.id === id);
export const isFormatId = (id: unknown): id is string => !!findFormat(id);

export const videoBeatCount = (format: FormatCard): number => format.beats.filter(beat => beat.video).length;

/** Scenes for a target length, keeping the format's average scene length.
 * Without a format (free mode) a 2.5 s average is assumed. */
export function estimateSceneCount(durationSec: number, format?: FormatCard | null): number {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return 0;
  const average = format && format.beats.length ? format.totalSeconds / format.beats.length : 2.5;
  return Math.max(1, Math.round(durationSec / average));
}
