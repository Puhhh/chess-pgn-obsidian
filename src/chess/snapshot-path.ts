/** A filename only: never let the title supply a destination folder. */
export function snapshotDestination(title: string, parentPath: string, siblingNames: readonly string[]): string {
  const stem = title.replace(/\.md$/i, '');
  if (!stem || stem !== stem.trim() || /^\.+$/.test(stem)
    || /[/\\<>:"|?*]/.test(stem) || /[. ]$/.test(stem)
    || Array.from(stem).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
    || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem)) {
    throw new Error('Enter a valid note name without folders or reserved characters.');
  }
  const folder = parentPath === '/' ? '' : parentPath;
  if (folder && folder.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error('The source folder is unavailable.');
  }
  const filename = `${stem}.md`;
  if (siblingNames.some(name => filenameKey(name) === filenameKey(filename))) {
    throw new Error('A file or folder with that name already exists. Choose another name.');
  }
  const path = folder ? `${folder}/${filename}` : filename;
  const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
  if (parent !== folder) {
    throw new Error('The position note must stay in the source folder.');
  }
  return path;
}

export function filenameKey(name: string): string {
  return name.normalize('NFC').toLowerCase();
}
