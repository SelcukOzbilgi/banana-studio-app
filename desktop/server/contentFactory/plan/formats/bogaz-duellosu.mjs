// "Boğaz Düellosu" format card (docs/fork/content-factory/06-anime-duello-format.md §2, §5).
// Pure data: prompts.mjs renders it and schema.mjs reads the rule knobs, so a
// second format is a second file of the same shape, not a prompt rewrite.

/** @type {import('../schema.mjs').FormatCard} */
const format = Object.freeze({
  id: 'bogaz-duellosu',
  version: 1,
  title: 'Boğaz Düellosu',
  description: 'Sunset Bosphorus Bridge arena · two-shore anime duel · impact frames over the water',
  tags: ['Sunset Bosphorus Bridge arena', 'two-shore anime duel', 'impact frames over the water', 'anime', 'versus', 'istanbul'],

  // Rule knobs read by validatePlan(). Prompts state the same numbers.
  rules: {
    totalSeconds: 30,
    durationToleranceSec: 0.5,
    aspectRatio: '9:16',
    sceneCount: { min: 10, max: 14 },
    sceneDurationSec: { min: 0.8, max: 4 },
    // Video scenes go through the app's video models (Wiro Seedance); the
    // rest are stills animated by HyperFrames. 0..max is allowed, `preferred`
    // is what the planner aims for.
    videoScenes: { min: 0, max: 4, preferred: 3 },
    videoClipBillSec: 5,
    narrationWordsPerSec: 2.5,
    onScreenTextMaxChars: 40,
    hookTextMaxChars: 40,
    narrationMaxChars: 90,
    charactersPerScene: 2,
    characters: { min: 2, max: 4 },
    identityAnchors: { min: 3, max: 6 },
    landmarksPerScene: { min: 1 },
    nextEpisodeSuggestions: { max: 3 },
  },

  roles: ['fighter_a', 'fighter_b', 'announcer', 'mystery'],
  zones: ['european_shore', 'asian_shore', 'bridge', 'above_water', 'split'],
  motionIfStill: ['ken-burns-in', 'ken-burns-out', 'parallax', 'shake', 'zoom-punch', 'impact-flash', 'whip-pan'],

  setting: {
    place: 'Istanbul Bosphorus, 15 Temmuz Şehitler (Bosphorus) Bridge as the arena',
    timeOfDay: 'last minute of sunset, bridge LED lights just switched on',
    composition: 'Postcard composition: distances are compressed so the landmarks share the frame. European shore is always on the LEFT, Asian shore always on the RIGHT, for the whole episode.',
    sides: [
      { role: 'fighter_a', label: 'Avrupa yakası', zone: 'european_shore', landmarks: ['Ortaköy Camii', 'Rumeli Hisarı', 'bridge European tower'] },
      { role: 'fighter_b', label: 'Asya yakası', zone: 'asian_shore', landmarks: ['Kız Kulesi', 'Üsküdar shoreline', 'bridge Asian tower'] },
    ],
    sharedLandmarks: ['15 Temmuz Şehitler Köprüsü (suspension bridge, two steel portal towers, zigzag hangers)', 'Bosphorus water', 'vapur (white-and-black Istanbul ferry)', 'seagulls'],
  },

  card: {
    bpm: 140,
    beats: [
      { t_start: 0.0, t_end: 2.0, purpose: 'hook: two energies collide at the middle of the bridge, start from the result', shotType: 'extreme wide → medium', camera: 'low angle from water level looking up at bridge deck', motion: 'video: fast push-in + 0.5s speed ramp into the clash', textOverlay: '{hookText}', audioCue: 'silence 0.3s → bass hit + white flash on clash' },
      { t_start: 2.0, t_end: 4.5, purpose: 'fighter A intro (European shore)', shotType: 'medium full, hero pose', camera: '3/4 low angle', motion: 'still: ken-burns push-in + wind particles', textOverlay: '{A.name} · AVRUPA', audioCue: 'announcer names A; wind whoosh' },
      { t_start: 4.5, t_end: 7.0, purpose: 'fighter B intro (Asian shore)', shotType: 'medium full, hero pose', camera: '3/4 low angle, mirrored', motion: 'still: ken-burns push-in + ember particles', textOverlay: '{B.name} · ASYA', audioCue: 'announcer names B; fire crackle' },
      { t_start: 7.0, t_end: 9.0, purpose: 'versus card: powers compared, viewer picks a side', shotType: 'diagonal split-screen, Bosphorus as the divider', camera: 'static', motion: 'still: zoom-punch on beat + shake', textOverlay: '{A.power} vs {B.power}', audioCue: "riser → 'VERSUS' stinger" },
      { t_start: 9.0, t_end: 11.5, purpose: 'first clash (bridge cables)', shotType: 'wide → close', camera: 'tracking alongside the main cable', motion: 'video: two fighters sprint along cables, clash at mid-span', audioCue: 'beat drop #1 on contact' },
      { t_start: 11.5, t_end: 13.0, purpose: 'impact frame #1', shotType: 'close-up silhouette', camera: 'static, dutch angle', motion: 'still: 2-color impact frame, flash + shake 0.3s', audioCue: 'metal clang + bass' },
      { t_start: 13.0, t_end: 15.5, purpose: 'aftermath: B is thrown back', shotType: 'high angle wide', camera: 'top-down', motion: 'still: shake + slow zoom-out', audioCue: 'seagulls scatter, ferry horn' },
      { t_start: 15.5, t_end: 18.0, purpose: 'A takes the upper hand, tension (false ending)', shotType: 'low angle wide', camera: 'from water surface', motion: 'still: parallax/ken-burns, rising particles', textOverlay: 'BİTTİ Mİ?', audioCue: 'music drops out, heartbeat' },
      { t_start: 18.0, t_end: 21.0, purpose: 'comeback and final clash (above the water)', shotType: 'wide → extreme close', camera: 'orbit 90° max, then crash zoom', motion: 'video: B rises, both clash mid-air over the water', audioCue: 'beat drop #2, biggest bass' },
      { t_start: 21.0, t_end: 23.5, purpose: "big impact frame, Kız Kulesi in the background", shotType: 'wide silhouette', camera: 'static', motion: 'still: negative-color impact frame, zoom-punch + flash x2', audioCue: 'boom + 0.4s silence' },
      { t_start: 23.5, t_end: 26.5, purpose: 'after: both fighters standing on the two shores, uncertainty', shotType: 'symmetrical wide', camera: 'slow pull-back', motion: 'still: slow ken-burns pull-back + steam', textOverlay: 'KİM KAZANDI?', audioCue: 'ferry horn, low drone' },
      { t_start: 26.5, t_end: 30.0, purpose: 'cliffhanger + comment CTA (series hook)', shotType: 'medium, mysterious third figure', camera: 'slow push-in', motion: 'still: ken-burns + light flicker', textOverlay: 'YORUMA YAZ: AVRUPA mı ASYA mı?', audioCue: 'announcer teaser line, music tail' },
    ],
    hookPattern: "Start from the result + make the viewer pick a side: in the first frame two energies collide at the middle of the bridge; big text asks the viewer to pick a side ('Avrupa mı Asya mı?'). Within the first 2 s both the place (bridge) and the conflict (two energy colours) must read with the sound off.",
    pacing: 'Average 2.5 s per scene, 11–12 scenes. Cuts on a 140 BPM grid (~0.43 s). Two drops (9.0 s and 18.0 s). Deliberate slowdown 15.5–18 s (false ending), then the fastest section. Inside video clips 0.5–1 s micro cuts; speed ramp ~50% on wind-up, ~125% on contact.',
    captionStyle: 'Hook and title cards: bold condensed sans-serif with full Turkish glyphs, white fill + 8–10 px black outline, max 2 lines and 3–4 words per line, in the 18–35% band from the top. Keyword accent: A in teal, B in orange. Narration subtitles appear word by word above the bottom 22%. Right 15% and bottom 20% stay clear (platform UI). Text is added in the montage, never drawn by the image model.',
    colorGrade: 'Sunset teal-orange: sky magenta→orange, water dark navy with golden reflections. A teal/white rim light, B orange/red rim light. Crushed blacks, high contrast, light film grain. Impact frames are 2-colour (black + cream) or negative.',
    transitions: 'Hard cut on hits; 2-frame white flash on drops; zoom-punch at bar starts (~110→100%, 6 frames); 0.3 s shake on impacts; whip-pan blur only at 7.0 s and 21.0 s. No dissolves.',
    sfxPalette: ['announcer_short_shout', 'bass_hit_808', 'white_flash_whoosh', 'wind_whoosh_doppler', 'fire_crackle_burst', 'metal_cable_twang', 'sword_clang_shing', 'water_splash_big', 'seagull_flock_scatter', 'vapur_horn_low', 'riser_1s', 'heartbeat_low', 'steam_hiss', 'crowd_gasp_short'],
    music: 'Royalty-free or licensed track only, never a popular song. 140 BPM hybrid trap / taiko percussion, two drops.',
  },

  // Added by the orchestrator to every scene prompt; the planner must not repeat them.
  stylePrompt: "Modern Japanese anime key visual, cel-shaded with crisp clean lineart, dramatic rim lighting, high contrast, painterly sky, speed lines when in motion, vertical 9:16 composition with subject in the middle third. Setting: Istanbul Bosphorus strait at the last minute of sunset, magenta-orange sky, dark navy water with golden reflections; the 15 Temmuz Şehitler (Bosphorus) Bridge — a long suspension bridge with two tall steel portal towers, sweeping main cables and diagonal zigzag hangers, its colorful LED lights just switched on; Ortaköy Mosque's white neo-baroque dome and two slender minarets at the European foot of the bridge; Rumeli Hisarı stone walls and round towers on the European hillside; Kız Kulesi (Maiden's Tower), a small white tower on a rock islet off the Asian shore; white-and-black Istanbul passenger ferries (vapur) on the water; seagulls; European shore on the left, Asian shore on the right.",
  characterSheetStylePrompt: 'Modern Japanese anime character design sheet, cel-shaded, crisp clean lineart, flat neutral light-grey background, even soft lighting, full body front view, side view and back view plus one close-up face, same outfit in every view, no background scenery.',
  negativePrompt: 'text, letters, captions, watermark, logo, signature, subtitles, existing anime characters, famous franchise costumes, celebrity likeness, photorealistic, 3D render, extra limbs, extra fingers, fused hands, deformed face, cross-eye, blurry, low resolution, jpeg artifacts, duplicate character, wrong bridge (cable-stayed bridge, Golden Gate red towers), generic skyscrapers replacing the historic skyline, flag, gore, blood',

  // Planner-facing creative rules (rendered into the plan and critic prompts).
  guidance: [
    'Characters are ORIGINAL. No resemblance to existing anime/manga/game characters, franchise costumes or real people.',
    'The two fighters keep their signature colours for the whole episode (A teal-white, B orange-red); colours never swap.',
    'Every scene shows at least one recognisable Bosphorus element in frame.',
    'Keep video scenes short and avoid more than two characters in one frame; never plan camera rotation beyond 90° in a video prompt.',
    'Two consecutive still scenes never use the same motionIfStill.',
    'Cuts land on the 140 BPM grid; drops at 9.0 s and 18.0 s.',
    'Image prompts never ask the model to draw text, letters or logos; all text is added in the montage.',
    'End with a comment call-to-action and a series hook (mystery figure or rematch).',
  ],

  // Critic checklist (06 §5, items the plan can be judged on before any image exists).
  qaChecklist: [
    "Each character's identityAnchors are restated or clearly implied in every scene that shows them.",
    'A is always teal, B is always orange; no scene swaps colours, especially in scenes with both.',
    'Video scenes: no rotation over 90°, faces/outfits stated as stable, first frame equals the scene image.',
    'No character resembles a known anime character or costume.',
    'Bridge is a suspension bridge with two steel portal towers and zigzag hangers; never red towers or cable-stayed.',
    'Kız Kulesi and Ortaköy Mosque are named where they appear; European shore left, Asian shore right throughout.',
    'No invented skyscraper skyline replacing the historic one.',
    'Muted viewing: first 2 s read as bridge + two-colour clash + hook text.',
    'Hook text ≤ 2 lines; Turkish casing correct ("mı" lowercase).',
    'Total 30.0 ± 0.5 s; no scene over 3.5 s except the final one.',
    'Slowdown between 15.5–18 s is felt, then tempo rises clearly.',
    'Consecutive scenes do not repeat the same motion type.',
    'Bass hit and white flash land on contact frames in hook and clash scenes.',
    'Narration fits its scene (~2.5 words/s) and does not spill into the next cut.',
    'Music is royalty-free or licensed; no popular songs.',
  ],
});

export default format;
