<script lang="ts">
  import CustomInputs from '$components/uiUtility/CustomInputs.svelte';
  import SettingRow from '$components/uiUtility/SettingRow.svelte';
  import IconAdd from '~icons/material-symbols/add';
  import IconDelete from '~icons/material-symbols/delete';
  import IconSave from '~icons/material-symbols/save';
  import IconClose from '~icons/material-symbols/close';
  import IconFolder from '~icons/material-symbols/folder-open';

  // Grab whatever Python sent
  let rawConfig = (window as any).__ADDON_CONFIG_STATE__ || {};
  let allModels: string[] = (window as any).__ALL_MODELS__ || [];

  let showAdvanced = $state(false);

  // Get system RAM in GB, fallback to 8GB if the API is restricted
  const systemRamGB = (window.navigator as any).deviceMemory || 8;
  // Cap max hash to 50% of available system RAM (in MB)
  const maxHashMB = Math.floor((systemRamGB * 1024) / 2);

  // Migrate old config format to new array format
  if (!rawConfig.engines) {
    rawConfig.engines = [];
    if (rawConfig.native_engine_path !== undefined) {
      rawConfig.engines.push({
        name: 'Migrated Engine',
        path: rawConfig.native_engine_path
      });
    }
  }

  // Initialize Svelte state
  let config = $state(rawConfig);
  // Track changes via JSON snapshots
  let initialConfigJSON = $state(JSON.stringify($state.snapshot(config)));
  let activeTab = $state('General');
  // Keep track of which input asked for the path
  // Engine State Management
  let activeEngineIdx = $state(0);
  let pendingPathTarget = $state<string | null>(null);

  const currentConfigJSON = $derived(JSON.stringify($state.snapshot(config)));
  const hasChanges = $derived(currentConfigJSON !== initialConfigJSON);
  const optimalThreads = $derived(getOptimalThreads(config.engines[activeEngineIdx]));

  const promotedOptions = $derived<Record<string, {
    label?: string;
    desc?: string;
    default?: number | string;
    min?: number;
    max?: number
  }>>({
    threads: {
      label: 'Threads (CPU)',
      desc: `Dedicated threads for local engine. Recommended: ${optimalThreads}`,
      default: optimalThreads,
      max: window.navigator.hardwareConcurrency || 4
    },
    hash: {
      label: 'Hash (MB)',
      desc: 'Maximum memory limit for transposition table. Recommended: 128.',
      default: 128,
      max: maxHashMB
    },
    weightsfile: { label: 'Weights File', desc: 'Neural Network file for MCTS engines.' },
    evalfile: { label: 'Eval File', desc: 'NNUE file for Stockfish-based engines.' },
    evalfilesmall: { label: 'Small Eval File', desc: 'Secondary NNUE file.' },
    cpuct: {
      label: 'CPuct',
      desc: 'Base exploration constant. Higher = wider search, lower = deeper search. (Default: 1.745)'
    }
  });

  const activeEngine = $derived(config.engines[activeEngineIdx]);
  const engineOptions = $derived(
    config.engines.length > 0
      ? config.engines.map((e: any, i: number) => ({ label: e.name || 'Unnamed', value: i }))
      : [{ label: 'No engines configured...', value: 0 }],
  );
  // Derive the filtered list and inject a fallback if it is empty
  const availableModels = $derived(allModels.filter((m) => !config.blacklist.includes(m)));

  const dropdownOptions = $derived(
    availableModels.length > 0
      ? availableModels
      : [{ label: 'No valid notes left...', value: 'Select...' }],
  );

  // Mount the global receiver for Python to call
  $effect(() => {
    (window as any).receiveBrowsePath = (selectedPath: string, parsedData: any = null) => {
      if (pendingPathTarget === 'engine') {
        config.engines[activeEngineIdx].path = selectedPath;

        if (parsedData) {
          config.engines[activeEngineIdx].id_name = parsedData.name;
          config.engines[activeEngineIdx].author = parsedData.author;

          // Save the raw options first so your MCTS detection is accurate
          config.engines[activeEngineIdx].custom_options = parsedData.options;

          config.engines[activeEngineIdx].is_mcts = detectMCTS(config.engines[activeEngineIdx]);

          // Inject your hardware overrides into the newly imported engine data
          for (const [key, override] of Object.entries(promotedOptions)) {
            // Find the matching case-insensitive key from the engine
            const engineKey = Object.keys(config.engines[activeEngineIdx].custom_options)
              .find(k => k.toLowerCase() === key);

            if (engineKey && override.default !== undefined) {
              // Overwrite BOTH the current value and the baseline for the Reset button!
              config.engines[activeEngineIdx].custom_options[engineKey].value = override.default;
              config.engines[activeEngineIdx].custom_options[engineKey].default = override.default;
            }
          }
        }

        config.engines[activeEngineIdx].threads = getOptimalThreads(
          config.engines[activeEngineIdx],
        );
      } else if (pendingPathTarget === 'syzygy') {
        config.engines[activeEngineIdx].syzygy_path = selectedPath;
      } else if (pendingPathTarget && config.engines[activeEngineIdx].custom_options[pendingPathTarget]) {
        // Dynamically save the path to whatever UCI option requested it
        config.engines[activeEngineIdx].custom_options[pendingPathTarget].value = selectedPath;
      }
      pendingPathTarget = null;
    };

    return () => {
      delete (window as any).receiveBrowsePath;
    };
  });

  function browsePath(target: string, type: 'file' | 'folder' = 'file') {
    pendingPathTarget = target;
    const w = window as any;
    if (typeof w.pycmd !== 'undefined') {
      w.pycmd(`chessRs:browsePath:{"type":"${type}", "target":"${target}"}`);
    } else {
      (window as any).receiveBrowsePath('/mock/path/file.bin');
    }
  }

  // Dedicated MCTS Detection Helper
  function detectMCTS(engine: any): boolean {
    // A. Robust Check: Look for neural net specific UCI options
    if (engine.custom_options) {
      const keys = Object.keys(engine.custom_options).map(k => k.toLowerCase());
      if (keys.includes('cpuct') || keys.includes('weightsfile')) return true;
    }
    return false;
  }

  // MCTS vs alpha beta pruning Detection
  function getOptimalThreads(engine: any): number {
    if (detectMCTS(engine)) return 2;
    const cores = window.navigator.hardwareConcurrency || 4;
    return Math.max(1, cores - 1);
  }

  function addEngine() {
    const name = prompt('Enter new engine name:');
    if (name) {
      config.engines.push({
        name,
        path: '',
        hash: 128,
        syzygy_path: '',
        mcts_weights: '',
      });
    }
  }

  function deleteEngine() {
    if (config.engines.length === 0) return;

    // Remove the engine
    config.engines.splice(activeEngineIdx, 1);

    // Safely fallback the local UI index
    if (activeEngineIdx >= config.engines.length) {
      activeEngineIdx = Math.max(0, config.engines.length - 1);
    }
  }

  // Save Logic
  function saveConfig() {
    const w = window as any;
    if (typeof w.pycmd !== 'undefined') {
      const payload = JSON.stringify($state.snapshot(config));
      w.pycmd(`chessRs:saveAddonSettings:${payload}`);

      // Reset the baseline after saving
      initialConfigJSON = currentConfigJSON;
    } else {
      console.log('Dev Mode Save Payload:', $state.snapshot(config));
      initialConfigJSON = currentConfigJSON;
    }
  }

  function resetEngineOptions() {
    const engine = config.engines[activeEngineIdx];
    if (!engine.custom_options) return;

    for (const key in engine.custom_options) {
      // Skip anything defined in promotedOptions
      if (promotedOptions[key.toLowerCase()]) {
        continue;
      }

      if (engine.custom_options[key].default !== undefined) {
        engine.custom_options[key].value = engine.custom_options[key].default;
      }
    }
  }

  function getLogicalStep(min?: number, max?: number) {
    if (min === undefined || max === undefined) return 1;
    const range = max - min;

    if (range <= 100) return 1;
    if (range <= 1000) return 10;
    if (range <= 10000) return 100;
    if (range <= 1000000) return 1000;
    return 10000; // For absolutely massive ranges
  }
