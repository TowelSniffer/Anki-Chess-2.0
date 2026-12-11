// Prevent timeout memory leaks by tracking timeout functions.
const activeTimeouts = new Set<ReturnType<typeof setTimeout>>();

export function setTrackedTimeout(
  callback: () => void,
  delay: number,
): ReturnType<typeof setTimeout> {
  const id = setTimeout(() => {
    activeTimeouts.delete(id);
    callback();
  }, delay);
  activeTimeouts.add(id);
  return id; // Return the ID so we can target it specifically
}

export function clearTrackedTimeout(id: ReturnType<typeof setTimeout> | null) {
  if (!id) return;
  clearTimeout(id);
  activeTimeouts.delete(id); // Remove it from the cleanup Set
}

export function destroyTimeouts() {
  activeTimeouts.forEach(clearTimeout);
  activeTimeouts.clear();
}
