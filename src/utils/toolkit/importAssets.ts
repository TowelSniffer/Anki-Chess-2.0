const nagModules = import.meta.glob('$assets/nags/_*.webp', {
  query: '?url',
  import: 'default',
  eager: true,
}) as Record<string, string>;

export const nagImages = Object.entries(nagModules).reduce((acc, [path, url]) => {
  const key = path.split('_')[1].split('.')[0];
  acc[key] = url;
  return acc;
}, {} as Record<string, string>);

const audioModules = import.meta.glob('$assets/audio/_*.mp3', {
  query: '?url',
  import: 'default',
  eager: true,
}) as Record<string, string>;

export const audioFiles = Object.entries(audioModules).reduce((acc, [path, url]) => {
  const key = path.split('_')[1].split('.')[0].replace('chessRs-', '');
  acc[key] = url;
  return acc;
}, {} as Record<string, string>);

const spriteSheetModules = import.meta.glob('$assets/spriteSheets/_*.webp', {
  query: '?url',
  import: 'default',
  eager: true,
}) as Record<string, string>;

export const spriteSheetImages = Object.entries(spriteSheetModules).reduce((acc, [path, url]) => {
  const key = path.split('_')[1].split('.')[0].replace('chessRs-theme-', '');
  acc[key] = url;
  return acc;
}, {} as Record<string, string>);

const mdModules = import.meta.glob('$assets/docs/_*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

export const mdDocs = Object.entries(mdModules).reduce((acc, [path, content]) => {
  const key = path.split('_')[1].split('.')[0];
  acc[key] = content;
  return acc;
}, {} as Record<string, string>);