</script>

{#snippet renderUciOption(optName: string, optData: any)}
  {@const override = promotedOptions[optName.toLowerCase()]}
  {@const label = override?.label || optName}

  {@const finalDefault = override?.default !== undefined ? override.default : (optData.default !== '' ? optData.default : 'None')}
  {@const finalMin = override?.min !== undefined ? override.min : optData.min}
  {@const finalMax = override?.max !== undefined ? override.max : optData.max}

  {@const desc = override?.desc || `Default: ${finalDefault}${optData.type === 'spin' ? ` | Min: ${finalMin} | Max: ${finalMax}` : ''}`}

  {@const isFile = optName.toLowerCase().includes('file')}

  <SettingRow {label} {desc}>
    {#if isFile}
      <div class="path-input-group">
        <input type="text" value={optData.value} oninput={(e) => (optData.value = e.currentTarget.value)} />
        <button class="icon-action" onclick={() => browsePath(optName, 'file')} title="Browse File">
          <IconFolder />
        </button>
      </div>

    {:else if optData.type === 'spin'}
      <CustomInputs
        type="number"
        value={Number(optData.value)}

        min={finalMin}
        max={finalMax}
        step={getLogicalStep(finalMin, finalMax)}

        onChange={(v) => (optData.value = v)}
      />

    {:else if optData.type === 'check'}
      <CustomInputs
        type="toggle"
        value={optData.value === 'true' || optData.value === true}
        onChange={(v) => (optData.value = v.toString())}
      />
    {:else if optData.type === 'combo'}
      <CustomInputs
        type="select"
        value={optData.value}
        options={optData.options || []}
        onChange={(v) => (optData.value = v)}
      />
    {:else}
      <CustomInputs type="text" value={optData.value} onChange={(v) => (optData.value = v)} />
    {/if}
  </SettingRow>
{/snippet}

<div class="addon-layout">
  <header class="header-bar">
    <div class="header-left">
      <h2>Add-on Settings</h2>
    </div>
    <div class="header-right">
      <button class="save-btn" onclick={saveConfig} disabled={!hasChanges}>
        <IconSave /> Save
      </button>
    </div>
  </header>

  <div class="main-body">
    <nav class="sidebar">
      <button
        class="tab-btn"
        class:active={activeTab === 'General'}
        onclick={() => (activeTab = 'General')}
      >
        <span class="tab-label">General</span>
      </button>
      <button
        class="tab-btn"
        class:active={activeTab === 'Engines'}
        onclick={() => (activeTab = 'Engines')}
      >
        <span class="tab-label">Local Engines</span>
      </button>
    </nav>

    <main class="content-area">
      {#if activeTab === 'General'}
        <div class="settings-group">
          <h3 class="section-title">General Settings</h3>
          <SettingRow
            label="Auto Update Interval (Days)"
            desc="Auto update interval for the Note templates."
          >
            <CustomInputs
              type="number"
              value={config.auto_update_days}
              onChange={(v) => (config.auto_update_days = v)}
            />
          </SettingRow>

          <SettingRow
            label="Blacklisted Note Types"
            desc="Blacklist to prevent the addon from auto configuring specific note types."
          >
            <div class="blacklist-wrapper">
              <CustomInputs
                type="select"
                label="Add Note"
                value="Select..."
                options={dropdownOptions}
                onChange={(val) => {
                  if (val && val !== 'Select...') {
                    config.blacklist.push(val);
                  }
                }}
                width="200px"
              />

              {#if config.blacklist.length > 0}
                <div class="badge-container">
                  {#each config.blacklist as item, i}
                    <div class="badge">
                      <span>{item}</span>
                      <button
                        class="remove-badge"
                        onclick={() => config.blacklist.splice(i, 1)}
                        title="Remove {item}"
                      >
                        <IconClose />
                      </button>
                    </div>
                  {/each}
                </div>
              {/if}
            </div>
          </SettingRow>
        </div>
      {/if}

      {#if activeTab === 'Engines'}
        <div class="settings-group">
          <div class="control-group" style="margin-bottom: 2rem;">
            <CustomInputs
              type="select"
              label="Select Engine"
              value={activeEngineIdx}
              options={engineOptions}
              onChange={(v) => (activeEngineIdx = typeof v === 'number' ? v : 0)}
              width="200px"
            />
            <button class="icon-action" onclick={addEngine}><IconAdd /></button>
            <button
              class="icon-action danger"
              onclick={deleteEngine}
              disabled={config.engines.length <= 1}><IconDelete /></button
            >
          </div>

          {#if activeEngine}
            <div class="settings-list">
              {#if config.engines[activeEngineIdx].id_name}
                <SettingRow label="Engine:" seperator={true}>
                  <div
                    style="display: flex; flex-direction: column; align-items: flex-end; gap: 0.2rem;"
                  >
                    <span style="font-weight: 600; font-size: 0.9rem;"
                      >{config.engines[activeEngineIdx].id_name}</span
                    >
                    <span style="font-size: 0.75rem; color: var(--text-muted);"
                      >By {config.engines[activeEngineIdx].author ?? 'No Author'}</span
                    >
                  </div>
                </SettingRow>
              {/if}

              <SettingRow
                label="Engine Path"
                desc="Path to local engine. Overrides stockfish.js in template."
              >
                <div class="path-input-group">
                  <input
                    type="text"
                    value={config.engines[activeEngineIdx].path}
                    oninput={(e) => (config.engines[activeEngineIdx].path = e.currentTarget.value)}
                  />
                  <button
                    class="icon-action"
                    onclick={() => browsePath('engine')}
                    title="Browse File"
                  >
                    <IconFolder />
                  </button>
                </div>
              </SettingRow>

              {#if config.engines[activeEngineIdx].custom_options}
                {#each Object.entries(config.engines[activeEngineIdx].custom_options) as [optName, optData]}
                  {#if promotedOptions[optName.toLowerCase()]}
                    {@render renderUciOption(optName, optData)}
                  {/if}
                {/each}
              {/if}

              {#if config.engines[activeEngineIdx].custom_options}
                <div
                  class="control-group"
                  style="margin-top: 2rem; margin-bottom: 1rem; display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid var(--surface-hover); padding-bottom: 0.8rem;"
                >
                  <button
                    class="secondary-btn"
                    style="border: none; background: transparent; padding-left: 0; font-size: 1rem;"
                    onclick={() => (showAdvanced = !showAdvanced)}
                  >
                    {showAdvanced
                      ? '▼ Hide Advanced Engine Options'
                      : '▶ Show Advanced Engine Options'}
                  </button>

                  {#if showAdvanced}
                    <button
                      class="secondary-btn"
                      onclick={resetEngineOptions}
                      title="Reset all advanced options to their defaults"
                    >
                      Reset Defaults
                    </button>
                  {/if}
                </div>

                {#if showAdvanced}
                  <div
                    class="advanced-settings-list"
                    style="padding-left: 1rem; border-left: 2px solid var(--border-thin);"
                  >
                    {#each Object.entries(config.engines[activeEngineIdx].custom_options) as [optName, optData]}
                      {#if !promotedOptions[optName.toLowerCase()]}
                        {@render renderUciOption(optName, optData)}
                      {/if}
                    {/each}
                  </div>
                {/if}
              {/if}
            </div>
          {:else}
            <div class="center-absolute" style="margin-top: 2rem;">
              No local engines configured. Click the + button above to add one.
            </div>
          {/if}
        </div>
      {/if}
    </main>
  </div>
</div>

<style lang="scss">
  @use '$scss/_components/_settings-layout.scss';

  .blacklist-wrapper {
    display: flex;
    flex-direction: column;
    align-items: flex-end; /* Keeps the dropdown flush to the right */
    gap: 0.8rem;
    max-width: 350px; /* Prevents badges from stretching all the way to the label */
  }

  .badge-container {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end; /* Makes the badges stack neatly on the right */
    gap: 0.4rem;
  }

  .badge {
    display: flex;
    align-items: center;
    gap: 0.2rem;
    background: var(--surface-hover);
    border: 1px solid var(--border-thin);
    padding: 0.2rem 0.3rem 0.2rem 0.6rem; /* Asymmetrical padding looks better with the icon */
    border-radius: 12px;
    font-size: 0.85rem;
    color: var(--text-primary);

    .remove-badge {
      all: unset; /* Strips default anki styling */
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      color: var(--text-muted); /* Subtle grey by default */
      font-size: 1.1rem;
      border-radius: 50%;
      padding: 0.1rem;
      transition: color 0.15s ease-in-out;

      &:hover {
        color: var(--status-fail); /* Turns red on hover, no background change! */
      }
    }
  }

  .path-input-group {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    width: 100%;
    max-width: 350px; /* Controls total width of input + button */

    input {
      flex: 1;
      min-width: 0; /* CRITICAL: Allows the input to shrink so the button fits */
      padding: 0.4rem;
      border: 1px solid var(--border-thin);
      border-radius: 4px;
      background: var(--surface-secondary);
      color: inherit;
    }
  }

  /* --- UTILITY BUTTONS --- */
  .secondary-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0.5rem 1rem;
    background: var(--surface-secondary);
    color: var(--text-primary);
    border: 1px solid var(--border-thin);
    border-radius: var(--border-radius-global);
    cursor: pointer;
    font-size: 0.85rem;
    font-weight: 500;
    transition: all 0.15s ease-in-out;

    &:hover:not(:disabled) {
      background: var(--surface-hover);
      border-color: var(--text-muted);
    }

    &:active:not(:disabled) {
      background: var(--surface-primary);
    }

    &:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
  }
</style>

