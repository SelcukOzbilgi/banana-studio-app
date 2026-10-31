// Fake data only: a valid 30 s "Boğaz Düellosu" plan, a critique and a topic
// Enhance answer, shared by the Content Factory endpoint and UI helper tests.

const DURATIONS = [2, 2.5, 2.5, 2, 2.5, 1.5, 2.5, 2.5, 3, 2.5, 3, 3.5];
const VIDEO = new Set([0, 4, 8]);
const MOTIONS = ['ken-burns-in', 'zoom-punch', 'ken-burns-in', 'impact-flash', 'shake', 'parallax', 'zoom-punch', 'ken-burns-out', 'ken-burns-in'];

const character = (id, name, role, color, power) => ({
  id, name, role, signatureColor: color, power,
  lockedLook: `Original anime fighter ${name}, distinctive outfit and weapon.`,
  identityAnchors: [`${name} hair`, `${name} eyes`, `${name} coat`],
});

export function validPlan() {
  let motion = 0;
  return {
    schemaVersion: 1, formatId: 'bogaz-duellosu', language: 'tr',
    series: { title: 'Boğaz Düellosu' },
    episode: { number: 1, title: 'Poyraz vs Lodos', logline: 'İki rüzgâr köprüde karşılaşır.' },
    hookText: 'AVRUPA mı ASYA mı?', durationSec: 30, aspectRatio: '9:16',
    setting: {
      place: 'İstanbul Boğazı', timeOfDay: 'gün batımı',
      sides: [
        { characterId: 'char_poyraz', label: 'Avrupa yakası', zone: 'european_shore', landmarks: ['Ortaköy Camii'] },
        { characterId: 'char_lodos', label: 'Asya yakası', zone: 'asian_shore', landmarks: ['Kız Kulesi'] },
      ],
    },
    characters: [
      character('char_poyraz', 'POYRAZ', 'fighter_a', '#2FE6D8', 'RÜZGÂR'),
      character('char_lodos', 'LODOS', 'fighter_b', '#FF7A1A', 'ATEŞ'),
      character('char_golge', '???', 'mystery', '#B48CFF', '?'),
    ],
    scenes: DURATIONS.map((durationSec, i) => {
      const video = VIDEO.has(i);
      return {
        id: `s${String(i + 1).padStart(2, '0')}`, beatIndex: i, beat: `vuruş ${i + 1}`, durationSec,
        kind: video ? 'video' : 'still',
        shot: { size: 'wide', angle: 'low', camera: video ? 'push-in' : 'static' },
        characterIds: i === 11 ? ['char_golge'] : ['char_poyraz', 'char_lodos'],
        location: { zone: 'bridge', landmarksInFrame: ['15 Temmuz Şehitler Köprüsü'] },
        imagePrompt: `Scene ${i + 1}: POYRAZ and LODOS on the bridge.`,
        videoPrompt: video ? 'Camera pushes in as they clash; outfits stay stable.' : null,
        motionIfStill: video ? null : MOTIONS[motion++],
        speedRamp: null,
        onScreenText: i === 0 ? 'AVRUPA mı ASYA mı?' : null,
        narration: i === 0 ? 'Boğaz’da bu akşam tek kişi kalacak!' : null,
        sfx: ['bass_hit_808'],
        musicCue: i === 4 ? 'drop #1' : null,
      };
    }),
    audio: { bpm: 140, musicStyle: 'telifsiz taiko trap', drops: [9, 18], voiceStyle: 'bağıran sunucu', mixNotes: 'drop öncesi 0.3 sn sessizlik' },
    nextEpisodeSuggestions: [{ title: 'Rövanş', description: 'Kız Kulesi’nde gece yarısı.' }],
  };
}

export const approveCritique = () => ({ verdict: 'approve', score: 8, summary: 'Sağlam plan.', findings: [{ sceneId: 's06', severity: 'minor', rule: 'pacing', problem: 'Sahne kısa.', suggestion: '0,3 sn uzat.' }] });

export const topicAnswer = () => ({
  improvedTopic: 'Poyraz ile Lodos gün batımında köprünün ortasında çarpışır; kazanan Boğaz rüzgârını alır.',
  angle: 'İzleyici taraf seçer.',
  hookOptions: ['AVRUPA mı ASYA mı?', 'Boğaz kimin?', 'Tek rüzgâr kalır'],
  risks: [],
});

/**
 * A valid free-mode ("stilsiz") plan: `count` equal scenes summing to
 * `seconds`, the first `videos` of them video. Fake data only.
 */
export function freePlan({ seconds = 30, count = 7, videos = 0, lang = 'tr' } = {}) {
  const motions = ['ken-burns-in', 'zoom-punch', 'parallax', 'shake'];
  const base = Math.round((seconds / count) * 10) / 10;
  const durations = Array.from({ length: count }, (_, i) => (i === count - 1 ? Math.round((seconds - base * (count - 1)) * 10) / 10 : base));
  const mascot = (id, name, color) => ({ id, name, role: 'mascot', signatureColor: color, power: name, lockedLook: `Original cute ${name} cup mascot with a round face.`, identityAnchors: [`${name} steam curl`] });
  return {
    schemaVersion: 1, formatId: `free-${seconds}`, language: lang,
    series: { title: 'İçecek Düelloları' },
    episode: { number: 1, title: 'Çay vs Kahve', logline: 'İki maskot sabah masasında kozlarını paylaşır.' },
    hookText: 'ÇAY mı KAHVE mi?', durationSec: seconds, aspectRatio: '9:16',
    setting: { place: 'kahvaltı masası', timeOfDay: 'sabah', sides: [] },
    characters: [mascot('char_cay', 'ÇAY', '#C0392B'), mascot('char_kahve', 'KAHVE', '#6F4E37')],
    scenes: durations.map((durationSec, i) => ({
      id: `s${String(i + 1).padStart(2, '0')}`, beatIndex: Math.min(i, 4), beat: `an ${i + 1}`, durationSec,
      kind: i < videos ? 'video' : 'still',
      shot: { size: 'medium', angle: 'eye level', camera: 'static' },
      characterIds: ['char_cay', 'char_kahve'],
      location: { zone: 'center', landmarksInFrame: [] },
      imagePrompt: `Flat vector cartoon. Scene ${i + 1}: ÇAY and KAHVE face off on a breakfast table.`,
      videoPrompt: i < videos ? 'The two mascots bump cups; faces stay stable.' : null,
      motionIfStill: i < videos ? null : motions[i % motions.length],
      speedRamp: null,
      onScreenText: i === 0 ? 'ÇAY mı KAHVE mi?' : null,
      narration: null,
      sfx: ['pop'],
      musicCue: null,
    })),
    audio: { bpm: 110, musicStyle: 'telifsiz neşeli ukulele', drops: [], voiceStyle: 'sıcak anlatıcı', mixNotes: 'kısa' },
    nextEpisodeSuggestions: [],
  };
}
