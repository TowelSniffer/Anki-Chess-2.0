import pkg from '../../package.json';
import { isAnkiDesktop, sendEngineCommand } from './addon';
import { isEditorPage } from './pageData';

const sfVersion = pkg.dependencies.stockfish.replace(/[^0-9.]/g, '');
const stockfishLiteSingleUrl = `/_chessRs-stockfish-${sfVersion}-lite-single.js`;
const stockfishAsmUrl = `/_chessRs-stockfish-${sfVersion}-asm.js`;

export const BUILT_IN_ENGINE_NAME = `Stockfish.js ${sfVersion.split('.')[0]}`;

interface EngineEvents {
  onMessage: (message: string) => void;
  /** workerFailed: the worker itself broke, so a connection being made won't ever answer */
  onCrash: (message: string, workerFailed?: boolean) => void;
  /** What kind of engine it turned out to be, for the engine panel */
  onType: (type: string) => void;
}

/**
 * Carries UCI text to and from an engine: one the add-on runs, or Stockfish.js in a Web Worker.
 *
 * Both outlive the card, and the add-on's even outlives the page. So connecting usually means
 * taking over an engine that is already running, possibly still busy with an earlier search.
 * What the text means is up to the engine store.
 */
export class EngineTransport {
  /** Connected to an engine the add-on runs */
  isNative = $state(false);
  #events: EngineEvents;

  constructor(events: EngineEvents) {
    this.#events = events;
  }

  get isConnected() {
    return this.isNative || !!window.__CHESS_WORKER__;
  }

  /** engineIndex: one of the add-on's engines, or -1 for the built-in one */
  async connect(engineIndex: number) {
    // The editor's add-on is always there; in review it says so when the engine file exists
    const addonReady = isEditorPage() || !!window.ANKI_CHESS_NATIVE_READY;
    this.isNative = isAnkiDesktop() && addonReady && engineIndex >= 0;

    if (this.isNative) {
      this.#events.onType('Native');
      window.receiveUciMessage = this.#onNativeMessage;
      this.send(`START:${engineIndex}`);
    } else {
      await this.#connectWorker();
    }

    // The engine may still be thinking about a position from an earlier card. It would hold up
    // the next search, and its lines would pass for ours.
    this.send('stop');
    this.send('uci');
  }

  send(command: string) {
    if (this.isNative) sendEngineCommand(command);
    else window.__CHESS_WORKER__?.postMessage(command);
  }

  /** Stops listening. The engine stays, for the next card to take over. */
  disconnect() {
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

  async #connectWorker() {
    if (!window.__CHESS_WORKER__) {
      const { worker, type } = await this.#spawnWorker();
      window.__CHESS_WORKER__ = worker;
      window.__CHESS_ENGINE_TYPE__ = type;
    }
    this.#events.onType(window.__CHESS_ENGINE_TYPE__ || 'ASM');
    window.__CHESS_WORKER__.onmessage = this.#onWorkerMessage;
    window.__CHESS_WORKER__.onerror = this.#onWorkerError;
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
    if (/^error/i.test(message)) this.#events.onCrash(message);
    else this.#events.onMessage(message);
  };

  #onWorkerMessage = (e: MessageEvent) => {
    const message: string = e.data;
    if (/^error/i.test(message) || message.includes('unreachable')) this.#events.onCrash(message);
    else this.#events.onMessage(message);
  };

  #onWorkerError = (e: ErrorEvent) => {
    console.error('Stockfish Worker Crashed:', e);
    this.#events.onCrash(e?.message ?? '', true);
  };
}
