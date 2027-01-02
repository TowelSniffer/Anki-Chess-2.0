import pkg from '../../package.json';
import { isAnkiDesktop, sendEngineCommand } from './addon';
import { isEditorPage } from './pageData';

const sfVersion = pkg.dependencies.stockfish.replace(/[^0-9.]/g, '');
const stockfishLiteSingleUrl = `/_chessRs-stockfish-${sfVersion}-lite-single.js`;
const stockfishAsmUrl = `/_chessRs-stockfish-${sfVersion}-asm.js`;

export const BUILT_IN_ENGINE_NAME = `Stockfish.js ${sfVersion.split('.')[0]}`;

interface EngineEvents {
  onMessage: (message: string) => void;
  /** The engine is gone, or couldn't be started. Can come more than once for one crash. */
  onCrash: (message: string) => void;
  /** The engine complains, but carries on */
  onWarning: (message: string) => void;
  /** What kind of engine it turned out to be, for the engine panel */
  onType: (type: string) => void;
}

/**
 * Carries UCI text to and from an engine: one the add-on runs, or Stockfish.js in a Web Worker.
 *
 * Both outlive the card, and the add-on's even outlives the page. So connecting usually means
 * taking over an engine that is already running, possibly still busy with an earlier search.
 * What the text means is up to the engine session (features/engine).
 */
export class EngineTransport {
  /** Connected to an engine the add-on runs */
  isNative = $state(false);
  #events: EngineEvents;
  /** Counts connects and disconnects, for a connect that is overtaken while the worker starts */
  #connection = 0;
  #spawning: Promise<void> | null = null;

  constructor(events: EngineEvents) {
    this.#events = events;
  }

  /** engineIndex: one of the add-on's engines, or -1 for the built-in one */
  async connect(engineIndex: number) {
    const connection = ++this.#connection;
    // The editor's add-on is always there; in review it says so when the engine file exists
    const addonReady = isEditorPage() || !!window.ANKI_CHESS_NATIVE_READY;
    this.isNative = isAnkiDesktop() && addonReady && engineIndex >= 0;

    if (this.isNative) {
      this.#events.onType('Native');
      window.receiveUciMessage = this.#onNativeMessage;
      this.send(`START:${engineIndex}`);
    } else {
      if (!window.__CHESS_WORKER__) await (this.#spawning ??= this.#startWorker());
      if (connection !== this.#connection) return;
      this.#listenToWorker();
    }

    // The engine may still be thinking about a position from an earlier card. It would hold up
    // the next search, and its lines would pass for ours.
    this.send('stop');
    this.send('uci');
  }

  send(...commands: string[]) {
    // In one message: the add-on's bridge can drop some when they come in quick succession
    if (this.isNative) sendEngineCommand(commands.join('\n'));
    else commands.forEach((command) => window.__CHESS_WORKER__?.postMessage(command));
  }

  /** Stops listening. The engine stays, for the next card to take over. */
  disconnect() {
    this.#connection++;
    // Another board on the page (the one in the help window) may have taken over since
    if (window.receiveUciMessage === this.#onNativeMessage) delete window.receiveUciMessage;
    const worker = window.__CHESS_WORKER__;
    if (worker?.onmessage === this.#onWorkerMessage) {
      worker.onmessage = null;
      worker.onerror = null;
    }
  }

  /** Ends the add-on's engine process */
  stopNativeEngine() {
    sendEngineCommand('STOP');
  }

  /** Throws the built-in engine away, so connecting starts a new one */
  discardWorker() {
    window.__CHESS_WORKER__?.terminate();
    delete window.__CHESS_WORKER__;
    delete window.__CHESS_ENGINE_TYPE__;
  }

  async #startWorker() {
    const { worker, type } = await this.#spawnWorker();
    window.__CHESS_WORKER__ = worker;
    window.__CHESS_ENGINE_TYPE__ = type;
    this.#spawning = null;
  }

  #listenToWorker() {
    this.#events.onType(window.__CHESS_ENGINE_TYPE__ || 'ASM');
    const worker = window.__CHESS_WORKER__;
    if (!worker) return;
    worker.onmessage = this.#onWorkerMessage;
    worker.onerror = this.#onWorkerError;
  }

  /** Starts the fast engine, or the slower one where the page isn't allowed to run WebAssembly */
  #spawnWorker(): Promise<{ worker: Worker; type: string }> {
    return new Promise((resolve) => {
      this.#events.onType('WASM-Lite');
      const worker = new Worker(stockfishLiteSingleUrl);
      let isResolved = false;

      // Catch the asynchronous CSP 'fetch' error
      worker.onerror = () => {
        if (isResolved) return;
        isResolved = true;

        console.groupCollapsed('AnkiChess: Expected Engine Fallback (Click to expand)');
        console.warn('The CSP "refused to connect" error above is normal on newer Anki versions.');
        console.info(
          'Anki blocks WebAssembly compilation. Gracefully falling back to the ASM engine.',
        );
        console.groupEnd();

        worker.terminate();
        resolve({ worker: new Worker(stockfishAsmUrl), type: 'ASM' });
      };

      // If the worker responds, it bypassed the CSP successfully (e.g., AnkiDroid)
      worker.onmessage = () => {
        if (isResolved) return;
        isResolved = true;
        resolve({ worker, type: 'WASM-Lite' });
      };

      // Ping the worker to force a response or a crash
      worker.postMessage('uci');
    });
  }

  #onNativeMessage = (message: string) => {
    if (message.startsWith('ERROR:'))
      this.#events.onCrash(message); // from the add-on
    else if (/^error/i.test(message))
      this.#events.onWarning(message); // Lc0, on an unknown option
    else this.#events.onMessage(message);
  };

  #onWorkerMessage = (e: MessageEvent) => {
    const message: string = e.data;
    if (/^error/i.test(message) || message.includes('unreachable')) this.#events.onCrash(message);
    else this.#events.onMessage(message);
  };

  #onWorkerError = (e: ErrorEvent) => {
    console.error('Stockfish Worker Crashed:', e);
    this.#events.onCrash(e?.message || 'The engine could not be loaded.');
  };
}
