export type InterceptorFulfilled<T> = (value: T) => T | Promise<T>;

export type InterceptorRejected = (error: unknown) => unknown;

export interface InterceptorHandler<T> {
  onFulfilled?: InterceptorFulfilled<T>;
  onRejected?: InterceptorRejected;
}
