<script lang="ts">
  import { tick } from 'svelte';
  import lichessOpenings from '$assets/lichess_openings.json';

  /**
   * Text box for an opening name with a short list of suggestions: the main openings at first,
   * then whatever matches the text. Any Lichess opening name can be typed.
   */

  let { value = $bindable(), onEnter }: { value: string; onEnter: () => void } = $props();

  const MAIN_COUNT = 12;

  // "Sicilian Defense: Najdorf Variation" counts towards "Sicilian Defense". The openings with
  // the most named lines are the main ones, so they come first.
  const lineCounts = new Map<string, number>();
  for (const opening of Object.values(
    lichessOpenings as Record<string, { name?: string } | undefined>,
  )) {
    const family = opening?.name?.split(':')[0].trim();
    if (family) lineCounts.set(family, (lineCounts.get(family) ?? 0) + 1);
  }
  const openings = [...lineCounts.keys()].sort((a, b) => lineCounts.get(b)! - lineCounts.get(a)!);

  /** Without accents, apostrophes or capitals: "queens" finds "Queen's", "grun" finds "Grünfeld" */
  const plain = (text: string) =>
    text
      .normalize('NFD')
      .replace(/[\u0300-\u036f'’]/g, '')
      .toLowerCase()
      .trim();

  let open = $state(false);
  let active = $state(-1);
  let list = $state<HTMLElement>();

  const suggestions = $derived.by(() => {
    const query = plain(value);
    // Nothing typed, or one already picked: offer the main ones
    if (!query || openings.includes(value)) return openings.slice(0, MAIN_COUNT);
    const words = query.split(/\s+/);
    const matches = openings.filter((name) => words.every((word) => plain(name).includes(word)));
    const first = matches.filter((name) => plain(name).startsWith(query));
    return [...first, ...matches.filter((name) => !first.includes(name))];
  });

  function show() {
    open = true;
    active = -1;
  }

  function pick(name: string) {
    value = name;
    open = false;
  }

  async function move(step: number) {
    if (!open) show();
    const count = suggestions.length;
    if (count === 0) return;
    active = active < 0 && step < 0 ? count - 1 : (active + step + count) % count;
    await tick();
    list?.children[active]?.scrollIntoView({ block: 'nearest' });
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      move(e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === 'Enter') {
      if (open && active >= 0) {
        pick(suggestions[active]);
      } else {
        open = false;
        onEnter();
      }
    } else if (e.key === 'Escape' && open) {
      e.preventDefault(); // closes the list, not the window
      e.stopPropagation();
      open = false;
    }
  }
</script>

<div class="opening">
  <input
    type="text"
    bind:value
    placeholder="Search openings, e.g. Sicilian"
    role="combobox"
    aria-label="Opening"
    aria-expanded={open}
    aria-controls="opening-list"
    aria-activedescendant={open && active >= 0 ? `opening-${active}` : undefined}
    autocomplete="off"
    onfocus={(e) => {
      e.currentTarget.select();
      show();
    }}
    onclick={show}
    oninput={show}
    onblur={() => (open = false)}
    {onkeydown}
  />
  {#if open && suggestions.length > 0}
    <div class="list" id="opening-list" role="listbox" bind:this={list}>
      {#each suggestions as name, i (name)}
        <!-- mousedown would take the focus from the box, which closes the list before the click -->
        <!-- svelte-ignore a11y_click_events_have_key_events (the box handles the keys) -->
        <div
          class="option"
          class:active={i === active}
          id="opening-{i}"
          role="option"
          aria-selected={i === active}
          tabindex="-1"
          onmousedown={(e) => e.preventDefault()}
          onclick={() => pick(name)}
        >
          {name}
        </div>
      {/each}
    </div>
  {/if}
</div>

<style lang="scss">
  .opening {
    position: relative;
    flex: 1;
    min-width: 0;
  }

  input {
    all: unset;
    box-sizing: border-box;
    width: 100%;
    background: var(--surface-secondary);
    color: var(--text-primary);
    border: var(--border-thin);
    padding: 0.5rem;
    border-radius: var(--border-radius-global);
  }

  .list {
    position: absolute;
    top: calc(100% + 2px);
    left: 0;
    right: 0;
    z-index: 10;
    max-height: 13rem;
    overflow-y: auto;
    background: var(--surface-secondary);
    border: var(--border-thin);
    border-radius: var(--border-radius-global);
    box-shadow: var(--shadow-strong);
  }

  .option {
    padding: 0.35rem 0.5rem;
    font-size: 0.9rem;
    cursor: pointer;

    &:hover,
    &.active {
      background: var(--surface-interactive-hover);
      color: var(--surface-primary);
    }
  }
</style>
