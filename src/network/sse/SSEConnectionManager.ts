import type { ISSEConnection, ISSEConnectionManager, SSEConnectConfig } from '../types/sse';
import { SSEClient } from './SSEClient';

export class SSEConnectionManager implements ISSEConnectionManager {
  private readonly connections = new Map<string, ISSEConnection<unknown>>();
  private readonly client: SSEClient;

  constructor(client: SSEClient) {
    this.client = client;
  }

  get<T = unknown>(key: string): ISSEConnection<T> | undefined {
    return this.connections.get(key) as ISSEConnection<T> | undefined;
  }

  create<T = unknown>(key: string, config: SSEConnectConfig<T>): ISSEConnection<T> {
    const existing = this.connections.get(key);

    if (existing) {
      existing.close('manager_replace');
      this.connections.delete(key);
    }

    const connection = this.client.connect<T>({
      ...config,
      onClosed: (reason) => {
        config.onClosed?.(reason);
        const current = this.connections.get(key);

        if (current === connection) {
          this.connections.delete(key);
        }
      },
    });

    this.connections.set(key, connection as ISSEConnection<unknown>);
    return connection;
  }

  getOrCreate<T = unknown>(
    key: string,
    config: SSEConnectConfig<T>,
  ): ISSEConnection<T> {
    const existing = this.get<T>(key);

    if (existing) {
      return existing;
    }

    return this.create(key, config);
  }

  close(key: string, reason?: string): boolean {
    const existing = this.connections.get(key);

    if (!existing) {
      return false;
    }

    existing.close(reason);
    this.connections.delete(key);
    return true;
  }

  closeAll(reason?: string): void {
    for (const [key, connection] of this.connections.entries()) {
      connection.close(reason);
      this.connections.delete(key);
    }
  }

  keys(): string[] {
    return Array.from(this.connections.keys());
  }
}
