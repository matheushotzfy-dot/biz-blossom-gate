/**
 * Fila de gravação do construtor. Cada chave (aula + campo, ordem dos módulos, ordem das aulas de um módulo)
 * grava UM pedido por vez: se a pessoa continua digitando enquanto o anterior está no ar, o valor mais novo
 * espera e sai logo depois. Assim um pedido velho nunca chega depois de um novo e o banco nunca fica com o
 * texto antigo enquanto a tela diz "Salvo". Falhas ficam guardadas por chave para o "Tentar de novo".
 */
export type SaveWriter<T> = (value: T) => Promise<void>;

interface Job<T> { value: T; write: SaveWriter<T>; label: string }
interface Slot<T> { timer: ReturnType<typeof setTimeout> | null; pending: Job<T> | null; inflight: Promise<void> | null; failed: (Job<T> & { error: unknown }) | null }

export interface SaveQueueState { saving: boolean; failed: number; lastError: unknown }

export class SaveQueue {
  private slots = new Map<string, Slot<unknown>>();
  private listener: (s: SaveQueueState) => void;
  private lastError: unknown = null;

  constructor(listener: (s: SaveQueueState) => void = () => {}) {
    this.listener = listener;
  }

  private slot(key: string): Slot<unknown> {
    let s = this.slots.get(key);
    if (!s) { s = { timer: null, pending: null, inflight: null, failed: null }; this.slots.set(key, s); }
    return s;
  }

  state(): SaveQueueState {
    let saving = false;
    let failed = 0;
    this.slots.forEach((s) => { if (s.pending || s.inflight) saving = true; if (s.failed) failed += 1; });
    return { saving, failed, lastError: this.lastError };
  }

  private emit() { this.listener(this.state()); }

  /** Agenda a gravação. `delay` 0 grava agora (ou assim que o pedido anterior da mesma chave voltar). */
  set<T>(key: string, value: T, write: SaveWriter<T>, delay = 0, label = "") {
    const s = this.slot(key);
    s.pending = { value, write: write as SaveWriter<unknown>, label };
    if (s.timer) clearTimeout(s.timer);
    s.timer = null;
    if (delay > 0) s.timer = setTimeout(() => { s.timer = null; this.run(key); }, delay);
    else this.run(key);
    this.emit();
  }

  private run(key: string) {
    const s = this.slot(key);
    if (s.inflight || !s.pending) return;
    if (s.timer) { clearTimeout(s.timer); s.timer = null; }
    const job = s.pending;
    s.pending = null;
    s.inflight = (async () => {
      try {
        await job.write(job.value);
        // valor mais novo já gravado também cobre uma falha anterior da mesma chave
        s.failed = null;
      } catch (error) {
        this.lastError = error;
        // só guarda a falha se nada mais novo estiver esperando (o novo valor substitui o que falhou)
        s.failed = s.pending ? null : { ...job, error };
      }
    })().finally(() => {
      s.inflight = null;
      if (s.pending && !s.timer) this.run(key);
      this.emit();
    });
  }

  /** Grava agora o que está esperando o tempo (todas as chaves, ou as que passam no filtro) e espera terminar. */
  async flush(filter?: (key: string) => boolean) {
    const keys = Array.from(this.slots.keys()).filter((k) => !filter || filter(k));
    keys.forEach((k) => this.run(k));
    for (;;) {
      const busy = keys.map((k) => this.slots.get(k)).filter((s): s is Slot<unknown> => !!s && (!!s.inflight || (!!s.pending && !s.timer)));
      if (busy.length === 0) break;
      await Promise.all(busy.map((s) => s.inflight ?? Promise.resolve()));
    }
  }

  /** Esquece o que está esperando e as falhas das chaves (aula apagada). O que já está no ar termina sozinho. */
  drop(filter: (key: string) => boolean) {
    this.slots.forEach((s, k) => {
      if (!filter(k)) return;
      if (s.timer) clearTimeout(s.timer);
      s.timer = null;
      s.pending = null;
      s.failed = null;
    });
    this.emit();
  }

  /** Tenta de novo tudo que falhou. */
  async retry() {
    const keys: string[] = [];
    this.slots.forEach((s, k) => {
      if (s.failed && !s.pending) { s.pending = { value: s.failed.value, write: s.failed.write, label: s.failed.label }; keys.push(k); }
      s.failed = null;
    });
    this.emit();
    await this.flush((k) => keys.includes(k));
  }

  hasWork() { return this.state().saving; }
  hasPending(key: string) { const s = this.slots.get(key); return !!(s && (s.pending || s.inflight)); }
  failedLabels() { const out: string[] = []; this.slots.forEach((s) => { if (s.failed?.label) out.push(s.failed.label); }); return Array.from(new Set(out)); }
}
