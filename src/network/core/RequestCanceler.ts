export class RequestCanceler {
  private readonly controllers = new Map<string, AbortController>();

  register(
    key: string,
    controller: AbortController,
    cancelPrevious = false,
    reason?: string,
  ): AbortController {
    if (cancelPrevious) {
      this.cancel(key, reason ?? 'Cancelled previous request');
    }

    this.controllers.set(key, controller);
    return controller;
  }

  get(key: string): AbortController | undefined {
    return this.controllers.get(key);
  }

  cancel(key: string, reason?: string): boolean {
    const controller = this.controllers.get(key);

    if (!controller) {
      return false;
    }

    controller.abort(reason);
    this.controllers.delete(key);
    return true;
  }

  clear(key: string, controller?: AbortController): void {
    if (!controller) {
      this.controllers.delete(key);
      return;
    }

    const current = this.controllers.get(key);

    if (current === controller) {
      this.controllers.delete(key);
    }
  }

  cancelAll(reason?: string): void {
    for (const [key, controller] of this.controllers.entries()) {
      controller.abort(reason);
      this.controllers.delete(key);
    }
  }
}
