import { untrack } from 'svelte';
import { BUILT_IN_ENGINE_NAME, EngineTransport } from '$anki/engineTransport.svelte';
import type { EnginePosition } from '$stores/engineStore.svelte';

/**
 * What the engine is doing. An engine does one thing at a time, and only says when it is done:
 *
 *   off ──connect──▶ starting ──▶ ready ──run──▶ thinking ──stop──▶ stopping
 *                                   ▲               └───its move───────┤
 *                                   └──────────────────────────────────┘
 */
export type EngineStatus =
  | 'off' // not connected. Running a search connects it.
  | 'starting' // not ready for a search yet
  | 'ready'
  | 'thinking'
  | 'stopping' // told to stop, but it hasn't given its move yet
  | 'failed'; // it kept crashing. Only connecting tries again.

export interface SearchResult {
  /** Empty when the search never got that far */
  move: string;
  /** It was stopped for something else, so this isn't its considered opinion */
  isInterrupted: boolean;
}

export interface Search {
  pos: EnginePosition;
  /** Analysis of the position on the board, rather than something that waits for the result */
  isLive: boolean;
  /** Sends the commands that start it. Returns how long it may take (ms). */
  begin(): number;
  onLine(line: string): void;
  /** Called exactly once, however the search ends, also when it never began */
  end(result: SearchResult): void;
}

interface SessionEvents {
  getEngineIndex(): number;
  /** Options to set each time the engine has started */
  getOptions(): string[];
  onName(name: string): void;
  onType(type: string): void;
  /** isFatal: the engine is given up on */
  onError(message: string, isFatal: boolean): void;
}

/** Times an engine is started again before it is given up on */
const MAX_RESTARTS = 2;
/** How long an engine may take to stop (ms). After that it has died, or its answer got lost. */
const STOP_TIMEOUT = 3000;

/**
 * Runs one search at a time on the engine.
 *
 * Searches can be asked for at any moment. The last one asked for is run as soon as the engine
 * is up to it: when it has started, or has given up the search before. Everything that happens
 * comes together in #advance, which decides what the engine does next.
 */
export class EngineSession {
  status = $state<EngineStatus>('off');

  #events: SessionEvents;
  #transport: EngineTransport;
  /** The one the engine is on. Null while it is stopping one nobody wants to hear about. */
  #search: Search | null = null;
  #isInterrupted = false;
  /** Waits for the engine */
  #next: Search | null = null;
  #mustReconnect = false;
  #mustQuit = false;
  /** In a row, without finishing a search */
  #crashes = 0;
  /** Ends a search that is out of time, or stops waiting for one that won't stop */
  #timer: number | undefined;

