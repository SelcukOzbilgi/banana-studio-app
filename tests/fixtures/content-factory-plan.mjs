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
