// Deterministic prompt assembly from an approved plan (spec 09 §5.4): the
// format style and each visible character's locked anchors are added in code,
// never left to the model's memory.

const charactersOf = (plan, scene) => scene.characterIds.map(id => plan.characters.find(c => c.id === id)).filter(Boolean);

const identityLine = characters => characters.length
  ? `Characters: ${characters.map(c => `${c.name} (${c.identityAnchors.join('; ')})`).join(' | ')}.`
  : '';

/** Full image prompt for one scene: style + scene content + locked identity anchors. */
export function composeSceneImagePrompt(plan, scene, format) {
  return [format.stylePrompt, scene.imagePrompt, identityLine(charactersOf(plan, scene))].filter(Boolean).join('\n\n');
}

/** Video prompt for an image-to-video model whose first frame is the scene image. */
export function composeSceneVideoPrompt(plan, scene) {
  if (scene.kind !== 'video' || !scene.videoPrompt) return null;
  const characters = charactersOf(plan, scene);
  const keep = characters.length ? ` Keep ${characters.map(c => `${c.name}'s ${c.identityAnchors.slice(0, 3).join(', ')}`).join('; ')} unchanged from the first frame.` : '';
  return `Start exactly from the provided first frame. ${scene.videoPrompt}${keep}`;
}

/** Character sheet prompt: format sheet style + the locked look. */
export function composeCharacterSheetPrompt(character, format) {
  return `${format.characterSheetStylePrompt}\n\n${character.lockedLook}`;
}

export const composeNegativePrompt = format => format.negativePrompt;