  constructor(events: SessionEvents) {
    this.#events = events;
    this.#transport = new EngineTransport({
      onMessage: (line) => this.#onLine(line),
      onCrash: (message) => this.#onCrash(message),
      onWarning: (message) => events.onError(message, false),
      onType: (type) => events.onType(type),
    });
  }

  get isNative() {
    return this.#transport.isNative;
  }

  get isSearching() {
    return this.status === 'thinking' || this.status === 'stopping';
  }

  /** The search that is running, or about to: not one that is being given up */
  get wanted(): Search | null {
    return this.#next ?? (this.#isInterrupted ? null : this.#search);
  }

  send(...commands: string[]) {
    untrack(() => this.#transport.send(...commands));
  }

  /** Starts the engine, or goes over its settings again if it is there already */
  connect() {
    this.#crashes = 0;
    this.#mustReconnect = this.#status !== 'starting';
    this.#advance();
  }

  /** Runs a search instead of whatever the engine was asked before */
  run(search: Search) {
    this.#dropNext();
    if (this.#status === 'failed') return search.end({ move: '', isInterrupted: true });
    this.#next = search;
    this.#advance();
  }

  /** Lets the search give the move it has so far, as if its time were up */
  finish() {
    if (this.#status !== 'thinking') return;
    this.status = 'stopping';
    this.send('stop');
    this.#setTimer(() => this.#onSilence(), STOP_TIMEOUT);
  }

  /** Gives up the search, and the one waiting. Its result still counts for what it's worth. */
  stop() {
    this.#dropNext();
    if (!this.#search) return;
    this.#isInterrupted = true;
    this.finish();
  }

  /** As stop, but the search is over right now: nothing it still says is listened to */
  abandon() {
    this.stop();
    this.#endSearch('');
  }

  /** Lets go of the engine, which keeps running for the next card */
  disconnect() {
    this.abandon();
    clearTimeout(this.#timer);
    this.#mustReconnect = false;
    this.#mustQuit = false;
    this.#transport.disconnect();
    this.status = 'off';
  }

  /** Ends the engine, for changing to another. What is asked from now on is for the new one. */
  quit() {
    this.abandon();
    this.#mustQuit = true;
    this.#advance();
  }

  // --- Private ---

  /** For the code here: effects that run searches shouldn't run again whenever this changes */
  get #status() {
    return untrack(() => this.status);
  }

  /** Gives the engine the next thing to do, if it can take it */
  #advance() {
    const isBusy = this.#status === 'thinking' || this.#status === 'stopping';
    if (isBusy) {
      if (!this.#mustQuit && !this.#mustReconnect && !this.#next) return;
      this.#isInterrupted = true;
      return this.finish(); // goes on when it has given its move
    }

    if (this.#mustQuit) {
      this.#mustQuit = false;
      this.#transport.disconnect();
      this.#transport.stopNativeEngine();
      this.status = 'off';
    }

    if (this.#status === 'starting') return; // goes on when it is ready
    if (this.#mustReconnect) this.#open();
    else if (this.#next && this.#status === 'ready') this.#begin(this.#next);
    else if (this.#next) this.#open();
  }

  #open() {
    this.#mustReconnect = false;
    this.status = 'starting';
    this.#transport.connect(this.#events.getEngineIndex());
  }

  #begin(search: Search) {
    this.#next = null;
    this.#search = search;
    this.#isInterrupted = false;
    this.status = 'thinking';
    this.#setTimer(() => this.finish(), search.begin());
  }

  #endSearch(move: string) {
    const search = this.#search;
    this.#search = null;
    search?.end({ move, isInterrupted: this.#isInterrupted });
  }

  #dropNext() {
    const search = this.#next;
    this.#next = null;
    search?.end({ move: '', isInterrupted: true });
  }

  #setTimer(action: () => void, delay: number) {
    clearTimeout(this.#timer);
    this.#timer = window.setTimeout(action, delay);
  }

  #onLine(line: string) {
    if (this.isNative && line.startsWith('id name')) {
      return this.#events.onName(line.replace('id name ', '').split('+')[0]);
    }

    // Until it is ready it may still be ending a search from an earlier card
    if (this.#status === 'starting') {
      if (line === 'uciok') {
        if (!this.isNative) this.#events.onName(BUILT_IN_ENGINE_NAME);
        this.send(...this.#events.getOptions(), 'isready');
      } else if (line === 'readyok') {
        this.status = 'ready';
        this.#advance();
      }
      return;
    }

    if (!this.isSearching) return;
    if (!line.startsWith('bestmove')) return this.#search?.onLine(line);

    clearTimeout(this.#timer);
    this.#crashes = 0;
    this.status = 'ready';
    this.#endSearch(line.split(' ')[1]);
    this.#advance();
  }

  /** It was told to stop and never did */
  #onSilence() {
    console.warn('The engine no longer answers');
    this.#transport.discardWorker();
    if (this.isNative) this.#transport.stopNativeEngine();
    this.#endSearch('');
    this.status = 'off';
    this.#advance();
  }

  #onCrash(message: string) {
    if (this.#status === 'off' || this.#status === 'failed') return; // it says so in several lines
    clearTimeout(this.#timer);
    this.#transport.discardWorker();
    this.#mustReconnect ||= this.#status === 'starting'; // or nobody would hear that it can't

    // Another go at what it was doing, unless that isn't wanted any more
    const retry = this.wanted;
    if (retry !== this.#search) this.#endSearch('');
    this.#search = null;
    this.#next = retry;

    if (++this.#crashes > MAX_RESTARTS) {
      console.error('The engine keeps crashing:', message);
      this.status = 'failed';
      this.#mustReconnect = false;
      this.#dropNext();
      return this.#events.onError(message, true);
    }
    console.warn(`The engine crashed: ${message}`);
    this.status = 'off';
    this.#advance();
  }
}
