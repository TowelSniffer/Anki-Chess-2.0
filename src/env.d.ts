// What Anki and the add-on put on the page is typed in src/anki/globals.d.ts

// Chromium's VirtualKeyboard API attribute (used on inline-editable comments)
declare module 'svelte/elements' {
  interface HTMLAttributes<T> {
    virtualkeyboardpolicy?: 'auto' | 'manual';
  }
}

export {};
