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

export function destroyTimeouts() {
  activeTimeouts.forEach(clearTimeout);
  activeTimeouts.clear();
}
