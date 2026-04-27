import type {
  InterceptorFulfilled,
  InterceptorHandler,
  InterceptorRejected,
} from '../types/interceptor';

export class InterceptorManager<T> {
  private readonly handlers: Array<InterceptorHandler<T> | null> = [];

  use(
    onFulfilled?: InterceptorFulfilled<T>,
    onRejected?: InterceptorRejected,
  ): number {
    this.handlers.push({ onFulfilled, onRejected });
    return this.handlers.length - 1;
  }

  eject(id: number): void {
    if (this.handlers[id]) {
      this.handlers[id] = null;
    }
  }

  async runFulfilled(value: T): Promise<T> {
    let current = value;

    for (const handler of this.handlers) {
      if (!handler?.onFulfilled) {
        continue;
      }

      current = await handler.onFulfilled(current);
    }

    return current;
  }

  async runRejected(error: unknown): Promise<unknown> {
    let currentError = error;

    for (const handler of this.handlers) {
      if (!handler?.onRejected) {
        continue;
      }

      currentError = await handler.onRejected(currentError);
    }

    return currentError;
  }
}
